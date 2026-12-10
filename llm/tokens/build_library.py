import re, unicodedata, glob, os
def body(t):
    s = t.find("*** START OF"); s = t.find("\n", s) + 1
    e = t.find("*** END OF"); return t[s:e if e > 0 else None]
def norm(t):
    t = t.replace("\r", "")
    t = re.sub(r"\[Illustration[^\]]*\]", "", t)
    t = re.sub(r"_([^_\n]+)_", r"\1", t)
    for a, b in [("’","'"),("‘","'"),("“",'"'),("”",'"'),("—","--"),("–","-"),("…","...")]: t = t.replace(a, b)
    t = unicodedata.normalize("NFKD", t).encode("ascii", "ignore").decode()
    return re.sub(r"[$%&*+<=>\[\]\\^_{}/|#@~`]", "", t)
out = []
for f in sorted(glob.glob("data/books/*.txt")):
    t = norm(body(open(f, encoding="utf-8").read()))
    if os.path.basename(f) == "100.txt":
        t = re.sub(r"\n{3,}", "\n\n", t); out.append(t.strip()); continue
    paras = [re.sub(r"\s+", " ", p).strip() for p in re.split(r"\n\s*\n", t)]
    out.append("\n\n".join(p for p in paras if len(p) > 40))
txt = "\n\n".join(out)
open("data/library.txt", "w").write(txt)
print(len(txt), len(set(txt)), "".join(sorted(set(txt))))
