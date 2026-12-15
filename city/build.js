/* Brightwater build module.
   Construction sites worked by builders, organic agent-driven growth (RCI-style demand), outward expansion,
   migration in and out of the city, and the player's Build tab (palette, bulldozer, auto-growth toggle).
   Public API: C.build = {commission, demand, redevelop, demolish, sites, costOf, funds, auto, migration, ...}.
   Everything heavy runs once a day or once an hour; nothing runs per citizen per step. */
(() => {
const C = typeof City !== 'undefined' ? City : null; if (!C) return;
const P = C.P;
const BIT_BUILDER = 1 << 8, BIT_NEW = 1 << 9, BIT_DISPLACED = 1 << 10;   // our flag bits (8-11)

/* ---------- extra building types ---------- */
C.addType('bigsite', {name: 'Construction site', res: 0, jobs: 0, size: 'block', color: '#e7cf9a', roof: '#e2c48a', h: 0});
C.addType('depot', {name: 'Builders’ yard', res: 0, jobs: 20, size: 'lot', color: '#e8c070', roof: '#b07a2a', h: 1});
if (C.jobNames) { C.jobNames.depot = 'builder'; C.jobNames.bigsite = 'builder'; }

/* ---------- tables ---------- */
// Work in builder-hours. House ≈ 1 day with 4 builders; tower ≈ 5-6 days with a full crew.
const WORK = {house: 30, shop: 36, cafe: 36, restaurant: 48, clinic: 60, gym: 56, cinema: 110, apartment: 130, warehouse: 80,
  office: 260, lab: 170, tower: 500, depot: 40, park: 70, farm: 50, school: 320, supermarket: 300, factory: 420, hospital: 650,
  stadium: 700, power: 600, cityhall: 800};
const CREW = {house: 4, shop: 4, cafe: 4, restaurant: 5, clinic: 5, gym: 5, depot: 4, apartment: 8, warehouse: 6, cinema: 7,
  lab: 8, office: 10, tower: 12, park: 6, farm: 4};
const COST = {house: 40e3, apartment: 220e3, tower: 650e3, shop: 50e3, cafe: 45e3, restaurant: 70e3, supermarket: 400e3,
  office: 450e3, warehouse: 120e3, factory: 900e3, lab: 320e3, park: 90e3, school: 600e3, clinic: 180e3, hospital: 1.6e6,
  gym: 80e3, cinema: 160e3, stadium: 1.2e6, depot: 100e3, farm: 60e3};
const PALETTE = ['house', 'apartment', 'tower', 'shop', 'cafe', 'restaurant', 'supermarket', 'office', 'warehouse', 'factory',
  'lab', 'park', 'school', 'clinic', 'hospital', 'gym', 'cinema', 'stadium', 'depot'];
const COM = ['shop', 'cafe', 'restaurant', 'supermarket'];
const KEEP = new Set(['cityhall', 'power', 'hospital', 'school', 'park', 'stadium', 'farm', 'depot', 'site', 'bigsite']);
const DEPOT_NAMES = ['Brightwater Builders', 'Granite & Sons Construction', 'Riverside Contractors', 'Northgate Building Co.', 'Copper Crane Ltd', 'Union Street Builders'];
const isBlock = t => C.TYPES[t] && C.TYPES[t].size === 'block';
const workOf = t => WORK[t] || (isBlock(t) ? 350 : 80);
const crewOf = t => CREW[t] || (isBlock(t) ? 16 : 6);
const costOf = t => COST[t] || (isBlock(t) ? 500e3 : 100e3);
const tName = t => (C.TYPES[t] ? C.TYPES[t].name : t);
const NOUN = {apartment: 'apartment block', tower: 'residential tower', cafe: 'café', depot: 'builders’ yard', lab: 'research lab', power: 'power plant', cityhall: 'city hall'};
const lower = t => NOUN[t] || tName(t).toLowerCase();
const aOr = s => (/^[aeiou]/i.test(s) ? 'an ' : 'a ') + s;
const money = n => (Math.abs(n) >= 1e6 ? '$' + (n / 1e6).toFixed(1) + 'M' : Math.abs(n) >= 1e3 ? '$' + Math.round(n / 1e3) + 'k' : '$' + Math.round(n));

/* ---------- state ---------- */
const S = {
  sites: [],              // active site building ids
  siteSet: new Set(),
  done: new Map(),        // site id -> onDone callback (runtime only: lost on reload, see onFinish below)
  co: new Map(),          // site id -> company object (runtime only; b.data keeps just its id)
  auto: true,             // organic growth on/off
  treasury: 2e6,          // fallback city funds when economy.js is missing
  demand: {res: 0, com: 0, ind: 0, office: 0, services: 0},
  stats: {pop: 0, adults: 0, unemp: 0, vacUnits: 0, units: 0, vacSlots: 0, openJobs: 0, homeless: 0, happy: 60},
  builders: 0,            // employed builders (hourly count)
  mig: [],                // [{day, inn, out}] capped
  inflow: 30,             // households/day moving in, smoothed (developers watch it)
  recentWork: [],         // [{id, t}] workplaces finished in the last days (for migration news)
  tool: null, name: '', hover: null, msg: '',
};
const unhappyDays = new Uint8Array(C.MAX), joblessDays = new Uint8Array(C.MAX), homelessDays = new Uint8Array(C.MAX);
const arrived = new Float32Array(C.MAX).fill(-1);

/* ---------- money: economy.js if present, else our own treasury ---------- */
const hasEconFunds = () => !!(C.econ && typeof C.econ.funds === 'number');
const cityFunds = () => (hasEconFunds() ? C.econ.funds : S.treasury);
function builderCompany() {
  if (!C.econ || !C.econ.companyOf) return null;
  for (const id of C.byType.depot || []) { try { const co = C.econ.companyOf(id); if (co && co.alive !== false) return co; } catch (e) {} }
  return null;
}
/* Charge a payer: 'city', a citizen index, or a company object. Returns true if paid. */
function charge(payer, cost) {
  if (payer == null || payer === 'developer') return true;          // private developers pay their own way
  if (payer === 'city') {
    if (cityFunds() < cost) return false;
    if (hasEconFunds()) {
      const before = C.econ.funds; let ok = false;
      const co = builderCompany();
      try { if (co && C.econ.pay) ok = C.econ.pay('city', co, cost) === true; } catch (e) { ok = false; }
      if (!ok || C.econ.funds === before) C.econ.funds = before - cost;   // pay() unavailable or a no-op: deduct directly
    } else S.treasury -= cost;
    return true;
  }
  if (typeof payer === 'number') {
    if (!C.alive(payer) || P.money[payer] < cost) return false;
    try { if (C.econ && C.econ.pay && C.econ.pay(payer, builderCompany() || 'city', cost) === true) return true; } catch (e) {}
    P.money[payer] -= cost; return true;
  }
  if (typeof payer === 'object') {
    if (typeof payer.cash === 'number') { if (payer.cash < cost) return false; payer.cash -= cost; }
    return true;
  }
  return true;
}
function refund(payer, amount) {
  if (payer === 'city') { if (hasEconFunds()) C.econ.funds += amount; else S.treasury += amount; }
  else if (typeof payer === 'number' && C.alive(payer)) P.money[payer] += amount;
  else if (payer && typeof payer === 'object' && typeof payer.cash === 'number') payer.cash += amount;
}

/* ---------- map helpers ---------- */
const NCOL = Math.floor(C.W / C.ROADGAP);
const lotFree = l => { const lot = C.lots[l]; return !!lot && lot.building < 0 && C.blocks[lot.block].big < 0; };
const blockFree = k => { const bk = C.blocks[k]; return !!bk && !bk.wet && bk.big < 0 && bk.lots.length > 0 && bk.lots.every(l => C.lots[l].building < 0); };
const blockAt = (x, y) => { const bx = Math.floor(x / C.ROADGAP), by = Math.floor(y / C.ROADGAP); const bk = C.blocks[by * NCOL + bx];
  return bk && x >= bk.x && x < bk.x + 9 && y >= bk.y && y < bk.y + 9 ? bk : null; };
/* How built-up a block and its 4 neighbours are (0..~16). Development hugs existing development. */
function builtAround(k) {
  const bk = C.blocks[k]; if (!bk) return 0;
  const cnt = b => (!b || b.wet ? 0 : b.big >= 0 ? 8 : b.lots.reduce((n, l) => n + (C.lots[l].building >= 0 ? 1 : 0), 0));
  const bx = k % NCOL, by = Math.floor(k / NCOL);
  let n = cnt(bk) * 1.0;
  for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const x = bx + dx, y = by + dy; if (x >= 0 && x < NCOL && y >= 0) n += cnt(C.blocks[y * NCOL + x]) * .5; }
  return n;
}
const distC = (x, y) => Math.hypot(x - C.center[0], (y - C.center[1]) * 1.25);
/* Pick the best empty lot in the given districts: close to the centre, next to existing buildings, a bit random. */
function pickLot(districts, scoreFn) {
  const cand = [];
  for (const lot of C.lots) if (districts.includes(lot.district) && lotFree(lot.id)) cand.push(lot);
  if (!cand.length) return -1;
  let best = -1, bs = -1e9;
  for (let k = 0; k < 24; k++) {
    const lot = cand[Math.floor(C.rand() * cand.length)];
    const s = builtAround(lot.block) * .9 - distC(lot.x, lot.y) * .06 + C.rand() * 2 + (scoreFn ? scoreFn(lot) : 0);
    if (s > bs) { bs = s; best = lot.id; }
  }
  return best;
}
function pickBlock(districts, scoreFn) {
  let best = -1, bs = -1e9;
  for (const bk of C.blocks) {
    if (!districts.includes(bk.district) || !blockFree(bk.id)) continue;
    const ba = builtAround(bk.id);
    if (ba < 1) continue;                                   // never in the middle of nowhere
    const s = ba * .6 - distC(bk.x + 4, bk.y + 4) * .05 + C.rand() * 2 + (scoreFn ? scoreFn(bk) : 0);
    if (s > bs) { bs = s; best = bk.id; }
  }
  return best;
}

/* ---------- construction ---------- */
/* commission(type, lotOrBlockId, {payer, name, company, onDone, level, player, by}) -> site building or null.
   payer: 'city' | citizen index | company object | undefined (private developer, free). */
function commission(type, where, o = {}) {
  try {
    const T = C.TYPES[type]; if (!T || type === 'site' || type === 'bigsite') return null;
    const block = T.size === 'block';
    if (block ? !blockFree(where) : !lotFree(where)) return null;
    const cost = costOf(type);
    if (!charge(o.payer, cost)) return null;
    const s = C.addBuilding(block ? 'bigsite' : 'site', where, {});
    if (!s) { refund(o.payer, cost); return null; }
    s.site = true;                                          // C.near() skips sites
    const who = o.by || (o.player ? 'the city (you)' : o.payer === 'city' ? 'the city council' : typeof o.payer === 'number' ? C.name(o.payer)
      : o.company && o.company.name ? o.company.name : 'a private developer');
    // b.data stays JSON-safe (it is saved): companies are kept by id, callbacks in S.done, an optional plain `tag` describes the owner
    const coObj = o.company && typeof o.company === 'object' ? o.company : o.payer && typeof o.payer === 'object' ? o.payer : null;
    s.data = {progress: 0, target: type, level: o.level || 1, work: workOf(type) * (o.level || 1), crew: crewOf(type), name: o.name || null,
      payer: o.payer && typeof o.payer === 'object' ? 'company' : o.payer ?? null, who, player: !!o.player, started: C.time, cost,
      companyId: coObj && coObj.id != null ? coObj.id : null, assigned: 0, where, from: o.from || null, tag: jsonSafe(o.tag)};
    if (coObj) S.co.set(s.id, coObj);
    if (typeof o.onDone === 'function') { S.done.set(s.id, o.onDone); s.data.hasDone = true; }
    S.sites.push(s.id); S.siteSet.add(s.id);
    const nm = o.name ? ` “${C.esc(o.name)}”` : '';
    C.log(`Construction started on ${aOr(lower(type))}${nm} on ${C.esc(C.streetName(s))} (${C.esc(who)}).`, 'build');
    dispatch(s);
    return s;
  } catch (e) { console.error('build.commission', e); return null; }
}
function jsonSafe(v) { if (v == null) return null; try { return JSON.parse(JSON.stringify(v)); } catch (e) { return null; } }
const findCo = id => { try { return id != null && C.econ && C.econ.companies ? C.econ.companies.find(c => c && c.id === id) || null : null; } catch (e) { return null; } };
const finishFns = [];                                      // C.build.onFinish(fn): fn(newBuilding, siteData), also after a reload
const ctxNow = () => ({h: C.hour(), day: C.day(), weekend: C.weekend(), rain: C.weather === 'rainy'});   // C.ctx is replaced by the canvas context
/* Send idle builders waiting at a yard straight to a new site (otherwise they'd wait for the next shift). */
function dispatch(s) {
  const h = C.hour(); if (C.weekend() || h < 6 || h > 18) return;
  let n = 0;
  for (let i = 0; i < C.count && n < s.data.crew; i++) {
    if (!P.alive[i] || P.moving[i]) continue; const w = P.work[i]; const wb = C.B[w];
    if (!wb || wb.type !== 'depot' || P.at[i] !== w) continue;
    const plan = builderPlan(i, ctxNow()); if (plan) { C.startPlan(i, plan); n++; }
  }
}
function finish(s) {
  const d = s.data, where = d.where;
  S.sites.splice(S.sites.indexOf(s.id), 1); S.siteSet.delete(s.id);
  const crew = [];
  for (let i = 0; i < C.count; i++) if (P.alive[i] && (P.at[i] === s.id || P.dest[i] === s.id)) crew.push(i);
  C.removeBuilding(s.id);
  const nb = C.addBuilding(d.target, where, {level: d.level, name: d.name});
  for (const i of crew) P.until[i] = C.time;               // builders pick their next job right away
  const cb = S.done.get(s.id); S.done.delete(s.id);
  const co = S.co.get(s.id) || findCo(d.companyId); S.co.delete(s.id);
  if (!nb) return;
  nb.data.builtBy = d.who; nb.data.builtOn = C.day(); nb.data.newBuild = 1; if (d.tag != null) nb.data.tag = d.tag;
  if (co && typeof co === 'object' && 'b' in co && (co.b == null || co.b === s.id || !C.B[co.b])) co.b = nb.id;
  if (nb.jobs >= 10) { S.recentWork.push({id: nb.id, t: C.time}); if (S.recentWork.length > 12) S.recentWork.shift(); }
  const big = nb.res >= 40 || nb.jobs >= 25 || isBlock(nb.type) || d.player;
  C.log(`<b>Finished:</b> <a href="#" data-bld="${nb.id}">${nb.name ? C.esc(nb.name) + ', ' : ''}${aOr('new ' + lower(nb.type))}</a> on ${C.esc(C.streetName(nb))}${nb.res ? ` with homes for ${nb.res}` : ''}${nb.jobs >= 5 ? `, ${nb.jobs} jobs` : ''}.`, 'build');
  if (big) C.toast(`New ${lower(nb.type)} opens on ${C.streetName(nb)}`);
  if (cb) { try { cb(nb); } catch (e) { console.error('build onDone', e); } }
  for (const f of finishFns) { try { f(nb, d, !!cb); } catch (e) { console.error('build onFinish', e); } }
}
/* Move every household out of a building (to vacant homes, or out of town) and let its staff go. */
function evict(b, why) {
  const groups = new Map();
  for (let i = 0; i < C.count; i++) {
    if (!P.alive[i]) continue;
    if (P.home[i] === b.id) { const h = P.household[i]; if (!groups.has(h)) groups.set(h, []); groups.get(h).push(i); }
    if (P.work[i] === b.id) C.setJob(i, -1);
  }
  let moved = 0, left = 0;
  for (const g of groups.values()) {
    const nh = findHome(g.length, b.id, b.door);
    for (const i of g) {
      if (nh >= 0) { C.setHome(i, nh); P.flags[i] |= BIT_DISPLACED; moved++; }
      else { C.removeCitizen(i, 'moved away'); left++; }
    }
  }
  if (moved + left) C.log(`${moved + left} residents had to leave ${C.esc(C.bLabel(b))} (${why})${left ? `; ${left} left Brightwater` : ''}.`, 'build');
}
function demolish(id, why = 'demolished') {
  const b = C.B[id]; if (!b || b.type === 'cityhall') return false;
  if (S.siteSet.has(id)) {                                  // cancelling a project
    S.sites.splice(S.sites.indexOf(id), 1); S.siteSet.delete(id); S.done.delete(id); S.co.delete(id);
    for (let i = 0; i < C.count; i++) if (P.alive[i] && (P.at[i] === id || P.dest[i] === id)) P.until[i] = C.time;
    if (b.data.payer === 'city') refund('city', Math.round(b.data.cost * .5 * (1 - b.data.progress)));
  } else evict(b, why);
  C.removeBuilding(id); return true;
}
/* Tear down a building and put up something bigger on the same land (house -> apartments -> tower). */
function redevelop(id, type, o = {}) {
  const b = C.B[id]; if (!b || KEEP.has(b.type) || !C.TYPES[type] || isBlock(type) !== isBlock(b.type)) return null;
  const where = isBlock(type) ? C.lots[b.lots[0]].block : b.lots[0], from = b.type;
  evict(b, `${lower(from)} making way for ${aOr(lower(type))}`);
  C.removeBuilding(id);
  return commission(type, where, Object.assign({from}, o));
}

/* ---------- builders ---------- */
function pickSite() {
  let best = -1, bs = 1e9;
  for (const id of S.sites) { const s = C.B[id]; if (!s) continue; const d = s.data;
    if (d.assigned >= d.crew * 1.5) continue;              // up to 1.5x crew when every site is fully staffed
    const sc = d.assigned / d.crew * (d.player ? .5 : 1) + (C.time - d.started) * -1e-6;
    if (sc < bs) { bs = sc; best = id; } }
  return best;
}
function builderPlan(i, c) {
  const w = P.work[i]; if (w < 0) return null; const wb = C.B[w]; if (!wb || wb.type !== 'depot') return null;
  if (c.weekend) return null;
  const s0 = P.shiftStart[i], e = (s0 + P.shiftLen[i]) % 24;
  if (!C.inWin(c.h, s0 - .01, e) || !S.sites.length) return null;
  const sid = pickSite(); if (sid < 0) return null;
  const s = C.B[sid]; s.data.assigned++; P.flags[i] |= BIT_BUILDER;
  return {act: 'build', b: sid, until: C.untilHour(e), label: `building ${aOr(lower(s.data.target))}`, data: {site: sid}};
}
C.addDecider('build', 61, builderPlan);                    // just above 'work' (60)

/* Progress: every builder on site adds work; with no builders at all a small city crew keeps things moving. */
C.on('tick', dm => {
  if (!S.sites.length) return;
  const h = C.hour(), crewHours = S.builders === 0 && !C.weekend() && h >= 8 && h < 17;
  const sp = C.mod('buildSpeed');
  let fin = null;
  for (const id of S.sites) {
    const s = C.B[id]; if (!s) continue; const d = s.data;
    let n = Math.min(s.occ, d.crew * 1.5); if (crewHours) n = Math.max(n, 2);
    if (n <= 0) continue;
    d.progress += dm / 60 * n * sp / d.work;
    if (d.progress >= 1) { d.progress = 1; (fin ||= []).push(s); }
  }
  if (fin) for (const s of fin) finish(s);
});
/* Hourly: recount builders per site, count employed builders, keep the list clean. */
C.on('newHour', () => {
  S.sites = S.sites.filter(id => C.B[id] && C.B[id].site); S.siteSet = new Set(S.sites);
  for (const id of S.sites) C.B[id].data.assigned = 0;
  let nb = 0;
  for (let i = 0; i < C.count; i++) {
    if (!P.alive[i]) continue; const wb = C.B[P.work[i]];
    if (!wb || wb.type !== 'depot') continue; nb++;
    const where = P.moving[i] ? P.dest[i] : P.at[i];
    if (S.siteSet.has(where)) C.B[where].data.assigned++;
  }
  S.builders = nb;
});
C.on('buildingRemoved', b => { if (S.siteSet.has(b.id)) { S.siteSet.delete(b.id); S.sites = S.sites.filter(x => x !== b.id); S.done.delete(b.id); S.co.delete(b.id); } });

/* ---------- housing helpers ---------- */
const unitsOf = b => Math.max(1, Math.floor(b.res / 3));
const usedUnits = b => Math.min(unitsOf(b), Math.ceil(b.residents / (b.res / unitsOf(b))));
const isHome = b => b && b.res > 0 && !b.site;
/* A home with room for `size` people, preferring a free household unit near `door`. */
function findHome(size, exclude, door) {
  let best = -1, bs = -1e9, loose = -1;
  const ids = [];
  for (const t in C.byType) { const T = C.TYPES[t]; if (T && T.res > 0) for (const id of C.byType[t]) if (id !== exclude) ids.push(id); }
  for (let k = 0; k < Math.min(60, ids.length * 2); k++) {
    const b = C.B[ids[Math.floor(C.rand() * ids.length)]]; if (!isHome(b) || b.res - b.residents < size) continue;
    loose = b.id;
    if (usedUnits(b) >= unitsOf(b)) continue;
    const s = -(door ? Math.abs(b.door[0] - door[0]) + Math.abs(b.door[1] - door[1]) : 0) * .05 + C.rand() * 3;
    if (s > bs) { bs = s; best = b.id; }
  }
  return best >= 0 ? best : loose;
}

/* ---------- the daily city survey: demand, migration, growth ---------- */
function survey() {
  const st = {pop: 0, adults: 0, unemp: 0, emp: 0, kids: 0, happy: 0, homeless: 0, res: 0, residents: 0, units: 0, used: 0, jobs: 0, workers: 0,
    vacSlots: 0, openJobs: 0, distRes: {}, distCom: {}};
  for (let i = 0; i < C.count; i++) {
    if (!P.alive[i]) continue; st.pop++; st.happy += P.happy[i];
    const a = P.age[i];
    if (a >= 5 && a < 18) st.kids++;
    if (a >= 18 && a < 65) { st.adults++; if (P.work[i] >= 0) st.emp++; else if (!(P.flags[i] & 16)) st.unemp++; }
    if (!C.B[P.home[i]]) st.homeless++;
  }
  st.happy = st.pop ? st.happy / st.pop : 60;
  for (const b of C.B) {
    if (!b || b.site) continue;
    if (b.res > 0) { st.res += b.res; st.residents += b.residents; st.units += unitsOf(b); st.used += usedUnits(b); st.vacSlots += Math.max(0, b.res - b.residents);
      st.distRes[b.district] = (st.distRes[b.district] || 0) + b.residents; }
    if (b.jobs > 0) { st.jobs += b.jobs; st.workers += b.workers;
      // with economy.js, real openings are what each company wants to hire (its target), not the building's full size
      let cap = b.jobs; if (C.econ && C.econ.companyOf && b.type !== 'depot') { const co = C.econ.companyOf(b.id); cap = co && co.alive !== false ? Math.min(b.jobs, co.target || 0) : 0; }
      st.openJobs += Math.max(0, cap - b.workers); }
    if (COM.includes(b.type)) st.distCom[b.district] = (st.distCom[b.district] || 0) + (b.type === 'supermarket' ? 4 : 1);
  }
  st.vacUnits = st.units - st.used;
  return st;
}
function computeDemand(st) {
  const n = t => (C.byType[t] || []).length, cl = v => C.clamp(v, -1, 1);
  const pending = t => S.sites.reduce((k, id) => k + (C.B[id] && C.B[id].data.target === t ? 1 : 0), 0);
  // housing: how quickly would free homes run out at today's inflow, plus how full the city is
  const vac = st.units ? st.vacUnits / st.units : 0;
  const days = st.vacUnits / Math.max(3, S.inflow);
  const res = cl(Math.max((30 - days) / 30, (.12 - vac) * 6) + st.homeless / Math.max(1, st.pop) * 10);
  // shops and food: residents per commercial building (and how crowded they are)
  const com = cl((st.pop / Math.max(1, n('shop') + n('cafe') + n('restaurant') + n('supermarket') * 4 + pending('shop') + pending('cafe') + pending('restaurant')) - 45) / 45);
  // jobs: unemployment high and few openings -> build workplaces
  const ur = st.adults ? st.unemp / st.adults : 0, open = st.adults ? st.openJobs / st.adults : 0;
  const jobs = cl((ur - .06) * 8 + (.08 - open) * 4);
  // services: schools, clinics, parks, fun per head
  const sv = Math.max(st.kids / Math.max(1, n('school') + pending('school')) / 400, st.pop / Math.max(1, n('clinic') + n('hospital') * 6 + pending('clinic')) / 1400,
    st.pop / Math.max(1, n('park') + pending('park')) / 1500, st.pop / Math.max(1, n('gym') + n('cinema') + n('stadium') * 3) / 500);
  S.demand = {res, com, ind: jobs, office: cl(jobs + (st.pop > 6000 ? .1 : 0)), services: cl((sv - .8) * 2.5), vacancy: vac, unemp: ur, open};
  return S.demand;
}

/* Households leave when unhappy, jobless or homeless for long. */
function migrateOut(st) {
  const leaveHH = new Map(); let cap = Math.max(4, Math.round(st.pop * .02)); const why = {unhappy: 0, work: 0, home: 0};
  for (let i = 0; i < C.count; i++) {
    if (!P.alive[i]) continue; const a = P.age[i];
    if (P.happy[i] < 28) { if (unhappyDays[i] < 250) unhappyDays[i]++; } else if (unhappyDays[i]) unhappyDays[i]--;
    const jobless = a >= 18 && a < 65 && P.work[i] < 0 && !(P.flags[i] & 16);
    joblessDays[i] = jobless ? Math.min(250, joblessDays[i] + 1) : 0;
    homelessDays[i] = C.B[P.home[i]] ? 0 : Math.min(250, homelessDays[i] + 1);
    if (P.work[i] >= 0 && !C.B[P.work[i]]) C.setJob(i, -1);
    P.flags[i] &= ~BIT_BUILDER;
    if (arrived[i] >= 0 && C.time - arrived[i] > 7 * 1440) P.flags[i] &= ~BIT_NEW;
    if (a < 18 || leaveHH.size >= cap) continue;
    let r = null;
    if (homelessDays[i] >= 2 && C.rand() < .5) r = 'home';
    else if (joblessDays[i] >= 10 && C.rand() < .12) r = 'work';
    else if (unhappyDays[i] >= 4 && C.rand() < .2) r = 'unhappy';
    if (r && !leaveHH.has(P.household[i])) { leaveHH.set(P.household[i], P.home[i]); why[r === 'home' ? 'home' : r]++; }
  }
  if (!leaveHH.size) return 0;
  let out = 0;
  for (let i = 0; i < C.count; i++) if (P.alive[i] && leaveHH.has(P.household[i]) && leaveHH.get(P.household[i]) === P.home[i]) { C.removeCitizen(i, 'moved away'); out++; }
  const parts = []; if (why.work) parts.push(`${why.work} out of work`); if (why.unhappy) parts.push(`${why.unhappy} unhappy`); if (why.home) parts.push(`${why.home} with no home`);
  if (out >= 3) C.log(`${out} people moved away from Brightwater (households: ${parts.join(', ')}).`, 'city');
  return out;
}
/* Rehouse anyone without a home (demolitions, other modules). */
function rehouse() {
  let n = 0;
  for (let i = 0; i < C.count; i++) {
    if (!P.alive[i] || C.B[P.home[i]]) continue;
    const nh = findHome(1, -1, [P.x[i] | 0, P.y[i] | 0]); if (nh < 0) break;
    C.setHome(i, nh); P.flags[i] |= BIT_DISPLACED; n++;
  }
  return n;
}
const JOBTYPES = () => Object.keys(C.TYPES).filter(t => C.TYPES[t].jobs > 0 && t !== 'site' && t !== 'bigsite');
/* Newcomers arrive when there are free homes and open jobs, and the city is a nice place. */
function migrateIn(st) {
  const happyF = C.clamp((st.happy - 30) / 30, 0, 1.3), jobF = C.clamp(st.openJobs / Math.max(40, st.adults * .08), 0, 1.5);
  const unempF = C.clamp(1 - ((st.adults ? st.unemp / st.adults : 0) - .04) * 11, 0, 1);   // nobody moves to a city where no one gets hired (zero at ~13% jobless)
  let people = Math.round(st.pop * .012 * happyF * Math.min(1.2, jobF) * unempF + (st.vacUnits > 0 && unempF > 0 ? 2 : 0));
  let households = Math.min(Math.ceil(people / 2.4), Math.floor(st.vacUnits * .35));
  if (households <= 0) return 0;
  const jt = JOBTYPES(); let n = 0, newJobs = new Map(), firstAt = -1;
  const recent = new Set(S.recentWork.filter(r => C.time - r.t < 4 * 1440).map(r => r.id));
  const giveJob = i => {
    const dp = (C.byType.depot || []).find(id => C.B[id] && C.B[id].workers < C.B[id].jobs);
    if (dp != null && P.age[i] < 60) { C.setJob(i, dp); return; }   // the yards are always hiring
    if (C.econ) return;                                     // economy.js does the rest of the hiring
    const w = C.near(jt, P.x[i], P.y[i], 16, b => b.jobs > b.workers); if (w < 0) return;
    C.setJob(i, w); if (recent.has(w)) newJobs.set(w, (newJobs.get(w) || 0) + 1);
  };
  for (let h = 0; h < households; h++) {
    const size = C.pick([1, 1, 2, 2, 2, 3, 3, 4, 4, 5]);
    const home = findHome(size, -1, null); if (home < 0) break;
    const hb = C.B[home], room = Math.min(size, hb.res - hb.residents); if (room <= 0) continue;
    const ln = C.ri(0, C.LAST.length - 1), age = C.ri(20, 48);
    const a = C.addCitizen({age, home, ln, money: 300 + C.rand() * 1500, migrant: true}); if (a < 0) break;
    P.household[a] = a; arrived[a] = C.time; P.flags[a] |= BIT_NEW; giveJob(a); n++; if (firstAt < 0) firstAt = a;
    for (let k = 1; k < room; k++) {
      const adult = k === 1 && C.rand() < .75;
      const ag = adult ? C.clamp(age + C.gauss() * 4, 19, 70) : C.ri(0, Math.max(0, Math.min(17, age - 19)));
      const j = C.addCitizen({age: ag, home, ln, household: a, money: adult ? 200 + C.rand() * 800 : 0, migrant: true}); if (j < 0) break;
      P.household[j] = a; arrived[j] = C.time; P.flags[j] |= BIT_NEW; n++;
      if (adult) { P.partner[j] = a; P.partner[a] = j; if (C.rand() < .7) giveJob(j); }
    }
  }
  if (n >= 5) {
    let best = -1, bc = 0; for (const [id, c] of newJobs) if (c > bc) { bc = c; best = id; }
    const why = best >= 0 && bc >= 3 ? `for jobs at ${C.blink(best)}` : jobF > 1 ? `drawn by ${st.openJobs.toLocaleString()} open jobs` : 'looking for a new start';
    C.log(`<b>${n} people moved to Brightwater</b> ${why}.`, 'city', firstAt);
    if (n >= 60) C.toast(`${n} newcomers arrive in Brightwater`);
  }
  S.inflow = S.inflow * .6 + (n / 2.4) * .4;
  return n;
}

/* ---------- organic growth: developers respond to demand ---------- */
const HOUSE_BY_D = {downtown: () => C.rand() < .65 ? 'tower' : 'apartment', midtown: () => C.rand() < .75 ? 'apartment' : 'house',
  suburbs: () => C.rand() < .85 ? 'house' : 'apartment', outskirts: () => 'house'};
function tryHousing(d) {
  if (d.res > .4 && C.rand() < .3 && tryUpgrade()) return true;
  const lot = pickLot(['downtown', 'midtown', 'suburbs', 'outskirts']); if (lot < 0) return false;
  return !!commission(HOUSE_BY_D[C.lots[lot].district](), lot, {by: 'a housing developer'});
}
function tryUpgrade() {
  const vac = S.stats.vacSlots;
  const cands = [];
  for (const id of C.byType.house || []) { const b = C.B[id]; if (b && (b.district === 'midtown' || b.district === 'downtown') && b.residents <= vac) cands.push([id, 'apartment']); }
  for (const id of C.byType.apartment || []) { const b = C.B[id]; if (b && b.district === 'downtown' && b.residents >= b.res * .7 && b.residents <= vac) cands.push([id, 'tower']); }
  if (!cands.length) return false;
  const [id, t] = C.pick(cands); const b = C.B[id];
  C.log(`Developers are replacing ${C.esc(C.bLabel(b))} with ${aOr(lower(t))}.`, 'build');
  return !!redevelop(id, t, {by: 'a housing developer'});
}
function nearestDist(types, x, y) { const id = C.near(types, x, y, 14); const b = C.B[id]; return b ? Math.abs(b.door[0] - x) + Math.abs(b.door[1] - y) : 99; }
function tryCommercial(st) {
  // the district with the most residents per shop/café gets the next one
  let bd = null, br = -1;
  for (const d of ['downtown', 'midtown', 'suburbs', 'outskirts']) { const r = (st.distRes[d] || 0) / (1 + (st.distCom[d] || 0)); if (r > br) { br = r; bd = d; } }
  const ds = bd === 'outskirts' ? ['outskirts', 'suburbs'] : [bd];
  const lot = pickLot(ds, l => Math.min(30, nearestDist(COM, l.door[0], l.door[1])) * .15); if (lot < 0) return false;
  const d = C.lots[lot].district, r = C.rand();
  const t = d === 'downtown' ? (r < .35 ? 'restaurant' : r < .65 ? 'cafe' : r < .9 ? 'shop' : 'cinema') : d === 'midtown' ? (r < .4 ? 'shop' : r < .65 ? 'cafe' : r < .9 ? 'restaurant' : 'gym')
    : (r < .5 ? 'shop' : r < .8 ? 'cafe' : 'restaurant');
  return !!commission(t, lot, {by: 'a local entrepreneur'});
}
function tryJobs(d) {
  if (d.ind > .5 && C.rand() < .3) { const bk = pickBlock(['industrial', 'outskirts'], b => b.district === 'industrial' ? 4 : 0); if (bk >= 0 && commission('factory', bk, {by: 'an industrial investor'})) return true; }
  if (C.rand() < .5) { const lot = pickLot(['industrial']); if (lot >= 0) return !!commission(C.rand() < .75 ? 'warehouse' : 'lab', lot, {by: 'a logistics firm'}); }
  const lot = pickLot(['downtown', 'midtown']); if (lot < 0) return false;
  return !!commission(C.rand() < .8 ? 'office' : 'lab', lot, {by: 'an office developer'});
}
/* Civic buildings: the city council pays when it can afford them. */
function tryServices(st) {
  const n = t => (C.byType[t] || []).length + S.sites.filter(id => C.B[id] && C.B[id].data.target === t).length;
  const needs = [];
  if (st.kids / Math.max(1, n('school')) > 400) needs.push(['school', 'block']);
  if (st.pop / Math.max(1, n('clinic') + n('hospital') * 6) > 1400) needs.push(['clinic', 'lot']);
  if (st.pop > 9000 * Math.max(1, n('hospital'))) needs.push(['hospital', 'block']);
  if (st.pop / Math.max(1, n('park')) > 1500) needs.push(['park', 'block']);
  if (st.pop / Math.max(1, n('gym') + n('cinema') + n('stadium') * 3) > 500) needs.push([C.rand() < .5 ? 'gym' : 'cinema', 'lot']);
  if (!needs.length) return false;
  const [t, size] = C.pick(needs);
  if (cityFunds() < costOf(t) * 1.5) return false;
  const ds = ['midtown', 'suburbs', 'outskirts', 'downtown'];
  const where = size === 'block' ? pickBlock(ds, b => Math.min(40, nearestDist([t], b.x + 4, b.y + 4)) * .1) : pickLot(ds, l => Math.min(40, nearestDist([t], l.door[0], l.door[1])) * .1);
  if (where < 0) return false;
  return !!commission(t, where, {payer: 'city', by: 'the city council'});
}
/* More builders when the yards can't keep up. */
function tryDepot(st) {
  const yards = (C.byType.depot || []).length;
  if (yards >= 2 + Math.floor(st.pop / 1500) || S.sites.length < yards * 4 || S.sites.some(id => C.B[id] && C.B[id].data.target === 'depot')) return false;
  const lot = pickLot(['industrial', 'suburbs', 'outskirts']); if (lot < 0) return false;
  return !!commission('depot', lot, {name: DEPOT_NAMES[yards % DEPOT_NAMES.length], by: 'a construction firm'});
}
function grow(st, d) {
  const organic = S.sites.filter(id => C.B[id] && !C.B[id].data.player).length;
  tryDepot(st);
  let slots = Math.max(3, Math.floor(S.builders / 5) + 2) - organic;
  if (slots <= 0) return;
  const want = [['res', d.res], ['com', d.com], ['jobs', Math.max(d.ind, d.office)], ['svc', d.services]].filter(x => x[1] > .05);
  let tries = 0, made = 0;
  const maxNew = Math.min(slots, 1 + Math.round(4 * Math.max(0, ...want.map(x => x[1]))));
  while (made < maxNew && tries++ < maxNew * 3 && want.length) {
    let tot = 0; for (const w of want) tot += w[1]; let r = C.rand() * tot, k = 0;
    while (k < want.length - 1 && (r -= want[k][1]) > 0) k++;
    const z = want[k][0];
    const ok = z === 'res' ? tryHousing(d) : z === 'com' ? tryCommercial(st) : z === 'jobs' ? tryJobs(d) : tryServices(st);
    if (ok) made++; else want.splice(k, 1);
  }
  // neighbourhood corner shop: a residential street far from any shop or café gets one
  if (C.rand() < .6) {
    const homes = (C.byType.house || []).concat(C.byType.apartment || []);
    for (let k = 0; k < 8 && homes.length; k++) {
      const b = C.B[C.pick(homes)]; if (!b || !b.residents) continue;
      if (nearestDist(COM, b.door[0], b.door[1]) < 24) continue;
      const lot = pickLot([b.district], l => -(Math.abs(l.x - b.x) + Math.abs(l.y - b.y)) * .3);
      if (lot >= 0 && commission(C.rand() < .6 ? 'shop' : 'cafe', lot, {by: 'a local entrepreneur'})) break;
    }
  }
}
/* Long-empty buildings are torn down when nobody wants that kind of space. */
function decay(d) {
  let razed = 0;
  for (const b of C.B) {
    if (!b || b.site || KEEP.has(b.type)) continue;
    const empty = b.res > 0 ? b.residents === 0 : b.jobs > 0 && b.workers === 0;
    b.data.emptyDays = empty ? (b.data.emptyDays || 0) + 1 : 0;
    if (razed || b.data.emptyDays < 18 || C.rand() > .3) continue;
    const dm = b.res > 0 ? d.res : COM.includes(b.type) ? d.com : d.office;
    if (dm > -.3) continue;
    let co = null; try { co = C.econ && C.econ.companyOf ? C.econ.companyOf(b.id) : null; } catch (e) {}
    if (co && co.alive !== false) continue;
    C.log(`The long-empty ${C.esc(C.bLabel(b).replace(/^the /, ''))} was torn down.`, 'build');
    demolish(b.id, 'torn down'); razed++;
  }
}
/* Without economy.js nobody hires, so we do a simple job match. Builders' yards are always staffed by us. */
function hire(all) {
  const jt = JOBTYPES(); let budget = 400;
  const depots = (C.byType.depot || []).map(id => C.B[id]).filter(b => b && b.workers < b.jobs);
  for (let i = 0; i < C.count && budget > 0; i++) {
    if (!P.alive[i] || P.work[i] >= 0 || P.age[i] < 18 || P.age[i] >= 65 || (P.flags[i] & 16)) continue;
    const dp = depots.find(b => b.workers < b.jobs);
    if (dp) { C.setJob(i, dp.id); budget--; continue; }
    if (!all) break;
    if (C.rand() < .5) continue;
    const w = C.near(jt, P.x[i], P.y[i], 12, b => b.jobs > b.workers); if (w >= 0) { C.setJob(i, w); budget--; }
  }
}

/* If no one is out of work, yards tempt a few people away from half-empty offices and warehouses. */
function staffDepots() {
  for (const id of C.byType.depot || []) { const yb = C.B[id]; if (!yb || yb.workers >= yb.jobs * .7) continue;
    for (let i = 0; i < C.count && yb.workers < yb.jobs * .7; i++) {
      if (!P.alive[i] || P.age[i] >= 60) continue; const wb = C.B[P.work[i]];
      if (wb && (wb.type === 'office' || wb.type === 'warehouse') && wb.workers < wb.jobs * .6 && C.rand() < .08) C.setJob(i, id); } }
}
C.on('newDay', () => {
  try {
    const st = survey(); S.stats = st;
    if (!hasEconFunds()) S.treasury += st.pop * 14;         // fallback city taxes
    const d = computeDemand(st);
    rehouse();
    const out = migrateOut(st);
    const inn = migrateIn(st);
    S.mig.push({day: C.day(), inn, out}); if (S.mig.length > 30) S.mig.shift();
    if (S.auto) { grow(st, d); decay(d); }
    hire(!C.econ); staffDepots();
  } catch (e) { console.error('build newDay', e); }
});

/* ---------- start: builders' yards, a first look at demand, a couple of opening projects ---------- */
C.on('start', () => {
  try {
    if (C.resumed) { resumeStart(); return; }               // a loaded city: no new yards, hiring or opening projects
    const st = survey(); S.stats = st; computeDemand(st);
    const want = Math.max(2, Math.round(st.pop / 1000));
    for (let k = 0; k < want; k++) {
      const lot = pickLot(k % 2 ? ['suburbs', 'industrial'] : ['industrial', 'midtown']); if (lot < 0) break;
      C.addBuilding('depot', lot, {name: DEPOT_NAMES[k % DEPOT_NAMES.length]});
    }
    hire(false); staffDepots();
    S.builders = (C.byType.depot || []).reduce((n, id) => n + C.B[id].workers, 0);
    if (S.auto) grow(st, S.demand);
  } catch (e) { console.error('build start', e); }
});
C.on('born', i => { arrived[i] = -1; unhappyDays[i] = joblessDays[i] = homelessDays[i] = 0; });

/* ---------- saving and loading ---------- */
const b64 = u8 => { let s = ''; for (let k = 0; k < u8.length; k += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(k, k + 0x8000)); return btoa(s); };
const unb64 = str => { const s = atob(str), u = new Uint8Array(s.length); for (let k = 0; k < s.length; k++) u[k] = s.charCodeAt(k); return u; };
const packArr = (a, n) => b64(new Uint8Array(a.buffer, 0, n * a.BYTES_PER_ELEMENT));
function unpackArr(a, str, fill) {
  a.fill(fill);
  if (typeof str !== 'string') return;
  try { const u = unb64(str); new Uint8Array(a.buffer).set(u.subarray(0, Math.min(u.length - u.length % a.BYTES_PER_ELEMENT, a.byteLength))); } catch (e) { console.error('build load array', e); }
}
let loaded = false;                                        // true when this visit restored mods.build
C.on('save', mods => {
  const n = C.count;
  mods.build = {v: 1, sites: S.sites.slice(), auto: S.auto, treasury: S.treasury, demand: S.demand, stats: S.stats, builders: S.builders,
    mig: S.mig, inflow: S.inflow, recentWork: S.recentWork,
    arrived: packArr(arrived, n), unhappy: packArr(unhappyDays, n), jobless: packArr(joblessDays, n), homeless: packArr(homelessDays, n)};
});
const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);
C.on('load', mods => {
  loaded = false; S.done.clear(); S.co.clear(); S.tool = null; S.name = ''; S.hover = null; S.msg = ''; lastHtml = '';
  const m = mods && mods.build;
  try {
    unpackArr(arrived, m && m.arrived, -1); unpackArr(unhappyDays, m && m.unhappy, 0);
    unpackArr(joblessDays, m && m.jobless, 0); unpackArr(homelessDays, m && m.homeless, 0);
    if (!m || typeof m !== 'object') return;
    S.sites = Array.isArray(m.sites) ? m.sites.filter(id => typeof id === 'number') : [];
    S.auto = m.auto !== false; S.treasury = num(m.treasury, S.treasury);
    if (m.demand && typeof m.demand === 'object') S.demand = Object.assign({res: 0, com: 0, ind: 0, office: 0, services: 0}, m.demand);
    if (m.stats && typeof m.stats === 'object') S.stats = Object.assign({}, S.stats, m.stats);
    S.builders = num(m.builders, 0); S.inflow = num(m.inflow, 30);
    S.mig = Array.isArray(m.mig) ? m.mig.slice(-30) : [];
    S.recentWork = Array.isArray(m.recentWork) ? m.recentWork.filter(r => r && typeof r.id === 'number').slice(-12) : [];
    loaded = true;
  } catch (e) { console.error('build load', e); loaded = false; }
});
/* Make a site's data whole again (older saves kept a company object in it, or lack fields). */
function fixSite(b) {
  const d = b.data = b.data || {};
  if (!d.target || !C.TYPES[d.target]) return false;
  if (d.company && typeof d.company === 'object') { if (d.companyId == null && d.company.id != null) d.companyId = d.company.id; }
  delete d.company;
  if (d.payer && typeof d.payer === 'object') d.payer = 'company';
  d.level = d.level || 1; d.work = num(d.work, workOf(d.target) * d.level); d.crew = num(d.crew, crewOf(d.target));
  d.progress = C.clamp(num(d.progress, 0), 0, 1); d.assigned = num(d.assigned, 0); d.started = num(d.started, C.time);
  d.cost = num(d.cost, costOf(d.target)); d.who = d.who || 'a private developer'; d.player = !!d.player;
  if (d.where == null) d.where = isBlock(d.target) ? C.lots[b.lots[0]].block : b.lots[0];
  if (d.payer === undefined) d.payer = null; if (d.companyId === undefined) d.companyId = null;
  b.site = true; return true;
}
function resumeStart() {
  const ok = id => { const b = C.B[id]; return !!b && (b.type === 'site' || b.type === 'bigsite') && fixSite(b); };
  if (loaded) S.sites = S.sites.filter(ok);
  // older save, or sites the list missed: find every construction site among the buildings
  const have = new Set(S.sites);
  for (const b of C.B) if (b && (b.type === 'site' || b.type === 'bigsite') && !have.has(b.id) && ok(b.id)) S.sites.push(b.id);
  S.siteSet = new Set(S.sites);
  if (!loaded) {                                          // rebuild what we can see from the city itself
    const st = survey(); S.stats = st; computeDemand(st);
    S.builders = (C.byType.depot || []).reduce((n, id) => n + (C.B[id] ? C.B[id].workers : 0), 0);
    for (let i = 0; i < C.count; i++) if (P.alive[i] && (P.flags[i] & BIT_NEW)) arrived[i] = C.time - 1440;   // roughly: arrived recently
  }
}

