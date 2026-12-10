"""
train_spiking.py - train the spiking brain (and, for a fair fight, a normal one).

    python train_spiking.py                    # spiking brain -> out/spiking.pt
    python train_spiking.py --kind normal      # normal brain, same recipe -> out/normal.pt
    python train_spiking.py --steps 300        # quick test run

Both use exactly the same text, size, steps and learning rate as the tiny
model in ../train.py, so the only difference is the neurons.
Spiking is slower to train on a normal computer (about 3x here): the
neurons have to be stepped one letter at a time to carry their voltage.
"""

import argparse
import json
import os
import sys
import time

import torch

here = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(here, ".."))
from model import GPT, GPTConfig  # noqa: E402
from tokenizer import CharTokenizer  # noqa: E402
from spiking_model import SpikingGPT  # noqa: E402


def main():
    p = argparse.ArgumentParser(description="Train a spiking (or normal) tiny GPT.")
    p.add_argument("--kind", default="spiking", choices=["spiking", "normal"])
    p.add_argument("--data", default=os.path.join(here, "..", "data", "input.txt"))
    p.add_argument("--out", default=os.path.join(here, "out"))
    p.add_argument("--steps", type=int, default=4500)
    p.add_argument("--lr", type=float, default=1e-3)
    p.add_argument("--batch-size", type=int, default=32)
    p.add_argument("--eval-every", type=int, default=250)
    p.add_argument("--seed", type=int, default=1337)
    p.add_argument("--resume", action="store_true", help="carry on from out/<kind>-last.pt if it exists")
    args = p.parse_args()
    torch.manual_seed(args.seed)

    text = open(args.data, encoding="utf-8").read()
    tok = CharTokenizer.from_text(text)
    data = torch.tensor(tok.encode(text), dtype=torch.long)
    chunks = data.split(2000)  # every 10th chunk is test text, same as ../train.py
    train_data = torch.cat([c for i, c in enumerate(chunks) if i % 10 != 9])
    val_data = torch.cat([c for i, c in enumerate(chunks) if i % 10 == 9])

    config = GPTConfig(vocab_size=tok.vocab_size, block_size=128, n_layer=4, n_head=4, n_embd=128)
    model = (SpikingGPT if args.kind == "spiking" else GPT)(config)
    print(f"{args.kind} brain: {model.num_params() / 1e6:.2f} million parameters", flush=True)
    opt = torch.optim.AdamW(model.parameters(), lr=args.lr)

    def get_batch(d, gen=None):
        T = config.block_size
        ix = torch.randint(len(d) - T - 1, (args.batch_size,), generator=gen)
        return torch.stack([d[i:i + T] for i in ix]), torch.stack([d[i + 1:i + T + 1] for i in ix])

    @torch.no_grad()
    def evaluate(iters=50):
        model.eval()
        g = torch.Generator().manual_seed(0)  # same test chunks every time, for both brains
        out = {}
        for name, d in (("train", train_data), ("val", val_data)):
            out[name] = sum(model(*get_batch(d, g))[1].item() for _ in range(iters)) / iters
        out["spike_rate"] = model.spike_rate() if args.kind == "spiking" else None
        model.train()
        return out

    os.makedirs(args.out, exist_ok=True)
    path = os.path.join(args.out, f"{args.kind}.pt")
    last = os.path.join(args.out, f"{args.kind}-last.pt")
    history, best, start, first, spent = [], float("inf"), time.time(), 0, 0
    if args.resume and os.path.exists(last):
        r = torch.load(last, weights_only=False)
        model.load_state_dict(r["model"]); opt.load_state_dict(r["opt"]); torch.set_rng_state(r["rng"])
        history, best, first, spent = r["history"], r["best"], r["step"], r["spent"]
        print(f"Resuming from step {first}", flush=True)
    start -= spent
    for step in range(first, args.steps + 1):
        lr = args.lr * 0.5 * (1 + torch.cos(torch.tensor(step / args.steps * 3.14159)).item())
        for g in opt.param_groups:
            g["lr"] = max(lr, args.lr * 0.1)
        if (step % args.eval_every == 0 or step == args.steps) and not (history and history[-1]["step"] == step):
            r = evaluate()
            r["step"], r["seconds"] = step, round(time.time() - start)
            history.append(r)
            note = ""
            if r["val"] < best:
                best = r["val"]
                torch.save({"model": model.state_dict(), "config": config.__dict__, "kind": args.kind,
                            "tokenizer": tok.to_json(), "step": step, "val": best}, path)
                note = "  (saved)"
            rate = f" | {100 * r['spike_rate']:.1f}% neurons fire per letter" if r["spike_rate"] is not None else ""
            print(f"step {step:5d} | train {r['train']:.3f} | val {r['val']:.3f}{rate} | {r['seconds']}s{note}", flush=True)
            json.dump(history, open(os.path.join(args.out, f"{args.kind}-history.json"), "w"))
            # a "bookmark" so training can carry on after a stop (python train_spiking.py --resume)
            torch.save({"model": model.state_dict(), "opt": opt.state_dict(), "rng": torch.get_rng_state(),
                        "history": history, "best": best, "step": step, "spent": time.time() - start}, last)
        if step == args.steps:
            break
        x, y = get_batch(train_data)
        _, loss = model(x, y)
        opt.zero_grad(set_to_none=True)
        loss.backward()
        torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
        opt.step()
    print(f"Done. Saved to {path}")


if __name__ == "__main__":
    main()
