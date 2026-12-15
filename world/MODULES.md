# How Oakhollow's modules plug in

`core.js` holds the map, clock, villagers, needs, path-finding, chat, the AI "brain", drawing and UI. Feature modules are plain scripts that load **after** `core.js` and **before** `Sim.start()`. Each one adds itself through the `Sim` object. Modules must keep working when another module is missing. Guard with `if (Sim.econ)` and similar checks.

Load order in `index.html`: `core.js`, `economy.js`, `society.js`, `mind.js`, `people.js`, then `Sim.start()`.

## Core facts

- **Time.** `Sim.time` counts game minutes from Monday 00:00. Use `Sim.hourOf()`, `Sim.dayOf()` (0 = Monday), `Sim.fmt()` and `Sim.festival()` (a name or null). `Sim.FEST[day] = 'Name'` adds a festival that night in the square.
- **Villagers.** These live in `Sim.P` (an array) and `Sim.byId`. They are built from `Sim.PEOPLE` at start, so a module may push to `Sim.PEOPLE` before start. Useful fields:
  - `id`, `name`, `job`, `desc`, `traits`, `home`, `workAt`, `work:[startH,endH]`, `sleep:[bedH,wakeH]`, `fav`
  - `shirt`, `hair`, `skin`, `money`, `workLabel`, `quips`, `workMem`, `react`, `worksRestDay`, `small` (drawn smaller)
  - Runtime state: `x`, `y`, `inside` (building id or null), `path`, `act` (`{kind, loc, label, until, data, plan}`), `goal`, `needs:{hunger, energy, social}` (each 0 to 100, higher hunger means hungrier), `mem` (array), `opinion{otherId:number}`, `opPlayer`, `thought`, `chat`, `talking`
- **Places.** `Sim.LOC[id]` is either a building (`kind:'bld'`, `ent:[x,y]`, `label`) or a spot (`kind:'spot'`, `tiles`, `label`). Built in: `bakery`, `tavern`, `smithy`, `school`, `h1`, `h2`, `h3`, `h5`, `square`, `field`, `dock`, `park`.
  - To add a building, push to `Sim.BL` before start: `{id, name, label, x, y, w, h, door:'s'|'n', roof, wall}`. Use one of the free `Sim.PLOTS`; each module claims a different plot index (see below).
- **The player.** `Sim.player` has `{x, y, name}`. Modules may add `money` and `inv`.

## Making villagers act

A decider is `Sim.addDecider(id, priority, (n, ctx) => plan | null)`. It runs whenever a villager is free, highest priority first. `ctx` is `{h, day, rest, rain, night, fest}`. Built-in deciders, by priority: `sleep` 100, `eat` 90, `festival` 70, `work` 50, `social` 30, `leisure` 0. Calling `addDecider` with an existing id replaces that decider.

```js
plan = { kind:'work'|'eat'|'sleep'|'social'|'leisure'|<your own>, loc:'bakery',
         dur: 30 /* minutes after arriving */ or until: Sim.time + 90 /* absolute time */,
         label:'baking bread', thought:'Time to bake.', data:{...},
         onArrive(n, act){ /* return false to cancel */ }, onTick(n, dm, act){}, onFinish(n, act){} }
```

- An `eat` activity lowers hunger by `act.data.food` (default 75) over 35 minutes.
- `Sim.startPlan(n, plan)` interrupts a villager right now. Setting `n.act.stop = true` ends the current activity at the next tick.

## Hooks

Register with `Sim.on(name, fn)`.

