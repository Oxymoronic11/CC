"""Shared bits: pick the device (graphics card or CPU), the model size, and loading data."""
import os, sys
import numpy as np
import torch

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(HERE))  # so we can import ../model.py
from model import GPT, GPTConfig  # noqa: E402

DATA = os.path.join(HERE, "data")

# About 36 million weights: 8 layers, 576 numbers per word piece, 256 pieces of memory (~1,000 letters).
SIZES = {
    "36m": dict(n_layer=8, n_head=8, n_embd=576, block_size=256, dropout=0.0),
    "small": dict(n_layer=4, n_head=4, n_embd=128, block_size=128, dropout=0.0),  # for quick tests
}

# The "do more with less" race. Each contestant = a size + a recipe (see research_model.py).
VARIANTS = {
    "base36": dict(size=dict(n_layer=8, n_head=8, n_embd=576), spec={},
                   about="the brain you already trained: 36.8M weights, all used for every word"),
    "small18": dict(size=dict(n_layer=8, n_head=8, n_embd=400), spec={"tie": True},
                    about="half the weights + one shared dictionary: faster steps, so it reads ~2x more"),
    "loop18": dict(size=dict(n_layer=4, n_head=8, n_embd=576), spec={"tie": True, "loop": 2},
                   about="4 layers used twice + shared dictionary: half the weights, same thinking time"),
    "coach": dict(size=dict(n_layer=8, n_head=8, n_embd=400), spec={"tie": True, "coach": True},
                  about="small18 + a counting coach: piece-pair counts are added to every guess"),
    "wake": dict(size=dict(n_layer=8, n_head=8, n_embd=400), spec={"tie": True, "wake": 4, "group_hidden": 800},
                 about="4 wake-up groups per layer, each word wakes 1: lots stored, little used per word"),
    "loopwake": dict(size=dict(n_layer=4, n_head=8, n_embd=400), spec={"tie": True, "wake": 4, "group_hidden": 800, "loop": 2},
                     about="wake with 4 layers used twice: same work per word as wake, about half the weights"),
    "vortex": dict(size=dict(n_layer=8, n_head=8, n_embd=400), spec={"tie": True, "wake": 8, "group_hidden": 400, "hops": 2},
                   about="OUR IDEA: 8 half-size groups in a ring; each word enters at 1 and flows through 2 in a row"),
    "sticky": dict(size=dict(n_layer=8, n_head=8, n_embd=400), spec={"tie": True, "wake": 4, "group_hidden": 800, "sticky": True},
                   about="OUR IDEA: wake-up groups with a leaky charge, so groups stay awake for a topic"),
    "tiny-coach": dict(size=dict(n_layer=2, n_head=4, n_embd=64), spec={"tie": True, "coach": True},
                       about="for testing the code only"),
    "tiny-loopwake": dict(size=dict(n_layer=2, n_head=4, n_embd=64), spec={"tie": True, "wake": 4, "group_hidden": 64, "loop": 2},
                          about="for testing the code only"),
    "tiny-vortex": dict(size=dict(n_layer=2, n_head=4, n_embd=64), spec={"tie": True, "wake": 4, "group_hidden": 32, "hops": 2},
                        about="for testing the code only"),
    "tiny-wake": dict(size=dict(n_layer=2, n_head=4, n_embd=64), spec={"tie": True, "wake": 4, "group_hidden": 64},
                      about="for testing the code only"),
    "tiny-test": dict(size=dict(n_layer=2, n_head=4, n_embd=64), spec={"tie": True, "wake": 4, "group_hidden": 64, "sticky": True},
                      about="for testing the code only"),
}


def build_model(vocab, size=None, variant=None, spec=None, cfg=None):
    """Make a brain from a size name ("36m"), a race variant ("sticky") or a saved config."""
    if cfg is None:
        if variant:
            v = VARIANTS[variant]
            cfg = GPTConfig(vocab_size=vocab, block_size=256, dropout=0.0, **v["size"])
            spec = v["spec"]
        else:
            cfg = GPTConfig(vocab_size=vocab, **SIZES[size or "36m"])
    if spec:
        from research_model import ResearchGPT
        return ResearchGPT(cfg, spec)
    return GPT(cfg)


