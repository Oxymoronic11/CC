# Stories brain: train a ~36M model on your own PC

This kit trains a brain that writes short, simple stories that actually make sense, like *"Lily found a red ball in the park. She was very happy..."*. It runs on your own computer overnight and uses your graphics card if it can.

| | Our big brains | This stories brain |
|---|---|---|
| Size | 10–12.5M weights | about 36M weights |
| Reading | 40 classic books (85M letters) | about 2 million simple stories (about 2 GB) |
| Memory | 128 pieces | 256 pieces (about a page) |
| Result | English-shaped nonsense | short stories that mostly make sense |

**Why simple stories?** A small brain can't learn everything. Researchers found that when the reading is simple (small words, simple plots), even a few-million-weight model learns grammar *and* a bit of sense: who did what and why. Big messy text like the internet just turns into word soup at this size.

The stories come from the free **TinyStories** dataset (made for exactly this kind of research, licence CDLA-Sharing-1.0). They were written by a big AI in the style of a 3–4-year-old's storybook.

---

## Step by step on Windows (AMD Radeon RX 6700 XT)

Time needed: about 30 minutes of setup, then leave it running overnight.

### 1. Update your graphics driver
Open **AMD Software: Adrenalin Edition** (right-click the desktop to find it) and install any driver update. Restart if it asks.

### 2. Install Python 3.10
1. Go to <https://www.python.org/downloads/release/python-31011/> and download **Windows installer (64-bit)**.
2. Run it and **tick "Add python.exe to PATH"** at the bottom of the first screen, then click Install Now.

Python 3.10, 3.11 or 3.12 all work. The graphics-card add-on has no version for 3.13 or newer yet. If you already have 3.11, use that and type `py -3.11` instead of `py -3.10` below.

### 3. Get the code
On <https://github.com/Oxymoronic11/CC>, click the green **Code** button and then **Download ZIP**. Unzip it somewhere easy, like `Documents\CC`.

### 4. Open a terminal in the `llm` folder
In File Explorer, open `CC\llm`. Click the address bar, type `cmd` and press Enter. A black window opens in that folder. Every command below goes in that window.

### 5. Install the tools (once)
```
py -3.10 -m venv venv
venv\Scripts\activate
pip install -r stories\requirements.txt
```
The first line makes a private Python box called `venv`, so nothing clashes with other programs. The second line switches it on, and you'll see `(venv)` at the start of the line. **Run the `activate` line again any time you open a new window.** The last line downloads PyTorch and the add-ons, about 300 MB.

### 6. Download and prepare the stories (once, 10–20 min)
```
cd stories
python prepare.py
```
This downloads about 2 GB of stories, learns 4,096 word pieces from them and turns every story into numbers.

### 7. Check your graphics card (2 min)
```
python check_gpu.py
```
It trains 20 practice steps on your graphics card and on your CPU, then tells you which is faster and how much it can learn in a night. The loss should go *down* during the test. If the card fails, copy the error to Claude.

### 8. Train it
```
python train.py
```
By default it trains for **6 hours** and then stops by itself. Use `python train.py --hours 10` for a longer, better run.

- Every 10 minutes it tests itself on stories it has never seen, saves the best version and writes a sample story to `stories\out\samples.txt`. Open that file now and then to watch it improve.
- `stories\out\log.csv` opens in Excel if you want to chart the loss.
- **To stop:** press Ctrl+C. **To carry on later**, even after a restart: `python train.py --resume`
- Set Windows to never sleep while it runs: Settings, System, Power, then Screen and sleep, then "Never".
- The fans will get loud. That's normal, like a long gaming session.

### 9. Read its stories
```
python chat.py
```
Type the start of a story (or just press Enter for "Once upon a time") and it writes the rest.

---

## What to expect

| Unseen loss | What the stories look like |
|---|---|
| above 3 | jumbled words, some grammar |
| about 2 | real sentences, characters wander in and out |
| about 1.5 | simple stories that mostly hang together |
| below 1.3 | pretty good little stories |

## If something goes wrong

- **`py` or `python` is not recognised:** reinstall Python and tick "Add python.exe to PATH".
- **Out of memory:** use `python train.py --batch 16`.
- **The graphics card errors or is slower than the CPU:** add `--device cpu`. It works, just slower. Or paste the error to Claude.
- **The download or conversion stops, or the window closes:** run `python prepare.py` again. It skips the parts that are already done. If it fails again, open `stories\data\prepare_log.txt` and paste the last lines to Claude.

## Files

- `prepare.py` downloads the stories, learns word pieces and converts them to numbers.
- `check_gpu.py` tests the graphics card and estimates speed.
- `train.py` trains, with automatic schedule, checkpoints and resume.
- `chat.py` lets the brain write.
- `common.py` holds the shared bits: device choice, model size, data loading and writing.
- It uses the same `../model.py` as all the other brains. Only the size and the reading change.

---

## Next: research

Once your stories brain works, try the **"do more with less" race** in [RESEARCH.md](RESEARCH.md). Five brain recipes train for the same time, including one idea of our own, and a chart shows which learns most.
