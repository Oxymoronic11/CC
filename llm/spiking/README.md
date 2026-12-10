# A spiking brain

This folder turns the tiny Shakespeare model into a **spiking** one, using
leaky integrate-and-fire (LIF) neurons, the same idea as this loop:

```python
voltage = 0.0
threshold = 1.0
leak = 0.9  # charge slowly drains away

for t, input_current in enumerate([0.3, 0.3, 0.3, 0.0, 0.5, 0.6]):
    voltage = voltage * leak + input_current
    if voltage >= threshold:
        print(f"t={t}: SPIKE!")
        voltage = 0.0  # reset after firing
    else:
        print(f"t={t}: voltage {voltage:.2f}")
```

In the normal model every "thinking" neuron (the 512 in the middle of each
block's MLP) outputs a smooth number. Here each one has a voltage that leaks a
little and gets new charge on **every letter**, and on each letter it outputs
either 1 (spike, then reset to 0) or 0. Attention stays the normal kind, so it
is a hybrid; fully spiking language models such as SpikeGPT also replace
attention.

Spikes are all-or-nothing, so their slope is zero and normal backpropagation
can't learn from them. While learning, we pretend the step is a smooth hill
(a **surrogate gradient**), see `SpikeFn` in `spiking_model.py`.

## Files

| File | What it is |
| --- | --- |
| `spiking_model.py` | `SpikingMLP` (the LIF neurons) and `SpikingGPT` (the normal GPT with them swapped in) |
| `train_spiking.py` | Trains the spiking brain, or with `--kind normal` a normal one with exactly the same recipe |
| `export_web.py` | Writes `spiking.json`, `normal.json` and `compare.json` for the website |

## Try it

```bash
cd llm
python prepare_data.py                      # Tiny Shakespeare, if you haven't already
cd spiking
python train_spiking.py                     # spiking brain, 4,500 steps -> out/spiking.pt
python train_spiking.py --kind normal       # normal brain, same recipe -> out/normal.pt
python export_web.py out/ web/              # files for the web page
```

On a 4-core CPU the spiking brain takes about 3 times as long as the normal
one, because the neurons have to be stepped one letter at a time to carry their
voltage. (On a neuromorphic chip it would be the other way round: a spike is
just "add this weight", and silent neurons cost nothing.)

## Results (4,500 steps each, Tiny Shakespeare, same test text)

| Brain | Test loss | Bits per letter | Thinking neurons active per letter |
| --- | --- | --- | --- |
| Normal | 1.403 | 2.02 | all of them |
| Spiking | 1.571 | 2.27 | about 7% |

The spiking brain learned faster for the first ~750 steps (leftover charge acts
like a short memory), then the normal one pulled ahead. Its final score is
about what the normal brain had after 1,500 steps.

## The web page

`web/` holds the page (`index.html`), the browser engine (`engine.js`, which
runs both kinds of brain) and `compare.json`. Run `export_web.py out/ web/` to
add `spiking.json` and `normal.json`, then serve the folder
(`python -m http.server` inside `web/`) and open it in a browser.
