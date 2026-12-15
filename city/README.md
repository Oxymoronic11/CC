# Brightwater 🏙️

A modern city of thousands of people who live whole lives on their own. They are born, go to school, find work, fall in love, start families, invent things, post online, build the city bigger, grow old and die. You can watch, talk to anyone, and build things yourself.

Open `index.html` in a browser, keeping all the `.js` files next to it. There's no install and no build step.

**Your city is saved.** It saves itself in your browser every minute or two and whenever you leave the page. The next time you open it, it carries on where you left off. The **Save** button at the top lets you:
- save right away
- save the city to a file, as a backup or to move it to another computer
- load a city from a file
- start a new city of 1,000 to 10,000 people

## What's simulated

- **Everyday life** (`engine.js`). Every citizen has needs (food, energy, friends, fun, health), a home, a job or school, friends, a personality and a daily routine. They walk or drive along the roads, and the map shows what each dot is doing. Weather and day/night change what people do.
- **Birth, life and death** (`lives.js`). One year of age passes every 4 game days (you can change this in the Lives tab).
  - Couples have babies at the hospital, or adopt.
  - Kids go to daycare and school, and young adults move out and get their first jobs.
  - People date, move in together, marry and sometimes separate. Friendships form and fade.
  - Colds and flu spread where people gather.
  - People die, mostly of old age. There is a funeral, family and friends grieve, and money is passed on.
  - Everyone keeps memories and a life story, and the Lives tab shows an age pyramid and family trees.
- **The economy** (`economy.js`).
  - Every workplace is a company with a name, owner, staff, wages, prices and cash.
  - Farms and factories supply shops through warehouses.
  - People pay rent, bills and taxes. The city pays public workers, pensions and benefits.
  - Firms hire and lay off people, and they open and close. Booms, recessions, droughts and strikes come and go.
  - You can change tax rates in the Economy tab.
- **Building and growth** (`build.js`).
  - Construction crews put up new buildings where they are needed: homes when housing is short, shops where people have none nearby, workplaces when jobs are scarce, and schools and parks as the city grows. Old houses get replaced by apartments and towers.
  - Newcomers move in when there are homes and jobs, and unhappy people move away.
  - In the **Build** tab you can place any building yourself (paid from the city budget) or bulldoze one.
- **A simulated internet** (`net.js`).
  - **Chirp** is the city's social network. People post about their meals, jobs, new buildings, the weather and their lives, and posts can go viral.
  - Hashtags trend and fade.
  - **Brightwater Daily** prints headlines every morning and when big news breaks.
  - Friends message each other, and people shop online, with delivery vans on the roads.
- **Inventions and new ideas** (`ideas.js`).
  - Creative people notice the city's real problems (long commutes, high food prices, loneliness, unemployment…) and invent fixes like apps, e-bikes, solar panels or vertical farms.
  - Some are new ways of doing things, like a four-day week or a community garden.
  - Inventions go from prototype to funding, a startup and launch, or they fail. Successful ones spread through friends and hype and really change the city: faster travel, cheaper food, better health.
  - Early inventions unlock later ones, so the city's technology moves forward.

## Talking to people

Click anyone on the map (or a name anywhere in the panels), then talk to them in the Person tab. Their words come from a swappable "brain":

- **Phrasebook** (default). Built-in answers that use real data: their family, job, money, posts, inventions and the building going up down the street.
- **A small AI in your browser** (WebLLM). Pick a model under **Words**. It downloads once and then runs on your own graphics card. This needs the downloaded file opened in Chrome or Edge; it can't load inside the claude.ai preview.
- **Any OpenAI-style server**, such as a local Ollama or LM Studio. Paste its address under **Words**.
- **Your own code**: `CityBrain.useCustom(async messages => 'reply text')`.

With an AI on, each person's prompt includes their family, memories, job, money, health, latest post and what's trending. The AI also writes some Chirp posts and newspaper headlines, and names new inventions.

## How it's built

- `engine.js` is the core. It handles the map, buildings, citizens (kept in typed arrays so 10,000+ people stay fast), routines, movement, drawing, tabs and the brain.
- Saving: the engine packs everything (citizens' typed arrays, buildings, logs, plans) and each module adds its own state through the `save` and `load` hooks. The save is gzipped into IndexedDB: about 0.8 MB at 3,000 people and 2 MB at 10,000.
- Each other file is a plug-in module. It uses hooks (`City.on('newDay', …)`), decision rules (`City.addDecider`) and modifiers (`City.setMod`) and never edits the engine. See [MODULES.md](MODULES.md) for the contract.
- Modules talk to each other through small public objects: `City.econ`, `City.build`, `City.net`, `City.ideas` and `City.lives`. Each module still works if the others are missing.

A one-minute game step takes about 0.3–0.5 ms at 3,000 people. The page runs at 60 fps at 10,000 people, even at the fastest speed.
