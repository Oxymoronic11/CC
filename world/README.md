# Oakhollow 🏡

A tiny simulated village that keeps living whether you watch or not. Six villagers have their own homes, jobs, needs and memories. They wake up, go to work, get hungry, eat, get lonely, gossip with each other and go to bed. You walk around as a traveler and can talk to any of them.

Open `index.html` in a browser. There's no install and no build step.

## What's simulated

- **Needs.** Every villager gets hungry, tired and lonely over time. Bars in the side panel show how full, rested and social they are.
- **Daily routines.** Each villager has a job, working hours and a bedtime. Bea bakes at dawn, Tomas runs the tavern until midnight, Fern farms, Gus works the forge, Mira teaches and Pip fishes. Sunday is a rest day.
- **Decisions.** When a villager finishes what they're doing, they choose what to do next from their needs, the time, the weather and how much money they have. They might sleep, eat at the tavern or bakery (which costs coins), work, find company or relax at a favourite spot.
- **Memory.** Villagers remember what they did, what they saw and who told them what. Click a villager to read their memories.
- **Gossip.** When two villagers meet, they chat and pass on news. Whatever you tell one villager can spread through the whole village.
- **World events.** Every day something happens: a caravan arrives, a goat escapes, a bard plays at the tavern. Only the villagers nearby see it, and everyone else hears about it later. Some nights are Lantern Night in the square.
- **Day, night and weather.** Rain sends people indoors. At night the windows of homes where someone is still awake are lit.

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
