/* Brightwater ideas module: invention, innovation and how new ideas spread.

   Citizens feel the city's real problems (long commutes, hunger, poor health, loneliness, unemployment,
   boredom, power bills, crowded homes, rainy weeks). Creative people, especially lab researchers, engineers,
   students and the bored or frustrated, sometimes get an idea for one of the problems they feel themselves.
   Ideas are built from parts (a mechanism × a problem × a twist), so they never run out, and some mechanisms
   need technology that earlier inventions unlock (a small tech tree).

   Lifecycle: idea → prototype (evenings at home or late at the lab) → funding (savings, friends, lab grants,
   investors) → launch (a startup) → growing (an S-curve of adoption, spread by hype and word of mouth between
   friends) → mature, or failed at any stage. Practices (the four-day week, carpool clubs, night markets…) skip
   funding: a pilot with neighbours, then they spread socially. A product that is overtaken by a better rival
   can become obsolete. Adopted inventions change the city through C.setMod('idea:'+id, key, mult), scaled by
   adoption and bounded per key.

   Public API, C.ideas:
     list               all inventions, newest last (capped at 160; old failures are pruned).
                        Each: {id, name, desc, kind:'product'|'practice', domain, mech, inventor, founder, stage,
                        progress 0..1, quality 0..1, adoption 0..1, users, hype, effects:{key:fullMult},
                        current:{key:mult}, company, b, born, launched, ended, reason, parent, tag}
                        stage: 'idea'|'prototype'|'funding'|'launch'|'growing'|'mature'|'failed'|'obsolete'
     adopted(key)       true if an invention matching key (id, name, tag, mechanism, domain or modifier key)
                        is in use by at least 10% of the city, or key names an unlocked technology
     get(id)            an invention by id
     byInventor(i)      inventions citizen i invented
     uses(i)            inventions citizen i uses
     index()            the innovation index (100 = a city with no new tech)
     tech               {techKey: {name, by: inventionId, t}} unlocked technologies
     hasTech(key)       bool
     pains()            today's city pain points {domain: 0..1}
     feed               recent breakthroughs [{t, html}] newest first
     invent(i, domain?) make citizen i have an idea now (domain optional); returns the invention or null
     stageName(v)       the human label of an invention's stage

   Flags: bit 16 inventor, bit 17 founder. New modifier key: 'skillGrowth' (this module applies it to
   young people's skill each day). Log kind 'idea'. */
