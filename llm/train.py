"""
train.py - teach the model to predict the next character of your text.

    python train.py                         # trains on data/input.txt
    python train.py --data my_book.txt      # train on your own text
    python train.py --size small            # bigger model (best on a GPU)
    python train.py --steps 500             # quick test run

The model is saved to out/model.pt every time it improves, so you can stop
training (Ctrl+C) whenever you like and still chat with what it has learned.
"""

import argparse
import os
import time

import torch

from model import GPT, GPTConfig
from tokenizer import CharTokenizer

# Ready-made sizes. "tiny" trains on a laptop CPU in minutes;
# "small" and "medium" really want a GPU (a free Google Colab one is fine).
SIZES = {
    "tiny":   dict(n_layer=4, n_head=4, n_embd=128, block_size=128, batch_size=32),
    "small":  dict(n_layer=6, n_head=6, n_embd=384, block_size=256, batch_size=64),
    "medium": dict(n_layer=8, n_head=8, n_embd=512, block_size=256, batch_size=64),
    # ~4.8M parameters with a short memory: about 0.45 s/step on a 4-core CPU.
    "cpu-big": dict(n_layer=6, n_head=8, n_embd=256, block_size=128, batch_size=32),
    # ~10M parameters with a short memory: about 1 s/step on a 4-core CPU.
    "cpu-10m": dict(n_layer=8, n_head=8, n_embd=320, block_size=128, batch_size=32),
}


def pick_device():
    if torch.cuda.is_available():
        return "cuda"  # NVIDIA GPU (e.g. Google Colab)
    if getattr(torch.backends, "mps", None) and torch.backends.mps.is_available():
        return "mps"   # Apple Silicon Mac
    return "cpu"


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    p = argparse.ArgumentParser(description="Train a tiny GPT on a text file.")
    p.add_argument("--data", default=os.path.join(here, "data", "input.txt"), help="a plain .txt file")
    p.add_argument("--out", default=os.path.join(here, "out"), help="folder to save the model in")
    p.add_argument("--size", default="tiny", choices=SIZES.keys())
    p.add_argument("--steps", type=int, default=3000, help="how many training steps")
    p.add_argument("--lr", type=float, default=1e-3, help="learning rate: how big each nudge is")
    p.add_argument("--eval-every", type=int, default=250)
    p.add_argument("--log-every", type=int, default=0, help="also print the batch loss every N steps")
    p.add_argument("--device", default=pick_device())
    p.add_argument("--seed", type=int, default=1337)
    args = p.parse_args()

    torch.manual_seed(args.seed)
    size = SIZES[args.size]

    # ---- 1. Load the text and turn it into numbers -------------------------
    if not os.path.exists(args.data):
        raise SystemExit(f"No data at {args.data}. Run `python prepare_data.py` or pass --data your_file.txt")
    with open(args.data, encoding="utf-8") as f:
        text = f.read()
    tok = CharTokenizer.from_text(text)
    data = torch.tensor(tok.encode(text), dtype=torch.long)

    # Keep 10% of the text aside. The model never trains on it, so its score
    # there tells us if it is really learning or just memorising.
    # Every 10th chunk of 2,000 characters is held back, so the test text is spread
    # through the whole file (the file's ending might be a different author or style).
    chunks = data.split(2000)
    train_data = torch.cat([c for i, c in enumerate(chunks) if i % 10 != 9])
    val_data = torch.cat([c for i, c in enumerate(chunks) if i % 10 == 9])
    print(f"Text: {len(text):,} characters, {tok.vocab_size} unique. Device: {args.device}")

    # ---- 2. Build the model ------------------------------------------------
    config = GPTConfig(
        vocab_size=tok.vocab_size,
        block_size=size["block_size"],
        n_layer=size["n_layer"],
        n_head=size["n_head"],
        n_embd=size["n_embd"],
    )
    model = GPT(config).to(args.device)
    print(f"Model: '{args.size}', {model.num_params() / 1e6:.2f} million parameters")

    # AdamW is the standard "how to nudge the weights" algorithm.
    optimizer = torch.optim.AdamW(model.parameters(), lr=args.lr)

    def get_batch(split):
        """Grab random chunks of text. Input = chunk, target = same chunk shifted by one."""
        d = train_data if split == "train" else val_data
        bs, T = size["batch_size"], config.block_size
        ix = torch.randint(len(d) - T - 1, (bs,))
        x = torch.stack([d[i:i + T] for i in ix])
        y = torch.stack([d[i + 1:i + T + 1] for i in ix])
        return x.to(args.device), y.to(args.device)

    @torch.no_grad()
    def estimate_loss(iters=50):
        model.eval()  # turn off dropout while measuring
        out = {}
        for split in ("train", "val"):
            losses = torch.zeros(iters)
            for k in range(iters):
                _, loss = model(*get_batch(split))
                losses[k] = loss.item()
            out[split] = losses.mean().item()
        model.train()
        return out

    def save():
        os.makedirs(args.out, exist_ok=True)
        torch.save(
            {"model": model.state_dict(), "config": config.__dict__, "tokenizer": tok.to_json()},
            os.path.join(args.out, "model.pt"),
        )

    # ---- 3. The training loop ----------------------------------------------
    # Every step: show the model some text, measure how wrong its guesses
    # were (the loss), and nudge every weight a little to be less wrong.
    best_val = float("inf")
    start = time.time()
    try:
        for step in range(args.steps + 1):
            # Slowly lower the learning rate (cosine schedule): big steps early, careful steps late.
            lr = args.lr * 0.5 * (1 + torch.cos(torch.tensor(step / args.steps * 3.14159)).item())
            for g in optimizer.param_groups:
                g["lr"] = max(lr, args.lr * 0.1)

            if step % args.eval_every == 0 or step == args.steps:
                losses = estimate_loss()
                note = ""
                if losses["val"] < best_val:
                    best_val = losses["val"]
                    save()
                    note = "  (saved)"
                print(f"step {step:5d} | train loss {losses['train']:.3f} | val loss {losses['val']:.3f}"
                      f" | {time.time() - start:5.0f}s{note}", flush=True)

            if step == args.steps:
                break
            x, y = get_batch("train")
            _, loss = model(x, y)
            if args.log_every and step % args.log_every == 0 and step % args.eval_every:
                print(f"step {step:5d} | batch loss {loss.item():.3f} | {time.time() - start:5.0f}s", flush=True)
            optimizer.zero_grad(set_to_none=True)
            loss.backward()  # work out which direction to nudge each weight
            torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0)
            optimizer.step()  # actually nudge them
    except KeyboardInterrupt:
        print("\nStopped early. The best model so far is already saved.")

    print(f"\nDone. Model saved in {args.out}/model.pt. Try:  python chat.py")


if __name__ == "__main__":
    main()
