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
