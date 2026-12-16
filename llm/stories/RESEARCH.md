# Research: can a brain do more with less?

**The question:** with the same training time on the same PC, which brain recipe gets the lowest unseen loss? And can an idea of our own beat the known tricks?

This is a real experiment: we don't know the answer yet. Write your guesses down *before* you run it.

## The contestants

All six read the same stories, use the same word pieces and train for the same time. Each one changes **one** thing compared with `base36`.

| Contestant | Weights | Used per word | The idea | What it tests |
|---|---|---|---|---|
| `base36` | 36.8M | 36.8M | The brain you already trained. | The baseline to beat. |
| `small18` | 17.1M | 17.1M | Half as wide, plus **one shared dictionary**: the input table and the output scorer use the same weights. | Is a smaller brain that reads 2× more text better than a big brain that reads less? |
| `loop18` | 18.5M | 18.5M | **4 layers, each used twice**, plus a shared dictionary. Same thinking per word as base36, half the weights. | Do weights need to be unique, or can a brain re-use its own circuits? |
| `wake` | 27.4M | 12.0M | **Wake-up groups.** Each layer's neurons are split into 4 groups, and each word wakes just 1 (researchers call this a *mixture of experts*). | Can you store lots of knowledge but only use a bit at a time? |
| `loopwake` | 14.6M | 6.9M, used twice | **Wake-up groups, looped.** 4 layers of wake-up groups, each used twice, like `loop18` does for normal layers. | Same work per word as `wake`, about half the stored weights. Does the winner stay as good with half the weights? Run with `python race.py --final --only loopwake`, then `python compare.py --tag final`. |
| `vortex` | 27.4M | 12.0M | **Our idea: the vortex brain.** Each layer has 8 half-size wake-up groups arranged in a **ring**. The router only picks where a word *enters* the ring. The word then flows through 2 groups in a row in fixed circular order (g, then g+1), and the second group builds on what the first added. Words that enter at different places meet the same groups at different stages. It stores the same as `wake` and does the same work per word. The closest published work is Chain-of-Experts (2025), but that picks a new group at every hop; ours is a fixed ring with no re-picking. | Do groups get more out of the same weights when they form a chain instead of working alone? `vortex` vs `wake` isolates exactly this. Run with `python race.py --final --only vortex`, then `python compare.py --tag final`. |
| `sticky` | 27.4M | 12.0M | **Our own twist:** wake-up groups with a leaky **charge**, borrowed from the spiking brain. A group that fired for recent words is easier to wake again, the way a spiking neuron's voltage builds up and slowly leaks. How leaky and how strong the charge is are learned during training. | Does remembering recent choices help a story stay on topic? Comparing `sticky` with `wake` isolates exactly this one idea. |
| `coach` | 17.1M (+ a count table) | 17.1M | **A counting coach.** Before training, the computer counts which word piece follows which across all the stories. Those counts are added to every guess, so the brain only has to learn what counting misses. Researchers call this *residual learning with an n-gram model* (2022), so it's a known idea, not ours. | Same brain as `small18`, so `coach` vs `small18` isolates the coach. On the small Shakespeare letter brain it tied (1.531 vs 1.53), but with 4,096 word pieces the counts know much more, so it may help here. |

**Is `sticky` new?** Mixtures of experts are well known. Letting the choice of group carry a learned, leaky memory from the previous words is our own design. We haven't checked whether someone has tried exactly this before, so call it "our idea", not "a world first", unless a proper search says otherwise.

## Run it

Already ran the first five? Run just the new one with `python race.py --only coach`. The first time, it spends about a minute counting word-piece pairs and saves the counts to `data\bigram.npy` (32 MB), so it doesn't have to count again.

From `llm\stories` (with `venv\Scripts\activate` first):

```
python race.py
```

This runs all 6 contestants for 1.2 hours each, about 7 hours in total, so leave it overnight. It's safe to stop with Ctrl+C. Run it again and it picks up where it left off.

When it's done:

```
python compare.py
```

That prints a results table and saves a chart to `stories\out\race.html` (double-click it to open). Each contestant's stories are in `stories\out\<name>\samples.txt`, and you can chat with any of them with `python chat.py sticky` and so on.

For a fairer race, give them more time each with `python race.py --hours 2`. That's 12 hours.

## How to read the results

- **Unseen loss, lower is better.** Differences under about **0.03** can be luck. Above about **0.05** is a real difference at this size.
- **Judge the finish, not the start.** In pilot tests on the small Shakespeare brain, giving neurons a leaky memory of earlier letters made the brain learn faster at first but finish about 0.08 worse. Sticky only uses its charge to *choose a group*, not inside the neurons, so it may behave differently. Check whether its early lead (if it has one) holds to the end. The pilot scripts are in the project files under `llm-web/research/`.
- **"Used per word"** is the work done for each word. `wake` and `sticky` store more than they use.
- **"Pieces read"** shows how much text each one got through in its time. Small, fast brains read more.
- For `wake` and `sticky`, the progress lines show **group switches** (how often the next word picks a different group) and the **busiest group** (if one group handles over 80% of words, the groups have "collapsed" and it's really just one small brain). The sticky idea should switch less often than `wake`. That's the effect we're looking for, and the question is whether it *also* lowers the loss.

## Write it up

A good research note has:

1. **Question:** the one-line question above.
2. **Prediction:** your guesses, written before running.
3. **Method:** 6 contestants, same data, same time each, on an RX 6700 XT.
4. **Results:** the table and the chart.
5. **What surprised you, and what you'd test next.** For example: run the winner for longer, try more groups, or try sticky groups with a stronger leak.

One run per contestant is a first look. Real research repeats each run a few times, because luck (random starting weights) can move the loss a little. If two contestants finish within 0.03, re-run both before calling a winner.

## Round 1 results and the final (Dec 15)

| Contestant | Unseen loss | Minutes | Word pieces read |
|---|---|---|---|
| wake | 1.647 | 128 | 43M |
| sticky | 1.767 | 116 | 32M |
| loop18 | 1.782 | 70 | 27M |
| small18 | 1.801 | 70 | 30M |
| base36 | 1.803 | 70 | 25M |
| coach | 2.292 | 70 | 14M |

**Not a fair race for wake and sticky.** Their steps slowed down partway through. The number of steps had been fixed from the fast first 30 steps, so they ran far past 70 minutes.

`train.py` now trains by the clock instead. The learning rate follows the share of training time used, and the run stops when the time is up. Progress checks don't count towards that time.

**Findings:**
- **small18 ties base36.** Half the weights do as well in the same time.
- **sticky's charge didn't help.** At equal reading it was behind wake, and it was slower per step.
- **coach was worse,** even per piece read.

**The final:** base36, loop18 and wake, 3 hours each, all stopping at the same time. Run `python race.py --final`, then `python compare.py --tag final`. Results go in `out/final/`.
