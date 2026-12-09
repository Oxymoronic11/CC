"""
prepare_data.py - download a small starter dataset.

Downloads "Tiny Shakespeare" (about 1 MB of Shakespeare plays, a classic
toy dataset) to data/input.txt. You can skip this and use any .txt file
you like instead: song lyrics, your own notes, a book from Project Gutenberg...

    python prepare_data.py
"""

import os
import urllib.request

URL = "https://raw.githubusercontent.com/karpathy/char-rnn/master/data/tinyshakespeare/input.txt"
OUT = os.path.join(os.path.dirname(__file__), "data", "input.txt")


def main():
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    if os.path.exists(OUT):
        print(f"{OUT} already exists, nothing to do.")
        return
    print(f"Downloading Tiny Shakespeare to {OUT} ...")
    urllib.request.urlretrieve(URL, OUT)
    with open(OUT, encoding="utf-8") as f:
        text = f.read()
    print(f"Done: {len(text):,} characters. Here's a peek:\n")
    print(text[:300])


if __name__ == "__main__":
    main()
