# Your own LLM (a tiny one)

This folder is a small **GPT-style language model built from scratch** in about
300 lines of Python. It's the same basic design as ChatGPT (a "Transformer"),
just shrunk down enough to train on your own laptop.

**Set your expectations:** ChatGPT-class models have hundreds of billions of
parameters and were trained on trillions of words using thousands of GPUs.
The default model here has under 1 million parameters and trains on 1 MB of
text in about 15 minutes. It will learn to write text that *looks like* its
training data (spelling, names, line breaks, rhythm) but it won't know facts
or follow instructions. That's normal. The point is that you built and trained
every piece of it yourself, and you can read how it works.

Here's what it wrote after 7 minutes of training on Shakespeare on a laptop CPU:

```
ROMEO:
Thou the queen, but that fight his so thy child borwife,
Rames shall the paris my love the hack it not hears,
And will thou king not shall what shall they his nor the strease orth:
```

Not Shakespeare, but it figured out character names, line structure and lots
of real words, starting from zero knowledge of English. Train longer or bigger
and it gets noticeably better.

---

## Quick start

You need Python 3.9 or newer.

```bash
cd llm
pip install -r requirements.txt     # installs PyTorch
python prepare_data.py              # downloads ~1 MB of Shakespeare to data/input.txt
python train.py                     # trains the model (about 15 min on a laptop CPU)
python chat.py                      # type a prompt, watch it continue
```

You can stop training any time with **Ctrl+C**. The best version so far is
already saved in `out/model.pt`, so `chat.py` will still work.

### Train on your own text

Any plain `.txt` file works. More text = better results (aim for 1 MB or more).
Ideas: books from [Project Gutenberg](https://www.gutenberg.org/), song lyrics,
your own writing, chat logs, code.

```bash
python train.py --data path/to/my_text.txt
python chat.py
```

### Useful options

| Command | What it does |
| --- | --- |
| `python train.py --steps 500` | Quick test run (a couple of minutes) |
| `python train.py --steps 10000` | Train longer for better text |
| `python train.py --size small` | Bigger model (~10M parameters). Use a GPU. |
| `python train.py --size medium` | Bigger still (~25M). Use a GPU. |
| `python chat.py --prompt "ROMEO:"` | Generate once from a prompt and exit |
| `python chat.py --temperature 0.5` | Safer, more repetitive text |
| `python chat.py --temperature 1.2` | Wilder, more creative (and more nonsense) |
| `python chat.py --length 1000` | Write more characters |

### Using a free GPU (Google Colab)

The `small` and `medium` sizes are slow on a CPU but fast on a GPU.
Google Colab gives you one for free:

1. Go to [colab.research.google.com](https://colab.research.google.com) and make a new notebook.
2. Menu: **Runtime → Change runtime type → T4 GPU**.
3. Paste this into a cell and run it:

```python
!git clone https://github.com/Oxymoronic11/CC.git
%cd CC/llm
!python prepare_data.py
!python train.py --size small --steps 5000
!python chat.py --prompt "ROMEO:" --length 600
```

(If your repo is private, upload the `llm` folder to Colab instead of cloning.)
PyTorch is already installed on Colab. The scripts find the GPU automatically,
and on a Mac with Apple Silicon they use its GPU too.

---

## How it works, in plain language

### 1. Text becomes numbers (`tokenizer.py`)

A model can only do math, so every character gets a number: `a → 39`,
`b → 40`, and so on. Shakespeare has 65 different characters, so our
"vocabulary" is 65 tokens. (Real LLMs use word-pieces instead of single
characters, with vocabularies of 50,000+ tokens.)

### 2. The only goal: guess the next character

Training text like `"To be or not"` becomes lots of little quizzes:

```
"T"            → next is "o"
"To"           → next is " "
"To "          → next is "b"
...
"To be or no"  → next is "t"
```

That's it. Everything an LLM "knows" comes from getting very, very good at
this one game.

### 3. The model (`model.py`)

For each position in the text, the model:

1. **Looks up an embedding**, a list of 128 numbers that represents
   "which character is this" plus another for "where in the text is it".
2. Runs those through a stack of **Transformer blocks**. Each block has:
   - **Attention**: every character looks back at the earlier ones and decides
     which matter for predicting what's next. (After a `:` and a newline, a
     name probably just ended, so a speech is starting.) It can only look
     *backwards*, since the future is what it's guessing.
   - **An MLP**: a small neural network that "thinks about" what attention found.
3. Ends with a **score for every possible next character**. A softmax turns
   these scores into probabilities.

### 4. Training (`train.py`)

1. Grab random chunks of the text.
2. Ask the model to predict each next character.
3. Measure how wrong it was. That number is the **loss**; lower is better.
4. Use calculus (backpropagation) to work out which way to nudge each of the
   ~800,000 numbers inside the model to be a little less wrong.
5. Repeat a few thousand times.

While it trains you'll see lines like:

```
step  1500 | train loss 1.646 | val loss 1.813
```

- **train loss** is how it scores on text it's learning from.
- **val loss** is how it scores on 10% of the text it's *never* trained on.
  This is the honest score. A random guesser starts at about 4.2. Around 1.5
  the output starts to look quite Shakespearean.
- If train loss keeps falling but val loss starts rising, the model is
  **memorising** instead of learning. Stop there, or use more text.

### 5. Generating text (`chat.py`)

Give it a prompt, it predicts probabilities for the next character, picks one
(randomly, weighted by those probabilities), adds it to the text, and repeats.
**Temperature** controls how adventurous that pick is.

### What would make it like ChatGPT?

Mostly scale, plus two extra training stages:

- **Way more data and parameters.** Billions of parameters, trillions of words.
- **Instruction tuning.** Further training on example conversations
  ("User: … Assistant: …") so it answers instead of just continuing.
- **Feedback training (RLHF).** People rate answers and the model is trained
  toward the better ones.

You can try a mini version of instruction tuning yourself: make a text file
of many `User: … / Bot: …` exchanges, train on it, then prompt with
`User: hello\nBot:`.

---

## Files

| File | What's in it |
| --- | --- |
| `model.py` | The Transformer itself, heavily commented |
| `tokenizer.py` | Text ↔ numbers |
| `train.py` | Loads text, trains, saves `out/model.pt` |
| `chat.py` | Loads the saved model and writes text |
| `prepare_data.py` | Downloads the Tiny Shakespeare dataset |

## Want to go deeper?

- Andrej Karpathy's video [*Let's build GPT: from scratch, in code, spelled out*](https://www.youtube.com/watch?v=kCc8FmEb1nY)
  builds almost exactly this model step by step. This project follows the same design.
- [nanoGPT](https://github.com/karpathy/nanoGPT) is the next step up: it can
  reproduce GPT-2 (124M parameters) if you have serious GPU time.
- [*The Illustrated Transformer*](https://jalammar.github.io/illustrated-transformer/) explains attention with pictures.
