# Oakhollow 🏡

A tiny simulated village that keeps living whether you watch or not. Six villagers have their own homes, jobs, needs and memories. They wake up, go to work, get hungry, eat, get lonely, gossip with each other and go to bed. You walk around as a traveler and can talk to any of them.

Open `index.html` in a browser, keeping all the `.js` files next to it. There's no install and no build step.

## What's simulated

- **Ten villagers.** Bea the baker, Tomas the tavern keeper, Fern the farmer, Gus the blacksmith, Mira the teacher, Pip the old sailor, Ida the healer, Wren the carpenter, and Wren's kids Milo and Tilly.
- **Needs and routines.** Everyone gets hungry, tired and lonely. They work their own hours, the kids go to school, and Sunday is a rest day.
- **A real economy** (`economy.js`).
  - Fern harvests wheat and veg from a field that regrows, and Pip catches fish. They walk their goods to the bakery and the tavern and sell them.
  - Bea turns wheat into bread, Tomas turns veg and fish into stew, and Gus forges tools from iron brought in by a supply cart.
  - Prices rise when stock is scarce. Shops can run out, and when they do the news spreads as gossip.
- **Moods and relationships** (`society.js`).
  - Moods follow needs, weather, festivals and events.
  - Grumpy villagers snap at each other, and arguments become gossip. Old friends can make up.
- **Life dreams.** Each villager chases one:
  - Bea's café tables
  - Fern's new plough
  - Gus's secret necklace for Mira
  - Mira's school library
  - Pip's legendary catfish
  - Tomas's village feast
  - Wren's playground
  Each dream changes what that villager does, and finishing one changes the map.
- **Inner lives** (`mind.js`).
  - Each villager makes a plan every morning and reflects every night, building up beliefs that change their behaviour.
  - Memories that matter (recent, important or on topic) are picked for the AI prompt.
  - Villagers keep appointments, including ones you make with them ("meet me at the square at 5pm"). If you don't show up, they'll tell people.
- **Health and family** (`people.js`). Colds spread through contact. Ida treats people at the clinic, and Milo and Tilly exaggerate every piece of gossip.
- **Things you can do.** You can buy bread, stew, tools, veg and fish, and give gifts. You can help with work for coins or donate to someone's dream. People hear about your kindness, and about broken promises.
- **World events, day and night, weather, Lantern Night.**

## How the code is laid out

`core.js` is the engine: map, clock, needs, walking, chat, the AI brain and drawing. The other four files are plug-in modules that hook into it. [MODULES.md](MODULES.md) describes the plug-in points, so you can add your own module.

## Where the words come from

What villagers **do** comes from simple rules (needs plus routines). What they **say** comes from a "brain" you can switch in the panel on the right:

1. **Built-in phrasebook.** This is the default. It's instant and works everywhere.
2. **Tiny AI in your browser.** It uses [WebLLM](https://github.com/mlc-ai/web-llm) to run a small language model (Qwen 2.5 0.5B, SmolLM2 360M or Llama 3.2 1B) on your graphics card. The model downloads once (a few hundred MB) and needs Chrome or Edge on a computer.
3. **Your own model server.** Paste the address of any server that speaks the OpenAI chat format, for example `http://localhost:8000/v1/chat/completions`. This is how a homemade LLM can plug in. The server has to allow CORS from the page.

If the AI fails or is slow, the villager falls back to the phrasebook, so the village never freezes.

### Plugging in a model from code

Every line a villager says goes through one function. From the browser console, or from a script, you can call:

```js
TownBrain.useCustom(async (messages) => {
  // messages = [{role: "system", content: "...who you are, what you remember..."},
  //             {role: "user", content: "..."}]
  return "the villager's reply";
});
```

The system message includes the villager's personality, the time, the weather, what they're doing, how they feel and their last eight memories, so even a very small model has something to work with.

## Controls

- **Walk:** WASD or the arrow keys, or tap or click the map.
- **Talk:** walk up to someone and press **E**, or click them. You can also talk to someone who's inside a building by standing at its door.
- **Leave a chat:** press **Esc**, click Goodbye or just walk away.
- **Time:** Pause, 1×, 5× and 20×. **Space** pauses.
