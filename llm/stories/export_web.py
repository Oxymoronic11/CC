"""
export_web.py - pack your stories brain for the 3D brain web page (brain3d/ in the repo).

    python export_web.py              # uses out/model.pt, writes out/web/
    python export_web.py out/base36   # a race contestant's folder (plain brains only)

It runs on the CPU only, so it is fine while the graphics card is busy with something else.
Takes about 2-5 minutes. It writes three files into out/web/:

    brain.bin    every weight, squeezed to 1 byte each (int8) so the page downloads ~37 MB, not 147 MB
    brain.json   the brain's shape, where each weight table sits inside brain.bin, and the word pieces
    atlas.json   a "map" of the brain made by watching it read 32,000 word pieces of unseen stories:
                 which stories make each thinking neuron fire hardest, where to put each neuron in 3D
                 so neurons that fire together sit together, which neighbourhoods they form,
                 what each attention head usually looks at, and the strongest wires between floors.
"""
import json, os, sys, time
import numpy as np
import torch

torch.set_num_threads(max(1, (os.cpu_count() or 2) - 1))
from common import HERE, GPTConfig, build_model

folder = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "out")
if not os.path.isabs(folder):
    folder = os.path.join(HERE, folder) if not os.path.exists(folder) else os.path.abspath(folder)
OUT = os.path.join(folder, "web")
os.makedirs(OUT, exist_ok=True)
t0 = time.time()

ck = torch.load(os.path.join(folder, "model.pt"), map_location="cpu")
if ck.get("spec"):
    raise SystemExit("This brain uses a race recipe (" + str(ck.get("variant")) + "). The 3D page only knows the plain brain for now.")
cfg = GPTConfig(**ck["config"])
model = build_model(None, cfg=cfg)
model.load_state_dict(ck["model"])
model.eval()
C, L, NH, NN = cfg.n_embd, cfg.n_layer, cfg.n_head, 4 * cfg.n_embd
print(f"Loaded the brain: {model.num_params() / 1e6:.1f}M weights, {L} floors, {NN:,} thinking neurons per floor.")

# ---------------------------------------------------------------- 1) weights -> brain.bin
index, blob, off = {}, open(os.path.join(OUT, "brain.bin"), "wb"), 0
for k, v in ck["model"].items():
    if k.endswith(".mask"):
        continue
    a = v.float().numpy()
    if a.ndim == 2 and a.size > 4096:
        # int8: each row keeps its own "zoom" number (scale), so small rows don't lose detail
        sc = (np.abs(a).max(1) / 127 + 1e-12).astype(np.float32)
        q = np.clip(np.round(a / sc[:, None]), -127, 127).astype(np.int8)
        index[k] = {"shape": list(a.shape), "q": off}
        blob.write(q.tobytes()); off += q.nbytes
        pad = (-off) % 4; blob.write(b"\0" * pad); off += pad
        index[k]["s"] = off
        blob.write(sc.tobytes()); off += sc.nbytes
    else:
        f = a.astype(np.float32).ravel()
        index[k] = {"shape": list(a.shape), "f": off}
        blob.write(f.tobytes()); off += f.nbytes
blob.close()
print(f"brain.bin: {off / 1e6:.1f} MB")

tj = json.load(open(os.path.join(HERE, "data", "tokenizer.json"), encoding="utf-8"))
bpe = {"vocab": tj["model"]["vocab"], "merges": [m if isinstance(m, str) else " ".join(m) for m in tj["model"]["merges"]]}
info = dict(ck.get("info", {}))
json.dump({"config": ck["config"], "info": info, "params": model.num_params(), "tensors": index, "bpe": bpe},
          open(os.path.join(OUT, "brain.json"), "w", encoding="utf-8"))

# ---------------------------------------------------------------- 2) watch it read unseen stories
valid = np.memmap(os.path.join(HERE, "data", "valid.bin"), dtype=np.uint16, mode="r")
W_, NW, B = cfg.block_size, 128, 8
start = 1000
stream = np.array(valid[start:start + W_ * NW], dtype=np.int64)
TOPK, SUB = 6, 16
top_v = [torch.full((TOPK, NN), -1e9) for _ in range(L)]
top_i = [torch.zeros((TOPK, NN), dtype=torch.long) for _ in range(L)]
sub = [[] for _ in range(L)]
fire = [torch.zeros(NN) for _ in range(L)]
V_ = cfg.vocab_size
toksum = [torch.zeros(V_, NN) for _ in range(L)]  # total firing of every neuron on every word piece
tokcnt = torch.bincount(torch.from_numpy(stream), minlength=V_).float()
head = {k: torch.zeros(L, NH) for k in ("prev", "self", "first", "dist")}
acts, qkvs = [None] * L, [None] * L
hooks = []
for l, blk in enumerate(model.blocks):
    hooks.append(blk.mlp.net[1].register_forward_hook(lambda m, i, o, l=l: acts.__setitem__(l, o)))
    hooks.append(blk.attn.qkv.register_forward_hook(lambda m, i, o, l=l: qkvs.__setitem__(l, o)))

