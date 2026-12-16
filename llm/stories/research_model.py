"""
research_model.py - variations on the GPT in ../model.py, for the "do more with less" race.

Every variant uses the same attention and training. What changes:
  tie   - one shared dictionary: the input table and the output scorer use the same weights
  loop  - run the stack of layers several times (same weights, more thinking per word)
  wake  - "wake-up groups": each layer's neurons are split into groups and every word wakes
          only ONE group (a mixture of experts). Lots of stored knowledge, little work per word.
  sticky- our own twist on wake-up groups, borrowed from the spiking brain: each group has a
          leaky "charge". Groups that fired for recent words are easier to wake again, the way a
          spiking neuron's voltage builds up. The idea: a story stays on one topic, so the same
          group should keep handling it, instead of every word starting from scratch.
  coach - a "counting coach": before training, count which word piece follows which in the
          training stories. Those counts are added to every guess, so the brain only has to learn
          what counting misses. Costs no training; the table is built once and cached.
"""
import math
import os
import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
from model import CausalSelfAttention, MLP, GPTConfig  # noqa: F401  (same parts as every other brain)


class Shuffle(torch.autograd.Function):
    """Reorder rows: out = x[order]. The backward pass just un-reorders with the inverse order.
    PyTorch's own backward for this uses a "scatter", which the AMD (DirectML) backend refuses
    ("DirectML scatter doesn't allow partially modified dimensions"), so we only ever gather."""

    @staticmethod
    def forward(ctx, x, order, inverse):
        ctx.save_for_backward(inverse)
        return x.index_select(0, order)

    @staticmethod
    def backward(ctx, grad):
        (inverse,) = ctx.saved_tensors
        return grad.index_select(0, inverse), None, None


class WakeGroups(nn.Module):
    """A layer of neurons split into groups ("experts"). Each word wakes exactly one group."""

    def __init__(self, C, groups, hidden, block_size, sticky, hops=1):
        super().__init__()
        # hops > 1 is the "vortex": the groups sit in a ring. The router only picks where a word
        # ENTERS the ring; the word then flows on to the next group, and the next, for `hops` groups
        # in fixed circular order (group g -> g+1 -> g+2 ...), each adding its bit to the word.
        self.G, self.sticky, self.hops = groups, sticky, hops
        self.router = nn.Linear(C, groups, bias=False)   # decides which group each word wakes
        self.w1 = nn.Parameter(torch.randn(groups, C, hidden) * 0.02)
        self.b1 = nn.Parameter(torch.zeros(groups, hidden))
        self.w2 = nn.Parameter(torch.randn(groups, hidden, C) * 0.02)
        self.b2 = nn.Parameter(torch.zeros(groups, C))
        if sticky:
            # charge(t) = sum over earlier words k of  leak^(t-k) * (how strongly each group fired at k)
            d = torch.arange(block_size)
            dist = (d[:, None] - d[None, :]).float()
            self.register_buffer("dist", dist.clamp(min=0))
            self.register_buffer("past", (dist > 0).float())          # strictly earlier words only
            self.leak_logit = nn.Parameter(torch.tensor(1.7))          # leak = sigmoid(1.7) ~ 0.85, learned
            self.charge_gain = nn.Parameter(torch.tensor(0.5))         # how much the charge matters, learned
        self.aux = torch.tensor(0.0)
        self.stats = {}

    def forward(self, x):
        B, T, C = x.shape
        logits = self.router(x)                                        # (B, T, G)
        if self.sticky:
            leak = torch.sigmoid(self.leak_logit)
            D = torch.exp(self.dist[:T, :T] * torch.log(leak)) * self.past[:T, :T]   # (T, T) decay weights
            charge = (1 - leak) * (D @ torch.softmax(logits, -1))      # (B, T, G) leaky average of past firing (0..1)
            logits = logits + self.charge_gain * charge
        probs = torch.softmax(logits, -1)
        idx = probs.argmax(-1)                                         # one group per word
        pick = (idx.unsqueeze(-1) == torch.arange(self.G, device=x.device)).to(probs.dtype)
        gate = (probs * pick).sum(-1)                                  # its wake-up strength (no scatter needed)
        # "Load balancing": a small extra lesson that stops every word piling onto one group.
        frac = torch.stack([(idx == g).float().mean() for g in range(self.G)])
        self.aux = self.G * (frac.detach() * probs.mean((0, 1))).sum()
        with torch.no_grad():
            self.stats = {"use": frac.cpu(), "switch": (idx[:, 1:] != idx[:, :-1]).float().mean().item()}
        # Run each group only on its own words (this is where the work is saved).
        xf, idxf, gf = x.reshape(-1, C), idx.reshape(-1), gate.reshape(-1, 1)
        order = torch.argsort(idxf)
        inverse = torch.argsort(order)                                 # undoes the sort
        counts = pick.reshape(-1, self.G).sum(0).long().tolist()       # words per group
        xs = Shuffle.apply(xf, order, inverse)
        outs, s = [], 0
        for g, n in enumerate(counts):
            if n:
                z = xs[s:s + n]
                for hop in range(self.hops):                           # vortex: g, g+1, g+2 ... around the ring
                    r = (g + hop) % self.G
                    h = F.gelu(z @ self.w1[r] + self.b1[r])
                    z = z + h @ self.w2[r] + self.b2[r]                # each hop builds on the one before
                outs.append(z - xs[s:s + n])                           # what the ring added to these words
            s += n
        ys = torch.cat(outs, 0)
        y = Shuffle.apply(ys, inverse, order)                          # back to the original word order
        return (y * gf).view(B, T, C)