/* ---------- drawing ---------- */
C.on('drawStatic', g => {
  const T = C.TILE;
  for (const id of C.byType.bigsite || []) { const b = C.B[id]; if (!b) continue;
    const px = b.x * T + 1, py = b.y * T + 1, w = b.w * T - 2, h = b.h * T - 2;
    g.fillStyle = '#e7cf9a'; g.fillRect(px, py, w, h); g.fillStyle = '#d8b878';
    for (let k = 0; k < 9; k++) g.fillRect(px + 6 + (k * 29) % (w - 16), py + 8 + (k * 47) % (h - 16), 8, 5);
    g.strokeStyle = '#d18f1f'; g.setLineDash([5, 4]); g.lineWidth = 1.5; g.strokeRect(px + 1, py + 1, w - 2, h - 2); g.setLineDash([]); g.lineWidth = 1; }
  for (const id of C.byType.depot || []) { const b = C.B[id]; if (!b) continue;   // stacked materials in the yard
    g.fillStyle = '#7d5a2c'; g.fillRect(b.x * T + 6, b.y * T + 6, 10, 4); g.fillRect(b.x * T + 6, b.y * T + 12, 10, 4); g.fillStyle = '#e0a21f'; g.fillRect(b.x * T + 22, b.y * T + 8, 8, 8); }
});
C.on('drawWorld', (g, cam, now) => {
  if (!S.sites.length) return;
  const T = C.TILE, vw = C.canvas.width, vh = C.canvas.height;
  const [x0, y0] = C.screenToWorld(0, 0), [x1, y1] = C.screenToWorld(vw, vh);
  for (const id of S.sites) {
    const b = C.B[id]; if (!b) continue; const px = b.x * T, py = b.y * T, w = b.w * T, h = b.h * T;
    if (px + w < x0 || px > x1 || py + h < y0 || py > y1) continue;
    const d = b.data, p = d.progress, TT = C.TYPES[d.target];
    // the new building rising: footprint fills with its colour, scaffold grid on top
    const inset = isBlock(d.target) ? 10 : 4;
    g.globalAlpha = .25 + p * .6; g.fillStyle = TT.color; g.fillRect(px + inset, py + inset, (w - inset * 2), (h - inset * 2) * Math.max(.08, p));
    g.globalAlpha = 1; g.strokeStyle = 'rgba(90,70,40,.65)'; g.lineWidth = 1;
    const step = isBlock(d.target) ? 12 : 6;
    g.beginPath();
    for (let xx = px + inset; xx <= px + w - inset + .1; xx += step) { g.moveTo(xx, py + inset); g.lineTo(xx, py + inset + (h - inset * 2) * Math.max(.08, p)); }
    g.stroke();
    // crane: mast, slowly swinging jib, counterweight
    const mx = px + w - inset - 3, my = py + inset + 3, L = isBlock(d.target) ? 60 : 26, a = now / 2600 + id;
    g.fillStyle = '#e0a21f'; g.fillRect(mx - 2.5, my - 2.5, 5, 5);
    g.strokeStyle = '#e0a21f'; g.lineWidth = 2.2; g.beginPath(); g.moveTo(mx - Math.cos(a) * L * .3, my - Math.sin(a) * L * .3); g.lineTo(mx + Math.cos(a) * L, my + Math.sin(a) * L); g.stroke();
    g.fillStyle = '#555'; g.fillRect(mx - Math.cos(a) * L * .3 - 2, my - Math.sin(a) * L * .3 - 2, 4, 4);
    g.lineWidth = 1;
    // progress bar
    g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(px + 3, py + h - 7, w - 6, 4); g.fillStyle = '#ffc93c'; g.fillRect(px + 3, py + h - 7, (w - 6) * p, 4);
  }
});
/* Build mode: faint outlines on valid places in view, the hovered target in green (ok) or red (no). */
function targetAt(tx, ty, tool) {
  const x = Math.floor(tx), y = Math.floor(ty); if (x < 0 || y < 0 || x >= C.W || y >= C.H) return null;
  if (tool === 'bulldoze') {
    const l = C.lotAt[y * C.W + x]; let id = l >= 0 ? C.lots[l].building : -1;
    if (id < 0) { const bk = blockAt(x, y); if (bk && bk.big >= 0) id = bk.big; }
    const b = C.B[id]; return b ? {x: b.x, y: b.y, w: b.w, h: b.h, ok: b.type !== 'cityhall', id} : null;
  }
  if (isBlock(tool)) { const bk = blockAt(x, y); return bk ? {x: bk.x, y: bk.y, w: 9, h: 9, ok: blockFree(bk.id), id: bk.id} : null; }
  const l = C.lotAt[y * C.W + x]; if (l < 0) return null; const lot = C.lots[l];
  return {x: lot.x, y: lot.y, w: 3, h: 3, ok: lotFree(l), id: l};
}
C.on('drawOverlay', (g, cam) => {
  if (!S.tool) return;
  const T = C.TILE, vw = C.canvas.width, vh = C.canvas.height;
  const [x0, y0] = C.screenToWorld(0, 0), [x1, y1] = C.screenToWorld(vw, vh);
  g.strokeStyle = 'rgba(255,255,255,.35)'; g.lineWidth = 1 / cam.z;
  if (S.tool !== 'bulldoze') {
    if (isBlock(S.tool)) { for (const bk of C.blocks) if (bk.x * T < x1 && (bk.x + 9) * T > x0 && bk.y * T < y1 && (bk.y + 9) * T > y0 && blockFree(bk.id)) g.strokeRect(bk.x * T + 2, bk.y * T + 2, 9 * T - 4, 9 * T - 4); }
    else for (const lot of C.lots) if (lot.x * T < x1 && (lot.x + 3) * T > x0 && lot.y * T < y1 && (lot.y + 3) * T > y0 && lotFree(lot.id)) g.strokeRect(lot.x * T + 2, lot.y * T + 2, 3 * T - 4, 3 * T - 4);
  }
  const t = S.hover && targetAt(S.hover[0], S.hover[1], S.tool); if (!t) return;
  const bad = S.tool === 'bulldoze' ? !t.ok : !t.ok;
  g.fillStyle = S.tool === 'bulldoze' ? (bad ? 'rgba(120,120,120,.35)' : 'rgba(230,60,50,.38)') : bad ? 'rgba(230,60,50,.38)' : 'rgba(80,220,110,.42)';
  g.fillRect(t.x * T, t.y * T, t.w * T, t.h * T);
  g.strokeStyle = bad ? '#e43' : S.tool === 'bulldoze' ? '#e43' : '#3d3'; g.lineWidth = 2.5 / cam.z; g.strokeRect(t.x * T, t.y * T, t.w * T, t.h * T);
  const label = S.tool === 'bulldoze' ? (t.ok ? 'Bulldoze ' + C.bName(C.B[t.id]) : 'Can’t bulldoze') : `${tName(S.tool)} · ${money(costOf(S.tool))}${bad ? ' · taken' : ''}`;
  g.font = `600 ${Math.round(13 / cam.z)}px Inter, sans-serif`; g.textAlign = 'left';
  const tw = g.measureText(label).width + 10 / cam.z, lx = (t.x + t.w) * T + 4 / cam.z, ly = t.y * T;
  g.fillStyle = 'rgba(16,22,30,.85)'; g.fillRect(lx, ly, tw, 20 / cam.z); g.fillStyle = '#ffe9a8'; g.fillText(label, lx + 5 / cam.z, ly + 14 / cam.z);
});

