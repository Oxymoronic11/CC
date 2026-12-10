"""
check_gpu.py - make sure your graphics card works, and see how fast it trains.

    python check_gpu.py

It runs 20 practice steps of the real 36M model on your graphics card and on your CPU,
then tells you which is faster and roughly how much it can learn in a night.
"""
import time
import numpy as np
import torch
from common import GPT, GPTConfig, SIZES, pick_device


def bench(device, steps=20, batch=32):
    torch.manual_seed(0)
    cfg = GPTConfig(vocab_size=4096, **SIZES["36m"])
    m = GPT(cfg).to(device)
    opt = torch.optim.AdamW(m.parameters(), lr=1e-4, foreach=False)
    x = torch.randint(0, 4096, (batch, cfg.block_size)).to(device)
    times, losses = [], []
    for i in range(steps + 3):
        t = time.time()
        _, loss = m(x, x)
        opt.zero_grad(); loss.backward()
        torch.nn.utils.clip_grad_norm_(m.parameters(), 1.0, foreach=False); opt.step()
        losses.append(loss.item())  # .item() waits for the card to finish
        if i >= 3:
            times.append(time.time() - t)
    return float(np.median(times)), losses


gpu, name = pick_device("auto")
print("Found:", name)
results = {}
if gpu.type != "cpu":
    print("Testing the graphics card (the first steps are slow while it warms up) ...")
    try:
        results["gpu"] = bench(gpu)
        print(f"  {results['gpu'][0]:.2f} s per step. Loss went {results['gpu'][1][0]:.2f} -> {results['gpu'][1][-1]:.2f} (should go down)")
    except Exception as e:
        print("  The graphics card failed:", repr(e)[:300])
print("Testing the CPU for comparison ...")
results["cpu"] = bench(torch.device("cpu"), steps=5)
print(f"  {results['cpu'][0]:.2f} s per step")

best = min(results, key=lambda k: results[k][0])
sec = results[best][0]
per_night = 6 * 3600 * 0.93 / sec
print()
print(f"Fastest: {'graphics card' if best == 'gpu' else 'CPU'}, {sec:.2f} s per step.")
print(f"In 6 hours that's about {per_night:,.0f} steps, reading about {per_night * 32 * 256 / 1e6:,.0f} million word pieces.")
if per_night < 3000:
    print("That's on the slow side; the stories will be rough. Consider --hours 12, or ask Claude about the faster Linux route.")
elif per_night < 8000:
    print("Good enough for simple stories that mostly make sense.")
else:
    print("Great - plenty for stories that make sense.")
if best == "cpu" and "gpu" in results:
    print("Note: the CPU won, so add --device cpu when you train.")
print("\nNext: python train.py")
