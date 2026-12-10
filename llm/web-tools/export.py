import sys, json, base64, torch, numpy as np
ck = torch.load(sys.argv[1], map_location="cpu")
out = {"info": {"steps": int(sys.argv[3]), "val": float(sys.argv[4])} if len(sys.argv) > 4 else {}, "config": ck["config"], "chars": json.loads(ck["tokenizer"]), "tensors": {}}
for k, v in ck["model"].items():
    if k.endswith(".mask"): continue
    a = v.float().numpy().astype(np.float16)
    out["tensors"][k] = {"shape": list(a.shape), "b64": base64.b64encode(a.tobytes()).decode()}
json.dump(out, open(sys.argv[2], "w"))