| hook | arguments | return value |
|---|---|---|
| `init` | none | Runs at the start of `Sim.start()`, before the map is built. |
| `start` | none | Runs after villagers exist. Set up per-villager state here. |
| `newDay` | `day` | |
| `newHour` | `hour` | |
| `tick` | `dm` (game minutes, at most 0.75) | |
| `villagerTick` | `n, dm, acting` | `acting` means the villager has arrived and is doing `n.act`. |
| `arrive` / `finish` | `n, act` | |
| `remember` | `n, mem` | Runs after any memory is stored. |
| `chatTopic` | `a, b, defaultTopic` | A topic to override the default, or null. A topic may carry `open`, `answer` (phrasebook lines), `prompt` (instruction to the model for `a`), `replyHint` (extra instruction for `b`), `effects(a, b, l1, l2)`, `noMemory` and `noSocial`. |
| `chatAfter` | `a, b, topic, l1, l2` | |
| `persona` | `n` | Extra lines for the model's system prompt (string). |
| `replies` | `n, lowerText, rawText` | A phrasebook reply string, or null to pass. |
| `inspector` | `n` | An HTML section for the selected villager. Use `<h3>` for titles and `Sim.bar(label, value0to100, color, shownText)` inside `<div class="bars">`. Escape text with `Sim.esc`. |
| `cards` | none | `{id, title, html}`: an extra card in the side column, refreshed about twice a second. |
| `dialogActions` | `n` | `[{label, title?, disabled?, run(n) -> optional reply text}]`: buttons in the talk panel. |
| `hint` | none | A short HTML string shown at the right of the hint bar (for example, the player's wallet). |
| `drawStatic` | `c` (2D context of the background) | Call `Sim.redrawStatic()` after a lasting change, for example a new building feature. |
| `drawWorld` / `drawOverlay` | `ctx, now` | `drawWorld` draws under people and the night shade. `drawOverlay` draws over them. |
| `playerTalkEnd` | `n, saidLines` | |

## Other helpers

- `Sim.remember(n, text, gist, imp, gid?, extra?)`: `text` is first person; `gist` is third person, so anyone can retell it. Gossip spreads while `imp >= 1`, and each retelling lowers it by one. Use a shared `gid` so the same news isn't stored twice.
- `Sim.fireEvent({loc, gist, say, imp?, tag?})`: villagers nearby witness it, and it's logged.
- `Sim.log(html)`, `Sim.bubble(n, text)`, `Sim.flash(text)`.
- `Sim.speak(n, messages, fallbackText, wait)`: asks the AI brain and returns its text, or the fallback. With `wait = false` it gives up when the brain is busy, which suits background chatter. With `wait = true` it queues, which suits plans, reflections and replies to the player.
- `Sim.persona(n, extra)` builds the system prompt. A module may set `Sim.retrieve = (n, query) => memories[]` to choose which memories go into it.
- `Sim.runChat(a, b, topic?)`, `Sim.isAsleep(n)`, `Sim.avail(n)`, `Sim.together(a, b)`, `Sim.where(n)`, `Sim.doing(n)`, `Sim.pick`, `Sim.clamp`, `Sim.esc`, `Sim.cap`.
- `Sim.renderActions()` redraws the talk-panel buttons.

## Shared APIs between modules (keep these names)

### `Sim.econ` (economy.js)

```js
Sim.econ.items                 // ['wheat','veg','fish','bread','stew','tool','iron']
Sim.econ.shops                 // {bakery:{owner:'bea', sells:'bread', stock:{bread, wheat}}, tavern:{owner:'tomas', sells:'stew', stock:{stew, veg, fish}}, smithy:{owner:'gus', sells:'tool', stock:{tool, iron}}}
Sim.econ.price(item)           // current price in coins (rises when stock is scarce)
Sim.econ.buy(buyer, shopId, item, qty)   // buyer = villager or Sim.player (needs .money and .inv). Returns {ok, qty, paid, reason}
Sim.econ.sell(seller, shopId, item, qty) // returns {ok, qty, got, reason}
Sim.econ.field                 // {growth: 0..100}
Sim.econ.efficiency(n)         // work multiplier. It also multiplies by n.workMult (set by others, default 1)
```

Every villager gets `n.inv = {item: count}`. Children (`n.child === true`) eat at home for free.

### `Sim.mood` and `Sim.dreams` (society.js)

```js
n.mood                          // -100..100
Sim.mood.bump(n, amount, reason)
Sim.mood.word(n)                // 'cheerful' | 'content' | 'so-so' | 'grumpy' | 'miserable'
Sim.dreams.register(villagerId, {text, progress(n) -> 0..1, decider?(n, ctx) -> plan|null, onComplete?(n)})
Sim.dreams.get(n)               // {text, done, progress}
Sim.dreams.contribute(n, coins, fromWho) // for fundraising dreams; returns true if accepted
```

### `Sim.mind` (mind.js)

```js
n.plan                          // today's plan sentence
n.beliefs                       // [{t, text}], newest first
Sim.mind.addAppointment(n, {loc, at /* absolute time */, with /* 'player' or villager id */, why})
```

### `Sim.people` (people.js)

```js
Sim.people.health(n)            // 0..100; sick villagers stay home
Sim.player.money, Sim.player.inv
```

Plots: economy.js uses none, society.js uses none, people.js may use all four `Sim.PLOTS`.
