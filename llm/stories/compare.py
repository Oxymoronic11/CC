"""
compare.py - results of the research race: a table here, and a chart in out/race.html (or out/<tag>/race.html).

    python compare.py               # the first race
    python compare.py --tag final   # the final (results in out/final/)
"""
import argparse, csv, glob, html, json, os
from common import HERE

ap = argparse.ArgumentParser()
ap.add_argument("--tag", default="")
TAG = ap.parse_args().tag
FOLDER = os.path.join(HERE, "out", TAG) if TAG else os.path.join(HERE, "out")

runs = []
for res in sorted(glob.glob(os.path.join(FOLDER, "*", "result.json"))):
    d = os.path.dirname(res)
    r = json.load(open(res))
    r["run"] = r["run"].split("/")[-1]
    r["curve"] = [(float(x["minutes"]), float(x["valid_loss"])) for x in csv.DictReader(open(os.path.join(d, "log.csv")))]
    s = open(os.path.join(d, "samples.txt"), encoding="utf-8").read().strip().split("\n--- ")[-1] if os.path.exists(os.path.join(d, "samples.txt")) else ""
    r["sample"] = s.split("\n", 1)[1] if "\n" in s else s
    runs.append(r)
if not runs:
    raise SystemExit("No finished runs yet. Run python race.py first.")
runs.sort(key=lambda r: r["best_unseen_loss"])
base = next((r for r in runs if r["variant"] == "base36"), None)

print(f"{'place':5} {'contestant':10} {'unseen loss':>11} {'weights':>8} {'used/word':>9} {'read':>8} {'minutes':>7}")
for i, r in enumerate(runs, 1):
    print(f"{i:5} {r['run']:10} {r['best_unseen_loss']:11.3f} {r['weights_M']:7.1f}M {r['used_per_word_M']:8.1f}M {r['pieces_read_M']:7.0f}M {r['minutes']:7.0f}")
if base:
    print("\nCompared with base36 (lower loss = better; 0.05 or more is a real difference):")
    for r in runs:
        if r is not base:
            d = r["best_unseen_loss"] - base["best_unseen_loss"]
            print(f"  {r['run']:10} {d:+.3f} loss with {r['weights_M'] / base['weights_M']:.0%} of the weights")

# chart
W, H, L, R, T, B = 760, 380, 56, 140, 20, 44
xs = [m for r in runs for m, _ in r["curve"]]; ys = [v for r in runs for _, v in r["curve"] if _ > 5]
x1 = max(xs) or 1; y0, y1 = (min(ys) - 0.05, min(max(ys), min(ys) + 1.5)) if ys else (0, 9)
X = lambda m: L + m / x1 * (W - L - R); Y = lambda v: T + (y1 - min(max(v, y0), y1)) / (y1 - y0) * (H - T - B)
cols = ["#17706b", "#b0182f", "#c27c0e", "#4b5bbf", "#7a3fa0", "#555"]
svg = [f'<svg viewBox="0 0 {W} {H}" width="100%" style="max-width:{W}px;font:12px sans-serif">']
for k in range(6):
    v = y0 + (y1 - y0) * k / 5
    svg.append(f'<line x1="{L}" x2="{W - R}" y1="{Y(v):.1f}" y2="{Y(v):.1f}" stroke="#ddd"/><text x="{L - 6}" y="{Y(v) + 4:.1f}" text-anchor="end" fill="#666">{v:.2f}</text>')
for k in range(5):
    m = x1 * k / 4
    svg.append(f'<text x="{X(m):.1f}" y="{H - B + 18}" text-anchor="middle" fill="#666">{m:.0f}</text>')
svg.append(f'<text x="{(L + W - R) / 2}" y="{H - 6}" text-anchor="middle" fill="#666">minutes of training</text>')
svg.append(f'<text transform="translate(14,{(T + H - B) / 2}) rotate(-90)" text-anchor="middle" fill="#666">unseen loss (lower is better)</text>')
for i, r in enumerate(runs):
    c = cols[i % len(cols)]; pts = [(X(m), Y(v)) for m, v in r["curve"] if m > 0]
    if pts:
        svg.append(f'<polyline fill="none" stroke="{c}" stroke-width="2.5" points="{" ".join(f"{a:.1f},{b:.1f}" for a, b in pts)}"/>')
        svg.append(f'<text x="{pts[-1][0] + 6:.1f}" y="{pts[-1][1] + 4:.1f}" fill="{c}" font-weight="bold">{html.escape(r["run"])} {r["best_unseen_loss"]:.3f}</text>')
svg.append("</svg>")
rows = "".join(f"<tr><td>{i}</td><td><b>{html.escape(r['run'])}</b><br><small>{html.escape(r['about'])}</small></td><td>{r['best_unseen_loss']:.3f}</td>"
               f"<td>{r['weights_M']:.1f}M</td><td>{r['used_per_word_M']:.1f}M</td><td>{r['pieces_read_M']:.0f}M</td>"
               f"<td><small>{html.escape(r['sample'][:400])}</small></td></tr>" for i, r in enumerate(runs, 1))
page = f"""<!doctype html><meta charset="utf-8"><title>Do more with less: race results</title>
<body style="font:15px/1.5 sans-serif;max-width:1000px;margin:24px auto;padding:0 16px">
<h1>Do more with less: race results</h1><p>Every contestant trained for the same time on the same stories. Lower unseen loss = better.</p>
{''.join(svg)}<table border="1" cellpadding="6" style="border-collapse:collapse;margin-top:16px">
<tr><th>#</th><th>Contestant</th><th>Unseen loss</th><th>Weights</th><th>Used per word</th><th>Pieces read</th><th>Its last story</th></tr>{rows}</table></body>"""
open(os.path.join(FOLDER, "race.html"), "w", encoding="utf-8").write(page)
print(f"\nChart saved: stories\\out\\{TAG + chr(92) if TAG else ''}race.html (double-click it to open in your browser)")