def pick_device(choice="auto"):
    """Return (device, name). Tries: NVIDIA/AMD-ROCm (cuda) -> DirectML (any Windows GPU) -> CPU."""
    if choice in ("auto", "cuda") and torch.cuda.is_available():
        return torch.device("cuda"), "GPU: " + torch.cuda.get_device_name(0)
    if choice in ("auto", "dml"):
        try:
            import torch_directml
            return torch_directml.device(), "GPU (DirectML): " + torch_directml.device_name(0)
        except Exception as e:  # not installed or no usable card
            if choice == "dml":
                raise SystemExit(f"DirectML isn't working: {e}\nInstall it with: pip install torch-directml")
    return torch.device("cpu"), f"CPU ({os.cpu_count()} threads)"


def load_bins():
    tr = np.memmap(os.path.join(DATA, "train.bin"), dtype=np.uint16, mode="r")
    va = np.memmap(os.path.join(DATA, "valid.bin"), dtype=np.uint16, mode="r")
    return tr, va


def get_batch(data, batch_size, block, device):
    ix = np.random.randint(0, len(data) - block - 1, batch_size)
    x = torch.from_numpy(np.stack([data[i:i + block].astype(np.int64) for i in ix]))
    y = torch.from_numpy(np.stack([data[i + 1:i + 1 + block].astype(np.int64) for i in ix]))
    return x.to(device), y.to(device)


def vocab_size():
    import json
    return len(json.load(open(os.path.join(DATA, "tokenizer.json"), encoding="utf-8"))["model"]["vocab"])


@torch.no_grad()
def write(model, tok, prompt, device, n=200, temperature=0.8, top_k=40, stop_at_end=True):
    """Generate text. The dice-rolling happens on the CPU because some graphics-card add-ons lack it."""
    model.eval()
    eot = tok.token_to_id("<|endoftext|>")
    ids = tok.encode(prompt).ids or [eot]
    block = model.config.block_size
    for _ in range(n):
        x = torch.tensor([ids[-block:]], device=device)
        logits = model(x)[0][0, -1].float().cpu() / max(temperature, 1e-6)
        v, _ = torch.topk(logits, min(top_k, logits.numel()))
        logits[logits < v[-1]] = float("-inf")
        nxt = int(torch.multinomial(torch.softmax(logits, -1), 1))
        if stop_at_end and nxt == eot:
            break
        ids.append(nxt)
    model.train()
    return tok.decode(ids)


class SimpleAdamW(torch.optim.Optimizer):
    """The usual AdamW optimizer, written with only basic maths (multiply, add, square root).

    PyTorch's own AdamW uses an operation called "lerp" that the AMD DirectML add-on can't do on the
    graphics card, so every step it copied all the optimizer memory to the CPU and back. This version
    does exactly the same maths, and all of it stays on the card. Same state names as torch's AdamW,
    so old checkpoints still resume."""

    def __init__(self, params, lr=6e-4, betas=(0.9, 0.95), eps=1e-8, weight_decay=0.1):
        super().__init__(params, dict(lr=lr, betas=betas, eps=eps, weight_decay=weight_decay))

    @torch.no_grad()
    def step(self):
        for g in self.param_groups:
            b1, b2 = g["betas"]
            for p in g["params"]:
                if p.grad is None:
                    continue
                st = self.state[p]
                if not st:
                    st["step"] = torch.tensor(0.0)
                    st["exp_avg"] = torch.zeros_like(p)
                    st["exp_avg_sq"] = torch.zeros_like(p)
                st["step"] += 1
                t = float(st["step"])
                m, v, grad = st["exp_avg"], st["exp_avg_sq"], p.grad
                m.mul_(b1).add_(grad * (1 - b1))               # running average of the nudges
                v.mul_(b2).add_(grad * grad * (1 - b2))        # running average of their size
                p.mul_(1 - g["lr"] * g["weight_decay"])        # weight decay: gently shrink every weight
                denom = (v / (1 - b2 ** t)).sqrt().add_(g["eps"])
                p.add_(m / denom * (-g["lr"] / (1 - b1 ** t)))