/* ---------- player input ---------- */
function setTool(t) {
  S.tool = t; S.msg = '';
  if (C.canvas) C.canvas.style.cursor = t ? 'crosshair' : '';
}
C.on('click', (tx, ty) => {
  if (!S.tool) return false;
  const t = targetAt(tx, ty, S.tool);
  if (!t) { S.msg = 'Pick a lot inside a block.'; return true; }
  if (S.tool === 'bulldoze') {
    if (!t.ok) { C.toast('City hall stays.'); return true; }
    const b = C.B[t.id], nm = C.bLabel(b); const fee = isBlock(b.type) ? 20e3 : 5e3;
    if (cityFunds() < fee) { C.toast('Not enough city funds to bulldoze'); return true; }
    charge('city', fee); demolish(t.id, 'bulldozed by the city');
    C.log(`The city bulldozed ${C.esc(nm)}.`, 'build'); S.msg = `Bulldozed ${nm}.`; return true;
  }
  if (!t.ok) { C.toast(isBlock(S.tool) ? 'That block isn’t empty' : 'That lot is taken'); return true; }
  const cost = costOf(S.tool);
  if (cityFunds() < cost) { C.toast(`Not enough city funds (${money(cost)} needed)`); return true; }
  const s = commission(S.tool, t.id, {payer: 'city', name: S.name.trim().slice(0, 40) || null, player: true});
  if (s) { C.toast(`Construction started: ${tName(S.tool)} on ${C.streetName(s)}`); S.msg = `Started ${aOr(lower(S.tool))} on ${C.streetName(s)}.`; S.name = ''; }
  else C.toast('Couldn’t start building there');
  return true;
});
C.on('init', () => {
  try {
    C.canvas.addEventListener('pointermove', e => { const r = C.canvas.getBoundingClientRect(), dpr = C.dpr || 1;
      const [wx, wy] = C.screenToWorld((e.clientX - r.left) * dpr, (e.clientY - r.top) * dpr); S.hover = [wx / C.TILE, wy / C.TILE]; });
    C.canvas.addEventListener('pointerleave', () => { S.hover = null; });
    addEventListener('keydown', e => { if (e.key === 'Escape' && S.tool) setTool(null); });
    C.ui.panel.addEventListener('input', e => { if (e.target.id === 'bwName') S.name = e.target.value; });
  } catch (e) { console.error('build init', e); }
});

