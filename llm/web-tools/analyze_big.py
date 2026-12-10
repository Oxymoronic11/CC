import sys, json, re, numpy as np, torch
sys.path.insert(0, ".")
from chat import load
CK, OUT, SRC = sys.argv[1], sys.argv[2], sys.argv[3]
torch.set_num_threads(int(sys.argv[4]) if len(sys.argv) > 4 else 1)
model, tok = load(CK, "cpu")
text = open(SRC).read()
chunks = [text[i:i + 2000] for i in range(0, len(text), 2000)]
vi = list(range(0, len(chunks), 10))  # the held-out (unseen) chunks
pick = [vi[int(k * len(vi) / 30)] for k in range(30)]  # 30 spread across all the books
val = "".join(chunks[i] for i in pick)
ids = tok.encode(val); N = len(ids); B = 128
NL = len(model.blocks); PER = model.blocks[0].mlp.net[0].out_features
acts = [None] * NL
store = [np.zeros((N, PER), np.float32) for _ in range(NL)]
hooks = []
for l, blk in enumerate(model.blocks):
    hooks.append(blk.mlp.net[1].register_forward_hook(lambda m, i, o, l=l: acts.__setitem__(l, o[0].detach().numpy())))
with torch.no_grad():
    s = 0
    while True:
        e = min(s + B, N)
        model(torch.tensor([ids[s:e]]))
        keep_from = 0 if s == 0 else B // 2
        for l in range(NL): store[l][s + keep_from:e] = acts[l][keep_from:e - s]
        if e == N: break
        s += B // 2
A = np.concatenate(store, axis=1)  # N x 2048
chars = val
# features
lines_spk = np.zeros(N, bool)
pos = 0
for line in val.split("\n"):
    if re.fullmatch(r"[A-Z][A-Za-z' ]*[A-Z]:", line) and line.upper() == line: lines_spk[pos:pos + len(line) + 1] = True
    pos += len(line) + 1
P = lambda t: val[t - 1] if t > 0 else "\n"
Nx = lambda t: val[t + 1] if t + 1 < N else "\n"
feats = {}
def F(name, fn): feats[name] = np.array([bool(fn(t)) for t in range(N)])
F("capital letters", lambda t: val[t].isupper())
F("lowercase letters", lambda t: val[t].islower())
F("vowels", lambda t: val[t] in "aeiouAEIOU")
F("consonants", lambda t: val[t].isalpha() and val[t] not in "aeiouAEIOU")
F("spaces", lambda t: val[t] == " ")
F("line breaks", lambda t: val[t] == "\n")
F("punctuation", lambda t: val[t] in ",.;:!?'-")
F("the first letter of a word", lambda t: val[t].isalpha() and not P(t).isalpha() and P(t) != "'")
F("the last letter of a word", lambda t: val[t].isalpha() and not Nx(t).isalpha() and Nx(t) != "'")
F("the middle of a word", lambda t: val[t].isalpha() and P(t).isalpha() and Nx(t).isalpha())
F("a speaker's name line", lambda t: lines_spk[t])
F("the first character of a line", lambda t: P(t) == "\n")
F("just after punctuation", lambda t: P(t) in ",.;:!?")
F("a line break coming next", lambda t: Nx(t) == "\n")
F("a space coming next", lambda t: Nx(t) == " ")
F("long words (5+ letters in)", lambda t: val[t].isalpha() and t >= 4 and all(val[t - k].isalpha() for k in range(1, 5)))
F("late in a long line (40+ characters)", lambda t: (t - val.rfind("\n", 0, t)) > 40)
F("a blank line (between speeches)", lambda t: val[t] == "\n" and P(t) == "\n")
for c in "etaoinshrdlu":
    F(f"the letter '{c}'", lambda t, c=c: val[t] == c)
F("just after 'th'", lambda t: t >= 2 and val[t-2:t] == "th")
inq = np.zeros(N, bool); q = False
for t in range(N):
    if val[t] == '"': q = not q
    if t % 2000 == 0: q = False  # each sample chunk starts fresh
    inq[t] = q
F("inside a quotation", lambda t: inq[t])
capw = np.zeros(N, bool); t = 0
while t < N:
    if val[t].isalpha() and (t == 0 or not val[t-1].isalpha()):
        e = t
        while e < N and val[e].isalpha(): e += 1
        k = t - 1
        while k >= 0 and val[k] in " \"'": k -= 1
        if val[t].isupper() and k >= 0 and val[k] not in ".!?\n:" and e - t > 1: capw[t:e] = True
        t = e
    else: t += 1
F("a capitalised word mid-sentence (often a name)", lambda t: capw[t])
names = list(feats)
X = np.stack([feats[n] for n in names], 1).astype(np.float32)
Xs = (X - X.mean(0)) / (X.std(0) + 1e-9)
As = (A - A.mean(0)) / (A.std(0) + 1e-9)
R = (As.T @ Xs) / N  # 2048 x F
out = {"features": names, "neurons": [], "sample_chars": N, "layers": NL, "per": PER}
for n in range(A.shape[1]):
    a = A[:, n]; r = R[n]
    order = np.argsort(-r)[:3]
    top = []
    used = []
    for t in np.argsort(-a):
        if any(abs(t - u) < 12 for u in used): continue
        used.append(t)
        lo, hi = max(0, t - 26), min(N, t + 5)
        mx = a[t] if a[t] > 0 else 1
        dig = "".join(str(int(max(0, min(9, round(9 * v / mx))))) for v in a[lo:hi])
        top.append([val[lo:hi], dig, int(t - lo)])
        if len(top) == 6: break
    out["neurons"].append({"m": [[int(i), round(float(r[i]), 2)] for i in order], "max": round(float(a.max()), 2),
                           "rate": round(float((a > 0.5 * a.max()).mean()), 4), "ex": top})
json.dump(out, open(OUT, "w"), separators=(",", ":"))
best = np.array([R[n].max() for n in range(A.shape[1])])
print("neurons with r>=0.5:", (best >= .5).sum(), " >=0.3:", (best >= .3).sum())
from collections import Counter
cnt = Counter(names[int(np.argmax(R[n]))] for n in range(A.shape[1]) if R[n].max() >= .3)
print(cnt.most_common())
for l in range(NL):
    print("layer", l + 1, (best[l*PER:(l+1)*PER] >= .3).sum())
