"""
spiking_model.py - the tiny GPT, but its "thinking" neurons spike.

In the normal model (../model.py) every MLP neuron outputs a smooth number
(GELU). Here each one is a *leaky integrate-and-fire* (LIF) neuron, the same
idea as this little loop:

    voltage = voltage * leak + input_current
    if voltage >= threshold:
        SPIKE!            (output 1)
        voltage = 0.0     (reset)
    else:
        no spike          (output 0)

"Time" for the neuron is the text itself: one tick per letter. So a neuron's
voltage carries over (and slowly drains) from one letter to the next, and on
each letter it either fires (1) or stays silent (0). Nothing in between.

Attention stays the same as the normal model. This is a "hybrid": spiking
thinking neurons, normal attention. Fully spiking language models (like
SpikeGPT) also replace attention, which is a much bigger job.

The training trick: a spike is a step from 0 to 1, so its slope is zero
almost everywhere and backpropagation can't learn from it. While learning we
*pretend* the step is a smooth hill (a "surrogate gradient"), so the model
gets a hint about which way to nudge each weight. The forward pass still
uses real 0/1 spikes.
"""

import math
import os
import sys

import torch
import torch.nn as nn
import torch.nn.functional as F

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from model import GPT, GPTConfig, CausalSelfAttention  # noqa: E402


class SpikeFn(torch.autograd.Function):
    """Forward: a hard 0/1 step. Backward: pretend it was a smooth hill."""

    @staticmethod
    def forward(ctx, x, sharpness):
        ctx.save_for_backward(x)
        ctx.sharpness = sharpness
        return (x >= 0).to(x.dtype)

    @staticmethod
    def backward(ctx, grad_out):
        (x,) = ctx.saved_tensors
        a = ctx.sharpness
        # Slope of a "fast sigmoid": highest right at the threshold, fading away from it.
        surrogate = 1.0 / (1.0 + a * x.abs()) ** 2
        return grad_out * surrogate, None


spike = SpikeFn.apply


class SpikingMLP(nn.Module):
    """
    Same shape as the normal MLP (128 -> 512 -> 128), but the 512 middle
    neurons are LIF neurons with a voltage, a leak and a threshold of 1.0.
    """

    threshold = 1.0
    sharpness = 4.0

    def __init__(self, config: GPTConfig):
        super().__init__()
        n = 4 * config.n_embd
        self.fc1 = nn.Linear(config.n_embd, n)       # input current for each neuron
        self.fc2 = nn.Linear(n, config.n_embd)       # what each spike adds back
        self.drop = nn.Dropout(config.dropout)
        # Each neuron learns its own leak, starting at 0.9 (keeps 90% of its charge per letter).
        self.leak_logit = nn.Parameter(torch.full((n,), math.log(0.9 / 0.1)))
        self.record = False   # set True to keep voltages and spikes for pictures
        self.last = None

    def leak(self):
        return torch.sigmoid(self.leak_logit)

    def forward(self, x):
        B, T, _ = x.shape
        current = self.fc1(x)                     # (B, T, n): input current on every letter
        leak = self.leak()
        v = torch.zeros_like(current[:, 0])       # every neuron starts uncharged
        spikes, volts = [], []
        for t in range(T):                        # one tick per letter
            v = v * leak + current[:, t]          # leak a little, add new charge
            s = spike(v - self.threshold, self.sharpness)
            if self.record:
                volts.append(v.detach())
            spikes.append(s)
            v = v * (1.0 - s.detach())            # fired? reset to zero
        s = torch.stack(spikes, dim=1)            # (B, T, n) of 0s and 1s
        self.spike_rate = s.detach().mean().item()
        if self.record:
            self.last = {"spikes": s.detach(), "volts": torch.stack(volts, 1)}
        return self.drop(self.fc2(s))


class SpikingGPT(GPT):
    """The normal GPT with every block's MLP swapped for a SpikingMLP."""

    def __init__(self, config: GPTConfig):
        super().__init__(config)
        for block in self.blocks:
            block.mlp = SpikingMLP(config)
        self.apply(self._init_weights)
        # fc1 starts a bit stronger so neurons actually reach the threshold early on.
        for block in self.blocks:
            nn.init.normal_(block.mlp.fc1.weight, mean=0.0, std=0.05)

    def spike_rate(self):
        """Average fraction of thinking neurons that fired per letter in the last forward pass."""
        return sum(b.mlp.spike_rate for b in self.blocks) / len(self.blocks)