/* ---------- Build tab ---------- */
let lastHtml = '';
function siteRow(id) {
  const b = C.B[id]; if (!b) return ''; const d = b.data;
  const nm = d.name ? `“${C.esc(d.name)}”` : tName(d.target);
  return `<div style="margin:6px 0"><a href="#" data-bld="${id}">${nm}</a> <span class="muted">${C.esc(C.streetName(b))} · ${d.assigned} builders${d.player ? ' · yours' : ''}</span>
    <div class="bars" style="margin:2px 0">${C.bar('', d.progress * 100, '#e0a21f', Math.floor(d.progress * 100) + '%')}</div></div>`;
}
const dBar = (label, v, col) => C.bar(label, 50 + v * 50, col, (v > 0 ? '+' : '') + Math.round(v * 100));
function demandBars() {
  const d = S.demand;
  return `<div class="bars">${dBar('Housing', d.res, '#3faa6a')}${dBar('Shops', d.com, '#e2a43e')}${dBar('Jobs', Math.max(d.ind, d.office), '#3e7bd6')}${dBar('Services', d.services, '#d0569a')}</div>`;
}
function buildPanel() {
  if (document.activeElement && document.activeElement.id === 'bwName' && lastHtml) return lastHtml;   // keep typing undisturbed
  const funds = cityFunds();
  const pal = PALETTE.map(t => `<button data-bt="${t}" class="${S.tool === t ? 'on' : ''}" style="min-height:44px;padding:5px 6px;line-height:1.15;${funds < costOf(t) ? 'opacity:.5' : ''}">${C.esc(tName(t))}<br><span style="font-size:12px;font-weight:400">${money(costOf(t))}${isBlock(t) ? ' · block' : ''}</span></button>`).join('');
  const tool = S.tool ? (S.tool === 'bulldoze' ? 'Bulldozer: click any building to clear it (homes are rehoused).' : `Placing <b>${C.esc(tName(S.tool))}</b> (${money(costOf(S.tool))}). Click an empty ${isBlock(S.tool) ? 'block' : 'lot'} (outlined) on the map. Esc stops.`)
    : 'Choose a building, then click an empty lot on the map.';
  const m = S.mig[S.mig.length - 1] || {inn: 0, out: 0};
  const list = S.sites.slice().sort((a, b) => (C.B[b]?.data.progress || 0) - (C.B[a]?.data.progress || 0)).slice(0, 14).map(siteRow).join('');
  lastHtml = `<h2>Build</h2>
  <div class="kpis"><div><b>${money(funds)}</b><span>city funds</span></div><div><b>${S.sites.length}</b><span>building sites</span></div><div><b>${S.builders}</b><span>builders</span></div></div>
  <div class="row"><button data-bdo="auto" class="${S.auto ? 'on' : ''}">Auto-growth: ${S.auto ? 'on' : 'off'}</button><button data-bt="bulldoze" class="${S.tool === 'bulldoze' ? 'on' : ''}">Bulldoze</button><button data-bdo="cancel"${S.tool ? '' : ' disabled'}>Cancel</button></div>
  <p class="muted">${tool}${S.msg ? `<br><b>${C.esc(S.msg)}</b>` : ''}</p>
  <input id="bwName" maxlength="40" autocomplete="off" placeholder="Name your building (optional)" aria-label="Name your building" value="${C.esc(S.name)}">
  <div style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px;margin:8px 0">${pal}</div>
  <h3>Demand</h3>${demandBars()}
  <p class="muted">${Math.round((S.demand.vacancy || 0) * 100)}% of homes free · ${(S.stats.openJobs || 0).toLocaleString()} open jobs · ${Math.round((S.demand.unemp || 0) * 100)}% unemployed</p>
  <h3>Construction (${S.sites.length})</h3>${list || '<p class="muted">No building sites right now.</p>'}
  <h3>Migration</h3><p>Yesterday: <b>+${m.inn}</b> arrived, <b>−${m.out}</b> left.</p>${S.mig.length > 1 ? C.spark(S.mig.map(x => x.inn - x.out), '#3e7bd6') : ''}`;
  return lastHtml;
}
C.addTab('build', 'Build', buildPanel, {order: 25, onClick: e => {
  const bt = e.target.closest('[data-bt]'); if (bt) { setTool(S.tool === bt.dataset.bt ? null : bt.dataset.bt); C.refreshPanel(); return; }
  const a = e.target.closest('[data-bdo]'); if (!a) return;
  if (a.dataset.bdo === 'auto') { S.auto = !S.auto; C.log(`Automatic growth turned ${S.auto ? 'on' : 'off'}.`, 'build'); }
  if (a.dataset.bdo === 'cancel') setTool(null);
  C.refreshPanel();
}});

