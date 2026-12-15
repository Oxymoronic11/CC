# Brightwater modules

`engine.js` is the core. Feature modules load after it and before `City.start()`:

1. `economy.js`
2. `build.js`
3. `net.js`
4. `ideas.js`
5. `lives.js`

Each module is one IIFE that registers itself on the global `City` (written `C` below). It must keep working when any other module is missing. Guard cross-module calls with `if (C.econ)` and similar.

## Performance rules (thousands of citizens)

- Citizen data lives in typed arrays: `C.P.<field>[i]`. Loop with `for (let i = 0; i < C.count; i++) if (C.P.alive[i]) …`.
- The `citizenTick(i, dm)` hook runs for **every citizen, every step**. Keep it O(1), with no allocation and no DOM access. Do heavier work in `newHour` or `newDay`, or in small batches (for example, 1/60th of the citizens each tick).
- Rich per-person data such as memories, posts and history goes in `C.info[i]`, created lazily: `C.info[i] ||= {...}`. It's deleted when the citizen dies.
- Cap every growing list (logs, feeds, histories).

## Core API

**Time**
- `C.time` counts game minutes since day 1, 00:00.
- `C.hour()`, `C.day()`, `C.weekend()`, `C.fmt()`, `C.date()`, `C.stamp(t)`.
- `C.weather` is `'sunny'`, `'cloudy'` or `'rainy'`. `C.temp` is the temperature.

**Random and helpers**
- `C.rand()` is seeded. Also `C.ri(a, b)`, `C.pick(arr)`, `C.gauss()`, `C.clamp`, `C.esc` (escape HTML) and `C.cap`.

**Map**
- `C.W` × `C.H` tiles (200 × 150), each `C.TILE` = 12 px.
- Roads run every 10 tiles (`C.ROADGAP`). Blocks are 9 × 9 tiles and live in `C.blocks[k]`: `{id, x, y, lots:[lotIds], district, wet, big}`. `big` is the id of a whole-block building, or -1.
- Each block has 8 lots of 3 × 3 tiles: `C.lots[k]` = `{id, x, y, block, district, door:[x, y], building}`. `building` is -1 when the lot is empty.
- Districts: `downtown`, `midtown`, `suburbs`, `industrial`, `outskirts`.
- `C.lotAt[y*W + x]` gives the lot id at a tile.

**Buildings**
- `C.B[id]` = `{id, type, x, y, w, h, lots, door, level, name, res, jobs, residents, workers, occ, district, built, data}`. Entries are `null` once demolished.
- `res` is home capacity, `jobs` is job capacity and `occ` is how many people are inside right now.
- `C.byType[type]` lists the ids for each type. `C.TYPES[type]` holds the definitions; `C.addType(id, def)` adds new ones. A def has `res`, `jobs`, `size` (`'lot'` or `'block'`), `visit` (kinds like `'food'`, `'shop'`, `'fun'`, `'social'`, `'health'`, `'school'`), `color`, `roof` and `h`.
- `C.addBuilding(type, lotIdOrBlockId, {level, name})` returns the building or null. Use a block id for `'block'` types.
- Also `C.removeBuilding(id)`, `C.changeType(id, type, level)`, `C.markDirty()` (redraws the static map), `C.near(types, x, y, k, filter)`, `C.visitTypes(kind)`, `C.bName(b)`, `C.bLabel(b)` and `C.streetName(b)`.
- `C.drawBuilding(ctx, b)` draws the default look. Hook `drawStatic(ctx)` to add details to the static map.

**Citizens**

Fields in `C.P`:

| Field | Meaning |
|---|---|
| `alive` | 1 while alive |
| `age` | years, a float |
| `sex` | 0 or 1 |
| `fn`, `ln` | first and last name index |
| `home`, `work`, `school` | building ids, -1 if none |
| `money` | |
| `food`, `energy`, `social`, `fun`, `health`, `happy` | 0 to 100, higher is better |
| `skill`, `creat`, `extra`, `consc` | 0 to 1 |
| `at` | building id the citizen is inside, -1 while moving |
| `dest`, `act`, `until` | destination, activity index into `C.ACT`, when it ends |
| `x`, `y` | position in tiles |
| `moving`, `car` | movement flags |
| `partner`, `household` | |
| `friends` | 6 slots per citizen, so `i*6 + k` |
| `shiftStart`, `shiftLen` | work shift |
| `bed`, `wake` | bedtime and waking hour |
| `flags` | 32-bit field shared by modules; claim your bits below |

