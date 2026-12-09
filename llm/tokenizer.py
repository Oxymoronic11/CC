"""
tokenizer.py - turns text into numbers and back.

Models only understand numbers, so every piece of text has to become a list
of integers ("tokens"). Big models like ChatGPT split text into word-pieces.
We keep it as simple as possible: one token per character.

    "hi!"  ->  [46, 47, 2]  ->  "hi!"
"""

import json


class CharTokenizer:
    def __init__(self, chars):
        self.chars = list(chars)
        self.stoi = {ch: i for i, ch in enumerate(self.chars)}  # string -> int
        self.itos = {i: ch for i, ch in enumerate(self.chars)}  # int -> string

    @classmethod
    def from_text(cls, text):
        """Build the vocabulary from every distinct character in the training text."""
        return cls(sorted(set(text)))

    @property
    def vocab_size(self):
        return len(self.chars)

    def encode(self, text):
        # Characters the model never saw during training are skipped.
        return [self.stoi[c] for c in text if c in self.stoi]

    def decode(self, ids):
        return "".join(self.itos[i] for i in ids)

    def to_json(self):
        return json.dumps(self.chars)

    @classmethod
    def from_json(cls, s):
        return cls(json.loads(s))
