"""
train.py - train the ~36M "stories" brain on your own computer.

    python train.py                 # train for about 6 hours, then stop
    python train.py --hours 3       # shorter run
    python train.py --resume        # carry on after a restart or Ctrl+C
    python train.py --variant sticky --run sticky --hours 1.2   # one contestant of the research race

Every few minutes it checks itself on stories it never trained on, saves the best
version to stories/out/model.pt, and writes a sample story to stories/out/samples.txt.
"""
import argparse, csv, io, math, os, shutil, time
import numpy as np
import torch
from common import SimpleAdamW, SIZES, VARIANTS, HERE, pick_device, load_bins, get_batch, vocab_size, write, build_model

ap = argparse.ArgumentParser()
ap.add_argument("--hours", type=float, default=6.0, help="how long to train (the learning rate schedule fits this)")
ap.add_argument("--size", default="36m", choices=SIZES)
ap.add_argument("--variant", choices=VARIANTS, help="a contestant from the research race (overrides --size)")
ap.add_argument("--run", default="", help="name for this run: results go to out/<run>/")
ap.add_argument("--batch", type=int, default=32, help="stories snippets per step (lower it if you run out of memory)")
ap.add_argument("--lr", type=float, default=6e-4)
ap.add_argument("--eval-minutes", type=float, default=10, help="how often to check progress and save")
ap.add_argument("--device", default="auto", choices=["auto", "cuda", "dml", "cpu"])
ap.add_argument("--resume", action="store_true")
ap.add_argument("--max-steps", type=int, default=0, help="for testing: stop after this many steps")
args = ap.parse_args()

OUT = os.path.join(HERE, "out", args.run) if args.run else os.path.join(HERE, "out")
os.makedirs(OUT, exist_ok=True)
CK = os.path.join(OUT, "checkpoint.pt")
device, dev_name = pick_device(args.device)
print("Training on", dev_name, flush=True)

train, valid = load_bins()
model = build_model(vocab_size(), size=args.size, variant=args.variant)
cfg = model.config
spec = getattr(model, "spec", {})
if args.variant:
    print(f"Contestant '{args.variant}': {VARIANTS[args.variant]['about']}", flush=True)
step, total, best, spent = 0, None, 1e9, 0.0
train_sec = 0.0  # time spent on training steps only (the race clock)
ck = torch.load(CK, map_location="cpu", weights_only=False) if args.resume and os.path.exists(CK) else None
if ck:
    model.load_state_dict(ck["model"])
# Move the model to the graphics card BEFORE making the optimizer. Some add-ons (DirectML) make
# brand-new weight objects when moving, so an optimizer made earlier would keep nudging the old
# copies on the CPU and the real model would never learn.
model.to(device)
if hasattr(model, "retie"):
    model.retie()
# SimpleAdamW keeps the optimizer to simple maths every graphics-card add-on can do on the card.
opt = SimpleAdamW(model.parameters(), lr=args.lr, weight_decay=0.1, betas=(0.9, 0.95))
if ck:
    opt.load_state_dict(ck["opt"])  # moves its memory onto the same device as the weights
    step, total, best, spent = ck["step"], ck["total"], ck["best"], ck["spent"]
    # Older progress files have no race clock: estimate it from the wall-clock time (~7% went to checks).
    train_sec = ck.get("train_sec", spent * 0.93)
    print(f"Resuming at step {step:,} ({train_sec / 60:,.0f} of {args.hours * 60:,.0f} training minutes done)", flush=True)

active = model.active_params() if hasattr(model, "active_params") else model.num_params()
print(f"Model: {model.num_params() / 1e6:.1f}M weights ({active / 1e6:.1f}M used per word) | stories: {len(train) / 1e6:,.0f}M word pieces "
      f"| memory: {cfg.block_size} pieces", flush=True)

from tokenizers import Tokenizer
tok = Tokenizer.from_file(os.path.join(HERE, "data", "tokenizer.json"))
log_path = os.path.join(OUT, "log.csv")
new_log = not (args.resume and os.path.exists(log_path))
logf = open(log_path, "w" if new_log else "a", newline="")
log = csv.writer(logf)
if new_log:
    log.writerow(["step", "minutes", "train_loss", "valid_loss", "lr", "pieces_read_M"])


@torch.no_grad()
def evaluate(n=40):
    model.eval()
    res = {}
    for name, d in (("train", train), ("valid", valid)):
        res[name] = sum(model(*get_batch(d, args.batch, cfg.block_size, device))[1].item() for _ in range(n)) / n
    model.train()
    return res


