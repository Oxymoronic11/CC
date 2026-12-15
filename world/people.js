/* Oakhollow people: more villagers (Ida the healer, Wren the carpenter and her children Milo and Tilly),
   health and colds, and things the player can do (buy, give, help, donate).
   Public API: Sim.people (see the bottom of this file). Works alone with core.js; economy.js, society.js
   and mind.js are optional and every use of them is guarded. */
(() => {
  const S = Sim, T = S.TILE;
  const pick = a => a[Math.floor(Math.random() * a.length)];
  const esc = s => S.esc(s);
  const day = () => S.dayOf();
  const P = () => S.player;
  const kids = () => ['milo', 'tilly'].map(id => S.byId[id]).filter(Boolean);
  const ida = () => S.byId.ida || null;
  const mood = (n, amt, why) => { if (S.mood && S.mood.bump) try { S.mood.bump(n, amt, why) } catch (e) { console.error(e) } };
  /* is n standing at (or inside) place loc, not walking? */
  const atPlace = (n, loc) => !n.path.length && (n.inside === loc || (!n.inside && n.act && n.act.loc === loc));

  /* ---------------- buildings and spots (plot coordinates used exactly) ---------------- */
  const [PL0, PL1, PL2, PL3] = S.PLOTS;
  const NEW_BL = [
    PL3 && { id: 'clinic', name: 'Clinic', label: 'the clinic', ...PL3, roof: '#5e9e8a', wall: '#fbf6ee' },
    PL2 && { id: 'workshop', name: 'Workshop', label: "Wren's workshop", ...PL2, roof: '#c2893a', wall: '#e9dcc0' },
    PL0 && { id: 'wrenhome', name: "Wren's cottage", label: "Wren's cottage", ...PL0, roof: '#cf6f95', wall: '#f3e1c7' },
  ].filter(Boolean);
  for (const b of NEW_BL) if (!S.BL.some(x => x.id === b.id)) S.BL.push(b);
  const PLAY_TILES = [[31, 27], [32, 27], [35, 27], [36, 27]];   // inside the tree-free park clearing

  /* ---------------- the new villagers ---------------- */
  const NEW_PEOPLE = [
    { id: 'ida', name: 'Ida', job: 'healer', desc: 'the village healer, who runs the clinic', traits: 'gentle, wise, observant, knows every herb by name, a little stern about getting enough rest',
      home: 'clinic', workAt: 'clinic', work: [8, 17], sleep: [22, 6], fav: 'park', shirt: '#eeeee6', hair: '#8a8580', skin: '#e9c2a0', money: 30, workLabel: 'tending patients at the clinic',
      quips: ['Have you been sleeping enough? You look peaky.', 'Chamomile for nerves, mint for the belly, rest for everything else.', 'A walk a day keeps me out of business.'],
      workMem: ['ground a fresh batch of willow-bark powder', 'bandaged a nasty splinter', 'sorted the drying herbs by smell'],
      react: ['Hm. I hope nobody got hurt.', 'Is that so? Interesting.', 'Well. Everyone keep warm, at least.'] },
    { id: 'wren', name: 'Wren', job: 'carpenter', desc: 'the cheerful carpenter, mother of Milo and Tilly', traits: 'cheerful, tinkering, always whistling, sawdust in her hair, cannot sit still, devoted to her two children',
      home: 'wrenhome', workAt: 'workshop', work: [8, 17], sleep: [22, 6], fav: 'square', shirt: '#d0863a', hair: '#c46a2a', skin: '#f0c9a5', money: 25, workLabel: 'sawing and planing in the workshop',
      quips: ['Measure twice, cut once, whistle the whole time!', 'If it wobbles, I can fix it.', 'Have you met my two little rascals?'],
      workMem: ['built a new chair for the Mossy Mug', 'fixed the wobbly leg on Mira’s desk', 'carved a little wooden boat for Tilly'],
      react: ['Ooh! Well, knock on wood.', 'Ha! That’s a good one.', 'Really? I’ll have to tell the kids.'] },
    { id: 'milo', name: 'Milo', job: 'schoolboy', desc: 'Wren’s nine-year-old son, full of questions', traits: '9 years old, curious, cheeky, loves bugs and tall tales, gets facts slightly wrong',
      home: 'wrenhome', workAt: null, work: [8, 15], sleep: [20, 7], fav: 'dock', shirt: '#2fb0a8', hair: '#c46a2a', skin: '#f0c9a5', money: 1,
      child: true, small: true, noWage: true, workLabel: 'in class',
      quips: ['Are you a wizard? You look like a wizard.', 'Do fish ever get thirsty?', 'Bet you can’t burp the alphabet.', 'How many pockets do you have? I have FOUR.'],
      react: ['Whoa! No way!', 'That’s so cool!', 'I KNEW it!'] },
    { id: 'tilly', name: 'Tilly', job: 'schoolgirl', desc: 'Wren’s seven-year-old daughter, who loves drawing', traits: '7 years old, giggly, imaginative, loves drawing horses, copies her big brother, exaggerates everything',
      home: 'wrenhome', workAt: null, work: [8, 15], sleep: [20, 7], fav: 'park', shirt: '#e86fa0', hair: '#d98a3a', skin: '#f3cfae', money: 1,
      child: true, small: true, noWage: true, workLabel: 'in class',
      quips: ['Do you have a horse? What’s its name?', 'Why is your cloak purple? Is purple your favourite?', 'I can count to a thousand. Almost.', 'Is the moon made of cheese? Milo says yes.'],
      react: ['Woooow!', 'That’s the best thing EVER!', 'Is that true? Really really?'] },
  ];
  for (const p of NEW_PEOPLE) if (!S.PEOPLE.some(x => x.id === p.id)) S.PEOPLE.push(p);
  S.BONDS.push(['wren', 'milo', 9], ['wren', 'tilly', 9], ['milo', 'wren', 8], ['tilly', 'wren', 9], ['milo', 'tilly', 2], ['tilly', 'milo', 3],
    ['ida', 'mira', 5], ['mira', 'ida', 5], ['mira', 'milo', 4], ['mira', 'tilly', 5], ['milo', 'mira', 4], ['tilly', 'mira', 6],
    ['wren', 'gus', 4], ['gus', 'wren', 4], ['pip', 'milo', 4], ['milo', 'pip', 6], ['bea', 'tilly', 4], ['tilly', 'bea', 5], ['ida', 'wren', 2]);

  /* gift favourites; kids love anything sweet (bread) */
  const FAV = { pip: 'stew', bea: 'fish', gus: 'bread', mira: 'veg', tomas: 'fish', fern: 'tool', ida: 'veg', wren: 'tool', milo: 'bread', tilly: 'bread' };
  const ITEM_NAME = { bread: 'a loaf of bread', stew: 'a bowl of stew', tool: 'a fine tool', veg: 'some vegetables', fish: 'a fish', wheat: 'some wheat', iron: 'a lump of iron' };
  const itemName = it => ITEM_NAME[it] || 'some ' + it;

  /* ---------------- health ---------------- */
  const SICK_MULT = 0.6;
  const SICK_LINES = ['Achoo! Sorry. I’ve caught a cold.', 'Sniff… I feel rotten today.', 'My head is full of cotton wool.'];
  function makeSick(n, from) {
    if (!n || n.sick) return false;
    n.sick = { since: S.time, until: S.time + (2 + Math.random()) * 1440, treated: false, mult: SICK_MULT, from: from ? from.id : null };
    applySickMult(n);
    n.health = Math.min(n.health, 85);
    S.remember(n, from ? `I caught a cold from ${from.name}. Achoo!` : 'I have caught a cold. Achoo!', `${n.name} has caught a cold`, 2, 'cold-' + n.id + '-' + day());
    S.bubble(n, pick(SICK_LINES)); mood(n, -6, 'caught a cold');
    S.log(`<b>${esc(n.name)}</b> has caught a cold${from ? ` (from ${esc(from.name)})` : ''}.`);
    return true;
  }
  /* Sick villagers work slower. We multiply n.workMult (never overwrite it) and remember the value we left.
     If another module resets workMult (society.js recomputes it from mood every tick), we multiply again;
     on recovery we divide back only if nobody has reset it since. */
  function applySickMult(n) {
    n.workMult = (typeof n.workMult === 'number' ? n.workMult : 1) * n.sick.mult; n._wmSet = n.workMult;
  }
  function cure(n) {
    if (!n || !n.sick) return;
    const m = n.sick.mult || SICK_MULT; n.sick = null;
    if (typeof n.workMult === 'number' && n.workMult === n._wmSet) { n.workMult /= m; if (Math.abs(n.workMult - 1) < 1e-6) n.workMult = 1 }
    n._wmSet = undefined;
    n.immuneUntil = S.time + 3 * 1440;
    S.remember(n, 'My cold is gone. I feel like myself again!', `${n.name} has got over a cold`, 1, 'well-' + n.id + '-' + day());
    S.bubble(n, pick(['Ahh, I can breathe again!', 'All better!', 'Cold’s gone. Hooray!'])); mood(n, 5, 'got over a cold');
    S.log(`<b>${esc(n.name)}</b> has recovered from a cold.`);
  }
  /* Ida treats n: cures within a day. Costs 3 coins (free for children; Ida takes what they can pay). */
  function treat(n, healer) {
    if (!n || !n.sick || n.sick.treated) return false;
    n.sick.treated = true; n.sick.until = Math.min(n.sick.until, S.time + 360 + Math.random() * 600);
    let paid = 0;
    if (!n.child && healer && healer !== n) { paid = Math.min(3, Math.max(0, Math.floor(n.money || 0))); n.money -= paid; healer.money = (healer.money || 0) + paid }
    if (healer && healer !== n) {
      S.remember(n, `Ida gave me a bitter herbal tonic for my cold${paid ? ` (${paid} coins)` : ''}.`, `${n.name} was treated for a cold at the clinic`, 1, 'treat-' + n.id + '-' + day());
      S.remember(healer, `Treated ${n.name}'s cold with willow bark and honey.`, `Ida treated ${n.name}'s cold`, 0);
      S.bubble(healer, n.child ? `Open wide, ${n.name}. Honey makes it go down easier.` : pick([`Drink all of it, ${n.name}. And then BED.`, `Willow bark and rest, ${n.name}. Doctor’s orders.`]));
      healer.thought = `Treated ${n.name}'s cold.`;
    } else S.remember(n, 'Brewed myself a remedy for this cold.', 'Ida is nursing a cold of her own', 1, 'treat-' + n.id + '-' + day());
    S.log(`<b>${esc(healer ? healer.name : 'Ida')}</b> treated <b>${esc(n.name)}</b>’s cold${paid ? ` for ${paid} coins` : ''}.`);
    mood(n, 3, 'got treated at the clinic');
    return true;
  }
  /* Ida is around when she is awake inside the clinic during opening hours on a working day */
  function clinicOpen() {
    const h = ida(); if (!h || !S.LOC.clinic) return false;
    return h.inside === 'clinic' && !S.isAsleep(h) && !h.path.length && S.inWin(S.hourOf(), h.work) && day() % 7 !== 6;
  }

  /* Sick people: priority 95 (above eat). Clinic if open, otherwise rest at home. Hungry ones fall through to eat. */
  S.addDecider('sick', 95, (n, c) => {
    if (!n.sick || c.night) return null;
    if (n.needs.hunger > 60) return null;
    if (!n.sick.treated && clinicOpen()) {
      const self = n === ida();
      return { kind: 'clinic', loc: 'clinic', until: S.time + 80, label: self ? 'brewing herself a remedy' : 'waiting to see Ida', thought: self ? 'Physician, heal thyself.' : 'I’d better have Ida look at this cold.',
        onTick: (x, dm, act) => {
          if (!clinicOpen() && x !== ida()) return;
          act.data.treat = (act.data.treat || 0) + dm; act.label = x === ida() ? 'brewing herself a remedy' : 'being treated by Ida';
          if (act.data.treat >= 20) { treat(x, x === ida() ? null : ida()); act.stop = true }
        } };
    }
    return { kind: 'rest', loc: n.home, dur: 90, label: 'resting with a cold', thought: pick(['Ugh. Bed, blankets and tea.', 'Ida always says rest is the best medicine.', 'Sniff. I’ll stay in today.']),
      onTick: (x, dm) => { x.needs.energy = Math.min(100, x.needs.energy + 7 / 60 * dm) } };
  });

  /* daily colds: small chance, higher when exhausted, soaked by rain or in poor health */
  S.on('newDay', () => {
    let fresh = 0;
    for (const n of S.P) {
      const ex = (n._minEnergy ?? 100) < 25, wet = (n._soaked || 0) > 45;
      n._minEnergy = n.needs.energy; n._soaked = 0;
      if (n.sick || n.immuneUntil > S.time || fresh >= 2) continue;
      const p = 0.025 + (ex ? 0.05 : 0) + (wet ? 0.06 : 0) + (n.child ? 0.01 : 0) + Math.max(0, 70 - n.health) / 1000;
      if (Math.random() < p) { makeSick(n); fresh++ }
    }
  });
  /* spreading while together (each hour) */
  S.on('newHour', () => {
    for (const a of S.P) if (a.sick && !S.isAsleep(a)) for (const b of S.P)
      if (b !== a && !b.sick && !(b.immuneUntil > S.time) && !S.isAsleep(b) && S.together(a, b) && Math.random() < (b.child ? 0.03 : 0.02)) makeSick(b, a);
  });
  S.on('villagerTick', (n, dm) => {
    if (typeof n.health !== 'number') return;
    const asleep = S.isAsleep(n);
    if (n.sick) {
      if (n.workMult !== n._wmSet) applySickMult(n);
      if (!asleep) n.needs.energy = Math.max(0, n.needs.energy - 2 / 60 * dm);
      n.health = Math.max(n.sick.treated ? 45 : 30, n.health - (n.sick.treated ? 3 : 14) / 1440 * dm);
      if (S.time >= n.sick.until) cure(n);
    } else n.health = Math.min(100, n.health + (asleep ? 30 : 12) / 1440 * dm);
    if (n.needs.energy < (n._minEnergy ?? 100)) n._minEnergy = n.needs.energy;
    if (S.weather === 'rainy' && !n.inside && !asleep) n._soaked = (n._soaked || 0) + dm;
  });

  /* ---------------- Ida: herbs in the morning ---------------- */
  S.addDecider('herbs', 52, (n, c) => {
    if (n.id !== 'ida' || c.rest || c.rain || c.h < 6.5 || c.h >= 8.25 || n._herbDay === c.day) return null;
    n._herbDay = c.day; if (Math.random() < 0.3) return null;
    const loc = S.LOC.herbs && Math.random() < 0.65 ? 'herbs' : 'park';
    return { kind: 'herbs', loc, dur: 35, label: loc === 'park' ? 'gathering herbs in the park' : 'gathering herbs in the garden', thought: 'The dew is still on the chamomile. Perfect.',
      onFinish: x => { if (Math.random() < 0.5) S.remember(x, `Gathered ${pick(['chamomile', 'mint', 'feverfew', 'willow bark', 'elderflower'])} at ${S.LOC[loc].label}.`, `Ida was out gathering herbs early`, 0) } };
  });

  /* ---------------- Wren's dream: a playground in the park ---------------- */
  const PG = { progress: 0, done: false, registered: false };
  const PG_BEAT = { loc: 'park', gist: 'Wren finished building a playground with a swing and a slide by the park bench', say: 'Wren has finished the new playground in the park!',
    mine: 'I finished the playground for the children. My heart is full.', gid: 'playground-done' };
  function completePlayground() {   // idempotent; also the dream's onComplete
    if (PG.done) return; PG.done = true; PG.progress = 100;
    S.redrawStatic();
    for (const k of kids()) { S.remember(k, 'Mum built us a PLAYGROUND! With a SLIDE!', `Wren built a playground in the park`, 2, 'playground-done'); mood(k, 15, 'a new playground!') }
  }
  function addProgress(amt) {
    if (PG.done) return; PG.progress = Math.min(100, PG.progress + amt); if (PG.progress < 100) return;
    const w = S.byId.wren;
    if (PG.registered && w && S.dreams.complete) { try { S.dreams.complete(w, PG_BEAT) } catch (e) { console.error(e) } }   // society.js fires the event
    else { S.fireEvent(Object.assign({ imp: 3 }, PG_BEAT)); if (w) { S.remember(w, PG_BEAT.mine, PG_BEAT.gist, 3, PG_BEAT.gid); mood(w, 15, 'finished the playground') } }
    completePlayground();
  }
  S.addDecider('playground', 45, (n, c) => {
    if (n.id !== 'wren' || PG.done || c.rain || c.night || n.needs.energy < 30 || !S.LOC.playground) return null;
    if (!(c.rest ? c.h >= 10 && c.h < 17 : c.h >= 17 && c.h < 20.5)) return null;
    return { kind: 'build', loc: 'playground', dur: 60, label: 'building a playground in the park', thought: pick(['A swing here, a slide there… the kids will love it.', 'Just one more plank tonight.']),
      onTick: (x, dm) => addProgress(dm / 60 * 7 * (S.econ ? S.econ.efficiency(x) : (x.workMult ?? 1))),
      onFinish: x => { if (!PG.done && Math.random() < 0.6) S.remember(x, `Put up another bit of the playground (${Math.floor(PG.progress)}% done).`, `Wren is building a playground in the park`, 1, 'pg-news') } };
  });

  /* ---------------- the children ---------------- */
  const LESSONS = ['about owls', 'the times tables', 'why the sky is blue', 'how volcanoes work', 'the names of the stars', 'about the old kings', 'how bees make honey'];
  const schoolDay = c => day() % 7 < 5;
  S.addDecider('school', 85, (n, c) => {
    if (!n.child || !schoolDay(c) || c.h < 7.75 || c.h >= 15) return null;
    return { kind: 'school', loc: 'school', until: S.time + S.untilHour(15), label: 'in class', thought: pick(['School again…', 'I hope Miss Mira reads the dragon story!', 'I’m going to sit by the window.']),
      onTick: (x, dm, act) => {
        if (x.needs.hunger > 45 && S.hourOf() >= 11.5) x.needs.hunger = Math.max(0, x.needs.hunger - 3 * dm);   // packed lunch
        if (S.hourOf() >= 15 || S.hourOf() < 7) act.stop = true;   // chats stretch act.until, so the bell rings by the clock
      },
      onFinish: x => { const l = pick(LESSONS); S.remember(x, `Miss Mira taught us ${l} today.`, `${x.name} learned ${l} at school`, 1, 'lesson-' + x.id + '-' + day()) } };
  });
  /* without economy.js, children eat at home (economy.js does this itself) */
  S.addDecider('kidEat', 91, (n, c) => !S.econ && n.child && n.needs.hunger > 60
    ? { kind: 'eat', loc: n.home, dur: 35, label: 'eating at home', data: { food: 75 }, thought: 'Muuum, I’m hungry!' } : null);
  const PLAY = { park: 'playing tag in the park', square: 'splashing at the fountain', dock: 'skipping stones at the dock', playground: 'playing on the swings', home: 'playing indoors' };
  S.addDecider('play', 35, (n, c) => {
    if (!n.child) return null;
    if (c.night || c.h >= 19.5) return { kind: 'leisure', loc: n.home, dur: 30, label: 'getting ready for bed', thought: 'Five more minutes…' };   // never the tavern at night
    const grumpy = typeof n.mood === 'number' && n.mood < -25;
    let loc;
    if (c.rain || grumpy) loc = 'home';
    else if (PG.done && Math.random() < 0.6) loc = 'playground';
    else loc = pick(Math.random() < 0.5 ? [n.fav] : ['park', 'square', 'dock']);
    let until = S.time + 40 + Math.random() * 40;
    if (schoolDay(c) && c.h < 8) until = Math.min(until, S.time + S.untilHour(8));
    return { kind: 'leisure', loc: loc === 'home' ? n.home : loc, until, label: grumpy && !c.rain ? 'sulking at home' : PLAY[loc],
      thought: pick(loc === 'playground' ? ['Wheee!', 'Higher! HIGHER!'] : ['Let’s play!', 'Race you!', 'I’m bored. Let’s go!']) };
  });

  /* kids gossip a lot: extra chances to chat with anyone nearby */
  let kidAcc = 0;
  S.on('tick', dm => {
    kidAcc += dm; if (kidAcc < 5) return; kidAcc = 0;
    for (const k of kids()) {
      if (!S.avail(k)) continue;
      const o = S.P.find(o => o !== k && S.avail(o) && S.together(k, o) && S.time - (k.lastChat[S.pair(k, o)] || -999) >= 50);
      if (!o || Math.random() > 0.3) continue;
      k.lastChat[S.pair(k, o)] = o.lastChat[S.pair(k, o)] = S.time;
      const [a, b] = Math.random() < 0.7 ? [k, o] : [o, k];
      Promise.resolve(S.runChat(a, b)).catch(e => console.error(e)); return;
    }
  });
  /* when kids retell news they get it slightly wrong */
  const EXAG = [
    g => g + ', and it was the biggest one EVER', g => g + ', and everybody screamed', g => 'cross my heart, ' + g,
    g => g.replace(/\b(a|an) /, 'a GIANT '), g => g + ', and there might have been a dragon too', g => g + ', like a hundred times',
    g => g.replace(/\bthree\b/, 'thirty').replace(/\btwo\b/, 'twenty'),
  ];
  const exaggerate = g => { for (let i = 0; i < 4; i++) { const out = pick(EXAG)(g); if (out !== g) return out } return g };
  const BICKER = [['Tilly, you’re on MY side of the path.', 'There’s no sides! You made that up!'], ['I’m telling Mum you ate the last biscuit.', 'Nuh-uh, YOU did! You have crumbs!'],
    ['Race you! Last one there is a soggy turnip!', 'Not fair, you started first!'], ['Your drawing looks like a potato.', 'It’s a HORSE, Milo!']];
  S.on('chatTopic', (a, b, tp) => {
    const lesson = (x, y) => x.id === 'mira' && y.child && x.inside === 'school' && y.inside === 'school';
    if (lesson(a, b)) return { kind: 'lesson', open: pick([`${b.name}, what is seven times eight?`, `${b.name}, can you name a bird that can’t fly?`, `Eyes on your slate, ${b.name}, please.`]),
      answer: pick(['Um… fifty-twelve?', 'A penguin! Or a chicken. Or Pip’s parrot!', 'I AM looking, Miss Mira!']), prompt: `Ask ${b.name}, your little pupil, a question from today's lesson, kindly.` };
    if (lesson(b, a)) return { kind: 'lesson', open: pick(['Miss Mira, do worms have bottoms?', 'Miss Mira, why can’t we have class at the pond?', 'Miss Mira, how many stars are there? Exactly?']),
      answer: pick(['What a question! Let’s look it up together.', 'Hands up next time, please. But… good question.', 'Ask me again after your sums.']), prompt: `Ask your teacher Mira a funny question, like a curious child.` };
    if (a.child && b.child && !tp.mem && Math.random() < 0.6) {
      const [o, r] = pick(BICKER), m = a.id === 'milo';
      return { kind: 'bicker', open: m ? o : r, answer: m ? r : o, prompt: `Tease your sibling ${b.name} about something silly.`, replyHint: 'Your sibling is teasing you. Answer back like a cheeky kid.',
        effects: (x, y) => { x.opinion[y.id] = Math.max(1, (x.opinion[y.id] || 0) - 0.6); y.opinion[x.id] = Math.max(1, (y.opinion[x.id] || 0) - 0.6) } };
    }
    if (a.child && tp.mem && !tp.mem.gist.startsWith(a.name + ' ') && tp.mem.gist.length < 160 && Math.random() < 0.5) {
      const g = exaggerate(tp.mem.gist); if (g !== tp.mem.gist) return { ...tp, mem: Object.assign({}, tp.mem, { gist: g }) };   // same gid and shared 'told' set
    }
    return null;
  });
  /* chatting with someone who has a cold can pass it on */
  S.on('chatAfter', (a, b) => {
    for (const [x, y] of [[a, b], [b, a]]) if (x.sick && !y.sick && !(y.immuneUntil > S.time) && Math.random() < (y.child ? 0.15 : 0.1)) { makeSick(y, x); break }
  });
  /* hearing that the traveler gave someone a gift makes people like the traveler a bit */
  S.on('remember', (n, m) => { if (m.from && /the traveler gave/.test(m.gist || '')) n.opPlayer += 0.5 });

  /* ---------------- start: per-villager state, spots, paths, player wallet ---------------- */
  S.on('init', () => { const p = P(); if (typeof p.money !== 'number') p.money = 20; if (!p.inv) p.inv = {} });
  S.on('start', () => {
    for (const n of S.P) { if (typeof n.health !== 'number') n.health = 88 + Math.random() * 12; if (n.sick === undefined) n.sick = null }
    if (PL1) {   // herb garden on the spare plot, with a path down to the road
      const cx = PL1.x + Math.floor(PL1.w / 2), tiles = [];
      for (let y = PL1.y + 1; y < PL1.y + PL1.h; y++) for (let x = PL1.x; x < PL1.x + PL1.w; x += 2) tiles.push([x + (y % 2), y]);
      S.LOC.herbs = { id: 'herbs', label: 'the herb garden', kind: 'spot', tiles: tiles.filter(([x, y]) => S.walk(x, y)) };
      for (let y = PL1.y + PL1.h; y < 14; y++) if (S.at(cx, y) === S.T.G) S.set(cx, y, S.T.PATH);
    }
    S.LOC.playground = { id: 'playground', label: 'the playground', kind: 'spot', tiles: PLAY_TILES.filter(([x, y]) => S.walk(x, y)) };
    const mira = S.byId.mira;
    if (mira && kids().length) {
      mira.workLabel = 'teaching Milo and Tilly';
      mira.workMem = (mira.workMem || []).concat(['helped Tilly sound out a very long word', 'caught Milo drawing dragons in his sums book', 'answered forty-two questions from Milo before lunch']);
    }
    if (S.dreams && S.dreams.register && S.byId.wren) try {
      S.dreams.register('wren', { text: 'build a playground in the park for the children', short: 'a playground for the children', manual: true,
        progress: () => PG.progress / 100, onComplete: () => completePlayground(), contribute: (n, coins) => addProgress(coins) });   // coins buy timber
      PG.registered = true;
    } catch (e) { console.error(e) }
  });

  /* ---------------- words: persona and phrasebook ---------------- */
  const sickNames = () => S.P.filter(n => n.sick).map(n => n.name);
  const listNames = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
  S.on('persona', n => {
    const out = [];
    if (n.sick) out.push(n.sick.treated ? 'You have a cold, but Ida gave you a remedy and you are on the mend.' : 'You have a nasty cold: sniffly, achy and tired.');
    if (n.id === 'ida') { const s = sickNames().filter(x => x !== 'Ida'); out.push(s.length ? `Sick right now: ${listNames(s)}. You worry about them.` : 'Nobody in the village is sick right now, to your relief.') }
    if (n.id === 'wren') out.push(PG.done ? 'You finished building a playground in the park for your children and are very proud.' : `Your dream is to build a playground in the park for Milo and Tilly; it is ${Math.floor(PG.progress)}% done. You work on it in the evenings.`);
    if (n.child) out.push(`You are a child (${n.id === 'milo' ? '9' : '7'} years old), Wren is your mum and ${n.id === 'milo' ? 'Tilly is your little sister' : 'Milo is your big brother'}. Talk like an excitable kid and ask funny questions.`);
    if (n.id === 'mira' && kids().length) {
      const inClass = kids().filter(k => k.inside === 'school' && k.act && k.act.kind === 'school');
      out.push(`You teach Wren's children Milo (9, full of questions) and Tilly (7, loves drawing horses).${inClass.length ? ` Right now ${listNames(inClass.map(k => k.name))} ${inClass.length > 1 ? 'are' : 'is'} in your class.` : ''}`);
    }
    return out.join('\n');
  });
  S.on('replies', (n, t) => {
    if (n.sick && /how are you|feeling|\b(sick|ill|cold)\b/.test(t)) return n.sick.treated ? 'Still sniffly, but Ida’s tonic is working. Tastes like a boot, though.' : pick(SICK_LINES);
    if (n.id === 'ida') {
      if (/\b(sick|ill|cold|colds|fever|who)\b/.test(t)) { const s = sickNames(); return s.length ? `${listNames(s)} ${s.length > 1 ? 'are' : 'is'} under the weather right now. Rest and warm broth, that’s what I tell them.` : 'Everyone is hale and hearty today, touch wood. Let’s keep it that way.' }
      if (/\b(health|medicine|remedy|herb|herbs|cure|doctor|heal)/.test(t)) return pick(['Willow bark for aches, elderflower for a fever, and sleep for everything. People always forget the sleep.', 'I grow most of my remedies in the herb garden up the east road.', 'Come by the clinic between eight and five if you feel poorly. Not before. I’m picking herbs.']);
      if (/\b(rest|sleep|tired)\b/.test(t)) return 'Eight hours, no less. I’m quite serious about that, traveler.';
    }
    if (n.id === 'wren') {
      if (/playground|swing|slide|dream/.test(t)) return PG.done ? 'It’s finished! Go see the swing by the park bench. The kids haven’t stopped squealing.' : `A playground for Milo and Tilly, by the park bench. It’s about ${Math.floor(PG.progress)}% done. Evenings are for building!`;
      if (/\b(build|wood|carpent|plank|saw|workshop|chair|table)/.test(t)) return pick(['Oak for strength, pine for speed, and a bit of whistling for luck.', 'Bring me anything wobbly and I’ll make it stand straight.', 'The workshop smells of fresh pine. Best smell in the world.']);
      if (/\b(kids|children|milo|tilly)\b/.test(t) && !/where/.test(t)) return 'Milo asks a hundred questions a day and Tilly draws horses on every wall. I wouldn’t trade them for all the timber in the forest.';
    }
    if (n.child) {
      if (/\b(school|class|teacher|lesson|learn)/.test(t)) return pick([`Miss Mira taught us ${pick(LESSONS)}! Did you know that? I knew that already. Kind of.`, 'School is okay. Lunch is the best part.', 'Miss Mira says I ask too many questions. Is that true? Why?']);
      if (/\b(play|game|games|fun|toy|tag|swing)/.test(t)) return PG.done ? 'Wanna race me to the swings? GO!' : pick(['Do you know any good games? I know tag and also super-tag.', 'Mum is building us a PLAYGROUND. With a slide! Probably.', 'Wanna play hide and seek? You count. To a hundred.']);
      if (/\b(old|age)\b/.test(t)) return n.id === 'milo' ? 'I’m nine and three quarters. How old are you? A hundred?' : 'I’m seven! Seven and a half next year. Wait, no.';
      if (/^(hi|hello|hey|howdy|good (morning|afternoon|evening))/.test(t)) return pick(n.quips);
    }
    return null;
  });

  /* ---------------- the player's actions ---------------- */
  const SELLERS = { fern: { at: 'field', item: 'veg' }, pip: { at: 'dock', item: 'fish' } };
  const SELL_LINE = { bakery: 'Here you go, still warm from the oven!', tavern: 'One bowl of stew, hot as dragon’s breath.', smithy: 'A fine tool. HA! It’ll outlive us both!',
    fern: 'Fresh from the ground. Wash them first.', pip: 'Caught it myself this morning… or was it yesterday? Eh, it’s fresh enough.' };
  const ownShop = n => S.econ && S.econ.shops ? Object.keys(S.econ.shops).find(id => S.econ.shops[id].owner === n.id) : null;
  function buyActions(n) {
    const p = P(), E = S.econ, out = []; if (!E || typeof p.money !== 'number') return out;
    const shopId = ownShop(n);
    if (shopId && n.inside === shopId) {
      const sh = E.shops[shopId], item = sh.sells, price = E.price(item), stock = Math.floor((sh.stock[item] || 0) + 1e-9);
      out.push({ label: stock < 1 ? `Buy ${item} (sold out)` : `Buy ${item} · ${price} coins`, disabled: stock < 1 || p.money < price, title: `${stock} left`,
        run: x => { const r = E.buy(p, shopId, item, 1); return r.ok ? SELL_LINE[shopId] : `Sorry, ${r.reason}.` } });
    }
    const s = SELLERS[n.id];
    if (s && atPlace(n, s.at) && n.inv) {
      const price = Math.max(1, Math.ceil(E.price(s.item))), have = Math.floor((n.inv[s.item] || 0) + 1e-9);
      out.push({ label: have < 1 ? `Buy ${s.item} (none yet)` : `Buy ${s.item} · ${price} coins`, disabled: have < 1 || p.money < price,
        run: x => {
          if ((x.inv[s.item] || 0) < 1 || p.money < price) return 'Hm, not right now.';
          x.inv[s.item] -= 1; x.money += price; p.money -= price; p.inv[s.item] = (p.inv[s.item] || 0) + 1;
          return SELL_LINE[x.id];
        } });
    }
    return out;
  }
  const GIFT_FAV_LINE = { pip: 'Stew! You know the way to an old sailor’s heart.', bea: 'A fish! Oh, I’ll make fish pie tonight. You’re a darling.', gus: 'BREAD! HA! You’re all right, traveler.',
    mira: 'Carrots! Did you know they used to be purple? Thank you!', tomas: 'A good fish. I know just the pan for it. Thank you, friend.', fern: 'A proper tool. Now THAT’S a useful gift.',
    ida: 'Fresh greens. Exactly what I tell everyone to eat. Thank you.', wren: 'A tool! Oh, this will be perfect for the playground!', milo: 'BREAD! Is it the sweet kind? It’s the sweet kind!', tilly: 'For me?! I’m going to draw you a horse!' };
  function give(n, what, coins, item) {
    const p = P(), fav = item && FAV[n.id] === item;
    n._gifts = n._gifts && n._gifts.day === day() ? n._gifts : { day: day(), k: 0 };
    const boost = (fav ? 4 : n.child && item ? 3 : 2) / (1 + n._gifts.k * 0.5); n._gifts.k++;
    if (coins) { p.money -= coins; n.money = (n.money || 0) + coins }
    if (item) { p.inv[item] -= 1; if (p.inv[item] <= 0) delete p.inv[item]; n.inv = n.inv || {}; n.inv[item] = (n.inv[item] || 0) + 1 }
    n.opPlayer += boost; mood(n, fav ? 5 : 1, 'got a gift from the traveler');   // society.js adds its own bump for 'gave me'
    S.remember(n, `The traveler gave me ${what}. How kind!`, `the traveler gave ${n.name} ${what}`, 3, S.newGid('pl'), { about: 'player' });
    S.log(`You gave <b>${esc(n.name)}</b> ${esc(what)}.`);
    return fav ? GIFT_FAV_LINE[n.id] : n.child ? pick(['Thank you!! You’re the best!', 'Wow! Can I keep it? I’m keeping it.']) : pick(['Oh, how kind of you!', 'For me? You shouldn’t have. Thank you!', 'Well, isn’t that lovely. Thank you.']);
  }
  const HELP_LINE = { bea: 'Knead it like it owes you money! Thank you, dear.', tomas: 'Extra hands behind the bar. Much obliged.', fern: 'Not bad for a city sort. Thanks.',
    gus: 'HA! Hold the tongs steady… good! Thanks, friend.', mira: 'The children loved having a visitor. Thank you!', pip: 'Eh? Oh, you untangled my line! Thank ye kindly.',
    ida: 'Careful with the foxglove. Good, steady hands. Thank you.', wren: 'Hold that end… perfect! Teamwork!' };
  S.on('dialogActions', n => {
    if (S.isAsleep(n)) return null;
    const p = P(), out = buyActions(n);
    const working = n.act && !n.path.length && (n.act.kind === 'work' || n.act.kind === 'build');
    if (working && typeof p.money === 'number') {
      const recent = n._helpedAt != null && S.time - n._helpedAt < 60;
      out.push({ label: n.act.kind === 'build' ? 'Help build the playground' : 'Help with the work', disabled: recent, title: recent ? 'You helped a moment ago' : 'Earn 3 coins',
        run: x => {
          x._helpedAt = S.time; p.money += 3; x.boostUntil = S.time + 60; x.opPlayer += 1;
          if (x.act && x.act.kind === 'build') addProgress(4);
          S.remember(x, 'The traveler pitched in and helped me with my work.', `the traveler helped ${x.name} with the work`, 1, S.newGid('pl'), { about: 'player' });
          return (HELP_LINE[x.id] || 'Thanks for the help!') + ' Here, 3 coins for your trouble.';
        } });
    }
    if (S.dreams && S.dreams.get && S.dreams.contribute && !n._noDonate) {
      let d = null; try { d = S.dreams.get(n) } catch (e) { d = null }
      const spec = S.dreams.specs && S.dreams.specs[n.id];   // optional peek: skip secret dreams and ones coins can't help
      if (spec && (spec.secret || (!spec.contribute && !spec.money))) d = null;
      if (d && !d.done && d.text) {
        const txt = d.text.length > 42 ? d.text.slice(0, 40) + '…' : d.text;
        out.push({ label: `Donate 5 coins to: ${txt}`, disabled: !(p.money >= 5), title: d.text,
          run: x => {
            const before = p.money; let ok = false;
            try { ok = S.dreams.contribute(x, 5, 'player') } catch (e) { console.error(e) }
            if (!ok) { x._noDonate = true; return 'That’s kind of you, but coins can’t help with this one.' }
            if (p.money === before) p.money -= 5;   // contract: the caller handles the giver's wallet (guard in case it didn't)
            return x.id === 'wren' ? 'Five coins of good timber! The kids will swing on your kindness.' : 'Oh! Thank you. That brings it a little closer.';
          } });
      }
    }
    if (p.inv) for (const it of Object.keys(p.inv)) if (Math.floor(p.inv[it] + 1e-9) >= 1)
      out.push({ label: `Give ${it}${FAV[n.id] === it ? ' ♥' : ''}`, run: x => give(x, itemName(it), 0, it) });
    if (typeof p.money === 'number') out.push({ label: 'Give 5 coins', disabled: p.money < 5, run: x => give(x, '5 coins', 5, null) });
    return out;
  });
  /* economy.js already shows the wallet in the hint bar; show ours only without it */
  S.on('hint', () => {
    const p = P(); if (S.econ || typeof p.money !== 'number') return null;
    const inv = Object.keys(p.inv || {}).filter(k => p.inv[k] >= 1).map(k => `${Math.floor(p.inv[k])} ${k}`);
    return `You: ${Math.floor(p.money)} coins${inv.length ? ' · ' + esc(inv.join(', ')) : ''}`;
  });
  /* refresh the talk buttons when a villager's situation changes (arrives at shop, starts work, prices move) */
  let actAcc = 0, actKey = '';
  S.on('tick', dm => {
    actAcc += dm; if (actAcc < 5) return; actAcc = 0;
    const n = S.talkTo && S.talkTo(); if (!n || !S.ui) return;
    const k = S.collect('dialogActions', n).map(a => a.label + !!a.disabled).join('|');
    if (k !== actKey) { actKey = k; S.renderActions() }
  });

  /* ---------------- side panels ---------------- */
  S.on('inspector', n => {
    if (typeof n.health !== 'number') return '';
    const h = n.health, st = n.sick ? (n.sick.treated ? 'Has a cold, treated by Ida and on the mend.' : 'Has a cold.') : h < 60 ? 'Run down.' : 'Healthy.';
    let extra = '';
    if (n.id === 'wren' && !S.dreams) extra = `<div class="bars">${S.bar('Playground', PG.progress, '#c2893a', Math.floor(PG.progress) + '%')}</div>`;
    return `<h3>Health</h3><div class="bars">${S.bar('Health', h, h < 50 ? '#d0654a' : '#e57a8a')}</div><div class="muted">${st}</div>${extra}`;
  });
  S.on('cards', () => {
    if (!ida()) return null;
    const i = ida(), sick = S.P.filter(n => n.sick);
    const open = clinicOpen() ? `<b>Open.</b> ${esc(i.name)} is ${esc(S.doing(i))}.` : `Closed. ${esc(i.name)} is ${esc(S.doing(i))} at ${esc(S.where(i))}.`;
    const row = n => `<div>${esc(n.name)}: ${n.sick.treated ? 'treated, recovering' : n.act && n.act.kind === 'clinic' ? 'at the clinic' : 'resting, not yet treated'} <span class="muted">(health ${Math.round(n.health)})</span></div>`;
    return { id: 'clinic', title: 'Clinic', html: `<div class="muted">${open} Open 8 AM to 5 PM, Monday to Saturday.</div>
      ${sick.length ? sick.map(row).join('') : '<div>Everyone is healthy.</div>'}
      ${S.dreams ? '' : `<div class="bars">${S.bar('Playground', PG.progress, '#c2893a', Math.floor(PG.progress) + '%')}</div>`}` };
  });

  /* ---------------- drawing ---------------- */
  S.on('drawStatic', c => {
    const cl = S.LOC.clinic;
    if (cl) {   // red cross on the clinic wall
      const wallH = Math.round(cl.h * T * .45), x = (cl.x + cl.w - 1) * T + 12, y = (cl.y + cl.h) * T - wallH / 2;
      c.fillStyle = '#fff'; c.fillRect(x - 9, y - 9, 18, 18); c.fillStyle = '#d33a3a'; c.fillRect(x - 2.5, y - 7, 5, 14); c.fillRect(x - 7, y - 2.5, 14, 5);
    }
    const ws = S.LOC.workshop;
    if (ws) {   // a stack of planks and a sawhorse beside the workshop
      const x = (ws.x + ws.w) * T + 2, y = (ws.y + 1) * T;
      c.fillStyle = '#c9a26b'; for (let k = 0; k < 4; k++) c.fillRect(x, y + k * 5, 18, 4);
      c.fillStyle = '#8a6a3d'; c.fillRect(x + 2, y + 22, 3, 10); c.fillRect(x + 13, y + 22, 3, 10); c.fillRect(x, y + 21, 18, 3);
    }
    const hb = S.LOC.herbs;
    if (hb && PL1) {   // herb beds with a little fence
      const px = PL1.x * T, py = PL1.y * T, w = PL1.w * T, h = PL1.h * T;
      c.fillStyle = '#7a5434'; for (let r = 0; r < 3; r++) c.fillRect(px + 4, py + 6 + r * 23, w - 8, 12);
      const cols = ['#5fa34a', '#9b7fd1', '#f2d45c', '#4f9a6a'];
      for (let r = 0; r < 3; r++) for (let k = 0; k < 11; k++) { c.fillStyle = cols[(r + k) % 4]; c.beginPath(); c.arc(px + 10 + k * 8, py + 12 + r * 23, 3, 0, 7); c.fill() }
      c.strokeStyle = '#a07c50'; c.lineWidth = 2; c.strokeRect(px + 1, py + 1, w - 2, h - 2); c.lineWidth = 1;
      c.font = '600 12px Fredoka, Nunito, sans-serif'; c.textAlign = 'center'; const tw = c.measureText('Herb garden').width + 10;
      c.fillStyle = 'rgba(30,25,15,.72)'; c.beginPath(); c.roundRect(px + w / 2 - tw / 2, py - 14, tw, 16, 5); c.fill(); c.fillStyle = '#fff7e3'; c.fillText('Herb garden', px + w / 2, py - 2);
    }
    if (PG.done) {   // swing frame at x 31-32, slide at x 35-36
      const sx = 31 * T, sy = 26 * T + 6;
      c.strokeStyle = '#7a4f2a'; c.lineWidth = 3; c.beginPath();
      c.moveTo(sx + 2, sy + 30); c.lineTo(sx + 8, sy); c.lineTo(sx + 14, sy + 30); c.moveTo(sx + 34, sy + 30); c.lineTo(sx + 40, sy); c.lineTo(sx + 46, sy + 30);
      c.moveTo(sx + 6, sy + 1); c.lineTo(sx + 42, sy + 1); c.stroke();
      c.strokeStyle = '#555'; c.lineWidth = 1; c.beginPath(); for (const ox of [18, 30]) { c.moveTo(sx + ox - 4, sy + 1); c.lineTo(sx + ox - 4, sy + 20); c.moveTo(sx + ox + 4, sy + 1); c.lineTo(sx + ox + 4, sy + 20) } c.stroke();
      c.fillStyle = '#d0863a'; c.fillRect(sx + 12, sy + 20, 12, 4); c.fillRect(sx + 24, sy + 20, 12, 4);
      const lx = 35 * T + 4, ly = 25 * T + 4;
      c.fillStyle = '#8a6a3d'; c.fillRect(lx, ly, 3, 30); c.fillRect(lx + 10, ly, 3, 30); for (let k = 0; k < 5; k++) c.fillRect(lx, ly + 4 + k * 6, 13, 2);
      c.fillStyle = '#e05a5a'; c.beginPath(); c.moveTo(lx + 13, ly); c.lineTo(lx + 20, ly); c.lineTo(lx + 42, ly + 34); c.lineTo(lx + 34, ly + 36); c.closePath(); c.fill();
    }
  });
  S.on('drawWorld', ctx => {
    if (PG.done || PG.progress <= 0) return;   // a growing pile of timber while Wren builds
    const x = 35 * T + 2, y = 26 * T + 4, k = Math.min(6, 1 + Math.floor(PG.progress / 18));
    ctx.fillStyle = '#c9a26b'; for (let i = 0; i < k; i++) ctx.fillRect(x + (i % 2) * 4, y + 16 - i * 4, 30, 3);
    if (PG.progress > 40) { ctx.strokeStyle = '#7a4f2a'; ctx.lineWidth = 3; ctx.beginPath(); ctx.moveTo(31 * T + 4, 27 * T + 18); ctx.lineTo(31 * T + 10, 26 * T + 8); ctx.lineTo(31 * T + 16, 27 * T + 18); ctx.stroke(); ctx.lineWidth = 1 }
  });
  /* a small red cross above sick villagers (outside, or beside their dot above a building) */
  function cross(ctx, x, y) {
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.fill();
    ctx.fillStyle = '#d33a3a'; ctx.fillRect(x - 1.5, y - 4, 3, 8); ctx.fillRect(x - 4, y - 1.5, 8, 3);
  }
  S.on('drawOverlay', ctx => {
    for (const n of S.P) if (n.sick && !n.inside) cross(ctx, (n.x + .5) * T + 9, (n.y + .5) * T - (n.small ? 18 : 24));
    for (const b of S.BL) {
      const ins = S.P.filter(n => n.inside === b.id);
      ins.forEach((n, i) => { if (n.sick) cross(ctx, b.x * T + b.w * T / 2 - (ins.length - 1) * 8 + i * 16 + 5, b.y * T - 16) });
    }
  });

  /* ---------------- public API ---------------- */
  S.people = {
    health: n => (n && typeof n.health === 'number' ? Math.round(n.health) : 100),
    isSick: n => !!(n && n.sick),
    sick: () => S.P.filter(n => n.sick),
    makeSick, cure, treat, clinicOpen,
    playground: () => ({ progress: PG.progress, done: PG.done }),
    addPlaygroundProgress: addProgress,
  };
})();
