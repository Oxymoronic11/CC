"""
chat.py - talk to (well, write with) your trained model.

    python chat.py                          # interactive: type a prompt, it continues it
    python chat.py --prompt "ROMEO:"        # one-off generation
    python chat.py --temperature 0.6        # lower = safer and more repetitive, higher = wilder

Note: this model is a text *continuer*, not an assistant. It hasn't been
taught to follow instructions, so it will carry on writing in the style of
whatever it was trained on, starting from your prompt.
"""

import argparse
import os

import torch

from model import GPT, GPTConfig
from tokenizer import CharTokenizer
from train import pick_device


def load(path, device):
    ckpt = torch.load(path, map_location=device)
    model = GPT(GPTConfig(**ckpt["config"])).to(device)
    model.load_state_dict(ckpt["model"])
    model.eval()
    return model, CharTokenizer.from_json(ckpt["tokenizer"])


def generate(model, tok, prompt, device, length, temperature, top_k):
    ids = tok.encode(prompt) or [0]  # need at least one token to start from
    x = torch.tensor([ids], dtype=torch.long, device=device)
    out = model.generate(x, length, temperature=temperature, top_k=top_k)
    return tok.decode(out[0].tolist())


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    p = argparse.ArgumentParser(description="Generate text with your trained model.")
    p.add_argument("--model", default=os.path.join(here, "out", "model.pt"))
    p.add_argument("--prompt", default=None, help="text to start from (omit for interactive mode)")
    p.add_argument("--length", type=int, default=400, help="how many characters to write")
    p.add_argument("--temperature", type=float, default=0.8)
    p.add_argument("--top-k", type=int, default=40)
    p.add_argument("--device", default=pick_device())
    args = p.parse_args()

    if not os.path.exists(args.model):
        raise SystemExit(f"No model at {args.model}. Train one first:  python train.py")
    model, tok = load(args.model, args.device)

    def run(prompt):
        print(generate(model, tok, prompt, args.device, args.length, args.temperature, args.top_k))

    if args.prompt is not None:
        run(args.prompt)
        return

    print("Type a prompt and press Enter (empty line = surprise me, Ctrl+C to quit).\n")
    while True:
        try:
            prompt = input("you> ")
        except (KeyboardInterrupt, EOFError):
            print()
            break
        print("-" * 40)
        run(prompt if prompt else "\n")
        print("-" * 40)


if __name__ == "__main__":
    main()