Citizen functions:
- `C.addCitizen({age, home, household, ln, money, sex})` returns the index. `C.removeCitizen(i, reason)`.
- `C.setJob(i, buildingId | -1)` and `C.setHome(i, buildingId)` keep the building counters right. **Always use these** rather than writing `P.work` or `P.home` directly.
- `C.name(i)`, `C.first(i)`, `C.alive(i)`, `C.isKid(i)`, `C.jobTitle(i)`, `C.doing(i)`, `C.feel(i)`, `C.friendsOf(i)`, `C.addFriend(a, b)` and `C.population()`.

`flags` bits:

| Bits | Owner |
|---|---|
| 0–3 | lives (bit 0: pregnant, bit 1: sick, bit 2: grieving) |
| 4–7 | economy (bit 4: student at university, bit 5: owns a business) |
| 8–11 | build (bit 8: construction worker today) |
| 12–15 | net (bit 12: influencer) |
| 16–19 | ideas (bit 16: inventor, bit 17: founder) |

**Decisions**
- `C.addDecider(id, priority, (i, ctx) => plan | null)`, where `ctx = {h, day, weekend, rain}`.
- `plan = {act: 'work' | one of C.ACT, b: buildingId, until: absTime | dur: minutes, label?: 'text shown in "doing"', data?, onArrive?(i, b)}`.
- Built-in deciders, by priority: `sleep` 100, `health` 95, `school` 80, `eat` 70, `work` 60, `social` 40, `fun` 30, `shop` 20, `home` 0. Re-adding an id replaces it.
- `C.startPlan(i, plan)` interrupts a citizen now. `C.plans.get(i)` returns the current plan.
- Activity names: `home`, `sleep`, `work`, `school`, `eat`, `shop`, `fun`, `social`, `visit`, `health`, `travel`, `online`, `errand`, `build`, `study`, `custom`.

**Modifiers**
- `C.setMod(sourceId, key, multiplier)` and `C.mod(key)`; the default is 1. Known keys: `walkSpeed`, `carSpeed`, `workOutput`, `foodCost`, `goodsCost`, `rent`, `energyUse`, `happiness`, `buildSpeed`, `researchSpeed`, `health`, `onlineShopping`, `socialOnline`, `birthRate`, `lifespan`, `wages`. You may add more; mention new keys in your report.

**Log and UI**
- `C.log(html, kind, who)`. Kinds: `city`, `life`, `money`, `build`, `net`, `idea`.
- `C.toast(text)` shows a big message on the map.
- `C.addTab(id, title, render() -> html, {order, onClick(e)})` adds a side-panel tab, re-rendered every 0.5 s. The `onClick` you pass receives clicks inside the panel; use `data-*` attributes.
- `C.refreshPanel()`, `C.showTab(id)`, `C.selectCitizen(i)`, `C.selectBuilding(id)`, `C.focus(x, y, zoom)`.
- `C.link(i)` and `C.blink(id)` make clickable names. `C.bar(label, 0..100, color, shownText)` draws a bar (put it inside `<div class="bars">`). `C.spark(values, color)` draws a sparkline.
- Useful CSS classes: `muted`, `row`, `kpis` (3 boxes with `<div><b>value</b><span>label</span></div>`), `feed`, `post`, `log`, `table` with `td.n`.

## Hooks

Use `C.on(name, fn)`:

| Hook | Arguments |
|---|---|
| `init` | Runs before the map is built. |
| `generate` | The map and lots exist, before the default buildings are placed. |
| `start` | Citizens and buildings exist. |
| `newDay(day)`, `newHour(h)`, `tick(dm)` | |
| `citizenTick(i, dm)` | |
| `arrive(i, b, plan)`, `leave(i, b)` | |
| `persona(i)` | Return lines added to the AI system prompt. |
| `replies(i, lowerText, raw)` | Return a phrasebook reply or null. |
| `personSections(i)`, `placeSections(b)` | Return HTML for the Person and Place tabs. |
| `drawWorld(ctx, cam, now)`, `drawOverlay(ctx, cam, now)` | World coordinates: tile × `C.TILE`. |
| `drawStatic(ctx)` | |
| `buildingAdded(b)`, `buildingRemoved(b)` | |
| `born(i, opts)`, `died(i, reason)` | `died` runs before the slot is freed. |
| `event(html, kind, who)` | Every log line. |
| `stats(sample)` | Add fields to the hourly sample `{t, pop, happy, unemp, wealth}` stored in `C.history`. |
| `stats_panel()` | HTML added to the City tab. |
| `stats_chips()` | HTML chips in the top bar, like `<span><b>$1.2M</b> city funds</span>`. |
| `click(tileX, tileY, event)` | Return true to consume a map click (build mode). |