/* ---------- panels, chips, stats ---------- */
C.on('placeSections', b => {
  const d = b.data || {};
  if (S.siteSet.has(b.id)) {
    const left = d.work * (1 - d.progress), rate = Math.max(1, d.assigned) * C.mod('buildSpeed');
    return `<h3>Under construction</h3><p>${d.name ? `<b>${C.esc(d.name)}</b>, ` : ''}${aOr(lower(d.target))} for ${C.esc(d.who)}${d.from ? ` (replacing ${aOr(lower(d.from))})` : ''}.</p>
      <div class="bars">${C.bar('Progress', d.progress * 100, '#e0a21f', Math.floor(d.progress * 100) + '%')}</div>
      <p class="muted">${d.assigned} builders assigned · about ${Math.ceil(left / rate)} working hours left · started ${C.stamp(d.started)}</p>`;
  }
  if (b.type === 'depot') return `<h3>Projects</h3>${S.sites.length ? S.sites.slice(0, 8).map(siteRow).join('') : '<p class="muted">The crews are waiting for work.</p>'}`;
  if (d.builtBy) return `<p class="muted">Built on day ${d.builtOn + 1} by ${C.esc(d.builtBy)}.</p>`;
  return null;
});
C.on('personSections', i => {
  const out = [];
  if (P.flags[i] & BIT_BUILDER) { const p = C.plans.get(i); const s = p && p.data && C.B[p.data.site];
    if (s && s.site) out.push(`<p>Building today: ${C.blink(s.id)} (${aOr(lower(s.data.target))}, ${Math.floor(s.data.progress * 100)}% done)</p>`); }
  if (arrived[i] >= 0) out.push(`<p class="muted">Moved to Brightwater on ${C.date(arrived[i])}.</p>`);
  if (P.flags[i] & BIT_DISPLACED) out.push('<p class="muted">Had to move when their old building was torn down.</p>');
  return out.join('');
});
C.on('stats_chips', () => (hasEconFunds() ? '' : `<span><b>${money(S.treasury)}</b> city funds</span>`) + (S.sites.length ? `<span><b>${S.sites.length}</b> building sites</span>` : ''));
C.on('stats_panel', () => `<h3>Growth</h3>${demandBars()}<p class="muted">${S.sites.length} building sites · ${S.builders} builders · <a href="#" onclick="City.showTab('build');return false">open the Build tab</a></p>`);
C.on('stats', s => { s.sites = S.sites.length; const m = S.mig[S.mig.length - 1]; if (m) { s.migIn = m.inn; s.migOut = m.out; } });

