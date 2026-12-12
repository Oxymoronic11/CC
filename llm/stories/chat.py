"""
chat.py - let your stories brain write.

    python chat.py                       # type an opening, it continues the story
    python chat.py "Tom found a box"     # one story, then exit
    python chat.py sticky                # use a race contestant from out/sticky/
"""
import os, sys
import torch
from common import GPTConfig, HERE, pick_device, write, build_model
from tokenizers import Tokenizer

args = sys.argv[1:]
folder = os.path.join(HERE, "out")
if args and os.path.exists(os.path.join(folder, args[0], "model.pt")):
    folder = os.path.join(folder, args.pop(0))
ck = torch.load(os.path.join(folder, "model.pt"), map_location="cpu")
model = build_model(None, cfg=GPTConfig(**ck["config"]), spec=ck.get("spec")); model.load_state_dict(ck["model"])
device, name = pick_device("auto"); model.to(device)
if hasattr(model, "retie"):
    model.retie()
tok = Tokenizer.from_file(os.path.join(HERE, "data", "tokenizer.json"))
print(f"Stories brain loaded ({model.num_params() / 1e6:.1f}M weights, unseen loss {ck['info']['val']:.3f}) on {name}.")
if args:
    print(write(model, tok, " ".join(args), device, n=300)); sys.exit()
print("Type the start of a story and press Enter (blank line = 'Once upon a time', Ctrl+C to quit).\n")
while True:
    p = input("> ").strip() or "Once upon a time"
    print("\n" + write(model, tok, p, device, n=300) + "\n")
