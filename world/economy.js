/* Oakhollow economy: goods that physically move between people.
   Fern grows wheat and veg, Pip fishes, Bea bakes, Tomas cooks stew, Gus forges tools.
   Producers carry goods to shops on foot; villagers buy meals with coins.
   Public API: Sim.econ (see MODULES.md). Works alone with core.js; other modules are optional. */
(() => {
  const S = Sim;

  /* ---------------- data ---------------- */
  const items = ['wheat', 'veg', 'fish', 'bread', 'stew', 'tool', 'iron'];
  const shops = {
    bakery: { owner: 'bea',   sells: 'bread', stock: { bread: 10, wheat: 5 } },
    tavern: { owner: 'tomas', sells: 'stew',  stock: { stew: 8, veg: 3, fish: 2 } },
    smithy: { owner: 'gus',   sells: 'tool',  stock: { tool: 2, iron: 2 } },
  };
  const SHOP_OF = { bread: 'bakery', wheat: 'bakery', stew: 'tavern', veg: 'tavern', fish: 'tavern', tool: 'smithy', iron: 'smithy' };
  const BASE   = { bread: 3, stew: 5, tool: 9, wheat: 2, veg: 2, fish: 3, iron: 3 };   // normal price
  const TARGET = { bread: 12, stew: 10, tool: 2, wheat: 6, veg: 5, fish: 4, iron: 4 }; // "comfortable" stock
  const CAP    = { bread: 16, stew: 14, tool: 5 };                                     // makers stop here
  const RETAIL = { bread: 1, stew: 1, tool: 1 };
  const FOOD   = { stew: 85, bread: 65, fish: 55, veg: 45, scraps: 25 };              // hunger relief per meal
  const OPEN   = { bakery: [5, 18], tavern: [7, 23] };
  const ROUTES = [ ['wheat', 'bakery', 3, 0], ['veg', 'tavern', 3, 1], ['fish', 'tavern', 3, 1] ]; // item, shop, min to sell, keep
  const field = { growth: 70 };
  let fishLuck = 1;
  const sales = []; // {t, kind:'meal'|'delivery'|'tool'}

  /* ---------------- helpers ---------------- */
  const fl = v => Math.floor(v + 1e-9);
  const mood = (n, amt, why) => { if (S.mood && S.mood.bump) try { S.mood.bump(n, amt, why) } catch (e) { console.error(e) } };
  const owner = id => { const sh = shops[id]; return sh ? (S.byId[sh.owner] || S.P.find(o => o.workAt === id) || null) : null };
  const ownedShop = n => Object.keys(shops).find(id => owner(id) === n) || null;
  const shopName = id => (S.LOC[id] && S.LOC[id].label) || id;
  const invText = inv => { const l = Object.keys(inv || {}).filter(k => fl(inv[k]) >= 1).map(k => `${fl(inv[k])} ${k}`); return l.join(', ') };
  const day = () => S.dayOf();
  const knowsOut = (n, id) => n.mem.some(m => m.gid === 'out-' + id + '-' + day());
  const skipped = (n, id) => n.econSkip && n.econSkip[id] > S.time;
  const skip = (n, id, mins) => { (n.econSkip = n.econSkip || {})[id] = S.time + mins };
  const recent = kind => sales.filter(s => s.kind === kind && s.t > S.time - 1440).length;
  const note = kind => { sales.push({ t: S.time, kind }); if (sales.length > 300) sales.shift() };
  const ensure = n => { if (!n.inv) n.inv = {}; if (typeof n.money !== 'number') n.money = 0 };

  /* Retail prices are whole coins; wholesale prices move in half coins.
     Scarce stock pushes the price up to 1.6x, plenty pulls it down to 0.6x. */
  function price(item) {
    const id = SHOP_OF[item]; if (!id) return 0;
    const stock = shops[id].stock[item] || 0, f = S.clamp(1 + 0.6 * (1 - stock / TARGET[item]), RETAIL[item] ? 0.8 : 0.6, 1.6);
    return RETAIL[item] ? Math.max(1, Math.round(BASE[item] * f)) : Math.max(0.5, Math.round(BASE[item] * f * 2) / 2);
  }

  /* When a shop sells its last unit, the owner knows; the news then spreads as gossip. */
  function noteOut(id) {
    const o = owner(id), item = shops[id].sells; if (!o) return;
    S.remember(o, `My shop ran out of ${item} today.`, `${shopName(id)} ran out of ${item} today`, 2, 'out-' + id + '-' + day());
  }

  function buy(buyer, id, item, qty) {
    const sh = shops[id], fail = reason => ({ ok: false, qty: 0, paid: 0, reason });
    if (!buyer || !sh || !(item in sh.stock)) return fail('not sold here');
    ensure(buyer);
    const want = Math.max(1, fl(qty || 1)), have = fl(sh.stock[item]);
    if (have < 1) return fail('out of stock');
    const own = owner(id), free = buyer === own, unit = price(item);
    let q = Math.min(want, have);
    if (!free) q = Math.min(q, fl(buyer.money / unit));
    if (q < 1) return fail('not enough money');
    const paid = free ? 0 : q * unit;
    sh.stock[item] -= q; buyer.money -= paid; if (own && !free) own.money += paid;
    buyer.inv[item] = (buyer.inv[item] || 0) + q;
    if (sh.stock[item] < 1 && RETAIL[item]) noteOut(id);
    return { ok: true, qty: q, paid, reason: q < want ? 'partial' : '' };
  }

  function sell(seller, id, item, qty) {
    const sh = shops[id], fail = reason => ({ ok: false, qty: 0, got: 0, reason });
    if (!seller || !sh || !(item in sh.stock) || RETAIL[item]) return fail('not bought here');
    ensure(seller);
    const have = fl(seller.inv[item] || 0), want = Math.min(qty == null ? have : fl(qty), have);
    if (want < 1) return fail('nothing to sell');
    if (sh.stock[item] >= TARGET[item] * 2) return fail('the shop is well stocked');
    const own = owner(id), unit = price(item);
    let q = want;
    if (own && own !== seller) q = Math.min(q, fl(own.money / unit));
    if (q < 1) return fail('shop cannot afford it');
    const got = own === seller ? 0 : q * unit;
    if (own && own !== seller) own.money -= got;
    seller.money += got; seller.inv[item] -= q; sh.stock[item] += q;
    return { ok: true, qty: q, got, reason: q < want ? 'partial' : '' };
  }

  const efficiency = n => (typeof n.workMult === 'number' ? n.workMult : 1) * (n.boostUntil > S.time ? 1.5 : 1);

  S.econ = { items, shops, price, buy, sell, field, efficiency, sales, owner, FOOD };

  /* ---------------- setup ---------------- */
  S.on('start', () => {
    const p = S.player;
    if (typeof p.money !== 'number') p.money = 20;
    if (!p.inv) p.inv = {};
    for (const n of S.P) {
      ensure(n);
      if (n.workAt === 'field' && typeof n.tool !== 'number') n.tool = 55; // a well-used hoe
      if (!n.child && !ownedShop(n) && n.inv.bread == null) n.inv.bread = 1; // a loaf in every pantry
    }
  });

  /* ---------------- production (while at work) ---------------- */
  const perHour = (n, rate, dm) => rate * efficiency(n) * dm / 60;
  function produce(n, dm) {
    const w = n.workAt, rain = S.weather === 'rainy';
    if (w === 'field') {
      if (field.growth < 12) {
        if (!n.econ_bare || n.econ_bare !== day()) {
          n.econ_bare = day(); S.bubble(n, 'Field’s picked bare. Nothing ready to harvest.');
          S.remember(n, 'The field is picked bare; nothing is ready to harvest.', `${n.name}'s field is picked bare, so little wheat or veg is coming`, 2, 'lowfield-' + day());
          mood(n, -4, 'the field is bare');
        }
        return;
      }
      const mult = (n.tool > 0 ? 1 : 0.5) * (n.plough ? 1.6 : 1) * (0.3 + 0.7 * field.growth / 100) * (field.growth < 25 ? 0.5 : 1); // goes easy on a thin field
      // she leaves crops standing when she can't sell what she already carries
      const wheat = (n.inv.wheat || 0) < 12 ? perHour(n, 0.65, dm) * mult : 0, veg = (n.inv.veg || 0) < 10 ? perHour(n, 0.5, dm) * mult : 0;
      n.inv.wheat = (n.inv.wheat || 0) + wheat; n.inv.veg = (n.inv.veg || 0) + veg;
      field.growth = Math.max(0, field.growth - (wheat + veg) * 4);
      if (typeof n.tool === 'number') n.tool = Math.max(0, n.tool - (wheat + veg) * 1.1);
    } else if (w === 'dock') {
      if (Math.random() < 0.02 * dm) n.inv.fish = (n.inv.fish || 0) + efficiency(n) * fishLuck * (rain ? 1.3 : 1) * (0.4 + Math.random() * 0.7);
    } else if (w === 'bakery') {
      const st = shops.bakery.stock;
      if (st.bread >= CAP.bread) return;
      if (st.wheat < 0.05) {
        if (st.bread >= 4) return;                       // shelves are fine; she'll bake when wheat comes
        const gid = 'nowheat-' + day();
        if (S.remember(n, 'The bakery ran out of wheat, so I couldn’t bake.', `the bakery has run out of wheat, so ${n.name} can't bake`, 2, gid)) {
          S.bubble(n, 'No wheat! How am I meant to bake?'); mood(n, -6, 'no wheat to bake with');
          S.log(`<b>${S.esc(n.name)}</b> has no wheat left to bake with.`);
        }
        return;
      }
      const used = Math.min(st.wheat, perHour(n, 0.8, dm));
      st.wheat -= used; st.bread = Math.min(CAP.bread, st.bread + used * 3);
    } else if (w === 'tavern') {
      const st = shops.tavern.stock; if (st.stew >= CAP.stew) return;
      const b = perHour(n, 0.6, dm);
      if (st.veg >= b && st.fish >= b) { st.veg -= b; st.fish -= b; st.stew += b * 4 }
      else if (st.veg >= b) { st.veg -= b; st.stew += b * 2 }            // veg alone: thinner stew
      else if (st.fish >= b) { st.fish -= b; st.stew += b * 2 }          // fish soup
      st.stew = Math.min(CAP.stew, st.stew);
    } else if (w === 'smithy') {
      const st = shops.smithy.stock, made = Math.min(st.iron, perHour(n, 0.25, dm), Math.max(0, CAP.tool - st.tool));
      st.iron -= made; st.tool += made;
      n.money += perHour(n, 2.0, dm);                                  // odd repair jobs
    } else if (w === 'school') {
      n.money += perHour(n, 1.4, dm);                                  // paid by the village
    } else if (!n.noWage) {
      n.money += perHour(n, 1.0, dm);                                  // any other job
    }
  }
  S.on('villagerTick', (n, dm, acting) => {
    ensure(n);
    if (acting && n.act && n.act.kind === 'work') produce(n, dm);
  });

  /* ---------------- field, supply cart, daily upkeep ---------------- */
  S.on('newHour', h => {
    // rain helps; a picked-over field bounces back faster than a full one
    field.growth = Math.min(100, field.growth + (S.weather === 'rainy' ? 1.5 : S.weather === 'cloudy' ? 0.6 : 0.5) * (1.6 - field.growth / 100));
    if (h === 7 && day() % 2 === 0) {                       // iron cart every other morning
      const g = owner('smithy'), unit = 2.5 + Math.random();
      const room = Math.max(0, 6 - fl(shops.smithy.stock.iron)); // only what the forge needs
      const q = g ? Math.min(4, room, fl(g.money / unit)) : 0;
      if (q > 0) {
        g.money -= q * unit; shops.smithy.stock.iron += q;
        S.log(`The supply cart dropped off ${q} iron at the smithy. ${S.esc(g.name)} paid ${Math.round(q * unit)} coins.`);
      } else S.log('The supply cart passed the smithy without stopping.');
    }
  });
  S.on('newDay', () => {
    const b = shops.bakery.stock, t = shops.tavern.stock;
    b.bread *= 0.7; t.stew *= 0.7;                         // stale loaves and old stew go to the pigs
    fishLuck = 0.3 + Math.random() * 1.2;                  // some days the fish just aren't biting
    for (const n of S.P) {
      ensure(n);
      if (n.inv.fish > 4) n.inv.fish = 4;                   // fish does not keep
      const mine = ownedShop(n);
      const cost = (mine ? 1 : 0) + 0.1 * Math.max(0, n.money - 50);   // firewood, rent, household
      n.money = Math.max(0, n.money - cost);
    }
  });

  /* A mug of cider when relaxing at the tavern sends coins back to the tavern keeper. */
  S.on('arrive', (n, act) => {
    if (act.loc !== 'tavern' || (act.kind !== 'social' && act.kind !== 'leisure') || n.child || n.saving) return;
    const o = owner('tavern'); if (!o || o === n || n.money < 15) return;
    const cost = n.money > 40 ? 2 : 1; n.money -= cost; o.money += cost; note('drink');
  });

  /* ---------------- trade on foot (decider, priority 80) ---------------- */
  S.addDecider('trade', 80, (n, c) => {
    if (n.child || c.night || c.h < 7 || c.h >= 19 || !n.inv) return null;
    // farmers replace a worn-out hoe
    if (typeof n.tool === 'number' && n.tool < 30 && !skipped(n, 'smithy') && fl(shops.smithy.stock.tool) >= 1 && n.money >= price('tool') + 4)
      return { kind: 'trade', loc: 'smithy', dur: 10, label: 'buying a new hoe', thought: 'This hoe is falling apart. Time for a new one.',
        onArrive: x => {
          const r = buy(x, 'smithy', 'tool', 1);
          if (!r.ok) { skip(x, 'smithy', 600); S.bubble(x, 'No hoes for sale? Bother.'); return false }
          x.inv.tool -= 1; x.tool = 100; note('tool');
          S.log(`<b>${S.esc(x.name)}</b> bought a new hoe at the smithy for ${Math.round(r.paid)} coins.`);
          S.remember(x, `Bought a new hoe from the smithy for ${Math.round(r.paid)} coins.`, `${x.name} bought a new hoe at the smithy`, 1);
        } };
    if (n.workAt !== 'field' && n.workAt !== 'dock') return null;
    const done = !S.inWin(c.h, n.work);
    for (const [item, shop, min, keep] of ROUTES) {
      const q = fl((n.inv[item] || 0) - keep);
      if (q < 1 || (q < min && !done) || skipped(n, shop)) continue;
      return { kind: 'trade', loc: shop, dur: 10, label: `taking ${item} to ${shopName(shop)}`, thought: `Got ${q} ${item} to sell.`,
        onArrive: x => {
          const r = sell(x, shop, item, q), o = owner(shop);
          if (!r.ok) {
            skip(x, shop, 240);
            S.remember(x, `Couldn't sell my ${item} at ${shopName(shop)}: ${r.reason}.`, `${shopName(shop)} couldn't buy ${x.name}'s ${item}`, 1);
            return false;
          }
          note('delivery');
          S.log(`<b>${S.esc(x.name)}</b> sold ${r.qty} ${item} to ${S.esc(shopName(shop))} for ${Math.round(r.got)} coins.`);
          if (r.reason === 'partial' && o) {
            skip(x, shop, 180);
            S.remember(x, `${o.name} could only afford ${r.qty} of my ${item}.`, `${o.name} was short of coins and couldn't buy all of ${x.name}'s ${item}`, 1);
          }
        } };
    }
    return null;
  });

  /* ---------------- meals (replaces core 'eat') ---------------- */
  function shopMeal(n, shop, item) {
    return { kind: 'eat', loc: shop, dur: 35, label: item === 'stew' ? 'eating stew' : 'eating fresh bread', data: { food: FOOD[item] },
      thought: S.pick(['My stomach is growling.', 'I could eat a horse.', item === 'stew' ? 'A bowl of Tomas’s stew, I think.' : 'Something from the bakery.']),
      onArrive: (x, act) => {
        const r = buy(x, shop, item, 1);
        if (!r.ok) {
          if (r.reason === 'out of stock') {
            S.remember(x, `Went to ${shopName(shop)} but there was no ${item} left.`, `${shopName(shop)} ran out of ${item} today`, 2, 'out-' + shop + '-' + day());
            S.bubble(x, `No ${item} left?!`); mood(x, -4, `${shopName(shop)} was out of ${item}`);
          }
          skip(x, shop, 90); return false;
        }
        x.inv[item] -= 1; act.data.food = FOOD[item]; note('meal');
        // a loaf or two for the pantry when there's money to spare
        if (item === 'bread' && !x.saving && x !== owner(shop) && (x.inv.bread || 0) < 2 && x.money > price('bread') * 3 + 10) buy(x, shop, 'bread', 1 + (Math.random() < 0.4 ? 1 : 0));
      } };
  }
  function homeMeal(n, why) {
    return { kind: 'eat', loc: n.home, dur: 35, label: 'eating at home', data: { food: FOOD.scraps },
      thought: why || S.pick(['Something from the pantry will do.', 'I’ll eat at home today.']),
      onArrive: (x, act) => {
        if (x.child) { act.data.food = 70; return }
        const it = ['bread', 'fish', 'veg'].find(i => (x.inv[i] || 0) >= 1);
        if (it) { x.inv[it] -= 1; act.data.food = FOOD[it]; act.label = `eating ${it === 'fish' ? 'fried fish' : it === 'veg' ? 'boiled veg' : 'bread'} at home`; return }
        act.data.food = FOOD.scraps; act.label = 'scraping together some scraps';
        if (S.remember(x, 'Had nothing but scraps to eat.', `${x.name} had nothing but scraps to eat`, 1, 'scraps-' + x.id + '-' + day())) mood(x, -5, 'ate scraps');
      } };
  }
  S.addDecider('eat', 90, (n, c) => {
    if (n.needs.hunger <= 60) return null;
    ensure(n);
    if (n.child) return homeMeal(n, 'Home for something to eat.');
    const mine = ownedShop(n), sells = mine && shops[mine].sells;
    if (mine && FOOD[sells] && fl(shops[mine].stock[sells]) >= 1 && !skipped(n, mine)) return shopMeal(n, mine, sells);
    if (S.people && S.people.health && S.people.health(n) < 30) return homeMeal(n, 'I feel poorly. Something at home.');
    const pantry = ['bread', 'fish', 'veg'].some(i => (n.inv[i] || 0) >= 1);
    const can = (shop, item) => S.inWin(c.h, OPEN[shop]) && !knowsOut(n, shop) && !skipped(n, shop) && n.money >= price(item);
    const stew = can('tavern', 'stew'), bread = can('bakery', 'bread'), r = Math.random();
    if (n.saving) {                                         // saving up: cheapest first
      if (pantry) return homeMeal(n, 'Saving my coins. I’ll eat at home.');
      if (bread) return shopMeal(n, 'bakery', 'bread');
    }
    if (pantry && (n.money < 8 || r < 0.25)) return homeMeal(n);
    // bread for breakfast and often at lunch; stew is the heartier evening choice
    if (bread && (c.h < 11 || !stew || (n.fav !== 'tavern' && r < 0.6))) return shopMeal(n, 'bakery', 'bread');
    if (stew) return shopMeal(n, 'tavern', 'stew');
    if (bread) return shopMeal(n, 'bakery', 'bread');
    return homeMeal(n, pantry ? null : 'Nothing for it but scraps at home.');
  });

  /* ---------------- UI: card, inspector, hint ---------------- */
  S.on('cards', () => {
    const row = (id, extra) => {
      const sh = shops[id], o = owner(id), s = sh.sells;
      return `<div style="margin:4px 0"><b>${S.esc(S.cap(shopName(id)))}</b>${o ? ` <span class="muted">(${S.esc(o.name)})</span>` : ''}<br>
        ${fl(sh.stock[s])} ${s} at ${price(s)}c${extra.map(i => ` · ${fl(sh.stock[i])} ${i} <span class="muted">(buys at ${price(i)}c)</span>`).join('')}</div>`;
    };
    const carry = S.P.filter(n => n.inv && (n.workAt === 'field' || n.workAt === 'dock')).map(n => {
      const t = invText({ wheat: n.inv.wheat, veg: n.inv.veg, fish: n.inv.fish }); return `${S.esc(n.name)}: ${t || 'nothing'}`;
    }).join(' · ');
    return { id: 'econ', title: 'Shops and stock', html:
      row('bakery', ['wheat']) + row('tavern', ['veg', 'fish']) + row('smithy', ['iron']) +
      `<div class="bars">${S.bar('Field', field.growth, '#9bbf4a', fl(field.growth) + '%')}</div>
       <div class="muted">Carrying: ${carry || 'nobody'}</div>
       <div class="muted">Last 24h: ${recent('meal')} meals sold, ${recent('delivery')} deliveries${recent('tool') ? `, ${recent('tool')} tools` : ''}.</div>` };
  });
  S.on('inspector', n => {
    if (!n.inv) return '';
    const t = invText(n.inv);
    return `<h3>Goods</h3><div class="muted">${t ? S.esc(t) : 'Nothing in the pantry or pockets.'}</div>` +
      (typeof n.tool === 'number' ? `<div class="bars">${S.bar('Hoe', n.tool, n.tool < 30 ? '#d0654a' : '#a08a5a', fl(n.tool) + '%')}</div>` : '');
  });
  S.on('hint', () => {
    const p = S.player; if (typeof p.money !== 'number') return null;
    const t = invText(p.inv);
    return `${fl(p.money)} coins${t ? ' · ' + S.esc(t) : ''}`;
  });

  /* ---------------- drawing: crops, shop crates, carried sacks ---------------- */
  S.on('drawWorld', ctx => {
    const T = S.TILE, g = field.growth / 100;
    for (let y = 17; y < 22; y++) for (let x = 37; x < 47; x++) {
      const px = x * T, py = y * T, wheat = y < 19;
      for (let k = 0; k < 3; k++) {
        const cx = px + 5 + k * 7, cy = py + 16;
        if (wheat) { const hgt = 2 + g * 10; ctx.fillStyle = g > .6 ? '#d9b84a' : '#8fb447'; ctx.fillRect(cx, cy - hgt, 2, hgt); if (g > .5) ctx.fillRect(cx - 1, cy - hgt - 2, 4, 3) }
        else { ctx.fillStyle = '#5f9a3a'; ctx.beginPath(); ctx.arc(cx + 1, cy - 2, 1 + g * 3.2, 0, 7); ctx.fill() }
      }
    }
    // little crates by shop doors: one mark per few units of what they sell
    const marks = { bakery: ['#d8a25a', 3], tavern: ['#8a5a3a', 3], smithy: ['#8d939c', 1] };
    for (const id in shops) {
      const b = S.LOC[id]; if (!b || b.kind !== 'bld') continue;
      const s = shops[id].sells, n = Math.min(5, Math.ceil(fl(shops[id].stock[s]) / marks[id][1]));
      const bx = (b.ent[0] + 1) * T + 2, by = b.ent[1] * T + 6;
      ctx.fillStyle = '#7a5530'; ctx.fillRect(bx, by + 8, 20, 9); ctx.fillStyle = '#5e3f22'; ctx.fillRect(bx, by + 12, 20, 1);
      ctx.fillStyle = marks[id][0];
      for (let k = 0; k < n; k++) { ctx.beginPath(); ctx.ellipse(bx + 3 + k * 3.5, by + 7, 2.6, 2, 0, 0, 7); ctx.fill() }
    }
  });
  S.on('drawOverlay', ctx => {
    const T = S.TILE;
    for (const n of S.P) {
      if (n.inside || !n.inv) continue;
      const load = (n.inv.wheat || 0) + (n.inv.veg || 0) + (n.inv.fish || 0);
      if (load < 1) continue;
      const px = (n.x + .5) * T + 8, py = (n.y + .5) * T;
      ctx.fillStyle = '#b08a58'; ctx.beginPath(); ctx.arc(px, py, 4 + Math.min(2, load / 4), 0, 7); ctx.fill();
      ctx.fillStyle = '#7d5f38'; ctx.fillRect(px - 2, py - 6, 4, 2);
    }
  });

  /* ---------------- words: replies and persona ---------------- */
  const tradeQ = t => /\b(prices?|costs?|how much|buy|sell|selling|stock|for sale|wares|goods|coins?)\b/.test(t) || /what do you (sell|have|make)/.test(t);
  const shortQ = t => /\b(shortages?|short|run out|ran out|out of|empty|scarce|scarcity)\b/.test(t) || /\bno (bread|stew|wheat|food)\b/.test(t);
  const heardShort = n => n.mem.find(m => /^(out-|nowheat-|lowfield-)/.test(m.gid) && m.t > S.time - 2 * 1440);
  S.on('replies', (n, t) => {
    if (tradeQ(t)) {
      const b = shops.bakery.stock, v = shops.tavern.stock, s = shops.smithy.stock, mine = ownedShop(n);
      if (mine === 'bakery') return fl(b.bread) ? `Loaves are ${price('bread')} coins each, and I've ${fl(b.bread)} on the shelf. ${fl(b.wheat) < 2 ? 'Wheat’s running low though.' : `Plenty of wheat in the back, ${fl(b.wheat)} sacks.`}` : `Not a crumb left, I'm afraid! ${fl(b.wheat) ? 'I’ll have more baked soon.' : 'And no wheat to bake with, either.'}`;
      if (mine === 'tavern') return fl(v.stew) ? `Stew's ${price('stew')} coins a bowl. ${fl(v.stew)} bowls in the pot, ${fl(v.veg)} veg and ${fl(v.fish)} fish in the back.` : `Pot's empty, friend. I've ${fl(v.veg)} veg and ${fl(v.fish)} fish to cook with.`;
      if (mine === 'smithy') return `A good hoe is ${price('tool')} coins. HA! I've ${fl(s.tool)} on the rack and iron for ${fl(s.iron)} more. The cart brings iron every other morning.`;
      if (n.workAt === 'field') return `I sell wheat to the bakery at ${price('wheat')} coins and veg to the Mug at ${price('veg')}. Field's ${fl(field.growth)}% grown${n.tool < 30 ? ', and my hoe is nearly done for' : ''}.`;
      if (n.workAt === 'dock') return `Eh? Fish? Tomas pays ${price('fish')} coins a fish. I've got ${fl(n.inv.fish || 0)} on me.`;
      return `Bread's ${price('bread')} coins at the bakery, stew's ${price('stew')} at the Mug. I've ${fl(n.money)} coins to my name.`;
    }
    if (shortQ(t) || /\b(food|hungry)\b/.test(t)) {
      const m = heardShort(n);
      if (m) return S.pick(['Word is ', 'Did you hear? ', 'Well, ']) + m.gist + '.';
      if (shortQ(t)) return 'No shortages that I’ve heard of. Bea’s got bread and Tomas has stew.';
    }
    return null;
  });
  S.on('persona', n => {
    if (!n.inv) return '';
    const b = shops.bakery.stock, v = shops.tavern.stock, s = shops.smithy.stock, mine = ownedShop(n), out = [];
    if (mine === 'bakery') out.push(`Your bakery has ${fl(b.bread)} bread and ${fl(b.wheat)} wheat. Bread sells for ${price('bread')} coins.`);
    else if (mine === 'tavern') out.push(`Your tavern has ${fl(v.stew)} bowls of stew, ${fl(v.veg)} veg and ${fl(v.fish)} fish. Stew sells for ${price('stew')} coins.`);
    else if (mine === 'smithy') out.push(`Your smithy has ${fl(s.tool)} tools and ${fl(s.iron)} iron. A tool sells for ${price('tool')} coins.`);
    else if (n.workAt === 'field') out.push(`Your field is ${fl(field.growth)}% grown. Your hoe is ${n.tool < 30 ? 'nearly worn out' : 'in fair shape'}. You sell wheat to the bakery and veg to the tavern.`);
    else if (n.workAt === 'dock') out.push(`You sell your fish to Tomas at the tavern for ${price('fish')} coins each.`);
    const t = invText(n.inv); if (t) out.push(`You have at home or on you: ${t}.`);
    const m = heardShort(n); if (m) out.push(`You heard that ${m.gist}.`);
    return out.join(' ');
  });
})();
