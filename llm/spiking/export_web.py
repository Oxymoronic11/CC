"""
export_web.py - turn the two trained brains into files the website can load.

    python export_web.py out/ ../../site/spiking/     # writes spiking.json, normal.json, compare.json

Weights are stored as 16-bit numbers (half the size of normal 32-bit ones).
compare.json holds the training history and scores shown in the comparison table.
"""

import base64
import json
import os
import sys

import numpy as np
import torch


def export(ck, path):
    cfg = dict(ck["config"], spiking=ck.get("kind") == "spiking")
    out = {"info": {"steps": ck["step"], "val": ck["val"]}, "config": cfg,
           "chars": json.loads(ck["tokenizer"]), "tensors": {}}
    for k, v in ck["model"].items():
        if k.endswith(".mask"):
            continue
        a = v.float().numpy().astype(np.float16)
        out["tensors"][k] = {"shape": list(a.shape), "b64": base64.b64encode(a.tobytes()).decode()}
    json.dump(out, open(path, "w"))


def main():
    src, dst = sys.argv[1], sys.argv[2]
    os.makedirs(dst, exist_ok=True)
    runs = {}
    for kind in ("spiking", "normal"):
        ck = torch.load(os.path.join(src, f"{kind}.pt"), map_location="cpu")
        export(ck, os.path.join(dst, f"{kind}.json"))
        hist = json.load(open(os.path.join(src, f"{kind}-history.json")))
        best = min(hist, key=lambda h: h["val"])
        runs[kind] = {"val": best["val"], "step": best["step"], "seconds": hist[-1]["seconds"],
                      "spike_rate": best["spike_rate"],
                      "history": [{"step": h["step"], "val": round(h["val"], 4)} for h in hist]}
    gap = runs["spiking"]["val"] - runs["normal"]["val"]
    json.dump({"runs": runs, "gap": gap}, open(os.path.join(dst, "compare.json"), "w"))
    print(f"normal {runs['normal']['val']:.3f}  spiking {runs['spiking']['val']:.3f}  "
          f"spike rate {100 * runs['spiking']['spike_rate']:.1f}%")


if __name__ == "__main__":
    main()
