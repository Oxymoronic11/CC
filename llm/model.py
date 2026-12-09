"""
model.py - a tiny GPT-style language model, written to be read.

A "language model" does one job: given some text, guess what comes next.
This file builds that guesser out of a few standard pieces:

    text -> tokens -> embeddings -> [Transformer block] x N -> scores for the next token

Everything here is plain PyTorch. No magic libraries.
"""

import math
from dataclasses import dataclass

import torch
import torch.nn as nn
import torch.nn.functional as F


@dataclass
class GPTConfig:
    vocab_size: int = 65      # how many different tokens (characters) exist
    block_size: int = 128     # how many tokens the model can look back at
    n_layer: int = 4          # how many Transformer blocks are stacked
    n_head: int = 4           # how many attention "heads" per block
    n_embd: int = 128         # size of the vector that represents each token
    dropout: float = 0.1      # randomly zero some values while training (fights overfitting)


class CausalSelfAttention(nn.Module):
    """
    Attention lets every token look at the tokens before it and decide
    which ones matter. "Causal" means it can only look backwards, never
    at the future, because the future is what we're trying to predict.
    """

    def __init__(self, config: GPTConfig):
        super().__init__()
        assert config.n_embd % config.n_head == 0
        self.n_head = config.n_head
        # One linear layer makes the query, key and value vectors all at once.
        self.qkv = nn.Linear(config.n_embd, 3 * config.n_embd)
        self.proj = nn.Linear(config.n_embd, config.n_embd)
        self.attn_dropout = nn.Dropout(config.dropout)
        self.resid_dropout = nn.Dropout(config.dropout)
        # A lower-triangular mask: position i may only see positions 0..i.
        mask = torch.tril(torch.ones(config.block_size, config.block_size))
        self.register_buffer("mask", mask.view(1, 1, config.block_size, config.block_size))

    def forward(self, x):
        B, T, C = x.shape  # batch size, sequence length, embedding size
        q, k, v = self.qkv(x).split(C, dim=2)

        # Split each vector into n_head smaller pieces so each head can
        # learn to pay attention to something different.
        hs = C // self.n_head
        q = q.view(B, T, self.n_head, hs).transpose(1, 2)  # (B, heads, T, hs)
        k = k.view(B, T, self.n_head, hs).transpose(1, 2)
        v = v.view(B, T, self.n_head, hs).transpose(1, 2)

        # "How much should token i care about token j?" = dot product of q_i and k_j.
        att = (q @ k.transpose(-2, -1)) / math.sqrt(hs)
        att = att.masked_fill(self.mask[:, :, :T, :T] == 0, float("-inf"))  # hide the future
        att = F.softmax(att, dim=-1)  # turn scores into weights that add up to 1
        att = self.attn_dropout(att)

        # Each token's output is a weighted mix of the value vectors it attended to.
        y = att @ v
        y = y.transpose(1, 2).contiguous().view(B, T, C)  # glue the heads back together
        return self.resid_dropout(self.proj(y))


class MLP(nn.Module):
    """A small two-layer network applied to every token on its own ("thinking" time)."""

    def __init__(self, config: GPTConfig):
        super().__init__()
        self.net = nn.Sequential(
            nn.Linear(config.n_embd, 4 * config.n_embd),
            nn.GELU(),
            nn.Linear(4 * config.n_embd, config.n_embd),
            nn.Dropout(config.dropout),
        )

    def forward(self, x):
        return self.net(x)


class Block(nn.Module):
    """One Transformer block: attention (tokens talk to each other), then MLP (each token thinks)."""

    def __init__(self, config: GPTConfig):
        super().__init__()
        self.ln1 = nn.LayerNorm(config.n_embd)
        self.attn = CausalSelfAttention(config)
        self.ln2 = nn.LayerNorm(config.n_embd)
        self.mlp = MLP(config)

    def forward(self, x):
        # The "x + ..." parts are residual connections: each step adds a
        # correction on top of what was there, which makes deep nets trainable.
        x = x + self.attn(self.ln1(x))
        x = x + self.mlp(self.ln2(x))
        return x


class GPT(nn.Module):
    def __init__(self, config: GPTConfig):
        super().__init__()
        self.config = config
        self.token_emb = nn.Embedding(config.vocab_size, config.n_embd)  # what each token is
        self.pos_emb = nn.Embedding(config.block_size, config.n_embd)    # where each token is
        self.drop = nn.Dropout(config.dropout)
        self.blocks = nn.ModuleList([Block(config) for _ in range(config.n_layer)])
        self.ln_f = nn.LayerNorm(config.n_embd)
        # Turns each final vector into one score per possible next token.
        self.head = nn.Linear(config.n_embd, config.vocab_size, bias=False)
        self.apply(self._init_weights)

    @staticmethod
    def _init_weights(module):
        if isinstance(module, nn.Linear):
            nn.init.normal_(module.weight, mean=0.0, std=0.02)
            if module.bias is not None:
                nn.init.zeros_(module.bias)
        elif isinstance(module, nn.Embedding):
            nn.init.normal_(module.weight, mean=0.0, std=0.02)

    def num_params(self):
        return sum(p.numel() for p in self.parameters())

    def forward(self, idx, targets=None):
        """
        idx:     (B, T) tensor of token ids
        targets: (B, T) the "correct next token" at every position, or None
        returns: logits (B, T, vocab_size) and, if targets were given, the loss
        """
        B, T = idx.shape
        assert T <= self.config.block_size, "sequence is longer than block_size"
        pos = torch.arange(T, device=idx.device)
        x = self.drop(self.token_emb(idx) + self.pos_emb(pos))
        for block in self.blocks:
            x = block(x)
        logits = self.head(self.ln_f(x))

        loss = None
        if targets is not None:
            # Cross-entropy: how surprised was the model by the real next token?
            # Training = nudging the weights to be less surprised.
            loss = F.cross_entropy(logits.view(-1, logits.size(-1)), targets.view(-1))
        return logits, loss

    @torch.no_grad()
    def generate(self, idx, max_new_tokens, temperature=1.0, top_k=None):
        """
        Write new text one token at a time:
        look at the context, get scores, pick a token, append it, repeat.
        """
        for _ in range(max_new_tokens):
            idx_cond = idx[:, -self.config.block_size:]  # only the last block_size tokens fit
            logits, _ = self(idx_cond)
            logits = logits[:, -1, :] / max(temperature, 1e-6)  # scores for the next token only
            if top_k is not None:
                # Ignore everything except the k most likely tokens.
                v, _ = torch.topk(logits, min(top_k, logits.size(-1)))
                logits[logits < v[:, [-1]]] = float("-inf")
            probs = F.softmax(logits, dim=-1)
            next_id = torch.multinomial(probs, num_samples=1)  # roll the weighted dice
            idx = torch.cat((idx, next_id), dim=1)
        return idx