## AI brain

- `C.ask(messages, fallbackText, {wait, name, maxSent, max})` returns model text, or the fallback when no AI is on. Use `wait: false` for background chatter, so it's skipped when the brain is busy.
- `C.persona(i, extra)` builds a system prompt. Keep prompts short, because the models are 0.36B to 1B.
- `C.onTalk = (i, playerText, reply) => {}` is called after each player line. Lives may wrap or replace it.

## Shared module APIs (use these exact names)

**`C.econ`** (economy.js)

```js
companies: [{id, name, b, kind, owner, cash, wage, price, revenue, founded, product, alive}]
companyOf(buildingId) -> company | null
createCompany({name, b, kind, owner, product, cash}) -> company   // ideas.js uses it for startups
funds          // city budget in dollars
pay(from, to, amount)   // from/to: citizen index, 'city', or {company}; returns true if paid
price(kind)    // 'food' | 'goods' | 'rent' ... current price
```

**`C.build`** (build.js)

```js
commission(type, lotOrBlockId, {payer, name, company, onDone}) -> site   // starts a construction site that builders finish over time
demand()       // {res, com, ind, office}: -1..1 demand per zone
```

Build also owns migration in and out of the city and the player's build mode.

**`C.net`** (net.js)

```js
post(i, text, {topic, kind, tags}) -> post
posts          // newest first, capped
trending()     // [{tag, score}]
hype(tag, amount)          // ideas.js uses it to push a product
interest(i, tag) -> 0..1   // how much citizen i follows a topic
```

**`C.ideas`** (ideas.js)

```js
list           // inventions [{id, name, desc, inventor, stage, adoption, effects, company}]
adopted(key) -> bool
```

**`C.lives`** (lives.js)

```js
remember(i, text, imp)
memories(i) -> [{t, text, imp}]
family(i) -> {partner, kids, parents}
```

Lives owns birth, ageing, death, marriage, households and talking to citizens.

## Saving and loading (every module must support this)

The city saves itself in the browser every minute and when the page is hidden, and the next visit carries on from the save. See "saving and loading" in engine.js.

- **The engine saves:** all citizen arrays (`P`, up to `C.count`), every building object (including `b.data`), `C.info`, the log, `C.history`, `C.modSources`/`C.mods`, the seeded RNG, the clock and weather, and the plans in progress. Plans keep their plain fields (`act`, `b`, `until`, `label`, `data`…), but functions such as `onArrive` are dropped. So a plan must still make sense without its callback.
- **Everything must be JSON-safe.** Building `b.data` and `C.info[i]` must be JSON-safe: no functions, no `Map`/`Set`, no references to company or other objects (use ids), and no cycles. If you keep richer objects there, strip them in `save` and rebuild them in `load`.
- **Your module saves its own private state** in the `save` hook. Example: `C.on('save', mods => { mods.econ = {...} })`. Store plain JSON under your module id (`econ`, `build`, `net`, `ideas`, `lives`). Typed arrays can be turned into plain arrays, or packed into base64. Keep it compact: at 10,000 people the whole save should stay a few MB before compression.
- **On load the order is:**
  1. The engine restores its own state.
  2. It sets `C.resumed = true` and `C.savedMods` (the mods object).
  3. It runs the `load` hook with that object: `C.on('load', mods => { const s = mods.econ; ... })`.
  4. It runs the usual `start` hook.
  
  In `start`, when `C.resumed` is true, skip first-time setup such as generating companies, staffing, seeding posts or first projects. Still do runtime-only setup such as caches, UI and timers. If your part of the save is missing (an older save), rebuild sensible state from what the engine restored. Never throw.
- **The engine does not call `newDay`** on resume. Your stored "last processed day" must stay correct so nothing runs twice or gets skipped.
- **The test is a round trip:**
  1. Run some days.
  2. Save with `await City.saves.save('auto')`.
  3. Reload the page. With no `?new`/`?pop` in the address it loads the save.
  4. Check that your module's numbers and lists match.
  5. Keep running for days without errors.
