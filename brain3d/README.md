# Inside the stories brain (3D)

A 3D, explorable model of the 36.8M-weight stories brain from `llm/stories`, running live in the browser.

- **Bottom plate:** the dictionary turns each word piece into 576 numbers.
- **White beam:** the main road (residual stream) that carries those numbers up.
- **8 floors:** each has 8 attention heads (orange balls) and 2,304 thinking neurons (dots, 48 × 48).
  Neurons that fire together are placed together; colours mark neighbourhoods.
- **Top:** the brain's guesses for the next word piece.

Press **Write** and a wave of light climbs the tower for every word piece. Click a dot to see the
story moments it fires on, the words it votes for and its strongest wires; click a ball to see where
that head looks.

## Files

| File | What it is |
|---|---|
| `index.html`, `style.css`, `app.js` | the page and the 3D drawing |
| `brain-worker.js` | the brain itself, in JavaScript (a copy of `llm/model.py`), running in the background |
| `three.min.js` | [three.js](https://threejs.org) r187 + OrbitControls in one file (MIT licence) |
| `brain.bin`, `brain.json`, `atlas.json` | your trained brain, made by `llm/stories/export_web.py` |

## Making the brain files

On the PC that trained the brain, from `llm\stories` with the venv switched on:

```
python export_web.py
```

It uses only the CPU (safe while the graphics card trains something else), takes a few minutes and
writes the three files to `llm\stories\out\web\`. Copy them into this folder.

To try the page on your own computer, run `python -m http.server` in the repo folder and open
<http://localhost:8000/brain3d/>. (Opening `index.html` by double-clicking doesn't work, because
browsers block pages from loading files straight from your disk.)
