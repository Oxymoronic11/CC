"""
chat.py - let your stories brain write.

    python chat.py                       # type an opening, it continues the story
    python chat.py "Tom found a box"     # one story, then exit
"""
import os, sys
import torch
from common import GPT, GPTConfig, HERE, pick_device, write
from tokenizers import Tokenizer

ck = torch.load(os.path.join(HERE, "out", "model.pt"), map_location="cpu")
model = GPT(GPTConfig(**ck["config"])); model.load_state_dict(ck["model"])
device, name = pick_device("auto"); model.to(device)
tok = Tokenizer.from_file(os.path.join(HERE, "data", "tokenizer.json"))
print(f"Stories brain loaded ({model.num_params() / 1e6:.1f}M weights, unseen loss {ck['info']['val']:.3f}) on {name}.")
if len(sys.argv) > 1:
    print(write(model, tok, " ".join(sys.argv[1:]), device, n=300)); sys.exit()
print("Type the start of a story and press Enter (blank line = 'Once upon a time', Ctrl+C to quit).\n")
while True:
    p = input("> ").strip() or "Once upon a time"
    print("\n" + write(model, tok, p, device, n=300) + "\n")
