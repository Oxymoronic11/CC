# Export a checkpoint with big matrices as int8 (one scale per row) to halve the download.
import sys, json, base64, torch, numpy as np
ck = torch.load(sys.argv[1], map_location="cpu")
out = {"info": {"steps": int(sys.argv[3]), "val": float(sys.argv[4])} if len(sys.argv) > 4 else {}, "config": ck["config"], "tensors": {}}
tk = ck["tokenizer"]; out["chars"] = json.loads(tk) if isinstance(tk, str) and tk.startswith("[") else None
if len(sys.argv) > 5: out["bpe"] = json.load(open(sys.argv[5]))
for k, v in ck["model"].items():
    if k.endswith(".mask"): continue
    a = v.float().numpy()
    if a.ndim == 2 and a.size > 4096:
        sc = np.abs(a).max(1, keepdims=True) / 127 + 1e-12
        q = np.clip(np.round(a / sc), -127, 127).astype(np.int8)
        out["tensors"][k] = {"shape": list(a.shape), "q8": base64.b64encode(q.tobytes()).decode(), "scale": base64.b64encode(sc.astype(np.float16).ravel().tobytes()).decode()}
    else:
        out["tensors"][k] = {"shape": list(a.shape), "b64": base64.b64encode(a.astype(np.float16).tobytes()).decode()}
json.dump(out, open(sys.argv[2], "w"))