/* ---------- talk: persona lines and phrasebook replies ---------- */
function siteNear(x, y, max) {
  let best = null, bd = max;
  for (const id of S.sites) { const s = C.B[id]; if (!s) continue; const d = Math.abs(s.door[0] - x) + Math.abs(s.door[1] - y); if (d < bd) { bd = d; best = s; } }
  return best;
}
const siteText = s => `${aOr(lower(s.data.target))} on ${C.streetName(s)}, ${Math.floor(s.data.progress * 100)}% done`;
function mySite(i) { const p = C.plans.get(i); const s = p && p.data && C.B[p.data.site]; return s && s.site ? s : C.B[S.sites[i % Math.max(1, S.sites.length)]]; }
const isBuilder = i => { const wb = C.B[P.work[i]]; return !!wb && wb.type === 'depot'; };
C.on('persona', i => {
  const out = [];
  if (isBuilder(i)) { const s = mySite(i); out.push(`You work in construction for ${C.bName(C.B[P.work[i]])}.${s && s.site ? ` Your crew is putting up ${siteText(s)}.` : ' Things are quiet at the yard.'}`); }
  if (arrived[i] >= 0 && C.time - arrived[i] < 10 * 1440) out.push(`You moved to Brightwater ${Math.max(1, Math.round((C.time - arrived[i]) / 1440))} days ago${P.work[i] >= 0 ? ` and found work at ${C.bLabel(C.B[P.work[i]])}` : ''}.`);
  if (P.flags[i] & BIT_DISPLACED) out.push('Your old building was torn down and you had to move.');
  const hb = C.B[P.home[i]]; const s = hb && !isBuilder(i) && siteNear(hb.door[0], hb.door[1], 14);
  if (s) out.push(`Near your home, ${siteText(s)}.`);
  return out.length ? out.join(' ') : null;
});
const TOPIC = /\b(build\w*|built|construct\w*|crane\w*|site|housing|houses?|apartments?|towers?|rent|developers?|demoli\w*|bulldoz\w*|new (shop|caf|restaurant|place|office|factory|school|park)\w*|move[ds]?|moving|newcomers?|growing|growth)\b/;
C.on('replies', (i, t) => {
  if (!TOPIC.test(t)) return null;
  const d = S.demand;
  if (isBuilder(i)) {
    const s = mySite(i);
    if (s && s.site) return C.pick([`We’re putting up ${siteText(s)}.`, `Busy! ${C.cap(siteText(s))}. My back feels every percent of it.`, `I’m on the crew for ${aOr(lower(s.data.target))} on ${C.streetName(s)}. ${Math.floor(s.data.progress * 100)}% done, if the weather holds.`]);
    return 'No sites right now, so we’re sitting around the yard. Someone build something!';
  }
  if (arrived[i] >= 0 && /\bmov|new|why|here\b/.test(t)) {
    const w = C.B[P.work[i]];
    return `I only moved here ${Math.max(1, Math.round((C.time - arrived[i]) / 1440))} days ago${w ? ` for a job at ${C.bLabel(w)}` : ', still looking for work'}. So far, so good.`;
  }
  if (P.flags[i] & BIT_DISPLACED && /\b(mov|home|hous|demoli|torn)/.test(t)) return 'They knocked our old building down, so we had to find a new place. Progress, I guess.';
  const hb = C.B[P.home[i]]; const s = hb && siteNear(hb.door[0], hb.door[1], 30);
  const housing = d.res > .4 ? 'Housing is getting tight, everyone’s looking for a place.' : d.res < -.4 ? 'There are plenty of empty flats around, rents should stay low.' : 'Finding a place is okay right now.';
  if (s) return `${housing} There’s ${siteText(s)}, near me. ${s.data.progress > .7 ? 'Almost finished!' : 'The cranes start at seven, ugh.'}`;
  if (S.sites.length) { const r = C.B[C.pick(S.sites)]; if (r) return `${housing} I heard they’re building ${siteText(r)}.`; }
  return `${housing} Not much being built at the moment.`;
});

/* ---------- public API ---------- */
C.build = {
  commission, redevelop, demolish, costOf,
  demand: () => S.demand,
  sites: () => S.sites.map(id => C.B[id]).filter(Boolean),
  funds: cityFunds,
  get auto() { return S.auto; }, set auto(v) { S.auto = !!v; },
  migration: () => S.mig.slice(),
  onFinish: fn => { if (typeof fn === 'function') finishFns.push(fn); return fn; },   // fn(newBuilding, siteData, hadCallback)
  stats: () => S.stats,
  tool: t => setTool(t || null),
  WORK, CREW, COST,
  _S: S,
};
})();
