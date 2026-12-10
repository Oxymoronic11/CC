"""
prepare.py - download the simple-stories dataset and turn it into word-piece numbers.

Run once (takes about 10-20 minutes, mostly downloading ~2 GB):
    python prepare.py

What it makes, in stories/data/:
    train.txt, valid.txt   the stories as plain text (from the TinyStories dataset)
    tokenizer.json         the 4,096 word pieces it learned (and bpe.json, for the web page)
    train.bin, valid.bin   every story turned into word-piece ID numbers, ready for training
"""
import argparse, faulthandler, json, os, sys, time, traceback, urllib.request
import numpy as np

os.environ.setdefault("RAYON_NUM_THREADS", "4")        # fewer helper threads = less memory at once
os.environ.setdefault("TOKENIZERS_PARALLELISM", "true")

HERE = os.path.dirname(os.path.abspath(__file__))
DATA = os.path.join(HERE, "data")
URLS = {
    "train.txt": "https://huggingface.co/datasets/roneneldan/TinyStories/resolve/main/TinyStoriesV2-GPT4-train.txt",
    "valid.txt": "https://huggingface.co/datasets/roneneldan/TinyStories/resolve/main/TinyStoriesV2-GPT4-valid.txt",
}
EOT = "<|endoftext|>"  # the dataset puts this marker between stories


def download(name, url):
    path = os.path.join(DATA, name)
    if os.path.exists(path) and os.path.getsize(path) > 0:
        print(f"{name}: already downloaded")
        return
    print(f"Downloading {name} ...")
    tmp = path + ".part"
    start = time.time()

    def hook(blocks, bs, total):
        got = blocks * bs
        if total > 0:
            sys.stdout.write(f"\r  {got / 1e6:,.0f} of {total / 1e6:,.0f} MB ({got / max(1, time.time() - start) / 1e6:.1f} MB/s)   ")
            sys.stdout.flush()

    urllib.request.urlretrieve(url, tmp, hook)
    os.replace(tmp, path)
    print()


def stories(path, limit_mb=None):
    """Yield one story at a time, without loading the whole 2 GB file at once."""
    buf, read = [], 0
    with open(path, encoding="utf-8", errors="ignore") as f:
        for line in f:
            read += len(line)
            if line.strip() == EOT:
                s = "".join(buf).strip()
                if s:
                    yield s
                buf = []
                if limit_mb and read > limit_mb * 1e6:
                    return
            else:
                buf.append(line)
    s = "".join(buf).strip()
    if s:
        yield s


class Tee:
    """Print to the screen and also keep a copy in data/prepare_log.txt, so a crash leaves clues."""
    def __init__(self, *files): self.files = files
    def write(self, s):
        for f in self.files:
            try: f.write(s); f.flush()
            except Exception: pass
    def flush(self):
        for f in self.files:
            try: f.flush()
            except Exception: pass


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--vocab", type=int, default=4096, help="how many word pieces to learn")
    ap.add_argument("--learn-mb", type=int, default=100, help="how many MB of stories to learn the word pieces from")
    ap.add_argument("--from-files", nargs=2, metavar=("TRAIN", "VALID"), help="use your own story files instead of downloading")
    args = ap.parse_args()
    os.makedirs(DATA, exist_ok=True)
    log = open(os.path.join(DATA, "prepare_log.txt"), "a", encoding="utf-8")
    faulthandler.enable(log)  # even a hard crash writes where it happened into the log
    sys.stdout = Tee(sys.__stdout__, log)
    print(f"\n=== prepare.py started {time.ctime()} | Python {sys.version.split()[0]} ===")

    if args.from_files:
        import shutil
        for src, name in zip(args.from_files, ("train.txt", "valid.txt")):
            shutil.copy(src, os.path.join(DATA, name))
    else:
        for name, url in URLS.items():
            download(name, url)

    from tokenizers import Tokenizer, models, trainers, pre_tokenizers, decoders

    # 1) Learn the word pieces (byte-pair encoding) from the first ~100 MB of stories.
    tok_path = os.path.join(DATA, "tokenizer.json")
    if os.path.exists(tok_path):
        print("Word pieces: already learned")
        tok = Tokenizer.from_file(tok_path)
    else:
        tok = learn_pieces(args)
    eot = tok.token_to_id(EOT)
    convert(tok, eot)
    print("Done. Next: python check_gpu.py")


def learn_pieces(args):
    from tokenizers import Tokenizer, models, trainers, pre_tokenizers, decoders
    print(f"Learning the word pieces from the first {args.learn_mb} MB of stories ...")
    tok = Tokenizer(models.BPE())
    tok.pre_tokenizer = pre_tokenizers.ByteLevel(add_prefix_space=False)
    tok.decoder = decoders.ByteLevel()
    trainer = trainers.BpeTrainer(vocab_size=args.vocab, special_tokens=[EOT],
                                  initial_alphabet=pre_tokenizers.ByteLevel.alphabet(), show_progress=True)
    tok.train_from_iterator(stories(os.path.join(DATA, "train.txt"), limit_mb=args.learn_mb), trainer)
    tok.save(os.path.join(DATA, "tokenizer.json"))
    eot = tok.token_to_id(EOT)

    # The web page needs the pieces in a simple form: vocabulary + merge rules.
    tj = json.load(open(os.path.join(DATA, "tokenizer.json"), encoding="utf-8"))
    merges = [m if isinstance(m, str) else " ".join(m) for m in tj["model"]["merges"]]
    json.dump({"vocab": tj["model"]["vocab"], "merges": merges, "special": {EOT: eot}},
              open(os.path.join(DATA, "bpe.json"), "w", encoding="utf-8"))
    ex = tok.encode("Once upon a time, there was a little dog named Max.").tokens
    print("Example:", " | ".join(p.replace("\u0120", "_") for p in ex))
    return tok


def convert(tok, eot):
    # 2) Turn every story into ID numbers, with the end-of-story marker between them.
    for split in ("valid", "train"):
        final = os.path.join(DATA, f"{split}.bin")
        if os.path.exists(final):
            print(f"{split}.bin: already converted")
            continue
        print(f"Converting {split} stories to numbers ...")
        out = open(final + ".part", "wb")
        n_tok = n_story = 0
        batch = []

        def flush():
            nonlocal n_tok
            for enc in tok.encode_batch(batch):
                arr = np.array(enc.ids + [eot], dtype=np.uint16)
                out.write(arr.tobytes())
                n_tok += len(arr)
            batch.clear()

        for s in stories(os.path.join(DATA, f"{split}.txt")):
            batch.append(s)
            n_story += 1
            if len(batch) == 2000:
                flush()
                sys.stdout.write(f"\r  {n_story:,} stories, {n_tok:,} word pieces   ")
                sys.stdout.flush()
        flush()
        out.close()
        os.replace(final + ".part", final)
        print(f"\r  {split}: {n_story:,} stories, {n_tok:,} word pieces          ")


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        print("\nStopped. Run python prepare.py again to carry on where it left off.")
    except Exception:
        print("\nSomething went wrong:\n" + traceback.format_exc())
        print("A copy of this is in stories\\data\\prepare_log.txt - paste it to Claude.")
        input("Press Enter to close.")
