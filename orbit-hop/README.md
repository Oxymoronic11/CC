# Orbit Hop 🪐

A tiny one-button space game that runs in any browser — no install, no build step.

Your little comet is circling a planet. **Tap (or press Space) to let go**, and it shoots off in a straight line. Time it right and you'll be caught by the next planet's orbit. Time it wrong and you're lost in space.

## How to play

- **Tap / click / Space / Enter / ↑** — let go of the planet you're orbiting
- **M** (or the speaker button) — sound on/off
- Each new planet you reach is **+1 point** (skipping planets earns more)
- Grab the gold **stars** for **+3 bonus**
- The dashed line shows the direction you'll fly
- Orbits get faster and planets start drifting side-to-side the higher you go

Your best score is saved in your browser.

## Run it

Just open `index.html` in a browser. That's it.

To play on your phone, turn on **GitHub Pages** for this repo (Settings → Pages → deploy from the `main` branch) and open the link it gives you, adding `/orbit-hop/` to the end.

## What's inside

Everything is in a single `index.html` file: plain JavaScript drawing on an HTML canvas, with sound effects generated on the fly by the Web Audio API. No libraries, no images, no dependencies.