(() => {
'use strict';
const C = typeof City !== 'undefined' ? City : null; if (!C) return;
const P = C.P;
const F_INV = 1 << 16, F_FOUND = 1 << 17;
const DAY = 1440, MAX_SLOTS = 30, LIST_CAP = 160;

/* ---------------- problems (domains) ----------------
   fx: what an invention in this domain changes at full adoption, unless the mechanism says otherwise. */
const DOMS = ['transport', 'food', 'health', 'social', 'work', 'learning', 'fun', 'energy', 'housing', 'weather'];
const DOM = {
  transport: {short: 'Commutes', label: 'getting around', pain: 'long commutes', spark: 'stuck in yet another long commute', fx: {carSpeed: 1.12},
    roots: ['Park', 'Ride', 'Lane', 'Zip', 'Hop', 'Commute', 'Street', 'Glide', 'Swift', 'Bright'],
    goals: ['cuts the commute in half', 'finds a free parking spot in seconds|app sensor AI assistant', 'lets neighbours share rides|app marketplace e-bike self-driving shuttle', 'makes riding to work easy|battery e-bike app self-driving shuttle', 'beats the rush-hour jams']},
  food: {short: 'Food', label: 'food', pain: 'expensive food and hunger', spark: 'staring at the price of groceries', fx: {foodCost: .9},
    roots: ['Soup', 'Crop', 'Leaf', 'Bite', 'Pantry', 'Harvest', 'Greens', 'Fresh', 'Snack', 'Spoon'],
    goals: ['makes fresh food cheaper', 'stops good food going to waste', 'brings fresh vegetables to every block|app subscription drone vertical farm marketplace robot', 'turns leftovers into hot meals|app subscription marketplace robot']},
  health: {short: 'Health', label: 'health', pain: 'poor health', spark: 'after a week of feeling under the weather', fx: {health: 1.08},
    roots: ['Pulse', 'Care', 'Vita', 'Heal', 'Well', 'Doc', 'Calm', 'Beat'],
    goals: ['spots illness early|sensor wearable AI assistant app gene-edited crop', 'gets you a doctor in minutes|app telepresence drone AI assistant', 'reminds people to take their medicine|app wearable subscription AI assistant', 'makes exercise a habit', 'brings medicine to your door|drone subscription app']},
  social: {short: 'Lonely', label: 'loneliness', pain: 'loneliness', spark: 'on another lonely evening', fx: {socialOnline: 1.3, happiness: 1.01},
    roots: ['Pal', 'Hello', 'Neighbor', 'Kin', 'Circle', 'Meet', 'Chat', 'Hug'],
    goals: ['helps lonely people find friends', 'connects neighbours on the same street', 'sets up dinners with strangers', 'keeps families in touch']},
  work: {short: 'Jobs', label: 'jobs', pain: 'unemployment', spark: 'while job-hunting', fx: {workOutput: 1.07, wages: 1.03},
    roots: ['Gig', 'Task', 'Job', 'Shift', 'Skill', 'Desk', 'Hire'],
    goals: ['matches people with jobs|app marketplace AI assistant telepresence', 'helps people start side businesses', 'makes paperwork vanish|app AI assistant robot', 'fills empty shifts fast|app marketplace AI assistant telepresence robot']},
  learning: {short: 'Skills', label: 'learning', pain: 'low skills', spark: 'cramming for exams', fx: {skillGrowth: 1.4, researchSpeed: 1.05},
    roots: ['Study', 'Brain', 'Learn', 'Tutor', 'Quiz', 'Mind', 'Owl'],
    goals: ['teaches new skills in weeks', 'gives every kid a patient tutor|app subscription AI assistant telepresence', 'turns homework into a game|app subscription AI assistant']},
  fun: {short: 'Boredom', label: 'fun', pain: 'boredom', spark: 'bored out of their mind', fx: {happiness: 1.03},
    roots: ['Play', 'Jam', 'Fun', 'Party', 'Game', 'Fest', 'Groove'],
    goals: ['makes weeknights fun', 'turns empty lots into playgrounds', 'brings live music to every street', 'finds something fun to do tonight']},
  energy: {short: 'Energy', label: 'energy', pain: 'power bills', spark: 'opening a scary power bill', fx: {energyUse: .88},
    roots: ['Volt', 'Sun', 'Watt', 'Grid', 'Amp', 'Glow', 'Spark'],
    goals: ['cuts power bills', 'stores sunshine for the night|battery solar panel smart grid', 'keeps the lights on at peak time', 'switches off what nobody is using|sensor smart grid app']},
  housing: {short: 'Housing', label: 'housing', pain: 'a housing shortage', spark: 'after a fruitless flat hunt', fx: {buildSpeed: 1.3, rent: .95},
    roots: ['Nest', 'Home', 'Brick', 'Roof', 'Den', 'Dwell', 'Block'],
    goals: ['builds homes in days', 'turns empty offices into flats', 'cuts the cost of building']},
  weather: {short: 'Rain', label: 'rainy days', pain: 'rainy weeks', spark: 'soaked by the rain again', fx: {happiness: 1.03}, rainOnly: true,
    roots: ['Drizzle', 'Dry', 'Cloud', 'Rain', 'Puddle', 'Sky', 'Brolly'],
    goals: ['keeps you dry on rainy days', 'predicts the rain to the minute', 'makes wet days less miserable']},
};
const TWISTS = ['for night-shift workers', 'for busy parents', 'built by and for students', 'that pays users in local coupons|app subscription marketplace', 'run as a co-op',
  'with a friendly leaderboard|app wearable subscription', 'for older neighbours', 'that works offline|app AI assistant sensor wearable', 'made from recycled parts', 'for people on a budget',
  'that fits in a pocket|app wearable sensor battery', '', ''];
/* Goals and twists may end in "|mech mech…": then they only go with those mechanisms. */
const fits = (txt, mech) => { const k = txt.indexOf('|'); return k < 0 || (' ' + txt.slice(k + 1) + ' ').includes(' ' + mech + ' ') };
const pickFit = (arr, mech) => { const ok = arr.filter(t => fits(t, mech)); return (ok.length ? C.pick(ok) : arr[0]).split('|')[0] };

/* ---------------- mechanisms (the tech tree) ----------------
   req: technologies needed first; gives: technology unlocked when it catches on; tier: how hard a prototype is;
   fx: per-domain effect overrides (full adoption). Downsides are allowed but everything is bounded later. */
const MECH = {
  'app': {d: 'an app', dom: ['transport', 'food', 'health', 'social', 'work', 'learning', 'fun', 'housing', 'weather'], gives: 'apps', tier: 0,
    suf: ['Pal', 'ly', 'Hub', 'Go', 'Buddy', 'Now', 'Mate'],
    fx: {social: {socialOnline: 1.45, happiness: .98}, health: {health: 1.1}}},            // social media / telemedicine
  'subscription': {d: 'a subscription service', dom: ['food', 'fun', 'health', 'weather', 'learning'], gives: 'subscriptions', tier: 0,
    suf: ['scription', 'Box', 'Club', 'Crate']},
  'sensor': {d: 'a network of cheap sensors', dom: ['transport', 'health', 'energy', 'weather', 'food'], gives: 'sensors', tier: 1,
    suf: ['Sense', 'Watch', 'Eye', 'Ping']},
  'battery': {d: 'a new kind of battery', dom: ['energy', 'transport'], gives: 'batteries', tier: 1, suf: ['Cell', 'Pack', 'Charge'],
    fx: {transport: {carSpeed: 1.04, energyUse: .95}}},
  'solar panel': {d: 'cheap rooftop solar panels', dom: ['energy', 'housing'], gives: 'solar', tier: 1, suf: ['Sol', 'Shine', 'Ray'],
    fx: {energy: {energyUse: .85}, housing: {energyUse: .92, rent: .97}}},
  '3D printer': {d: 'a big 3D printer', dom: ['housing', 'health', 'work'], gives: 'fabrication', tier: 1, suf: ['Print', 'Forge', 'Fab'],
    fx: {housing: {buildSpeed: 1.4}, work: {goodsCost: .92}}},
  'marketplace': {d: 'an online marketplace', req: ['apps'], dom: ['food', 'work', 'housing', 'fun'], gives: 'platforms', tier: 1,
    suf: ['Market', 'Swap', 'Bazaar', 'Trade'], fx: {food: {foodCost: .92, onlineShopping: 1.2}, fun: {onlineShopping: 1.2, happiness: 1.02}}},
  'e-bike': {d: 'an e-bike share', req: ['batteries'], dom: ['transport'], gives: 'e-mobility', tier: 1, suf: ['bike', 'Wheel', 'Spoke'],
    fx: {transport: {walkSpeed: 1.4}}},
  'drone': {d: 'a fleet of delivery drones', req: ['batteries', 'sensors'], dom: ['food', 'health'], gives: 'drones', tier: 2,
    suf: ['Drop', 'Wing', 'Fly', 'Hover'], fx: {food: {onlineShopping: 1.5, foodCost: .96}, health: {health: 1.06, onlineShopping: 1.2}}},
  'robot': {d: 'a helper robot', req: ['sensors', 'fabrication'], dom: ['work', 'housing', 'food'], gives: 'robotics', tier: 2,
    suf: ['Bot', 'tron', 'Mech'], fx: {work: {workOutput: 1.12, wages: .98}, housing: {buildSpeed: 1.3}, food: {foodCost: .9}}},
  'AI assistant': {d: 'an AI assistant', req: ['apps', 'sensors'], dom: ['learning', 'work', 'health', 'transport'], gives: 'AI', tier: 2,
    suf: ['Mind', 'AI', 'Genie', 'Sage'], fx: {learning: {skillGrowth: 1.6, researchSpeed: 1.1}, work: {workOutput: 1.1, wages: .98}, health: {health: 1.08}}},
  'wearable': {d: 'a wearable gadget', req: ['sensors'], dom: ['health', 'weather', 'fun'], gives: 'wearables', tier: 1, suf: ['Band', 'Ring', 'Wear'],
    fx: {health: {health: 1.07, lifespan: 1.02}}},
  'vertical farm': {d: 'vertical farms in empty buildings', req: ['sensors', 'solar'], dom: ['food'], gives: 'agritech', tier: 2,
    suf: ['Tower', 'Stack', 'Grow'], fx: {food: {foodCost: .85}}},
  'gene-edited crop': {d: 'gene-edited crops', req: ['agritech'], dom: ['food', 'health'], gives: 'biotech', tier: 3, suf: ['Gene', 'Seed', 'Sprout'],
    fx: {food: {foodCost: .88, health: .99}, health: {health: 1.06, lifespan: 1.02}}},
  'smart grid': {d: 'a smart power grid', req: ['solar', 'batteries', 'sensors'], dom: ['energy'], gives: 'smart grid', tier: 3,
    suf: ['Grid', 'Flow', 'Link'], fx: {energy: {energyUse: .82}}},
  'prefab modules': {d: 'factory-built prefab homes', req: ['fabrication'], dom: ['housing'], gives: 'prefab', tier: 2, suf: ['Kit', 'Pod', 'Frame'],
    fx: {housing: {buildSpeed: 1.4, rent: .94}}},
  'self-driving shuttle': {d: 'self-driving shuttles', req: ['AI', 'e-mobility'], dom: ['transport'], gives: 'autonomy', tier: 3,
    suf: ['Shuttle', 'Loop', 'Glide'], fx: {transport: {carSpeed: 1.15, walkSpeed: 1.1}}},
  'telepresence': {d: 'telepresence screens', req: ['apps'], dom: ['work', 'health', 'social'], gives: 'telepresence', tier: 1,
    suf: ['Screen', 'Portal', 'Beam'], fx: {work: {carSpeed: 1.06, happiness: 1.01}, social: {socialOnline: 1.3}}},
};
const TECH_NAMES = {apps: 'App platforms', subscriptions: 'Subscriptions', sensors: 'Cheap sensors', batteries: 'Better batteries', solar: 'Solar power',
  fabrication: '3D fabrication', platforms: 'Online marketplaces', 'e-mobility': 'E-mobility', drones: 'Drones', robotics: 'Robotics', AI: 'Local AI',
  wearables: 'Wearables', agritech: 'Agritech', biotech: 'Biotech', 'smart grid': 'Smart grid', prefab: 'Prefab building', autonomy: 'Autonomous vehicles',
  telepresence: 'Telepresence', 'remote work': 'Remote work'};

/* Practices: new ways of doing things rather than products. They have no startup; they spread socially. */
const PRACTICES = [
  {k: 'fourday', n: 'Four-Day Week', dom: 'work', desc: 'Same pay, four days a week; employers find people work better rested.', fx: {happiness: 1.04, workOutput: .97}},
  {k: 'remote', n: 'Work-From-Home Days', dom: 'transport', req: ['apps'], gives: 'remote work', desc: 'Office workers stay home two days a week, so the roads empty out.', fx: {carSpeed: 1.1, happiness: 1.02}},
  {k: 'carpool', n: 'Carpool Club', local: true, dom: 'transport', desc: 'Neighbours with the same commute share one car.', fx: {carSpeed: 1.06}},
  {k: 'garden', n: 'Community Garden', local: true, dom: 'food', desc: 'Empty courtyards become vegetable gardens that anyone can pick from.', fx: {foodCost: .97, happiness: 1.02}},
  {k: 'nightmarket', n: 'Night Market', local: true, dom: 'fun', desc: 'Street food, music and stalls on warm evenings.', fx: {happiness: 1.03, foodCost: .98}},
  {k: 'repair', n: 'Repair Café', local: true, dom: 'housing', desc: 'Volunteers fix broken things for free over coffee.', fx: {goodsCost: .95}},
  {k: 'walkbus', n: 'Walking School Bus', local: true, dom: 'health', desc: 'Parents take turns walking a crowd of kids to school.', fx: {health: 1.03}},
  {k: 'timebank', n: 'Time Bank', dom: 'social', desc: 'Swap an hour of help for an hour of help; no money needed.', fx: {happiness: 1.02, socialOnline: 1.05}},
  {k: 'toollib', n: 'Tool Library', local: true, dom: 'housing', desc: 'Borrow a drill instead of buying one.', fx: {buildSpeed: 1.1, goodsCost: .97}},
  {k: 'brolly', n: 'Umbrella Share', dom: 'weather', desc: 'Free umbrellas in every café: take one, leave one.', fx: {happiness: 1.03}, rainOnly: true},
  {k: 'solarcoop', n: 'Solar Co-op', local: true, dom: 'energy', req: ['solar'], desc: 'Neighbours club together to put panels on every roof.', fx: {energyUse: .9}},
  {k: 'fitness', n: 'Free Street Fitness', local: true, dom: 'health', desc: 'Morning workouts in the park, led by volunteers.', fx: {health: 1.04}},
  {k: 'study', n: 'Study Circles', local: true, dom: 'learning', desc: 'Adults meet weekly to learn a new skill together.', fx: {skillGrowth: 1.2}},
  {k: 'supper', n: 'Supper With Strangers', dom: 'social', desc: 'Once a week, families cook for people they have never met.', fx: {happiness: 1.02}},
];
const FX_LABEL = {walkSpeed: 'walking speed', carSpeed: 'traffic speed', foodCost: 'food prices', goodsCost: 'goods prices', rent: 'rents', energyUse: 'energy use',
  happiness: 'happiness', buildSpeed: 'building speed', researchSpeed: 'research speed', health: 'health', onlineShopping: 'online shopping',
  socialOnline: 'online socialising', lifespan: 'lifespan', wages: 'wages', workOutput: 'work output', skillGrowth: 'skill growth', birthRate: 'birth rate'};
const FX_BOUND = [.7, 1.6];           // the combined effect of all inventions on any one key stays in this range
const STAGE_COLOR = {idea: '#8a96a3', prototype: '#4f86c6', funding: '#d08b2c', launch: '#c9a400', growing: '#3a9a5f', mature: '#2f8f88', failed: '#c0504d', obsolete: '#7d7d7d'};
const STAGE_ORDER = {launch: 0, growing: 1, funding: 2, prototype: 3, idea: 4, mature: 5, obsolete: 6, failed: 7};

/* ---------------- state ---------------- */
const list = [];                 // all inventions
const byId = new Map();
const active = new Map();        // citizen -> their current (unfinished) invention
const live = [];                 // inventions that hold an adoption slot (launched or later)
const slotOwner = new Array(MAX_SLOTS).fill(null);
let uses = new Uint32Array(C.MAX);   // bit s = citizen uses the invention in slot s
const tech = {};                 // unlocked technologies
const feed = [];                 // recent breakthroughs
const names = new Set();
const bornTimes = [];            // when ideas were had (for "ideas this week")
const idxHist = [];
let pains = {}; for (const d of DOMS) pains[d] = .2;
let adults = 1, nextId = 1, idx = 100, rainLog = [], foodBase = 0, aiPending = false, filter = 'active';
let cursor = 0, carry = 0;

const rnd = () => C.rand();
const clamp = C.clamp;
const esc = s => C.esc(s);
const pickW = (keys, w) => { let s = 0; for (const k of keys) s += w[k]; let r = rnd() * s; for (const k of keys) { r -= w[k]; if (r <= 0) return k } return keys[keys.length - 1] };
const stageName = v => v.kind === 'practice' ? ({prototype: 'pilot', growing: 'spreading', mature: 'established'}[v.stage] || v.stage) : v.stage;
const pct = x => Math.round(x * 100) + '%';
const daysSince = t => (C.time - t) / DAY;
const feedPush = html => { feed.unshift({t: C.time, html}); if (feed.length > 40) feed.pop() };
const logIdea = (html, who) => { try { C.log(html, 'idea', who) } catch (e) {} };
const aJob = i => { const t = {retired: 'retiree', 'looking for work': 'job-seeker'}[C.jobTitle(i)] || C.jobTitle(i); return (/^[aeiou]/i.test(t) ? 'an ' : 'a ') + t };

/* Personal pain: how much citizen i feels a domain's problem (0..1). O(1), no allocation. */
function need(i, di) {
  switch (di) {
    case 0: { const h = C.B[P.home[i]], w = C.B[P.work[i]]; if (!h || !w) return .15;
      return clamp((Math.abs(h.door[0] - w.door[0]) + Math.abs(h.door[1] - w.door[1])) / 150, 0, 1) }
    case 1: return clamp((100 - P.food[i]) / 160 + (P.money[i] < 150 ? .35 : 0), 0, 1);
    case 2: return clamp((100 - P.health[i]) / 50, 0, 1) * .8 + .1;
    case 3: return clamp((100 - P.social[i]) / 100, 0, 1);
    case 4: return P.work[i] < 0 && P.age[i] >= 18 && P.age[i] < 65 ? 1 : .15 + (100 - P.happy[i]) / 300;
    case 5: return P.age[i] < 25 ? .7 : (1 - P.skill[i]) * .7;
    case 6: return clamp((100 - P.fun[i]) / 100, 0, 1);
    case 7: return P.money[i] < 250 ? .55 : .3;
    case 8: { const h = C.B[P.home[i]]; if (!h) return 1; return h.res && h.residents >= h.res ? .55 : .15 }
    case 9: return C.weather === 'rainy' ? .7 : .25;
  }
  return .2;
}

/* ---------------- the city's pain points (daily, from real data) ---------------- */
function computePains() {
  let n = 0, workers = 0, commute = 0, hungry = 0, hsum = 0, lonely = 0, bored = 0, ad = 0, unemp = 0, homeless = 0, young = 0, skill = 0;
  const B = C.B;
  for (let i = 0; i < C.count; i++) {
    if (!P.alive[i]) continue; n++;
    const a = P.age[i];
    if (a >= 14) ad++;
    if (a < 22) young++;
    skill += P.skill[i]; hsum += P.health[i];
    if (P.food[i] < 30) hungry++;
    if (P.social[i] < 30) lonely++;
    if (P.fun[i] < 30) bored++;
    if (P.home[i] < 0 || !B[P.home[i]]) homeless++;
    if (a >= 18 && a < 65 && P.work[i] < 0) unemp++;
    const h = B[P.home[i]], w = B[P.work[i]];
    if (h && w) { workers++; commute += Math.abs(h.door[0] - w.door[0]) + Math.abs(h.door[1] - w.door[1]) }
  }
  adults = Math.max(1, ad); if (!n) return;
  let foodPrice = 0;
  try { if (C.econ && C.econ.price) { const p = +C.econ.price('food'); if (p > 0) { if (!foodBase) foodBase = p; foodPrice = p / foodBase - 1 } } } catch (e) {}
  let res = 0, occ = 0;
  for (const t of ['house', 'apartment', 'tower']) for (const id of C.byType[t] || []) { const b = B[id]; if (b) { res += b.res; occ += b.residents } }
  const power = (C.byType.power || []).length;
  const rainy = rainLog.filter(w => w === 'rainy').length;
  pains = {
    transport: clamp(((workers ? commute / workers : 0) - 35) / 120, 0, 1),
    food: clamp(hungry / n * 2.5 + (C.mod('foodCost') - 1) * 2 + foodPrice * 1.5 + .1, 0, 1),
    health: clamp((95 - hsum / n) / 30, 0, 1),
    social: clamp(.08 + lonely / n * 1.6, 0, 1),
    work: clamp(unemp / Math.max(1, ad) * 6, 0, 1),
    learning: clamp((.62 - skill / n) * 2 + young / n * .5, 0, 1),
    fun: clamp(.08 + bored / n * 1.6, 0, 1),
    energy: clamp(.15 + Math.abs(C.temp - 18) / 30 + (C.mod('energyUse') - 1) * 1.5 + (power ? n / power / 30000 : .3), 0, 1),
    housing: clamp(.05 + homeless / n * 6 + (res ? Math.max(0, occ / res - .8) * 2.5 : .5), 0, 1),
    weather: clamp(rainy / 7 * 1.4, 0, 1),
  };
}

/* ---------------- having an idea ---------------- */
const techOk = req => !req || req.every(t => tech[t]);
function makeName(dom, mech) {
  const D = DOM[dom], M = MECH[mech];
  for (let k = 0; k < 8; k++) {
    const root = rnd() < .12 ? 'Bright' : C.pick(D.roots), suf = C.pick(M.suf);
    if (root.toLowerCase() === suf.toLowerCase()) continue;
    const nm = root + suf;                     // ParkPal, Brightbike, Soupscription
    if (!names.has(nm)) return nm;
  }
  let nm = C.pick(D.roots) + C.pick(M.suf);
  while (names.has(nm)) nm += C.pick([' Plus', ' 2', ' X', ' Go']);
  return nm;
}
/* Create an idea for citizen i. dom optional. Returns the invention. */
function conceive(i, dom, opts = {}) {
  if (!C.alive(i) || active.has(i)) return null;
  const di = DOMS.indexOf(dom);
  // a way of doing things (practice) or a product?
  const freePr = PRACTICES.filter(p => p.dom === dom && techOk(p.req) && !list.some(v => v.pkey === p.k && !['failed', 'obsolete'].includes(v.stage)));
  const v = {id: nextId++, name: '', desc: '', kind: 'product', domain: dom, mech: null, pkey: null, inventor: i, founder: -1, stage: 'idea',
    progress: 0, quality: 0, adoption: 0, users: 0, hype: 0, effects: {}, current: {}, company: null, b: -1, born: C.time, launched: 0, ended: 0,
    reason: '', parent: null, tag: '', slot: -1, di, room: 1, churn: .006, rival: false, cost: 0, raised: 0, fundDays: 0, waitDays: 0, today: 0, hist: [], peak: 0, rainOnly: false, sources: [], rate: 1};
  const lab = C.B[P.work[i]] && C.B[P.work[i]].type === 'lab';
  let q = .22 + .33 * P.skill[i] + .3 * P.creat[i] + C.gauss() * .13 + (lab ? .1 : 0);
  if (freePr.length && (opts.practice || rnd() < .28)) {
    const pr = C.pick(freePr);
    v.kind = 'practice'; v.pkey = pr.k; v.effects = Object.assign({}, pr.fx); v.rainOnly = !!pr.rainOnly; v.gives = pr.gives || null;
    const street = C.B[P.home[i]] ? C.streetName(C.B[P.home[i]]) : 'Brightwater';
    v.name = pr.local ? `${street} ${pr.n}` : `The ${pr.n}`;
    v.desc = pr.desc; q += .08 * P.extra[i];
  } else {
    const mechs = Object.keys(MECH).filter(m => MECH[m].dom.includes(dom) && techOk(MECH[m].req));
    if (!mechs.length) return null;
    // newer tech is more exciting: weight mechanisms by tier once unlocked
    const w = {}; for (const m of mechs) w[m] = 1 + MECH[m].tier * .4;
    const mech = pickW(mechs, w), M = MECH[mech];
    v.mech = mech; v.name = makeName(dom, mech); v.gives = M.gives;
    v.effects = Object.assign({}, (M.fx && M.fx[dom]) || DOM[dom].fx);
    v.rainOnly = !!DOM[dom].rainOnly && !(M.fx && M.fx[dom]);
    const tw = pickFit(TWISTS, mech);
    // plural mechanisms ("solar panels") take plural verbs: "cuts" -> "cut", "matches" -> "match"
    const plural = /s$/.test(M.d) && !/^an? /.test(M.d), vb = t => plural ? t.replace(/^(that )?(\w+?)(es|s)\b/, (m, th, w, e) => (th || '') + w + (e === 'es' && /(ch|sh|x)$/.test(w) ? '' : e === 'es' ? 'e' : '')) : t;
    v.desc = `${C.cap(M.d)} that ${vb(pickFit(DOM[dom].goals, mech))}${tw ? ', ' + vb(tw) : ''}.`;
    v.cost = Math.round((1200 + M.tier * 1800) * (.7 + rnd() * .6));
    // build on an earlier invention for the same problem
    const parent = list.find(o => o.domain === dom && o.kind === 'product' && o.stage === 'mature' && rnd() < .35);
    if (parent) { v.parent = parent.id; q += .1; v.desc += ` A better take on ${parent.name}.` }
  }
  names.add(v.name);
  v.quality = clamp(q, .05, 1);
  v.tag = v.name.toLowerCase().replace(/[^a-z0-9]/g, '');
  v.rate = .55 + v.quality * .9;
  list.push(v); byId.set(v.id, v); active.set(i, v); bornTimes.push(C.time); if (bornTimes.length > 300) bornTimes.shift();
  P.flags[i] |= F_INV;
  const who = C.link(i);
  const spark = opts.why || (dom === 'learning' && P.age[i] >= 25 ? 'wishing they could learn new skills' : need(i, di) > .45 ? DOM[dom].spark : `thinking about ${DOM[dom].pain} in Brightwater`);
  feedPush(`${who}, ${esc(aJob(i))}, ${esc(spark)}, came up with <b>${esc(v.name)}</b>: ${esc(v.desc)}`);
  aiName(v);
  return v;
}
/* Ask the AI brain (if one is on) for a catchier name and a one-sentence pitch. Falls back to the template. */
function aiName(v) {
  try {
    if (aiPending || !C.Brain || !C.Brain.ready() || !C.ask) return;
    aiPending = true;
    const msgs = [{role: 'system', content: 'You name inventions. Answer exactly: Name: one-sentence pitch.'},
      {role: 'user', content: `${v.desc} Name it and pitch it in one sentence.`}];
    C.ask(msgs, null, {wait: true, maxSent: 2, max: 50}).then(out => {
      aiPending = false;
      if (!out || !byId.has(v.id) || !['idea', 'prototype'].includes(v.stage)) return;
      const m = String(out).match(/^\s*["*]*([A-Za-z][\w'&+ -]{1,24}?)["*]*\s*[:\-–—]\s*(.{8,})$/);
      if (m && m[1].trim().split(/\s+/).length <= 3) { names.delete(v.name); v.name = m[1].trim(); names.add(v.name); v.tag = v.name.toLowerCase().replace(/[^a-z0-9]/g, ''); v.desc = m[2].trim().slice(0, 160) }
      else v.desc = String(out).slice(0, 160);
      v.ai = true;
    }).catch(() => { aiPending = false });
  } catch (e) { aiPending = false }
}

/* Each hour, a few random people might get an idea: creative people who feel a problem. */
function maybeIdeas(h) {
  if (h < 7 || h > 23) return;
  let unfinished = 0; for (const v of active.values()) if (v.stage === 'idea' || v.stage === 'prototype') unfinished++;
  if (unfinished > 22) return;
  const samples = Math.max(8, Math.round(C.count / 120));
  const boost = C.mod('researchSpeed') * (1 + (idx - 100) / 400);
  for (let k = 0; k < samples; k++) {
    const i = Math.floor(rnd() * C.count);
    if (!P.alive[i] || P.age[i] < 14 || active.has(i)) continue;
    const w = C.B[P.work[i]], wt = w ? w.type : '';
    let role = 1, why = null;
    if (wt === 'lab') { role = 4; why = 'working late at the lab' }
    else if (wt === 'power') { role = 2.5; why = 'fixing yet another fault at the plant' }
    else if (wt === 'office' || wt === 'hospital' || wt === 'clinic') role = 1.3;
    if (P.age[i] < 25 && (P.school[i] >= 0 || (P.flags[i] & 16))) { role = Math.max(role, 2); why = why || 'between classes' }
    if (P.fun[i] < 30) role *= 1.5;
    if (P.happy[i] < 40) role *= 1.4;
    if (P.flags[i] & F_INV) role *= 1.3;           // inventors keep inventing
    const cr = P.creat[i];
    // the problem they feel most, weighted by how much the city feels it too
    const w2 = {}; let best = 0;
    for (let d = 0; d < DOMS.length; d++) { const s = need(i, d) * .7 + pains[DOMS[d]] * .6 + .04; w2[DOMS[d]] = s * s; if (s > best) best = s }
    const p = .02 * cr * cr * role * best * boost;
    if (rnd() < p) conceive(i, pickW(DOMS, w2), {why});
  }
}

/* ---------------- working on prototypes ----------------
   Inventors tinker in the evenings (or weekends) at home, or late at the lab. Priority 45: above socialising. */
C.addDecider('ideas', 45, (i, c) => {
  if (!(P.flags[i] & F_INV)) return null;
  const v = active.get(i); if (!v || v.stage !== 'prototype') return null;
  if (P.food[i] < 40 || P.energy[i] < 30 || v.today >= 200) return null;
  const evening = c.weekend ? c.h >= 10 && c.h < 20 : c.h >= 18 && c.h < 22.5;
  if (!evening || rnd() > .55) return null;
  const dur = 60 + Math.floor(rnd() * 90);
  v.today += dur;
  if (v.kind === 'practice') {
    const b = C.near(['park', 'cafe', 'restaurant'], P.x[i], P.y[i], 6);
    if (b < 0) return null;
    return {act: 'social', b, dur, label: `organising a pilot of ${v.name}`, data: {idea: v.id}};
  }
  const lab = C.B[P.work[i]] && C.B[P.work[i]].type === 'lab' && !c.weekend && rnd() < .5;
  const b = lab ? P.work[i] : P.home[i];
  if (b < 0 || !C.B[b]) return null;
  return {act: lab ? 'study' : 'custom', b, dur, label: lab ? `staying late at the lab on a prototype of ${v.name}` : `tinkering with a prototype of ${v.name}`, data: {idea: v.id}};
});
function prototypeHour() {
  for (const v of active.values()) {
    if (v.stage !== 'prototype') continue;
    const i = v.inventor; if (!C.alive(i) || P.moving[i]) continue;
    const hours = v.kind === 'practice' ? 8 : 10 + 6 * (MECH[v.mech] ? MECH[v.mech].tier : 0);
    const rate = (.6 + P.skill[i] * .6 + P.creat[i] * .4) * C.mod('researchSpeed') / hours;
    const pl = C.plans.get(i);
    if (pl && pl.data && pl.data.idea === v.id && P.at[i] === pl.b) { v.progress += rate; v.worked = C.time }
    else if (P.act[i] === C.A.work && C.B[P.at[i]] && C.B[P.at[i]].type === 'lab') { v.progress += rate * .35; v.worked = C.time }
    if (v.progress >= 1) {
      v.progress = 1;
      if (v.kind === 'practice') { v.stage = 'launch'; feedPush(`The pilot of <b>${esc(v.name)}</b> went well; ${C.link(i)} is telling everyone.`) }
      else { v.stage = 'funding'; feedPush(`${C.link(i)}'s prototype of <b>${esc(v.name)}</b> works! Now to find the money.`) }
    }
  }
}

/* ---------------- failure, kindly ---------------- */
const KIND = ['says they learned a lot', 'is already sketching the next idea', 'is taking a well-earned break', 'thanks everyone who tried it', 'is proud they tried'];
function fail(v, reason, quiet) {
  if (v.stage === 'failed') return;
  const was = v.stage;
  v.stage = 'failed'; v.reason = reason; v.ended = C.time;
  if (active.get(v.inventor) === v) active.delete(v.inventor);
  releaseSlot(v); clearFx(v);
  const b = C.B[v.b];
  if (b && b.type === 'startup' && b.data.idea === v.id) {      // the startup closes: free the space and the jobs
    b.data.idea = 0; b.name = null;
    for (let i = 0; i < C.count; i++) if (P.alive[i] && P.work[i] === b.id) C.setJob(i, -1);
    C.markDirty();
  }
  if (!quiet && (was !== 'idea' || rnd() < .3)) {
    const who = C.alive(v.inventor) ? C.link(v.inventor) : 'Its inventor';
    const msg = `<b>${esc(v.name)}</b> didn't make it (${esc(reason)}). ${who} ${C.pick(KIND)}.`;
    feedPush(msg); if (was !== 'idea' && was !== 'prototype') logIdea(msg, v.inventor);
  }
}

/* ---------------- funding and startups ---------------- */
function fund(v) {
  const i = v.inventor; if (!C.alive(i)) return fail(v, 'its inventor is gone');
  v.fundDays++;
  if (v.fundDays === 1) {                                   // savings
    const own = Math.min(Math.max(0, P.money[i] * .5), v.cost);
    if (own > 20) { P.money[i] -= own; v.raised += own; v.sources.push('savings') }
  }
  if (v.raised < v.cost) for (const f of C.friendsOf(i)) {   // friends chip in
    if (v.raised >= v.cost) break;
    if (P.age[f] < 18 || rnd() > .3 + .3 * P.extra[i]) continue;
    const g = Math.min(P.money[f] * .15, 500, v.cost - v.raised);
    if (g > 10) { P.money[f] -= g; v.raised += g; if (!v.sources.includes('friends')) v.sources.push('friends') }
  }
  const wb = C.B[P.work[i]];
  if (v.raised < v.cost && wb && wb.type === 'lab' && !v.sources.includes('lab grant') && rnd() < .5) { v.raised += v.cost * .5; v.sources.push('lab grant') }
  if (v.raised < v.cost && rnd() < v.quality * .35 + v.hype * .15 + (idx - 100) / 1000) {   // investors
    v.raised = v.cost; v.sources.push('investors');
  }
  if (v.raised >= v.cost - 1) { setupStartup(v); v.stage = 'launch' }
  else if (v.fundDays >= 4) fail(v, 'nobody would fund it');
}
C.jobNames.startup = 'startup employee';
{ const jt = C.jobTitle;            // founders are 'founder', not 'startup employee'
  C.jobTitle = i => { const b = C.B[P.work[i]]; return b && b.type === 'startup' && (P.flags[i] & F_FOUND) && b.data.idea && byId.get(b.data.idea) && byId.get(b.data.idea).founder === i ? 'founder' : jt(i) } }
C.addType('startup', {name: 'Startup', res: 0, jobs: 12, size: 'lot', color: '#cdeee4', roof: '#1f9e89', h: 2});
/* Move a startup into its building (also called after a reload for an HQ that was still being built,
   because build.js's onDone callback does not survive a save). */
function attachB(v, b) {
  if (!b || !C.B[b.id] || v.stage === 'failed') return;
  const i = v.inventor;
  v.b = b.id; v.building = ''; b.name = v.name + ' HQ'; b.data.idea = v.id; C.markDirty();
  if (C.alive(i) && P.age[i] >= 18 && P.age[i] < 70 && P.work[i] !== b.id) C.setJob(i, b.id);
  if (v.company && v.company.b == null) try { v.company.b = b.id } catch (e) {}
}
/* An HQ under construction: once the site on its lot has become a startup building, move in. */
function checkPendingHQ(v) {
  if (v.building !== 'under construction' || v.b >= 0 || v.lot == null) return;
  const lot = C.lots[v.lot]; if (!lot) { v.building = ''; return }
  const b = C.B[lot.building];
  if (b && (b.type === 'site' || b.type === 'bigsite')) return;              // still being built
  if (b && b.type === 'startup' && !b.data.idea) attachB(v, b); else v.building = '';   // the site went away: a garage it is
}
function setupStartup(v) {
  const i = v.inventor; v.founder = i; P.flags[i] |= F_FOUND;
  const attach = b => attachB(v, b);
  // 1) build.js: commission a new startup building on an empty lot
  let placed = false;
  if (C.build && typeof C.build.commission === 'function') {
    const lot = emptyLot();
    if (lot) try {
      const site = C.build.commission('startup', lot.id, {payer: i, name: v.name, company: v.company, onDone: b => attach(b && b.id != null ? b : C.B[lot.building])});
      if (site) { placed = true; v.building = 'under construction'; v.lot = lot.id }
    } catch (e) {}
  }
  // 2) otherwise convert an empty commercial building (no workers, not owned by a company)
  if (!placed) {
    let best = null;
    for (const t of ['startup', 'office', 'shop', 'lab', 'warehouse', 'cafe', 'gym']) {
      for (const id of C.byType[t] || []) {
        const b = C.B[id]; if (!b || b.w !== 3 || b.workers > 0 || b.residents > 0 || b.data.idea) continue;
        try { if (C.econ && C.econ.companyOf && C.econ.companyOf(id)) continue } catch (e) {}
        if (!best || t === 'startup' || b.district === 'midtown') { best = b; if (t === 'startup') break }
      }
      if (best && best.type === 'startup') break;
    }
    if (best) { if (best.type !== 'startup') C.changeType(best.id, 'startup', 1); attach(best) }
  }
  try { if (C.econ && C.econ.createCompany) v.company = C.econ.createCompany({name: v.name, b: v.b, kind: 'startup', owner: i, product: v.name, cash: Math.round(v.raised)}) } catch (e) {}
  const src = v.sources.length ? v.sources.join(', ') : 'grit';
  const msg = `${C.link(i)} raised $${Math.round(v.raised).toLocaleString()} (${esc(src)}) to launch <b>${esc(v.name)}</b>${v.b >= 0 ? ` from ${C.blink(v.b)}` : v.building ? ' and is building a new HQ' : ' from a garage'}.`;
  feedPush(msg); logIdea(msg, i);
}
function emptyLot() {
  for (let k = 0; k < 40; k++) {
    const lot = C.lots[Math.floor(rnd() * C.lots.length)];
    if (!lot || lot.building >= 0 || C.blocks[lot.block].big >= 0) continue;
    if (lot.district === 'midtown' || lot.district === 'downtown' || lot.district === 'industrial') return lot;
  }
  return null;
}
function hire(v) {
  const b = C.B[v.b]; if (!b || b.type !== 'startup') return;
  const target = Math.min(b.jobs, 2 + Math.round(v.adoption * 30));
  let hired = 0;
  for (let k = 0; k < 300 && b.workers < target && hired < 2; k++) {
    const i = Math.floor(rnd() * C.count);
    if (!P.alive[i] || P.work[i] >= 0 || P.age[i] < 18 || P.age[i] >= 65) continue;
    C.setJob(i, b.id); hired++;
  }
}

/* ---------------- launch and adoption ---------------- */
/* Only MAX_SLOTS inventions can be tracked person by person (one bit each in uses[]). A mature invention that has
   been around for a while "settles": its slot is freed, its adoption is kept as a number (and slowly erodes if
   a better rival appears), and who uses it is then decided by a stable hash of (citizen, invention). */
const settledList = () => list.filter(v => v.settled && v.slot < 0 && (v.stage === 'mature' || v.stage === 'obsolete'));
function settle(v) { const a = v.adoption; releaseSlot(v); v.adoption = a; v.settled = true }
function takeSlot(v) {
  let s = slotOwner.indexOf(null);
  if (s < 0) {                                    // full: settle the oldest mature (or drop an obsolete) invention
    let pickV = null;
    for (const o of live) if (o.stage === 'obsolete' || o.stage === 'mature') if (!pickV || (o.matured || 0) < (pickV.matured || 0)) pickV = o;
    if (!pickV) return -1;
    if (pickV.stage === 'obsolete') { releaseSlot(pickV); clearFx(pickV) } else settle(pickV);
    s = slotOwner.indexOf(null);
  }
  slotOwner[s] = v; v.slot = s; live.push(v); return s;
}
function releaseSlot(v) {
  if (v.slot < 0) return;
  const mask = ~(1 << v.slot);
  for (let i = 0; i < C.count; i++) uses[i] &= mask;
  slotOwner[v.slot] = null; v.slot = -1; v.users = 0;
  const k = live.indexOf(v); if (k >= 0) live.splice(k, 1);
}
function adopt(i, v) { const bit = 1 << v.slot; if (uses[i] & bit) return; uses[i] |= bit; v.users++ }
function launch(v) {
  if (takeSlot(v) < 0) { if (++v.waitDays > 5) fail(v, 'the launch kept slipping'); return }   // no room yet; try again tomorrow
  v.stage = 'growing'; v.launched = C.time; v.hype = .7 + v.quality * .3;
  const i = v.inventor;
  if (active.get(i) === v) active.delete(i);
  if (C.alive(i)) { adopt(i, v); for (const f of C.friendsOf(i)) { adopt(f, v); if (v.kind === 'practice') for (const g of C.friendsOf(f)) if (rnd() < .5) adopt(g, v) } }
  const b = C.B[v.b];
  if (b) for (let k = 0; k < C.count; k++) if (P.alive[k] && P.work[k] === b.id) adopt(k, v);
  try { if (C.net && C.net.hype) C.net.hype(v.tag, 2 + v.quality * 3) } catch (e) {}
  try { if (C.net && C.net.post && C.alive(i)) C.net.post(i, v.kind === 'practice' ? `Starting ${v.name} this week. ${v.desc} Who's in?` : `Today we launch ${v.name}! ${v.desc}`, {topic: 'ideas', kind: 'launch', tags: [v.tag, v.domain]}) } catch (e) {}
  const msg = v.kind === 'practice' ? `<b>${esc(v.name)}</b> is catching on: ${esc(v.desc)} Started by ${C.link(i)}.` : `<b>Launch:</b> ${esc(v.name)} by ${C.link(i)}. ${esc(v.desc)}`;
  feedPush(msg); logIdea(msg, i);
  if (v.quality > .6) C.toast(`New in Brightwater: ${v.name}`);
  // a hyped launch inspires rivals for the same problem
  if (v.kind === 'product' && rnd() < .3) {
    for (let k = 0; k < 40; k++) { const j = Math.floor(rnd() * C.count);
      if (P.alive[j] && P.age[j] >= 18 && !active.has(j) && P.creat[j] > .55 && j !== i) { conceive(j, v.domain, {why: `inspired (and annoyed) by ${v.name}`}); break } }
  }
}
/* Spread: each citizen is visited about once a day (a few per step). Each non-user may adopt each live invention,
   more likely if they feel the problem, if it is hyped and if their friends use it. Users may drop it. */
function spreadTo(i) {
  const u = uses[i], fb = i * 6;
  for (let k = 0; k < live.length; k++) {
    const v = live[k], bit = 1 << v.slot;
    if (u & bit) { if (rnd() < v.churn) { uses[i] &= ~bit; v.users-- } continue }
    if (v.room <= 0) continue;
    let fr = 0;
    for (let s = 0; s < 6; s++) { const f = P.friends[fb + s]; if (f >= 0 && P.alive[f] && (uses[f] & bit)) fr++ }
    const p = v.rate * (.25 + need(i, v.di)) * (.004 + .035 * v.hype + .26 * fr) * v.room;
    if (rnd() < p) { uses[i] |= bit; v.users++ }
  }
}
C.on('tick', dm => {
  if (!live.length || !uses) return;
  carry += C.count * dm / DAY; let n = carry | 0; carry -= n; if (n > 300) n = 300;
  for (; n > 0; n--) { if (cursor >= C.count) cursor = 0; const i = cursor++; if (P.alive[i] && P.age[i] >= 14) spreadTo(i) }
});

/* ---------------- daily lifecycle ---------------- */
function dailyLive() {
  // exact user counts (also fixes drift from deaths)
  const cnt = new Int32Array(MAX_SLOTS);
  for (let i = 0; i < C.count; i++) { if (!P.alive[i]) { uses[i] = 0; continue } let u = uses[i]; while (u) { const s = 31 - Math.clz32(u); cnt[s]++; u &= ~(1 << s) } }
  let trending = [];
  try { if (C.net && C.net.trending) trending = (C.net.trending() || []).map(t => t.tag) } catch (e) {}
  for (const v of live) {
    v.users = cnt[v.slot]; v.adoption = v.users / adults; v.di = DOMS.indexOf(v.domain);
    v.hist.push(v.adoption); if (v.hist.length > 30) v.hist.shift();
    v.peak = Math.max(v.peak, v.adoption);
    v.hype = v.hype * .8 + v.adoption * .1 + (trending.includes(v.tag) ? .25 : 0);
    try { if (C.net && C.net.interest) { let s = 0; for (let k = 0; k < 20; k++) { const j = Math.floor(rnd() * C.count); if (P.alive[j]) s += +C.net.interest(j, v.tag) || 0 } v.hype += s / 20 * .3 } } catch (e) {}
    v.hype = clamp(v.hype, 0, 1.2);
  }
  // competition: rivals for the same problem share the market; the better one slowly wins users over
  const pool = live.concat(settledList());
  for (const v of pool) {
    let other = 0, better = 0;
    for (const o of pool) if (o !== v && o.domain === v.domain && o.stage !== 'obsolete') { other += o.adoption; if (o.quality > v.quality + .1 && o.launched > v.launched) better += o.adoption }
    const cap = clamp(.85 - other * .7, .1, .85);
    v.room = clamp((cap - v.adoption) / cap, 0, 1);
    v.churn = .006 + better * .25 + (v.stage === 'obsolete' ? .1 : 0) + (v.quality < .3 ? .02 : 0);
    v.rival = better > 0;
    if (v.slot < 0) {                       // settled: adoption is a number that erodes with churn
      v.adoption *= 1 - (v.rival || v.stage === 'obsolete' ? v.churn : 0);
      v.hist.push(v.adoption); if (v.hist.length > 30) v.hist.shift();
    }
  }
  for (const v of pool) {
    const age = daysSince(v.launched), a = v.adoption;
    if (v.company && v.company.alive === false && v.stage !== 'obsolete' && v.stage !== 'mature') { fail(v, 'the startup ran out of money'); continue }
    if (v.stage === 'growing') {
      if (age >= 5 && a < .04) { fail(v, 'it never caught on'); continue }
      const prev = v.hist.length > 2 ? v.hist[v.hist.length - 3] : 0;
      if (age >= 4 && a >= .06 && a - prev < .015) mature(v);
      else if (a >= .12 && v.gives && !tech[v.gives]) unlock(v);
      if (a >= .25 && !v.big) { v.big = true; const m = `<b>${esc(v.name)}</b> is everywhere: ${pct(a)} of Brightwater uses it.`; feedPush(m); logIdea(m, v.inventor); C.toast(`${v.name} is everywhere`) }
    } else if (v.stage === 'mature' && v.rival && a < v.peak * .4 && a < .05) {
      v.stage = 'obsolete'; v.ended = C.time; const m = `<b>${esc(v.name)}</b> has been overtaken by a better rival.`; feedPush(m); logIdea(m, v.inventor);
    } else if (v.stage === 'mature' && v.slot >= 0 && daysSince(v.matured) >= 5) settle(v);
    else if (v.stage === 'obsolete' && a < .01) { releaseSlot(v); v.adoption = 0; clearFx(v) }
    if (v.stage === 'growing' || v.stage === 'mature') hire(v);
  }
}
function mature(v) {
  v.stage = 'mature'; v.matured = C.time;
  const m = `<b>Breakthrough:</b> ${esc(v.name)} has become part of everyday life (${pct(v.adoption)} use it). Thanks, ${C.alive(v.inventor) ? C.link(v.inventor) : 'its late inventor'}!`;
  feedPush(m); logIdea(m, v.inventor);
  if (v.gives && !tech[v.gives]) unlock(v);
}
function unlock(v) {
  const t = v.gives; tech[t] = {name: TECH_NAMES[t] || t, by: v.id, t: C.time};
  const opens = Object.keys(MECH).filter(m => (MECH[m].req || []).includes(t) && techOk(MECH[m].req));
  const m = `<b>New technology: ${esc(tech[t].name)}</b>, thanks to ${esc(v.name)}.${opens.length ? ` Inventors can now try ${esc(opens.map(o => MECH[o].d.replace(/^an? /, '')).join(', '))}.` : ''}`;
  feedPush(m); logIdea(m, v.inventor); C.toast(`Breakthrough: ${tech[t].name}`);
}
function dailyEarly() {
  for (const v of list.slice()) {
    if (v.building === 'under construction') checkPendingHQ(v);
    if (v.stage === 'idea') {
      // the morning after: pursue it, or shelve it
      const i = v.inventor; if (!C.alive(i)) { fail(v, 'its inventor is gone', true); continue }
      if (rnd() < .45 + .35 * P.consc[i] + .25 * v.quality - (P.happy[i] < 30 ? .2 : 0)) { v.stage = 'prototype'; v.worked = C.time }
      else fail(v, 'shelved after a night’s sleep');
    } else if (v.stage === 'prototype') {
      v.today = 0;
      const i = v.inventor; if (!C.alive(i)) { fail(v, 'its inventor passed away'); continue }
      if (daysSince(v.worked || v.born) > 4) { fail(v, 'life got in the way'); continue }
      if (rnd() < .035 * (1.2 - v.quality)) fail(v, C.pick(['the prototype kept breaking', 'it turned out to be harder than it looked', 'the numbers didn’t add up', 'someone had already patented it']));
    } else if (v.stage === 'funding') fund(v);
    else if (v.stage === 'launch') launch(v);
  }
}

/* ---------------- effects on the city ---------------- */
function clearFx(v) { for (const k in v.current) C.setMod('idea:' + v.id, k, 1); v.current = {} }
function applyFx() {
  const want = {};          // key -> [[v, mult]]
  const rain = C.weather === 'rainy';
  for (const v of live.concat(settledList())) {
    if (v.stage === 'failed') continue;
    const scale = Math.min(1, v.adoption / .7) * (.6 + .4 * v.quality);
    for (const k in v.effects) {
      const m = (v.rainOnly && k === 'happiness' && !rain) ? 1 : 1 + (v.effects[k] - 1) * scale;
      (want[k] = want[k] || []).push([v, m]);
    }
  }
  for (const k in want) {
    let lg = 0; for (const [, m] of want[k]) lg += Math.log(m);
    const lim = lg > 0 ? Math.log(FX_BOUND[1]) : -Math.log(FX_BOUND[0]);
    const s = Math.abs(lg) > lim ? lim / Math.abs(lg) : 1;     // shrink all so the product stays in bounds
    for (const [v, m] of want[k]) { const mm = Math.exp(Math.log(m) * s); if (Math.abs((v.current[k] || 1) - mm) > 1e-4) { v.current[k] = mm; C.setMod('idea:' + v.id, k, mm) } }
  }
}
/* skillGrowth is a new modifier key: young people (and students) learn faster when it is above 1. */
function applySkillGrowth() {
  const g = C.mod('skillGrowth'); if (Math.abs(g - 1) < .001) return;
  const add = .003 * (g - 1);
  for (let i = 0; i < C.count; i++) if (P.alive[i] && (P.age[i] >= 6 && P.age[i] < 25 || (P.flags[i] & 16))) P.skill[i] = clamp(P.skill[i] + add, 0, 1);
}
function computeIndex() {
  let s = 100 + Object.keys(tech).length * 10;
  for (const v of list) {
    if (v.stage === 'prototype' || v.stage === 'funding') s += 1;
    else if (v.stage === 'growing' || v.stage === 'mature') s += 3 + 40 * v.adoption * (.5 + v.quality);
    else if (v.stage === 'launch') s += 2;
  }
  idx = Math.round(s);
  idxHist.push(idx); if (idxHist.length > 90) idxHist.shift();
}
function prune() {
  if (list.length <= LIST_CAP) return;
  for (let k = 0; k < list.length && list.length > LIST_CAP; k++) {
    const v = list[k];
    if (v.stage === 'failed' || (v.stage === 'obsolete' && v.slot < 0)) { list.splice(k, 1); byId.delete(v.id); k-- }
  }
}

/* ---------------- hooks ---------------- */
C.on('start', () => {
  if (C.resumed) {                       // carrying on from a save: no first-time setup
    try { resumeStart() } catch (e) { console.error('ideas resume', e) }
    return;
  }
  uses = new Uint32Array(C.MAX);
  rainLog = [C.weather]; computePains();
  // a few citizens are already working on something when we arrive
  for (let n = 0, tries = 0; n < 4 && tries < 4000; tries++) {
    const i = Math.floor(rnd() * C.count);
    if (!P.alive[i] || P.age[i] < 18 || P.creat[i] < .6) continue;
    const d = pickW(DOMS, pains);
    const v = conceive(i, d); if (!v) continue;
    v.stage = 'prototype'; v.progress = rnd() * .6; v.worked = C.time; n++;
  }
  computeIndex();
});
C.on('newDay', () => {
  rainLog.push(C.weather); if (rainLog.length > 7) rainLog.shift();
  computePains();
  dailyEarly();
  dailyLive();
  applyFx();
  applySkillGrowth();
  computeIndex();
  prune();
});
C.on('newHour', h => {
  maybeIdeas(h);
  prototypeHour();
  if (h === 12 || h === 18) applyFx();          // rain gear only helps when it rains, adoption moves during the day
});
C.on('born', i => { if (uses) uses[i] = 0 });
C.on('died', i => {
  if (!uses) return;
  let u = uses[i]; while (u) { const s = 31 - Math.clz32(u); if (slotOwner[s]) slotOwner[s].users--; u &= ~(1 << s) } uses[i] = 0;
  const v = active.get(i);
  if (v && (v.stage === 'idea' || v.stage === 'prototype' || v.stage === 'funding')) fail(v, 'its inventor passed away');
  active.delete(i);
});
C.on('stats', s => { s.innov = idx });
C.on('stats_chips', () => `<span><b>${idx}</b> innovation</span>`);
C.on('drawStatic', ctx => {   // a little light bulb on every running startup
  for (const id of C.byType.startup || []) { const b = C.B[id]; if (!b || !b.data.idea) continue;
    const x = (b.x + b.w) * C.TILE - 8, y = b.y * C.TILE + 8;
    ctx.fillStyle = '#ffd34d'; ctx.beginPath(); ctx.arc(x, y, 4.5, 0, 7); ctx.fill(); ctx.fillStyle = '#6b5a1a'; ctx.fillRect(x - 2, y + 4, 4, 2.5) }
});

/* ---------------- saving and loading ----------------
   mods.ideas = {v, list (inventions; company objects stored as their id `cid`), live (ids in order), active
   ([citizen, id]), uses (base64 of the Uint32 bits, first C.count entries), tech, feed, names, counters}.
   slotOwner and byId are rebuilt. C.modSources ('idea:<id>') is saved by the engine and v.current with the list,
   so applyFx carries on without doubling anything. */
const SV = 1;
const toB64 = u8 => { let s = ''; for (let k = 0; k < u8.length; k += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(k, k + 0x8000)); return btoa(s) };
const fromB64 = str => { const s = atob(str), u = new Uint8Array(s.length); for (let k = 0; k < s.length; k++) u[k] = s.charCodeAt(k); return u };
let loaded = false;                       // true when 'load' restored our state from a save
C.on('save', mods => {
  try {
    const n = Math.min(C.count, uses.length);
    mods.ideas = {v: SV, nextId, idx, adults, foodBase, cursor, carry, filter,
      list: list.map(v => { const o = Object.assign({}, v); delete o.company; o.cid = v.company && v.company.id != null ? v.company.id : null; return o }),
      live: live.map(v => v.id), active: [...active].map(([i, v]) => [i, v.id]),
      uses: toB64(new Uint8Array(uses.buffer, 0, n * 4)), tech, feed: feed.slice(), names: [...names],
      bornTimes: bornTimes.slice(), idxHist: idxHist.slice(), pains, rainLog: rainLog.slice()};
  } catch (e) { console.error('ideas save', e) }
});
C.on('load', mods => {
  loaded = false;
  const S = mods && mods.ideas;
  if (!S || S.v !== SV || !Array.isArray(S.list)) return;   // older save: start() makes a fresh, empty state
  try {
    list.length = 0; byId.clear(); active.clear(); live.length = 0; slotOwner.fill(null); names.clear();
    for (const k in tech) delete tech[k];
    feed.length = 0; bornTimes.length = 0; idxHist.length = 0; uses = new Uint32Array(C.MAX);
    for (const o of S.list) {
      if (!o || o.id == null) continue;
      const v = Object.assign({}, o); v.company = null; v._cid = o.cid; delete v.cid;
      v.effects = v.effects || {}; v.current = v.current || {}; v.hist = v.hist || []; v.sources = v.sources || [];
      if (!(v.slot >= 0 && v.slot < MAX_SLOTS) || slotOwner[v.slot]) v.slot = -1; else slotOwner[v.slot] = v;
      list.push(v); byId.set(v.id, v);
    }
    for (const id of S.live || []) { const v = byId.get(id); if (v && v.slot >= 0 && !live.includes(v)) live.push(v) }
    for (const v of list) if (v.slot >= 0 && !live.includes(v)) live.push(v);       // never lose a slot holder
    for (const [i, id] of S.active || []) { const v = byId.get(id); if (v) active.set(i, v) }
    if (S.uses) { const u = fromB64(S.uses); new Uint8Array(uses.buffer).set(u.subarray(0, Math.min(u.length, uses.byteLength) & ~3)) }
    let held = 0; for (let s = 0; s < MAX_SLOTS; s++) if (slotOwner[s]) held |= 1 << s;   // drop bits of slots nobody holds
    for (let i = 0; i < C.count; i++) uses[i] &= held;
    Object.assign(tech, S.tech || {});
    feed.push(...(S.feed || []).slice(0, 40));
    for (const nm of S.names || []) names.add(nm); for (const v of list) names.add(v.name);
    bornTimes.push(...(S.bornTimes || []).slice(-300)); idxHist.push(...(S.idxHist || []).slice(-90));
    if (S.pains) pains = Object.assign({}, pains, S.pains);
    rainLog = Array.isArray(S.rainLog) ? S.rainLog.slice(-7) : [C.weather];
    nextId = Math.max(S.nextId | 0, ...list.map(v => v.id + 1), 1);
    idx = +S.idx || 100; adults = Math.max(1, S.adults | 0); foodBase = +S.foodBase || 0;
    cursor = S.cursor | 0; carry = +S.carry || 0; filter = S.filter || 'active'; aiPending = false;
    loaded = true;
  } catch (e) {
    console.error('ideas load', e);
    list.length = 0; byId.clear(); active.clear(); live.length = 0; slotOwner.fill(null); uses = new Uint32Array(C.MAX);
  }
});
function findCompany(cid, b, name) {
  const E = C.econ; if (!E) return null;
  try {
    if (cid != null && Array.isArray(E.companies)) for (const co of E.companies) if (co && co.id === cid && (!name || co.name === name)) return co;
    if (b >= 0 && E.companyOf) return E.companyOf(b) || null;
  } catch (e) {}
  return null;
}
/* 'start' after a reload (runs after every module's 'load', so economy.js has its companies back). */
function resumeStart() {
  if (!loaded) {
    // an older save without our part: begin with no inventions, and clear what earlier ones left behind
    const stale = [];
    for (const key in C.modSources || {}) for (const src in C.modSources[key]) if (src.startsWith('idea:') && C.modSources[key][src] !== 1) stale.push([src, key]);
    for (const [src, key] of stale) C.setMod(src, key, 1);
    for (const id of C.byType.startup || []) { const b = C.B[id]; if (b && b.data && b.data.idea && !byId.has(b.data.idea)) { b.data.idea = 0; C.markDirty() } }
    rainLog = [C.weather]; computePains(); computeIndex();
    return;
  }
  for (const v of list) {
    if (v._cid != null || (v.founder >= 0 && v.kind === 'product')) {
      if (v.stage !== 'failed') v.company = findCompany(v._cid, v.b, v.name);
    }
    delete v._cid;
    if (v.building === 'under construction') checkPendingHQ(v);
  }
}

/* ---------------- talking ---------------- */
const hash01 = (i, id) => ((Math.imul(i + 1, 2654435761) ^ Math.imul(id + 7, 40503)) >>> 0) % 10007 / 10007;
function usedBy(i) {
  const out = []; if (!uses || !C.alive(i)) return out; const u = uses[i];
  if (u) for (const v of live) if (u & (1 << v.slot)) out.push(v);
  for (const v of list) if (v.settled && v.slot < 0 && v.stage === 'mature' && hash01(i, v.id) < v.adoption) out.push(v);
  return out;
}
function mineOf(i) { return list.filter(v => v.inventor === i) }
C.on('replies', (i, t) => {
  if (!/\b(idea|ideas|invent\w*|startup\w*|new|gadget\w*|innovat\w*|tech\w*)\b/.test(t)) return null;
  const mine = mineOf(i), v = active.get(i) || mine[mine.length - 1];
  if (v) {
    const p = pct(v.progress), a = pct(v.adoption);
    switch (v.stage) {
      case 'idea': return `I had this idea last night: ${v.desc} I'm calling it ${v.name}. Could it work?`;
      case 'prototype': return v.kind === 'practice' ? `I'm piloting ${v.name} with the neighbours, about ${p} there. ${v.desc}` : `I'm building a prototype of ${v.name} in the evenings, about ${p} done. ${v.desc}`;
      case 'funding': return `${v.name} works! Now I need money; I'm asking friends and investors. Fancy chipping in?`;
      case 'launch': return `We launch ${v.name} any day now. I'm so nervous!`;
      case 'growing': return `We launched ${v.name}! About ${a} of the city uses it already, and it's still growing.`;
      case 'mature': return `${v.name} is just part of life here now. Honestly, I still can't believe it.`;
      case 'obsolete': return `${v.name} had its moment; something better came along. That's progress!`;
      case 'failed': return `My ${v.name} didn't work out: ${v.reason}. But I've got another idea brewing.`;
    }
  }
  const u = usedBy(i);
  if (u.length) { const g = C.pick(u); return `Have you tried ${g.name}? ${g.desc} I ${g.kind === 'practice' ? 'do it' : 'use it'} all the time.` }
  const hot = live.filter(o => o.stage === 'growing').sort((x, y) => y.hype - x.hype)[0];
  if (hot) return `Everyone keeps talking about ${hot.name}. I haven't tried it yet. Have you?`;
  return 'Nothing new with me. Got any good ideas? This city could use some.';
});
C.on('persona', i => {
  const out = [], v = active.get(i) || mineOf(i).slice(-1)[0];
  if (v) out.push(`You came up with ${v.name}: ${v.desc} It is at the ${stageName(v)} stage${v.stage === 'growing' || v.stage === 'mature' ? `, used by ${pct(v.adoption)} of the city` : v.stage === 'failed' ? ` (${v.reason})` : ''}.`);
  const u = usedBy(i).filter(o => o !== v).slice(0, 2);
  if (u.length) out.push(`You use ${u.map(o => `${o.name} (${o.desc.replace(/\.$/, '')})`).join(' and ')}.`);
  return out.length ? out.join('\n') : null;
});

/* ---------------- UI ---------------- */
let styled = false;
function style() {
  if (styled || typeof document === 'undefined') return; styled = true;
  const s = document.createElement('style');
  s.textContent = `.iv-b{display:inline-block;color:#fff;border-radius:6px;padding:0 6px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.03em;margin-right:6px;vertical-align:1px}
.iv{border:1px solid var(--line);border-radius:10px;padding:7px 10px;margin:6px 0;font-size:13px}.iv h4{margin:0;font-size:14px;font-family:'Space Grotesk',Inter,sans-serif}
.iv .bars{margin:4px 0 0}.iv-fx{color:var(--mute);font-size:12px}.iv-t{display:flex;flex-wrap:wrap;gap:4px}.iv-t span{border-radius:8px;padding:1px 7px;font-size:12px;background:var(--chip)}
.iv-t span.on{background:#2f8f88;color:#fff}`;
  document.head.appendChild(s);
}
const badge = v => `<span class="iv-b" style="background:${STAGE_COLOR[v.stage]}">${esc(stageName(v))}</span>`;
function fxText(v) {
  const parts = [];
  for (const k in v.effects) {
    const full = v.effects[k], now = v.current[k] || 1, d = Math.round((now - 1) * 100), f = Math.round((full - 1) * 100);
    parts.push(`${FX_LABEL[k] || k} ${d >= 0 ? '+' : ''}${d}%${f !== d ? ` <span>(up to ${f >= 0 ? '+' : ''}${f}%)</span>` : ''}${v.rainOnly && k === 'happiness' ? ' on rainy days' : ''}`);
  }
  return parts.join(' · ');
}
function card(v, compact) {
  const i = v.inventor;
  const meta = [`by ${C.alive(i) ? C.link(i) : 'a late inventor'}`];
  if (v.b >= 0 && C.B[v.b]) meta.push(`at ${C.blink(v.b)}`); else if (v.founder >= 0 && v.kind === 'product' && v.stage !== 'failed') meta.push('from a garage');
  if (v.parent && byId.get(v.parent)) meta.push(`builds on ${esc(byId.get(v.parent).name)}`);
  if (v.rival) meta.push('losing users to a rival');
  let bar = '';
  if (v.stage === 'prototype') bar = C.bar(v.kind === 'practice' ? 'Pilot' : 'Prototype', v.progress * 100, '#4f86c6', pct(v.progress));
  else if (v.stage === 'funding') bar = C.bar('Funding', v.cost ? v.raised / v.cost * 100 : 0, '#d08b2c', '$' + Math.round(v.raised));
  else if (v.slot >= 0 || v.stage === 'mature' || v.stage === 'obsolete') bar = C.bar('Adoption', v.adoption * 100, '#3a9a5f', (v.adoption * 100).toFixed(1) + '%');
  return `<div class="iv"><h4>${badge(v)}${esc(v.name)}</h4><div>${esc(v.desc)}</div>
  <div class="muted">${meta.join(' · ')}${v.stage === 'failed' ? ` · ${esc(v.reason)}` : ''}</div>
  ${bar ? `<div class="bars">${bar}</div>` : ''}${!compact && (v.slot >= 0 || v.stage === 'mature') ? `<div class="iv-fx">${fxText(v)}</div>` : ''}</div>`;
}
function ideasPanel() {
  style();
  const week = bornTimes.filter(t => t > C.time - 7 * DAY).length;
  const startups = list.filter(v => (v.founder >= 0 || (v.kind === 'practice' && v.launched)) && !['failed', 'obsolete'].includes(v.stage)).length;
  const sel = {
    active: v => !['failed', 'obsolete', 'mature'].includes(v.stage),
    adopted: v => v.stage === 'growing' || v.stage === 'mature' || v.stage === 'obsolete',
    failed: v => v.stage === 'failed', all: () => true}[filter];
  const shown = list.filter(sel).sort((a, b) => (STAGE_ORDER[a.stage] - STAGE_ORDER[b.stage]) || (b.adoption - a.adoption) || (b.progress - a.progress) || (b.born - a.born)).slice(0, 40);
  const painRows = DOMS.map(d => [d, pains[d]]).sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([d, p]) => C.bar(DOM[d].short, p * 100, '#c0504d')).join('');
  const allTech = Object.keys(TECH_NAMES);
  const techHtml = allTech.map(t => `<span class="${tech[t] ? 'on' : ''}" title="${tech[t] ? 'unlocked by ' + esc((byId.get(tech[t].by) || {}).name || 'an invention') : 'not yet'}">${tech[t] ? '✓ ' : ''}${esc(TECH_NAMES[t])}</span>`).join('');
  const fbtn = (k, l) => `<button class="tab${filter === k ? ' on' : ''}" data-ivf="${k}">${l}</button>`;
  return `<div class="kpis"><div><b>${week}</b><span>ideas this week</span></div><div><b>${startups}</b><span>startups &amp; movements</span></div><div><b>${idx}</b><span>innovation index</span></div></div>
  ${idxHist.length > 1 ? C.spark(idxHist, '#2f8f88') : ''}
  <h3>What bothers people most</h3><div class="bars">${painRows}</div>
  <h3>Inventions</h3><div class="row">${fbtn('active', 'In the works')}${fbtn('adopted', 'In use')}${fbtn('failed', 'Didn’t make it')}${fbtn('all', 'All')}</div>
  ${shown.map(v => card(v)).join('') || '<p class="muted">Nothing here yet. Give the city a day or two.</p>'}
  <h3>Technology (${Object.keys(tech).length} of ${allTech.length})</h3><div class="iv-t">${techHtml}</div>
  <h3>Recent breakthroughs</h3><div class="log">${feed.slice(0, 25).map(f => `<div class="k-idea"><span>${C.stamp(f.t)}</span>${f.html}</div>`).join('') || '<div class="muted">Quiet so far.</div>'}</div>`;
}
C.addTab('ideas', 'Ideas', ideasPanel, {order: 45, onClick: e => { const b = e.target.closest('[data-ivf]'); if (b) { filter = b.dataset.ivf; C.refreshPanel() } }});
C.on('personSections', i => {
  const mine = mineOf(i), u = usedBy(i);
  if (!mine.length && !u.length) return null;
  style();
  return `${mine.length ? `<h3>${P.flags[i] & F_FOUND ? 'Founder' : 'Inventor'}</h3>${mine.slice(-3).reverse().map(v => card(v, true)).join('')}` : ''}
  ${u.length ? `<p class="muted">Uses: ${u.map(v => esc(v.name)).join(', ')}</p>` : ''}`;
});
C.on('placeSections', b => { const v = b.data && b.data.idea ? byId.get(b.data.idea) : null; if (!v) return null; style(); return `<h3>Startup</h3>${card(v)}` });

/* ---------------- public API ---------------- */
C.ideas = {
  list,
  adopted(key) {
    if (tech[key]) return true;
    for (const v of list) {
      if (v.adoption < .1 || v.stage === 'failed') continue;
      if (v.id === key || v.name === key || v.tag === key || v.mech === key || v.domain === key || v.pkey === key || (key in v.effects)) return true;
    }
    return false;
  },
  get: id => byId.get(id) || null,
  byInventor: mineOf,
  uses: usedBy,
  index: () => idx,
  tech,
  hasTech: k => !!tech[k],
  pains: () => Object.assign({}, pains),
  feed,
  invent: (i, domain) => { try { return conceive(i, DOMS.includes(domain) ? domain : pickW(DOMS, pains)) } catch (e) { return null } },
  stageName,
};
})();