print("Watching it read 32,000 word pieces of stories it never trained on ...")
with torch.no_grad():
    for b0 in range(0, NW, B):
        x = torch.from_numpy(stream[b0 * W_:(b0 + B) * W_].reshape(B, W_))
        model(x)
        base = torch.arange(B * W_).view(B, W_) + b0 * W_
        for l in range(L):
            a = acts[l].reshape(B * W_, NN)
            fire[l] += (a > 0.1).float().sum(0)
            toksum[l].index_add_(0, x.reshape(-1), a)
            v = torch.cat([top_v[l], a]); i = torch.cat([top_i[l], base.reshape(-1, 1).expand(-1, NN)])
            tv, ti = v.topk(TOPK, dim=0)
            top_v[l], top_i[l] = tv, i.gather(0, ti)
            sub[l].append(a[::SUB].clone())
            # what each attention head looks at
            q, k, _ = qkvs[l].split(C, 2)
            hs = C // NH
            q = q.view(B, W_, NH, hs).transpose(1, 2); k = k.view(B, W_, NH, hs).transpose(1, 2)
            att = (q @ k.transpose(-2, -1)) / hs ** 0.5
            mask = torch.tril(torch.ones(W_, W_, dtype=torch.bool))
            att = att.masked_fill(~mask, float("-inf")).softmax(-1)  # B, H, T, T
            t = torch.arange(W_)
            head["self"][l] += att[:, :, t, t].mean((0, 2))
            head["prev"][l] += att[:, :, t[1:], t[1:] - 1].mean((0, 2))
            head["first"][l] += att[:, :, 8:, 0].mean((0, 2))
            dist = (t.view(-1, 1) - t.view(1, -1)).clamp(min=0).float()
            head["dist"][l] += (att * dist).sum(-1).mean((0, 2))
        print(f"  {min(b0 + B, NW) * W_:,} of {NW * W_:,} pieces", end="\r", flush=True)
for h in hooks:
    h.remove()
nb = NW // B
print()

# ---------------------------------------------------------------- 3) a map of each floor
G = int(np.ceil(np.sqrt(NN)))  # grid side: 48 x 48 for 2,304 neurons


def grid_layout(p):
    """Snap 2-D points onto a G x G grid so similar neurons stay neighbours and none overlap."""
    order = np.argsort(p[:, 0], kind="stable")
    cell = np.zeros(len(p), dtype=np.int32)
    for c in range(G):
        col = order[c * G:(c + 1) * G]
        col = col[np.argsort(p[col, 1], kind="stable")]
        for r, n in enumerate(col):
            cell[n] = r * G + c
    return cell


