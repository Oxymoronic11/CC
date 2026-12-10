"""Train the same GPT on word-piece (BPE) tokens instead of single letters."""
import argparse, json, math, os, sys, time, numpy as np, torch
sys.path.insert(0, ".")
from model import GPT, GPTConfig
p = argparse.ArgumentParser()
p.add_argument("--steps", type=int, default=6000); p.add_argument("--lr", type=float, default=6e-4)
p.add_argument("--eval-every", type=int, default=500); p.add_argument("--log-every", type=int, default=50)
p.add_argument("--out", default="out-tokens")
args = p.parse_args()
torch.manual_seed(1337)
ids = torch.from_numpy(np.load("data/ids.npy").astype(np.int64))
tj = json.load(open("data/tokenizer.json"))
V = len(tj["model"]["vocab"])
# same held-back scheme as the letter model: every 10th chunk (of ~580 tokens = ~2,000 letters)
chunks = ids.split(580)
train = torch.cat([c for i, c in enumerate(chunks) if i % 10 != 9]); val = torch.cat([c for i, c in enumerate(chunks) if i % 10 == 9])
cfg = GPTConfig(vocab_size=V, block_size=128, n_layer=8, n_head=8, n_embd=320)
model = GPT(cfg); opt = torch.optim.AdamW(model.parameters(), lr=args.lr)
print(f"Tokens: {len(ids):,} ({V} in vocabulary). Model: {model.num_params()/1e6:.2f}M parameters", flush=True)
def batch(d):
    ix = torch.randint(len(d) - 129, (32,))
    return torch.stack([d[i:i+128] for i in ix]), torch.stack([d[i+1:i+129] for i in ix])
@torch.no_grad()
def evaluate(n=50):
    model.eval(); out = {}
    for name, d in (("train", train), ("val", val)):
        out[name] = sum(model(*batch(d))[1].item() for _ in range(n)) / n
    model.train(); return out
best = 1e9; start = time.time()
for step in range(args.steps + 1):
    lr = max(args.lr * 0.5 * (1 + math.cos(math.pi * step / args.steps)), args.lr * 0.1)
    for g in opt.param_groups: g["lr"] = lr
    if step % args.eval_every == 0 or step == args.steps:
        L = evaluate(); note = ""
        if L["val"] < best:
            best = L["val"]; os.makedirs(args.out, exist_ok=True)
            torch.save({"model": model.state_dict(), "config": cfg.__dict__, "tokenizer": "bpe"}, f"{args.out}/model.pt"); note = "  (saved)"
        print(f"step {step:5d} | train loss {L['train']:.3f} | val loss {L['val']:.3f} | {time.time()-start:5.0f}s{note}", flush=True)
    if step == args.steps: break
    x, y = batch(train); _, loss = model(x, y)
    if step % args.log_every == 0 and step % args.eval_every:
        print(f"step {step:5d} | batch loss {loss.item():.3f} | {time.time()-start:5.0f}s", flush=True)
    opt.zero_grad(set_to_none=True); loss.backward(); torch.nn.utils.clip_grad_norm_(model.parameters(), 1.0); opt.step()
print("Done.", flush=True)