def bigram_table(vocab, smooth=10.0):
    """log P(next piece | this piece), counted over all of train.bin. Cached in data/bigram.npy."""
    from common import DATA
    path = os.path.join(DATA, "bigram.npy")
    if os.path.exists(path):
        t = np.load(path)
        if t.shape == (vocab, vocab):
            return torch.from_numpy(t.astype(np.float32))
    print("Counting which word piece follows which (once, about a minute)...", flush=True)
    data = np.memmap(os.path.join(DATA, "train.bin"), dtype=np.uint16, mode="r")
    cnt = np.zeros(vocab * vocab, np.int64)
    step = 50_000_000
    for s in range(0, len(data) - 1, step):
        a = data[s:s + step + 1].astype(np.int64)
        cnt += np.bincount(a[:-1] * vocab + a[1:], minlength=vocab * vocab)
    cnt = cnt.reshape(vocab, vocab).astype(np.float64)
    uni = (cnt.sum(0) + 1) / (cnt.sum() + vocab)                        # how common each piece is overall
    p = (cnt + smooth * uni) / (cnt.sum(1, keepdims=True) + smooth)     # rare pairs lean on overall counts
    t = np.log(p).astype(np.float16)
    np.save(path, t)
    return torch.from_numpy(t.astype(np.float32))


class Block(nn.Module):
    def __init__(self, cfg, spec):
        super().__init__()
        C = cfg.n_embd
        self.ln1, self.attn, self.ln2 = nn.LayerNorm(C), CausalSelfAttention(cfg), nn.LayerNorm(C)
        if spec.get("wake"):
            self.mlp = WakeGroups(C, spec["wake"], spec.get("group_hidden", 2 * C), cfg.block_size, spec.get("sticky", False),
                                  spec.get("hops", 1))
        else:
            self.mlp = MLP(cfg)

    def forward(self, x):
        x = x + self.attn(self.ln1(x))
        return x + self.mlp(self.ln2(x))


class ResearchGPT(nn.Module):
    def __init__(self, cfg: GPTConfig, spec: dict):
        super().__init__()
        self.config, self.spec = cfg, dict(spec)
        self.loop = spec.get("loop", 1)
        self.token_emb = nn.Embedding(cfg.vocab_size, cfg.n_embd)
        self.pos_emb = nn.Embedding(cfg.block_size, cfg.n_embd)
        self.blocks = nn.ModuleList([Block(cfg, spec) for _ in range(cfg.n_layer)])
        self.ln_f = nn.LayerNorm(cfg.n_embd)
        self.head = nn.Linear(cfg.n_embd, cfg.vocab_size, bias=False)
        for m in self.modules():
            if isinstance(m, (nn.Linear, nn.Embedding)):
                nn.init.normal_(m.weight, 0.0, 0.02)
                if getattr(m, "bias", None) is not None:
                    nn.init.zeros_(m.bias)
        if spec.get("tie"):
            self.head.weight = self.token_emb.weight   # one shared dictionary
        if spec.get("coach"):
            # not saved in checkpoints (64 MB); rebuilt from data/bigram.npy when loading
            self.register_buffer("bigram", bigram_table(cfg.vocab_size), persistent=False)

    def retie(self):
        """Re-link the shared dictionary. Call after model.to(device): some graphics-card add-ons
        copy each weight separately when moving, which would silently split the shared table in two."""
        if self.spec.get("tie"):
            self.head.weight = self.token_emb.weight
        return self

    def num_params(self):
        return sum(p.numel() for p in self.parameters())  # shared weights are counted once

    def active_params(self):
        """Weights actually used for one word (wake-up groups only use one group each)."""
        n = self.num_params()
        for b in self.blocks:
            if isinstance(b.mlp, WakeGroups):
                per = b.mlp.w1[0].numel() + b.mlp.w2[0].numel() + b.mlp.b1[0].numel() + b.mlp.b2[0].numel()
                n -= per * (b.mlp.G - b.mlp.hops)  # a vortex word visits `hops` groups
        return n

    def forward(self, idx, targets=None):
        B, T = idx.shape
        x = self.token_emb(idx) + self.pos_emb(torch.arange(T, device=idx.device))
        for _ in range(self.loop):
            for b in self.blocks:
                x = b(x)
        logits = self.head(self.ln_f(x))
        if self.spec.get("coach"):
            logits = logits + self.bigram.index_select(0, idx.reshape(-1)).view(B, T, -1)
        loss = None
        if targets is not None:
            loss = F.cross_entropy(logits.view(-1, logits.size(-1)), targets.view(-1))
        return logits, loss

    def aux_loss(self):
        a = [b.mlp.aux for b in self.blocks if isinstance(b.mlp, WakeGroups)]
        return sum(a) / len(a) if a else None

    def wake_stats(self):
        st = [b.mlp.stats for b in self.blocks if isinstance(b.mlp, WakeGroups) and b.mlp.stats]
        if not st:
            return ""
        sw = sum(s["switch"] for s in st) / len(st)
        busiest = max(float(s["use"].max()) for s in st)
        return f" | group switches {sw:.0%} of words, busiest group {busiest:.0%}"