def save_checkpoint():
    """Save progress so a crash can resume. If saving fails (usually a full disk, or a cloud-sync
    or antivirus program holding the file), warn and keep training instead of throwing the run away."""
    try:
        # Build the whole file in memory first, then write it to disk in one go (with a few retries).
        # A long, piece-by-piece write is easy for cloud-sync or antivirus programs to interrupt.
        buf = io.BytesIO()
        torch.save({"model": {k: v.cpu() for k, v in model.state_dict().items()},
                    "opt": opt.state_dict(), "step": step, "total": total, "best": best,
                    "spent": spent + (time.time() - t0), "train_sec": train_sec}, buf)
        for attempt in range(3):
            try:
                with open(CK + ".tmp", "wb") as f:
                    f.write(buf.getbuffer())
                os.replace(CK + ".tmp", CK)
                break
            except OSError:
                if attempt == 2:
                    raise
                time.sleep(5)
    except (RuntimeError, OSError) as e:
        free = shutil.disk_usage(OUT).free / 1e9
        print(f"  ! Could not save the progress file ({str(e).splitlines()[0][:80]}). "
              f"Free disk space: {free:.1f} GB. Training goes on; the next save will try again.", flush=True)
        try:
            os.remove(CK + ".tmp")
        except OSError:
            pass


model.train()
t0 = time.time()
last_eval = time.time() if step else 0
budget = args.hours * 3600
first_step = step
if not step:
    print(f"Training for {args.hours * 60:,.0f} minutes by the clock (progress checks don't count), "
          f"so fast and slow brains get exactly the same time.", flush=True)
while True:
    # The race clock: the learning rate follows how much of the training TIME is used up, not a
    # step count. A brain that slows down halfway still stops on time and still gets its calm-down.
    progress = min(1.0, train_sec / budget)
    lr = args.lr * min(1.0, (step + 1) / 200)  # gentle warm-up for the first 200 steps
    lr = max(lr * 0.5 * (1 + math.cos(math.pi * progress)), args.lr * 0.1) if step >= 200 else lr
    for g in opt.param_groups:
        g["lr"] = lr

    done = progress >= 1.0 or (args.max_steps and step >= args.max_steps)
    if done or time.time() - last_eval > args.eval_minutes * 60:
        L = evaluate()
        mins = (spent + time.time() - t0) / 60
        note = ""
        if L["valid"] < best:
            best = L["valid"]
            torch.save({"model": {k: v.cpu() for k, v in model.state_dict().items()}, "config": cfg.__dict__,
                        "spec": spec, "variant": args.variant, "tokenizer": "bpe", "info": {"steps": step, "val": round(best, 4)}},
                       os.path.join(OUT, "model.pt"))
            note = " (saved best)"
        save_checkpoint()
        log.writerow([step, round(mins, 1), round(L["train"], 4), round(L["valid"], 4), lr,
                      round(step * args.batch * cfg.block_size / 1e6, 1)]); logf.flush()
        left = f" | {max(0.0, budget - train_sec) / 60:,.0f} training min left" if step else ""
        print(f"step {step:6,} | train {L['train']:.3f} | unseen {L['valid']:.3f} | {mins:6.1f} min{left}{note}"
              + (model.wake_stats() if hasattr(model, "wake_stats") else ""), flush=True)
        sample = write(model, tok, "Once upon a time", device, n=120)
        with open(os.path.join(OUT, "samples.txt"), "a", encoding="utf-8") as f:
            f.write(f"--- step {step:,} (unseen loss {L['valid']:.3f}) ---\n{sample}\n\n")
        print("   sample:", sample[:160].replace("\n", " "), flush=True)
        last_eval = time.time()
        if done:
            break

    ts = time.time()
    x, y = get_batch(train, args.batch, cfg.block_size, device)
    _, loss = model(x, y)
    aux = model.aux_loss() if hasattr(model, "aux_loss") else None
    opt.zero_grad(set_to_none=True)
    (loss + 0.01 * aux if aux is not None else loss).backward()
    torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0, foreach=False)
    opt.step()
    loss.item()  # wait for the card to finish, so the clock measures real work
    train_sec += time.time() - ts
    step += 1
    if step == first_step + 300:
        start_loss = math.log(cfg.vocab_size)
        if loss.item() > start_loss - 1.0:
            raise SystemExit(f"Stopped: after 300 steps the loss is still {loss.item():.2f} (it started near {start_loss:.2f}), "
                             f"so the model isn't learning on {dev_name}. Paste this to Claude, or try --device cpu.")
        print(f"Check passed: it's learning (loss {start_loss:.2f} -> {loss.item():.2f}).", flush=True)
    if step % 100 == 0:
        print(f"step {step:6,} | loss {loss.item():.3f} | lr {lr:.2e}", flush=True)

import json
json.dump({"run": args.run or "main", "variant": args.variant, "about": VARIANTS[args.variant]["about"] if args.variant else "",
           "best_unseen_loss": round(best, 4), "steps": step, "minutes": round((spent + time.time() - t0) / 60, 1), "train_minutes": round(train_sec / 60, 1),
           "pieces_read_M": round(step * args.batch * cfg.block_size / 1e6, 1),
           "weights_M": round(model.num_params() / 1e6, 2), "used_per_word_M": round(active / 1e6, 2), "device": dev_name},
          open(os.path.join(OUT, "result.json"), "w"), indent=1)
# The run is done, so its progress file (weights + optimizer memory, ~0.4 GB) is no longer needed.
# model.pt (the best brain) stays. This keeps a whole race from filling up the disk.
for leftover in (CK, CK + ".tmp"):
    if os.path.exists(leftover):
        os.remove(leftover)
print(f"Finished. Best unseen loss {best:.3f}. Try it: python chat.py" + (f" {args.run}" if args.run else ""), flush=True)