def hilbert_cells(side):
    """Cells of a side x side grid in the order of a Hilbert curve: a path that stays compact,
    so any run of consecutive cells forms a blob instead of a thin stripe."""
    n = 1
    while n < side:
        n *= 2
    out = []
    for d in range(n * n):
        x = y = 0; t = d; s = 1
        while s < n:
            rx = 1 & (t // 2); ry = 1 & (t ^ rx)
            if ry == 0:
                if rx == 1:
                    x, y = s - 1 - x, s - 1 - y
                x, y = y, x
            x += s * rx; y += s * ry; t //= 4; s *= 2
        if x < side and y < side:
            out.append(y * side + x)
    return out


def blob_layout(emb, lab):
    """Give every neighbourhood its own patch: walk the Hilbert curve, one neighbourhood after another
    (ordered so similar neighbourhoods are next to each other), similar neurons side by side."""
    k = lab.max() + 1
    cen = np.stack([emb[lab == j].mean(0) for j in range(k)])
    order, left = [0], set(range(1, k))
    while left:
        nxt = min(left, key=lambda j: ((cen[j] - cen[order[-1]]) ** 2).sum()); order.append(nxt); left.remove(nxt)
    path, cell, i = hilbert_cells(G), np.zeros(len(emb), dtype=np.int32), 0
    for j in order:
        mem = np.where(lab == j)[0]
        mem = mem[np.argsort(emb[mem, 0] - emb[mem, 1])]
        for n in mem:
            cell[n] = path[i]; i += 1
    return cell


def kmeans(X, k, iters=30, seed=0):
    rng = np.random.default_rng(seed)
    cen = X[rng.choice(len(X), k, replace=False)]
    for _ in range(iters):
        lab = ((X[:, None, :] - cen[None]) ** 2).sum(-1).argmin(1)
        for j in range(k):
            if (lab == j).any():
                cen[j] = X[lab == j].mean(0)
    return lab


pieces = {i: p for p, i in bpe["vocab"].items()}


def show(i):
    return pieces.get(int(i), "?").replace("Ġ", " ").replace("Ċ", "\\n")


layers = []
K_CL = 12
for l in range(L):
    A = torch.cat(sub[l]).numpy()  # tokens x neurons
    Z = (A - A.mean(0)) / (A.std(0) + 1e-6)
    U, S, Vt = np.linalg.svd(Z.T @ Z / len(Z), hermitian=True)  # neurons x neurons, 2304^2: fine
    emb = (U[:, :10] * np.sqrt(np.maximum(S[:10], 0))).astype(np.float32)
    lab = kmeans(emb, K_CL, seed=l)                      # neighbourhoods: neurons that fire together
    cell = blob_layout(emb, lab)                         # each neighbourhood becomes one patch of the floor
    gx, gy = cell % G, cell // G
    # which word pieces each neuron (and each neighbourhood) likes most, compared with the other neurons
    mean = (toksum[l] / tokcnt.clamp(min=1)[:, None]).numpy()          # word piece x neuron
    ok = tokcnt.numpy() >= 6
    z = (mean - mean.mean(1, keepdims=True)) / (mean.std(1, keepdims=True) + 1e-6)
    z[~ok] = -1e9
    likes = np.argsort(-z, axis=0)[:6].T                                # neuron -> 6 favourite pieces
    clusters = []
    for j in range(K_CL):
        mem = np.where(lab == j)[0]
        zc = z[:, mem].mean(1)
        best = np.argsort(-zc)[:8]
        clusters.append({"size": int(len(mem)), "words": [int(t) for t in best],
                         "cx": float(gx[mem].mean()), "cy": float(gy[mem].mean())})
    layers.append({
        "cell": cell.tolist(), "cluster": lab.astype(int).tolist(), "clusters": clusters,
        "likes": likes.astype(int).tolist(),
        "max": [round(float(v), 3) for v in top_v[l][0]],
        "rate": [round(float(v), 4) for v in (fire[l] / len(stream))],
        "top": [[int(v) for v in top_i[l][:, n]] for n in range(NN)],
        "topv": [[round(float(v), 2) for v in top_v[l][:, n]] for n in range(NN)],
        "heads": [{k: round(float(head[k][l, h] / nb), 4) for k in head} for h in range(NH)],
    })
    print(f"  floor {l + 1}: mapped. One neighbourhood fires most for: "
          + ", ".join(repr(show(t)) for t in clusters[0]["words"][:4]))

# ---------------------------------------------------------------- 4) strongest wires between floors
wires = []
with torch.no_grad():
    for l in range(L - 1):
        Wout = model.blocks[l].mlp.net[2].weight            # C x NN
        nxt = model.blocks[l + 1]
        Win = nxt.mlp.net[0].weight * nxt.ln2.weight        # NN x C
        M = (Win @ Wout) * top_v[l][0].clamp(min=0)          # effect of neuron j (floor l) on neuron i (floor l+1)
        v, idx = M.abs().flatten().topk(250)
        wires.append([[int(j % NN), int(j // NN), round(float(M.flatten()[j]), 3)] for j in idx])  # [from, to, strength]

json.dump({"grid": G, "stream": stream.tolist(), "layers": layers, "wires": wires},
          open(os.path.join(OUT, "atlas.json"), "w", encoding="utf-8"), separators=(",", ":"))
print(f"Done in {time.time() - t0:.0f} s. Files are in {OUT}:")
for f in ("brain.bin", "brain.json", "atlas.json"):
    print(f"   {f:11s} {os.path.getsize(os.path.join(OUT, f)) / 1e6:6.1f} MB")
