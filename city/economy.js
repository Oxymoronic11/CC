/* economy.js: Brightwater's economy (companies, money, jobs, supply chain, city budget).

   Every non-home building with jobs belongs to a company (and so do apartment and tower blocks, run
   by landlord companies). Money moves between citizens (P.money), companies (co.cash) and the city
   (C.econ.funds). Nothing is created or destroyed except explicit trade with the outside world:
   exports from offices, labs, warehouses, factories and farms bring money in, and imported stock,
   online shopping, mortgages, maintenance and dividends to outside shareholders send money out.

   PUBLIC API: C.econ (see MODULES.md; extras marked +)
     companies                    all companies, closed ones keep alive:false (closed list is capped)
       company = {id, name, b, kind, owner, cash, wage, price, revenue, founded, product, alive,
                  +type, costs, profit, payroll, target (wanted staff), lossDays, stock:{food,goods}}
     companyOf(buildingId)        -> live company or null
     createCompany({name, b, kind, owner, product, cash})  -> company. b may be -1 (no premises).
                                  If b already has a live company, the newcomer buys it out.
     funds                        city budget in dollars (may go negative: the city borrows)
     pay(from, to, amount)        from/to: citizen index, 'city', 'outside', a company or {company}.
                                  All or nothing; returns true when paid.
     price(kind)                  'food' (a meal out), 'grocery', 'goods', 'rent' (per adult per day),
                                  'fun', 'health', 'wage' (average daily wage), 'cpi'
   + closeCompany(co, why)        close a business and lay everyone off
   + wageOf(i)  incomeOf(i)  rentOf(i)  isBroke(i)  employerOf(i)  ownerOf(i) -> [companies]
   + vacant()                     ids of commercial buildings with no business (for build / ideas)
   + tax {income, sales}          rates (0..1). policy {pension, unemp, child, student} daily dollars
   + idx {food, goods, rent, svc} price indices (1 = start). cpi() combined index
   + outside                      outside demand multiplier (booms and recessions)
   + y                            yesterday's flows: gdp, exports, imports, consumption, taxes, budget lines
   + live                         hourly labour stats: unemp (%), employed, jobless, students, retired, avgWage
   + events                       active economic events [{type, name, until}]; news: openings/closures
   flags bits: 4 student at university, 5 owns a business, 6 broke (behind on rent or groceries), 7 on strike.
   New modifier key: 'outsideDemand' (multiplies export revenue). Also reads wages, rent, foodCost,
   goodsCost, workOutput, onlineShopping. Sets 'happiness' (source 'econ') from taxes and the business cycle.
   Workaround: C.near is wrapped so citizens skip closed (vacant) businesses. */
(() => {
'use strict';
const C = typeof City !== 'undefined' ? City : null; if (!C) return;
const P = C.P, B = C.B, MAX = C.MAX;
const STUDENT = 1 << 4, OWNER = 1 << 5, BROKE = 1 << 6, STRIKE = 1 << 7;

/* ---------- state ---------- */
const E = C.econ = {
  companies: [], funds: 3000000, tax: {income: .15, sales: .08}, policy: {pension: 80, unemp: 50, child: 8, student: 28},
  idx: {food: 1, goods: 1, rent: 1, svc: 1}, outside: 1, events: [], news: [], y: {}, live: {}, holiday: -1, campus: -1,
};
let ready = false, nextId = 1;
const coByB = [];                  // building id -> live company
const vacantSet = new Set();       // commercial buildings whose company closed
// per-citizen typed arrays (indexed like C.P)
const lastWork = new Uint16Array(MAX), lastStudy = new Uint16Array(MAX), studyDays = new Uint8Array(MAX);
const arrears = new Uint8Array(MAX), skipped = new Uint8Array(MAX);
const income = new Float32Array(MAX), rentPaid = new Float32Array(MAX), spentToday = new Float32Array(MAX), spentYday = new Float32Array(MAX);
// flows of the current day (reset at midnight; yesterday's copy is E.y)
const newFlows = () => ({consumption: 0, rent: 0, exports: 0, imports: 0, wages: 0, publicWages: 0, incomeTax: 0, salesTax: 0,
  propTax: 0, corpTax: 0, utilities: 0, pensions: 0, unemp: 0, child: 0, housing: 0, student: 0, health: 0, dividendsOut: 0, hires: 0, layoffs: 0, quits: 0, retired: 0, bills: 0, treats: 0});
let F = newFlows();

/* ---------- sectors ----------
   wage: base daily wage for an average-skill worker. price: headline price per visit.
   sells: goods the business stocks; cost: share of a sale that is wholesale stock.
   rate: outside revenue per effective worker-day (exporters). makes/units: producers.
   own: chance a citizen owns it (else a corporation). share: starting staffing as a share of job slots. */
const SEC = {
  shop:        {kind: 'retail', wage: 95, price: 24, sells: ['goods', 'food'], cost: .45, own: .85, share: .5},
  supermarket: {kind: 'retail', wage: 95, price: 30, sells: ['food', 'goods'], cost: .45, own: 0, share: .55},
  restaurant:  {kind: 'food', wage: 100, price: 20, sells: ['food'], cost: .35, own: .9, share: .5},
  cafe:        {kind: 'food', wage: 90, price: 9, sells: ['food'], cost: .35, own: .95, share: .45},
  cinema:      {kind: 'leisure', wage: 95, price: 14, own: .5, share: .4},
  gym:         {kind: 'leisure', wage: 100, price: 12, own: .9, share: .5},
  stadium:     {kind: 'leisure', wage: 100, price: 30, own: 0, share: .35},
  clinic:      {kind: 'health', wage: 175, price: 35, own: .8, share: .5, skilled: 1},
  office:      {kind: 'office', wage: 170, rate: 190, own: .35, share: .26, skilled: 1},
  lab:         {kind: 'research', wage: 200, rate: 250, own: .6, share: .45, skilled: 1},
  warehouse:   {kind: 'logistics', wage: 110, rate: 165, own: .6, share: .2},
  factory:     {kind: 'industry', wage: 130, makes: 'goods', units: 230, own: 0, share: .6},
  farm:        {kind: 'farm', wage: 100, makes: 'food', units: 130, own: .9, share: .8},
  apartment:   {kind: 'landlord', wage: 100, own: .6, share: .5},
  tower:       {kind: 'landlord', wage: 110, own: .3, share: .5},
  school:      {kind: 'public', wage: 145, share: .85, skilled: 1},
  hospital:    {kind: 'public', wage: 165, price: 15, share: .7, skilled: 1},
  cityhall:    {kind: 'public', wage: 145, share: .6, skilled: 1},
  park:        {kind: 'public', wage: 95, share: .6},
  power:       {kind: 'public', wage: 160, share: .7, skilled: 1},
};
// Types added by other modules get a sector from what the building offers.
const secCache = {};
function sec(type) {
  if (SEC[type]) return SEC[type];
  if (secCache[type]) return secCache[type];
  const T = C.TYPES[type] || {}, v = T.visit || [];
  const s = T.res > 0 ? {kind: 'landlord', wage: 100, own: .5, share: .5}
    : v.includes('school') ? {kind: 'public', wage: 150, share: .8, skilled: 1}
    : v.includes('health') ? SEC.clinic : v.includes('food') ? SEC.restaurant : v.includes('shop') ? SEC.shop
    : v.includes('fun') || v.includes('social') ? SEC.cinema : {kind: 'office', wage: 160, rate: 190, own: .5, share: .4, skilled: 1};
  return secCache[type] = s;
}
const WEEKDAY_ONLY = t => !['restaurant', 'cafe', 'hospital', 'shop', 'supermarket', 'cinema', 'stadium', 'power', 'farm'].includes(t);
const PART_TIME = new Set(['cafe', 'shop', 'supermarket', 'restaurant', 'cinema']);
const RENT_BASE = {downtown: 44, midtown: 32, suburbs: 27, industrial: 20, outskirts: 18};
const DIST_WAGE = {downtown: 1.1, midtown: 1, suburbs: .97, industrial: 1, outskirts: .92};
const PROP_TAX = {downtown: 70, midtown: 45, suburbs: 35, industrial: 30, outskirts: 20};
const IMPORT = {food: 1.3, goods: 1.3};    // import price multiple of local wholesale (shocks raise it)

/* ---------- helpers ---------- */
const clamp = C.clamp, rand = C.rand;
const money = v => { v = Math.round(v); const a = Math.abs(v), s = v < 0 ? '-' : '';
  return a >= 1e6 ? `${s}$${(a / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M` : a >= 1e4 ? `${s}$${Math.round(a / 1e3)}k` : `${s}$${a.toLocaleString()}` };
E.fmt = money;
const dayNow = () => Math.floor(C.time / 1440);
const shuffle = a => { for (let k = a.length - 1; k > 0; k--) { const j = Math.floor(rand() * (k + 1)); const t = a[k]; a[k] = a[j]; a[j] = t } return a };
const lastName = i => C.LAST[P.ln[i] % C.LAST.length];
const adult = i => P.age[i] >= 18;
function news(html) { E.news.unshift({t: C.time, html}); if (E.news.length > 40) E.news.pop() }
function cpi() { const x = E.idx; return .3 * x.food + .25 * x.goods + .3 * x.rent + .15 * x.svc }
E.cpi = cpi;

/* ---------- company names ---------- */
const ADJ = ['Blue', 'Golden', 'Silver', 'Copper', 'Green', 'Bright', 'North', 'Riverside', 'Harbor', 'Summit', 'Evergreen', 'Lantern', 'Iron', 'Crystal', 'Cedar', 'Union', 'Bluebird', 'Granite', 'Willow', 'Red Door'];
const BRAND = ['Copperline', 'Brightpath', 'Lumen', 'Northwind', 'Bluefin', 'Quill', 'Arclight', 'Tidewater', 'Keystone', 'Halcyon', 'Parallax', 'Silverleaf', 'Waypoint', 'Cobalt', 'Orbit', 'Riverstone', 'Helix', 'Kestrel', 'Meridian', 'Foxglove'];
const pk = a => a[Math.floor(rand() * a.length)];
// Each template: (street, shortStreet, ownerSurname, partnerSurname) -> [name, product]
const NAMES = {
  cafe: [(s, ss, o) => [`${s} Café`, 'coffee and pastries'], (s, ss, o) => [`The ${pk(ADJ)} Bean`, 'coffee'], (s, ss, o) => [`${o}'s Coffee House`, 'coffee and cake'],
    () => [`${pk(['Copper Kettle', 'Little Fox', 'Daily Grind', 'Morning Tide', 'Steam & Crumb', 'Velvet Cup', 'Paper Moon', 'Bean & Leaf'])} Café`, 'coffee and sandwiches']],
  restaurant: [(s, ss, o) => [`${o}'s Kitchen`, 'home cooking'], (s, ss, o) => [`Trattoria ${o}`, 'Italian food'], () => [`The ${pk(ADJ)} ${pk(['Fork', 'Spoon', 'Table', 'Olive', 'Ladle'])}`, 'bistro dinners'],
    (s, ss) => [`${ss} Street Bistro`, 'bistro food'], () => pk([['Golden Dragon', 'Cantonese food'], ['Saffron House', 'curries'], ['Casa Verde', 'Mexican food'], ['Pho Brightwater', 'noodle soup'],
      ['Seoul Garden', 'Korean barbecue'], ['Le Petit Quai', 'French food'], ['Mama Ngozi', 'West African food'], ['Taverna Ilios', 'Greek food'], ['Smoke & Salt', 'barbecue']])],
  shop: [(s, ss, o) => [`${o} Hardware`, 'tools and hardware'], (s, ss, o) => [`${o} & Daughters Books`, 'books'], (s, ss) => [`${ss} Corner Store`, 'everyday groceries'],
    () => [`${pk(ADJ)} Threads`, 'clothes'], (s, ss, o) => [`${o}'s Bike Shop`, 'bicycles'], (s, ss) => [`${ss} Pharmacy`, 'medicine and toiletries'], (s, ss, o) => [`${o} Electronics`, 'phones and gadgets'], (s, ss) => [`${ss} Florist`, 'flowers']],
  supermarket: [(s, ss) => [`FreshMart ${ss}`, 'groceries'], () => ['Brightwater Co-op Market', 'groceries'], (s, ss) => [`ValuGrocer ${ss}`, 'discount groceries'], () => ['Harvest Basket Supermarket', 'groceries']],
  office: [() => { const b = pk(BRAND); return [`${b} Software`, 'software'] }, (s, ss, o, o2) => [`${o} & ${o2} Logistics`, 'freight planning'], () => [`${pk(BRAND)} Analytics`, 'data analysis'],
    (s, ss, o, o2) => [`${o} & ${o2} Law`, 'legal services'], () => [`${pk(BRAND)} Insurance`, 'insurance'], () => [`${pk(BRAND)} Media`, 'advertising'], (s, ss, o) => [`${o} Partners Accounting`, 'accounting'],
    () => [`${pk(BRAND)} Design Studio`, 'design'], () => [`${pk(BRAND)} Capital`, 'investment banking'], (s, ss, o, o2) => [`${o} & ${o2} Architects`, 'architecture'], () => [`${pk(BRAND)} Games`, 'video games']],
  lab: [() => [`${pk(BRAND)} Biolabs`, 'medical research'], (s, ss, o) => [`${o} Research Institute`, 'materials research'], () => [`${pk(BRAND)} Robotics`, 'robots'], () => [`${pk(BRAND)} Energy Lab`, 'battery research']],
  warehouse: [(s, ss, o) => [`${o} Freight`, 'freight'], (s, ss) => [`${ss} Distribution`, 'distribution'], () => [`${pk(ADJ)} Line Logistics`, 'logistics'], (s, ss, o) => [`${o} Cold Storage`, 'cold storage']],
  factory: [() => [`${pk(['Copper', 'Iron', 'Granite', 'Harbor', 'Union'])} Works`, 'machine parts'], () => ['Brightwater Motors', 'electric scooters'], (s, ss, o) => [`${o} Manufacturing`, 'furniture'],
    () => [`${pk(BRAND)} Plastics`, 'packaging'], () => [`${pk(BRAND)} Textiles`, 'fabrics']],
  farm: [(s, ss, o) => [`${o} Family Farm`, 'vegetables'], () => [`${pk(['Sunny', 'Willow', 'Clover', 'Old Mill', 'Riverbend'])} Acres`, 'grain and eggs'], (s, ss, o) => [`${o} Orchard`, 'apples and pears'], () => [`${pk(ADJ)} Dairy`, 'milk and cheese']],
  clinic: [(s, ss) => [`${ss} Medical Clinic`, 'health care'], (s, ss, o) => [`Dr. ${o}'s Practice`, 'family medicine'], () => [`${pk(ADJ)} Dental`, 'dentistry']],
  gym: [() => [`${pk(ADJ)} Fitness`, 'fitness classes'], () => [`Iron ${pk(['Lion', 'Fox', 'Bear', 'Owl'])} Gym`, 'weights'], (s, ss) => [`${ss} Climbing Wall`, 'climbing']],
  cinema: [(s, ss) => [`The ${ss} Picturehouse`, 'films'], () => ['Starlight Cinema', 'films'], () => [`${pk(ADJ)} Screen`, 'films']],
  stadium: [() => ['Brightwater Arena', 'football and concerts']],
  apartment: [(s, ss) => [`${ss} Court Apartments`, 'flats to rent'], (s, ss, o) => [`${o} Property Management`, 'flats to rent'], () => [`${pk(ADJ)} House Lettings`, 'flats to rent']],
  tower: [(s, ss) => [`${ss} Heights`, 'city flats'], () => [`${pk(BRAND)} Tower Residences`, 'city flats']],
  hospital: [() => ['Brightwater General Hospital', 'health care'], (s, ss) => [`${ss} Hospital`, 'health care']],
  school: [(s, ss) => [`${ss} Primary School`, 'education'], (s, ss) => [`${ss} High School`, 'education'], () => ['Brightwater Academy', 'education']],
  cityhall: [() => ['Brightwater City Hall', 'public administration']],
  park: [(s, ss) => [`${ss} Park`, 'green space'], () => ['Riverside Gardens', 'green space'], () => ['Memorial Park', 'green space']],
  power: [() => ['Brightwater Power & Light', 'electricity']],
};
const usedNames = new Set();
function makeName(b, owner) {
  const list = NAMES[b ? b.type : 'office'] || NAMES.office;
  const st = b ? C.streetName(b) : 'Main Street', ss = st.split(' ')[0];
  const o = owner >= 0 ? lastName(owner) : pk(C.LAST); let o2 = pk(C.LAST); if (o2 === o) o2 = pk(C.LAST);
  let res = null;
  for (let k = 0; k < 6; k++) { res = pk(list)(st, ss, o, o2); if (!usedNames.has(res[0])) break }
  let nm = res[0]; if (usedNames.has(nm)) nm += ' ' + pk(['II', 'East', 'West', 'Express', 'Annex']);
  usedNames.add(nm); return [nm, res[1]];
}

/* ---------- companies ---------- */
function createCompany(o = {}) {
  const b = B[o.b] || null, type = b ? b.type : (o.type || 'office'), S = sec(type);
  const old = b ? coByB[b.id] : null;
  if (old && old.alive) { old.alive = false; old.closed = C.time; news(`${C.esc(old.name)} was bought out.`); if (old.owner >= 0 && C.alive(old.owner)) { P.money[old.owner] += Math.max(0, old.cash); refreshOwner(old.owner) } }
  const owner = o.owner != null && C.alive(o.owner) ? o.owner : -1;
  const gen = o.name ? [o.name, o.product] : makeName(b, owner);
  const wage = S.wage * (.88 + rand() * .24) * (b ? DIST_WAGE[b.district] || 1 : 1) * E.idx.svc;
  const co = {id: nextId++, name: gen[0], b: b ? b.id : -1, kind: o.kind || S.kind, type, owner, cash: 0, wage, price: 0,
    revenue: 0, costs: 0, profit: 0, payroll: 0, founded: C.time, product: o.product || gen[1] || 'services', alive: true,
    S, pm: 1, prod: .85 + rand() * .3, target: 1, lossDays: 0, hist: [], stock: {food: 0, goods: 0}, use: {food: 0, goods: 0},
    wage0: wage, cpi0: cpi(), strikeUntil: -1, _rev: 0, _eff: 0, _wages: 0, _sales: 0, _lost: 0, _cogs: 0, _made: 0, _emp: [], _used: {food: 0, goods: 0}};
  if (b) { co.target = Math.max(1, Math.round(b.jobs * S.share)); if (old) co.target = Math.max(co.target, b.workers) }
  co.cash = o.cash != null ? +o.cash || 0 : co.kind === 'public' ? 0 : co.target * wage * (S.own ? 9 : 14) * (.7 + rand() * .7);
  if (S.sells) for (const g of S.sells) { co.use[g] = estUse(type, g); co.stock[g] = co.use[g] * 3 }
  updatePrice(co);
  E.companies.push(co);
  if (b) { coByB[b.id] = co; if (vacantSet.delete(b.id)) C.markDirty(); if (!b.name || (old && b.name === old.name)) b.name = co.name }
  if (owner >= 0) P.flags[owner] |= OWNER;
  return co;
}
function estUse(type, g) {
  const t = {cafe: {food: 70}, restaurant: {food: 140}, shop: {food: 80, goods: 160}, supermarket: {food: 1500, goods: 600}}[type];
  return (t && t[g]) || 100;
}
function updatePrice(co) {
  const S = co.S; if (!S.price) { co.price = 0; return }
  const x = E.idx, g = S.sells ? S.sells[0] : null;
  const ix = g === 'food' ? x.food * C.mod('foodCost') : g === 'goods' ? x.goods * C.mod('goodsCost') : x.svc;
  co.price = S.price * co.pm * ix * (co.type === 'supermarket' ? (x.goods + x.food) / 2 / x.food : 1);
}
function closeCompany(co, why) {
  if (!co || !co.alive) return; co.alive = false; co.closed = C.time;
  let fired = 0; const b = B[co.b];
  if (b) { for (let i = 0; i < C.count; i++) if (P.alive[i] && P.work[i] === b.id) { C.setJob(i, -1); P.flags[i] &= ~STRIKE; fired++ }
    if (coByB[b.id] === co) coByB[b.id] = null; if (b.name === co.name) b.name = null;
    if (co.kind !== 'public' && co.kind !== 'landlord') vacantSet.add(b.id); C.markDirty() }
  if (co.owner >= 0) refreshOwner(co.owner);
  const msg = `<b>${C.esc(co.name)}</b> closed ${why || ''}${fired ? ` — ${fired} ${fired === 1 ? 'person' : 'people'} lost their jobs` : ''}.`;
  C.log(msg, 'money'); news(msg);
  pruneDead();
}
function pruneDead() { let dead = 0; for (let k = E.companies.length - 1; k >= 0; k--) if (!E.companies[k].alive && ++dead > 120) E.companies.splice(k, 1) }
function refreshOwner(i) {
  if (!C.alive(i)) return; let own = false;
  for (const co of E.companies) if (co.alive && co.owner === i) { own = true; break }
  if (own) P.flags[i] |= OWNER; else P.flags[i] &= ~OWNER;
}
E.createCompany = createCompany; E.closeCompany = closeCompany;
E.companyOf = id => { const co = coByB[id]; return co && co.alive ? co : null };
E.ownerOf = i => E.companies.filter(co => co.alive && co.owner === i);
E.employerOf = i => E.companyOf(P.work[i]);
E.vacant = () => [...vacantSet].filter(id => B[id]);

/* ---------- money transfers ---------- */
function acct(x) {
  if (x === 'city') return {has: a => E.funds - a >= -5e6, add: v => { E.funds += v }};
  if (x == null || x === 'outside' || x === 'world') return {has: () => true, add: () => {}};
  if (typeof x === 'number') return C.alive(x) ? {has: a => P.money[x] >= a, add: v => { P.money[x] += v }} : null;
  const co = x.company || x; if (co && typeof co.cash === 'number') return {has: a => co.cash >= a, add: v => { co.cash += v; if (v > 0) co._rev += v }};
  return null;
}
E.pay = (from, to, amount) => {
  amount = +amount; if (!(amount > 0) || !isFinite(amount)) return false;
  const s = acct(from), d = acct(to); if (!s || !d || !s.has(amount)) return false;
  s.add(-amount); d.add(amount); return true;
};

/* ---------- prices and personal finance ---------- */
function rentFor(hb) {
  if (!hb || !hb.res) return 0;
  const tf = hb.type === 'house' ? 1.15 : hb.type === 'tower' ? 1.2 : 1;
  return (RENT_BASE[hb.district] || 28) * tf * (1 + (hb.level - 1) * .2) * E.idx.rent * C.mod('rent');
}
const wageFor = (i, co) => co.wage * (.6 + .8 * P.skill[i]) * C.mod('wages') * (P.age[i] < 18 ? .5 : 1);
E.wageOf = i => { const co = E.employerOf(i); return co ? wageFor(i, co) : 0 };
E.incomeOf = i => income[i];
E.rentOf = i => adult(i) ? rentFor(B[P.home[i]]) : 0;
E.isBroke = i => !!(P.flags[i] & BROKE);
E.price = kind => {
  const x = E.idx;
  switch (kind) {
    case 'food': case 'meal': return E.meal || 14 * x.food * C.mod('foodCost');
    case 'grocery': return 4 * x.food * C.mod('foodCost');
    case 'goods': return 24 * x.goods * C.mod('goodsCost');
    case 'rent': return 30 * x.rent * C.mod('rent');
    case 'fun': return 12 * x.svc; case 'health': return 35 * x.svc;
    case 'wage': return E.live.avgWage || 140;
    default: return cpi();
  }
};
// Who pays for someone's purchases: themselves, or for children without money their household head.
function payerOf(i) {
  if (P.age[i] >= 18 || P.money[i] >= 5) return i;
  const h = P.household[i];
  if (h >= 0 && h !== i && C.alive(h) && P.age[h] >= 18) return h;
  if (h >= 0 && C.alive(h)) { const p = P.partner[h]; if (p >= 0 && C.alive(p)) return p }
  return i;
}
// Visits: eat, shop, fun, social and health pay the building's company. O(1), no allocation.
function sale(i, co, a) {
  const S = co.S, k = co.kind; let amt = 0, g = null;
  if (k === 'food') { g = 'food'; amt = a === 'eat' ? co.price : (a === 'social' || a === 'fun') ? co.price * .6 : 0 }
  else if (k === 'retail') {
    if (a === 'shop') { const m = P.money[payerOf(i)]; amt = Math.min(co.price * (.6 + .8 * (1 - P.consc[i])) * clamp(.5 + m / 800, .5, 2), m * .35); g = co.type === 'supermarket' && rand() < .5 ? 'food' : 'goods' }
    else if (a === 'eat') { amt = co.price * .3; g = 'food' }
  } else if (k === 'leisure') { if (a === 'fun' || a === 'social') amt = co.price }
  else if (k === 'health') { if (a === 'health') amt = co.price }
  else if (k === 'public') { if (a === 'health' && co.price) amt = co.price }
  if (!(amt > 0)) return;
  const payer = payerOf(i);
  if (a === 'health') {           // public health insurance: the city pays 60%, more if the patient is broke
    const own = Math.min(amt * .4, Math.max(0, P.money[payer])), city = amt - own;
    P.money[payer] -= own; E.funds -= city; F.health += city;
    if (k === 'public') { E.funds += amt; co._rev += amt } else { co.cash += amt; co._rev += amt; co._sales++ }
    F.consumption += amt; spentToday[payer] += own; return;
  }
  if (P.money[payer] < amt) { co._lost++; return }
  if (g) { const u = amt * S.cost / E.idx[g]; if (co.stock[g] < u) { co._lost++; co._used[g] += u; return } co.stock[g] -= u; co._used[g] += u }
  P.money[payer] -= amt; spentToday[payer] += amt;
  const tax = amt * E.tax.sales / (1 + E.tax.sales);
  E.funds += tax; F.salesTax += tax; co.cash += amt - tax; co._rev += amt - tax; co._sales++; F.consumption += amt;
}
// Groceries for a meal at home come from the household's nearest grocer.
const grocer = [];
function grocerOf(hb) {
  let co = grocer[hb.id]; if (co && co.alive) return co;
  let id = C.near(['supermarket'], hb.door[0], hb.door[1], 4);
  if (id < 0 || Math.abs(B[id].door[0] - hb.door[0]) + Math.abs(B[id].door[1] - hb.door[1]) > 30) id = C.near(['shop'], hb.door[0], hb.door[1], 12);
  co = id >= 0 ? coByB[id] : null; grocer[hb.id] = co; return co && co.alive ? co : null;
}
function groceries(i, hb) {
  const co = grocerOf(hb); if (!co) return;
  const payer = payerOf(i), amt = 4 * E.idx.food * C.mod('foodCost') * (P.consc[payer] > .6 ? .85 : 1);
  if (P.money[payer] < amt) { if (skipped[payer] < 250) skipped[payer]++; return }
  const u = amt * .45 / E.idx.food; if (co.stock.food < u) { co._lost++; co._used.food += u; return }
  co.stock.food -= u; co._used.food += u; P.money[payer] -= amt; spentToday[payer] += amt;
  const tax = amt * E.tax.sales / (1 + E.tax.sales) * .5;   // groceries: half rate
  E.funds += tax; F.salesTax += tax; co.cash += amt - tax; co._rev += amt - tax; co._sales++; F.consumption += amt;
}
// Browsing online sometimes ends in a purchase from outside the city (sales tax still applies).
function onlineBuy(i) {
  const m = P.money[i]; if (P.age[i] < 16 || m < 60 || rand() > .07 * C.mod('onlineShopping') * (1.3 - P.consc[i])) return;
  const amt = Math.min(m * .2, (10 + 30 * (1 - P.consc[i])) * clamp(m / 500, .5, 2) * E.idx.goods);
  const tax = amt * E.tax.sales / (1 + E.tax.sales);
  P.money[i] -= amt; spentToday[i] += amt; E.funds += tax; F.salesTax += tax; F.imports += amt - tax; F.consumption += amt;
}
C.on('arrive', (i, b, p) => {
  if (!ready || !p || !b) return;
  const a = p.act;
  if (a === 'work') { lastWork[i] = dayNow() + 1; return }
  if (a === 'study') { lastStudy[i] = dayNow() + 1; return }
  if (a === 'home') { if (p.data && p.data.meal) groceries(i, b); return }
  if (a === 'online') { onlineBuy(i); return }
  if (a !== 'eat' && a !== 'shop' && a !== 'fun' && a !== 'social' && a !== 'health') return;
  const co = coByB[b.id]; if (co && co.alive) sale(i, co, a);
});

/* ---------- deciders ---------- */
// Frugal or broke people cook at home instead of eating out.
C.addDecider('econ-frugal', 71, (i, c) => {
  if (P.food[i] > 35 || P.age[i] < 14 || P.home[i] < 0) return null;
  if (P.money[i] >= 20 + 140 * P.consc[i] && !(P.flags[i] & BROKE)) return null;
  return {act: 'home', b: P.home[i], dur: 40, data: {meal: 1}, label: 'cooking at home to save money'};
});
// Bank holiday: offices, factories and warehouses close; people go out instead.
C.addDecider('econ-holiday', 62, (i, c) => {
  if (E.holiday !== c.day || P.work[i] < 0 || c.h < 9 || c.h >= 18) return null;
  const wb = B[P.work[i]]; if (!wb || !WEEKDAY_ONLY(wb.type)) return null;
  return {act: 'fun', b: C.near(C.visitTypes('fun'), P.x[i], P.y[i]), dur: 120, label: 'enjoying the bank holiday'};
});
// Strikers picket outside their workplace during their shift.
C.addDecider('econ-strike', 61, (i, c) => {
  if (!(P.flags[i] & STRIKE)) return null;
  const wb = B[P.work[i]]; if (!wb) return null;
  const s = P.shiftStart[i], e = (s + P.shiftLen[i]) % 24;
  if ((c.weekend && WEEKDAY_ONLY(wb.type)) || !C.inWin(c.h, s - .01, e)) return null;
  return {act: 'custom', b: wb.id, until: C.untilHour(e), label: 'on strike, picketing outside'};
});
// University students attend lectures on weekdays.
C.addDecider('econ-study', 58, (i, c) => {
  if (!(P.flags[i] & STUDENT) || c.weekend || c.h < 9 || c.h >= 15 || P.work[i] >= 0 || !B[E.campus]) return null;
  return {act: 'study', b: E.campus, until: C.untilHour(15), label: 'at lectures, Brightwater University'};
});
// Well-off free spenders treat themselves.
C.addDecider('econ-splurge', 21, (i, c) => {
  if (c.h < 10 || c.h >= 20 || P.age[i] < 18 || P.money[i] < 400 || rand() > .03 * (1.3 - P.consc[i])) return null;
  return {act: 'shop', b: C.near(['shop', 'supermarket'], P.x[i], P.y[i]), dur: 50, label: 'treating themselves to some shopping'};
});
// Workaround: closed businesses stay on the map as empty buildings, so citizens should not pick them.
const origNear = C.near;
C.near = (types, x, y, k, filter) => origNear(types, x, y, k, vacantSet.size ? (b => !vacantSet.has(b.id) && (!filter || filter(b))) : filter);

/* ---------- start: companies for every workplace, rebalance staffing, owners ---------- */
C.on('start', () => {
  try {
    if (C.resumed && restored) {          // a reload: the 'load' hook brought everything back, only runtime setup here
      ready = true;
      if (!E.live || E.live.companies == null) hourly();
      if (!top.length) topCache();
      return;
    }
    if (C.resumed) {                       // an older save without our part: set the economy up afresh on the restored city
      resetState(); for (let i = 0; i < C.count; i++) P.flags[i] &= ~(OWNER | STRIKE);
    }
    for (const b of B) if (b && b.jobs > 0 && b.type !== 'site' && !coByB[b.id]) createCompany({b: b.id, cash: 0, name: '-'});
    // labour force and staffing targets: the engine's random fill leaves some sectors empty
    let lf = 0; for (let i = 0; i < C.count; i++) if (P.alive[i] && P.age[i] >= 18 && P.age[i] < 65) lf++;
    let want = 0, pub = 0;
    for (const co of E.companies) { const b = B[co.b]; if (!b) continue; const t = b.jobs * co.S.share; co.kind === 'public' ? pub += t : want += t }
    const scale = clamp((.94 * lf - pub) / Math.max(1, want), .1, 3);
    const emp = []; for (let i = 0; i < C.count; i++) if (P.alive[i] && P.work[i] >= 0) (emp[P.work[i]] ||= []).push(i);
    for (const co of E.companies) {
      const b = B[co.b]; if (!b) continue;
      co.target = clamp(Math.round(b.jobs * co.S.share * (co.kind === 'public' ? 1 : scale)), 1, b.jobs);
      const list = emp[b.id] ? shuffle(emp[b.id]) : [];
      while (list.length > co.target) C.setJob(list.pop(), -1);
    }
    const pool = []; for (let i = 0; i < C.count; i++) if (P.alive[i] && P.work[i] < 0 && P.age[i] >= 18 && P.age[i] < 65 && rand() < .96) pool.push(i);
    shuffle(pool);
    const order = shuffle(E.companies.slice()).sort((a, b) => (b.kind === 'public') - (a.kind === 'public'));
    for (const co of order) { const b = B[co.b]; if (b) fill(co, b, co.target - b.workers, pool, true) }
    // owners and names
    const staff = []; for (let i = 0; i < C.count; i++) if (P.alive[i] && P.work[i] >= 0) (staff[P.work[i]] ||= []).push(i);
    for (const co of E.companies) {
      const b = B[co.b]; usedNames.delete(co.name);
      if (co.S.own && rand() < co.S.own) {
        let best = -1, bs = -1; for (const i of staff[b.id] || []) { const s = P.consc[i] + P.creat[i] + rand() * .3; if (P.age[i] >= 25 && P.age[i] < 65 && !(P.flags[i] & OWNER) && s > bs) { bs = s; best = i } }
        if (best < 0) best = entrepreneur(25);
        if (best >= 0) { co.owner = best; P.flags[best] |= OWNER; if (P.work[best] !== b.id) C.setJob(best, b.id) }
      }
      const [nm, prod] = makeName(b, co.owner); co.name = nm; co.product = prod; b.name = nm;
      co.payroll = co.target * co.wage;
      co.cash = co.kind === 'public' ? 0 : co.payroll * (co.kind === 'landlord' ? 6 : co.owner >= 0 ? 5 : 12) * (.6 + rand() * .8);
    }
    E.funds = Math.round(Math.max(1e6, C.population() * 1000) / 1e5) * 1e5;   // the starting budget grows with the city
    E.inv = {food: 6000, goods: 20000}; E.impBase = {food: -1, goods: -1};
    const labs = (C.byType.lab || []).filter(id => B[id]);
    E.campus = labs.length ? labs.reduce((a, b) => Math.hypot(B[a].x - C.center[0], B[a].y - C.center[1]) < Math.hypot(B[b].x - C.center[0], B[b].y - C.center[1]) ? a : b) : C.near(['school'], C.center[0], C.center[1], 8);
    let res = 0, cap = 0; for (const b of B) if (b && b.res) { res += b.residents; cap += b.res } E.occ0 = cap ? res / cap : .8;
    E.lastDay = E.startDay = C.day(); ready = true; hourly(); E.wage0 = E.live.avgWage || 140; topCache();
    C.log(`<b>The economy is open:</b> ${E.live.companies} businesses, ${E.live.employed.toLocaleString()} jobs filled, ${E.live.unemp.toFixed(1)}% unemployed.`, 'money');
  } catch (e) { console.error('economy start', e) }
});
// Hire up to n people from a candidate pool: sample a few, prefer close-by and (for skilled jobs) skilled.
function fill(co, b, n, pool, sure) {
  let hired = 0;
  for (let tries = 0; hired < n && pool.length && tries < n * 3 + 3; tries++) {
    let best = -1, bs = -1e9;
    for (let k = 0; k < 8; k++) {
      const x = Math.floor(rand() * pool.length), j = pool[x];
      if (P.work[j] >= 0) { const cur = coByB[P.work[j]]; if (cur && cur.alive && wageFor(j, cur) * 1.15 > wageFor(j, co)) continue }
      const d = Math.abs(P.x[j] - b.door[0]) + Math.abs(P.y[j] - b.door[1]);
      const s = -d / 40 + (co.S.skilled ? (P.skill[j] - .5) * 3 : 0) + rand() * .4;
      if (s > bs) { bs = s; best = x }
    }
    if (best < 0) continue;
    const j = pool[best]; pool[best] = pool[pool.length - 1]; pool.pop();
    if (!sure && rand() > (co.S.skilled ? .25 + .5 * P.skill[j] : .55)) continue;   // the interview didn't work out
    C.setJob(j, b.id); P.flags[j] &= ~STRIKE; hired++;
    if (P.age[j] < 18) { P.shiftStart[j] = 16; P.shiftLen[j] = 4 }
  }
  return hired;
}
// Someone with savings and drive who could start a business.
function entrepreneur(minMoney) {
  let best = -1, bs = 1.0;
  for (let k = 0; k < 60; k++) {
    const i = Math.floor(rand() * C.count);
    if (!P.alive[i] || P.age[i] < 25 || P.age[i] >= 62 || (P.flags[i] & OWNER) || P.money[i] < minMoney) continue;
    const s = P.consc[i] + P.creat[i] + P.money[i] / 5000; if (s > bs) { bs = s; best = i }
  }
  return best;
}

/* ---------- new buildings, demolitions, deaths ---------- */
C.on('buildingAdded', b => {
  if (!ready) return;
  const co = coByB[b.id];
  if (co && co.alive) {
    if (co.type === b.type) return;
    if (!b.jobs || b.type === 'site') { closeCompany(co, `as its building became a ${C.TYPES[b.type].name.toLowerCase()}`); return }
    co.type = b.type; co.S = sec(b.type); co.kind = co.S.kind; updatePrice(co); return;
  }
  if (b.jobs > 0 && b.type !== 'site') {
    const own = sec(b.type).own && rand() < sec(b.type).own ? entrepreneur(300) : -1;
    const nc = createCompany({b: b.id, owner: own});
    if (own >= 0 && P.work[own] !== b.id) C.setJob(own, b.id);
    if (nc.kind !== 'landlord' && nc.kind !== 'public') { const m = `<b>${C.esc(nc.name)}</b> opened on ${C.esc(C.streetName(b))}${own >= 0 ? `, run by ${C.link(own)}` : ''}.`; C.log(m, 'money', own >= 0 ? own : undefined); news(m) }
  }
});
C.on('buildingRemoved', b => {
  const co = coByB[b.id]; vacantSet.delete(b.id); grocer[b.id] = null;
  if (co && co.alive) closeCompany(co, 'as its building was demolished');
});
C.on('born', i => { lastWork[i] = 0; lastStudy[i] = 0; studyDays[i] = 0; arrears[i] = 0; skipped[i] = 0; income[i] = 0; rentPaid[i] = 0; spentToday[i] = 0; spentYday[i] = 0 });
C.on('died', i => {
  // the estate goes to the partner, else the household, else the city
  const m = P.money[i]; if (m > 0) {
    let heir = P.partner[i]; if (!C.alive(heir) || heir === i) heir = P.household[i]; if (!C.alive(heir) || heir === i) heir = -1;
    if (heir >= 0) P.money[heir] += m; else E.funds += m; P.money[i] = 0;
  }
  if (P.flags[i] & OWNER) for (const co of E.companies) if (co.alive && co.owner === i) {
    let heir = P.partner[i]; if (!C.alive(heir) || P.age[heir] < 18) heir = -1;
    if (heir < 0) { const b = B[co.b]; if (b) for (let j = 0; j < C.count; j++) if (j !== i && P.alive[j] && P.work[j] === b.id && P.age[j] >= 21) { heir = j; break } }
    co.owner = heir; if (heir >= 0) { P.flags[heir] |= OWNER; C.log(`${C.link(heir)} took over <b>${C.esc(co.name)}</b> after ${C.esc(C.name(i))} died.`, 'money', heir) }
  }
});

/* ---------- the daily cycle (midnight) ---------- */
C.on('newDay', d => {
  if (!ready || d <= E.lastDay) return; E.lastDay = d;
  const t0 = performance.now();
  try { events(d); citizens(d); production(d); market(); accounts(d); indices(); }
  catch (e) { console.error('economy day', e) }
  const y = F; y.gdp = y.consumption + y.rent + y.exports - y.imports + y.publicWages;
  y.cityIn = y.incomeTax + y.salesTax + y.propTax + y.corpTax + y.utilities; y.cityOut = y.publicWages + y.pensions + y.unemp + y.child + y.student + y.health + y.housing;
  y.day = d - 1; E.y = y; F = newFlows();
  (E.gdpHist ||= []).push(y.gdp); if (E.gdpHist.length > 30) E.gdpHist.shift();
  E.perfDay = performance.now() - t0;
});
// Wages, benefits, rent, retirement and university, one pass over everyone.
function citizens(d) {
  for (const co of E.companies) { co._emp.length = 0; co._eff = 0; co._wages = 0 }
  const wkEnd = (d - 1) % 7 >= 5 || E.holiday === d - 1, ti = E.tax.income, pol = E.policy;
  let retiredLog = false; svcPot = 0; goodsSellers.length = 0; foodSellers.length = 0;
  for (const co of E.companies) if (co.alive && co.S.sells && B[co.b]) (co.S.sells[0] === 'food' ? foodSellers : goodsSellers).push(co);
  for (let i = 0; i < C.count; i++) {
    if (!P.alive[i]) continue;
    const age = P.age[i]; let inc = 0;
    spentYday[i] = spentToday[i]; spentToday[i] = 0;
    // retirement between 65 and 70
    if (P.work[i] >= 0 && age >= 65 && rand() < (age >= 70 ? 1 : .04 + .15 * (age - 65) / 5)) {
      const co = coByB[P.work[i]]; C.setJob(i, -1); F.retired++;
      if (!retiredLog && co) { retiredLog = true; C.log(`${C.link(i)} retired from ${C.esc(co.name)}.`, 'money', i) }
    }
    const w = P.work[i];
    if (w >= 0) {
      const co = coByB[w];
      if (co && co.alive) {
        co._emp.push(i);
        const strike = P.flags[i] & STRIKE;
        co._eff += strike ? 0 : (.5 + P.skill[i]) * (lastWork[i] === d ? 1 : wkEnd && WEEKDAY_ONLY(co.type) ? .55 : .25);
        if (!strike) {
          const pay = wageFor(i, co), tax = pay * ti;
          if (co.kind === 'public') { E.funds -= pay; F.publicWages += pay } else co.cash -= pay;
          co._wages += pay; F.wages += pay; P.money[i] += pay - tax; E.funds += tax; F.incomeTax += tax; inc = pay - tax;
        }
        // a few people quit each day, more if they are unhappy
        if (!(P.flags[i] & (OWNER | STRIKE)) && rand() < (P.happy[i] < 35 ? .012 : .003)) { C.setJob(i, -1); F.quits++ }
      } else if (vacantSet.has(w) || !B[w]) C.setJob(i, -1);
    } else if (age >= 65) { inc = pol.pension; F.pensions += inc }
    else if (age >= 18) {
      if (P.flags[i] & STUDENT) { inc = pol.student; F.student += inc }
      else if (!(P.flags[i] & OWNER)) { inc = pol.unemp; F.unemp += inc }
    }
    if (w < 0 && inc) { P.money[i] += inc; E.funds -= inc }
    income[i] = inc;
    // child benefit goes to whoever pays for the child
    if (age < 18) { const p = payerOf(i); if (p !== i) { P.money[p] += pol.child; E.funds -= pol.child; F.child += pol.child } }
    // rent (adults pay a share, children a smaller one through their payer)
    const hb = B[P.home[i]];
    if (hb && hb.res) {
      const payer = age >= 18 ? i : payerOf(i), due = rentFor(hb) * (age >= 18 ? 1 : .3);
      // housing benefit: the city tops up rent for low earners who can't cover it
      if (age >= 18 && P.money[payer] < due && income[i] < due * 2.2) { const hbx = Math.min(due * .5, due - Math.max(0, P.money[payer])); P.money[payer] += hbx; E.funds -= hbx; F.housing += hbx }
      let paid = Math.min(due, Math.max(0, P.money[payer]));
      P.money[payer] -= paid;
      if (paid < due) { const pt = P.partner[payer]; if (pt >= 0 && C.alive(pt)) { const x = Math.min(due - paid, Math.max(0, P.money[pt] - 20)); P.money[pt] -= x; paid += x } }
      rentPaid[i] = paid; F.rent += paid;
      const ll = coByB[hb.id];
      if (ll && ll.alive) { ll.cash += paid; ll._rev += paid }
      else { E.funds += paid * .5; F.propTax += paid * .5; F.imports += paid * .5 }   // homeowners: property tax + mortgage
      if (age >= 18) arrears[i] = paid < due - .01 ? Math.min(250, arrears[i] + 1) : 0;
    }
    if (age >= 18) household(i, hb, P.work[i] >= 0);
    // money trouble
    if (age >= 18 && (arrears[i] >= 2 || skipped[i] >= 3)) P.flags[i] |= BROKE; else P.flags[i] &= ~BROKE;
    if (skipped[i]) skipped[i] = skipped[i] >> 1;
    // university: enrol, attend, graduate
    if (P.flags[i] & STUDENT) {
      if (lastStudy[i] === d) { P.skill[i] = Math.min(1, P.skill[i] + .012); studyDays[i]++ }
      if (studyDays[i] >= 20 || age >= 24 || P.work[i] >= 0) {
        P.flags[i] &= ~STUDENT; if (studyDays[i] >= 20 && rand() < .3) C.log(`${C.link(i)} graduated from Brightwater University.`, 'life', i); studyDays[i] = 0;
      }
    } else if (age >= 18 && age < 23 && E.campus >= 0 && P.skill[i] > .35 && rand() < (P.work[i] < 0 ? .06 : .006)) {
      if (P.work[i] >= 0) { const co = coByB[P.work[i]]; if (co && co.S.skilled) continue; C.setJob(i, -1) }   // leaves a low-skill job to study
      P.flags[i] |= STUDENT; studyDays[i] = 0;
    }
  }
  // insurance, phone and banking bills are local office revenue, shared by staff
  let os = 0; for (const co of E.companies) if (co.alive && co.kind === 'office') os += co._emp.length;
  if (os) { for (const co of E.companies) if (co.alive && co.kind === 'office' && co._emp.length) { const x = svcPot * co._emp.length / os; co.cash += x; co._rev += x } } else F.imports += svcPot;
  if ((d - 1) % 7 >= 5) matchDay();
}
let svcPot = 0;
const goodsSellers = [], foodSellers = [];
// memberships paid daily to the nearest gym / cinema by the fitness-minded and the film lovers
const MEMBERSHIP = [{type: 'gym', fee: 2.5, who: i => P.consc[i] > .55 && P.age[i] < 70, cache: []},
  {type: 'cinema', fee: 1.5, who: i => P.extra[i] > .6, cache: []}];
// Daily household spending beyond rent: bills, a gym membership, and treats paid from savings.
function household(i, hb, working) {
  const cp = cpi(), due = (working ? 21 : 13) * cp, paid = Math.min(due, Math.max(0, P.money[i]));
  P.money[i] -= paid; if (paid < due - .01 && skipped[i] < 250) skipped[i] += 2;
  const u = paid * 5 / 21, sv = paid * 10 / 21;            // utilities to the city, services to local offices, transport out of town
  E.funds += u; F.utilities += u; svcPot += sv; F.imports += paid - u - sv; F.bills += paid;
  if (hb && P.money[i] > 150) for (const ms of MEMBERSHIP) {
    if (!ms.who(i)) continue;
    const cache = ms.cache; let g = cache[hb.id];
    if (g === undefined || (g && !g.alive)) { const id = C.near([ms.type], hb.door[0], hb.door[1], 5); g = cache[hb.id] = id >= 0 && coByB[id] ? coByB[id] : null }
    if (g && g.alive) { const x = ms.fee * E.idx.svc; P.money[i] -= x; g.cash += x; g._rev += x; F.consumption += x }
  }
  const m = P.money[i], buf = 200 + 900 * P.consc[i];
  if (m > buf) {
    const amt = (m - buf) * (.04 + .08 * (1 - P.consc[i])), tax = amt * E.tax.sales / (1 + E.tax.sales);
    P.money[i] -= amt; spentToday[i] += amt; E.funds += tax; F.salesTax += tax; F.consumption += amt; F.treats += amt;
    let rest = amt - tax; const r = rand(), list = r < .4 ? goodsSellers : r < .6 ? foodSellers : null;
    if (list && list.length) {
      const co = list[Math.floor(rand() * list.length)], g = list === goodsSellers ? 'goods' : 'food', un = rest * co.S.cost / E.idx[g];
      if (co.stock[g] >= un) { co.stock[g] -= un; co._used[g] += un; co.cash += rest; co._rev += rest; rest = 0 }
    }
    F.imports += rest;                                    // holidays away, online orders
  }
}
// Weekend match day at the stadium: fans buy tickets.
function matchDay() {
  for (const co of E.companies) {
    if (!co.alive || co.type !== 'stadium') continue;
    let fans = 0; const want = Math.round(C.population() * (.012 + .025 * rand()) * (C.weather === 'rainy' ? .7 : 1));
    for (let k = 0; k < want * 3 && fans < want; k++) {
      const i = Math.floor(rand() * C.count); if (!P.alive[i] || P.age[i] < 12) continue;
      const payer = payerOf(i); if (P.money[payer] < co.price + 40) continue;
      P.money[payer] -= co.price; co.cash += co.price; co._rev += co.price; F.consumption += co.price; fans++;
    }
    if (fans && rand() < .5) C.log(`Match day at <b>${C.esc(co.name)}</b>: ${fans} fans bought tickets.`, 'money');
  }
}
// Exporters earn outside revenue; farms and factories produce stock for the market.
function production(d) {
  const ev = evMult(), wo = C.mod('workOutput'), od = C.mod('outsideDemand');
  E.made = {food: 0, goods: 0};
  for (const co of E.companies) {
    co._made = 0; if (!co.alive) continue; const S = co.S;
    if (S.rate || S.makes) co.prod = clamp(co.prod * Math.exp(.035 * C.gauss()), .55, 1.5);   // some firms win contracts, others lose them
    if (S.rate) { const out = co._eff * S.rate * E.outside * wo * od * co.prod; co.cash += out; co._rev += out; F.exports += out }
    else if (S.makes) { co._made = co._eff * S.units * wo * co.prod * (S.makes === 'food' ? ev.farm : 1); E.made[S.makes] += co._made }
    if (ev.tourism > 1 && (co.kind === 'food' || co.kind === 'leisure')) { const t = co._rev * (ev.tourism - 1); co.cash += t; co._rev += t; F.exports += t; F.consumption += t }
  }
}
// Wholesale market: retailers restock from local producers and warehouses, the rest is imported.
function market() {
  const ev = evMult(), whs = [], prods = {food: [], goods: []}, rets = {food: [], goods: []};
  let whStaff = 0;
  for (const co of E.companies) {
    if (!co.alive) continue;
    if (co.type === 'warehouse') { const n = co._emp.length; if (n) { whs.push(co); whStaff += n } }
    if (co.S.makes && co._made > 0) prods[co.S.makes].push(co);
    if (co.S.sells) for (const g of co.S.sells) rets[g].push(co);
  }
  // money to (or, when negative, from) the warehouses, shared by staff; purchases count as costs
  const payWh = v => { if (!whStaff) { if (v > 0) F.imports += v; return }
    for (const w of whs) { const x = v * w._emp.length / whStaff; w.cash += x; if (x > 0) w._rev += x; else w._cogs -= x } };
  E.mkt = {};
  for (const g of ['food', 'goods']) {
    const wp = E.idx[g], made = E.made[g];
    let D = 0;
    for (const r of rets[g]) {
      r.use[g] = r.use[g] * .6 + r._used[g] * .4; r._used[g] = 0;
      r._order = Math.max(0, r.use[g] * 3 + 20 - r.stock[g]); D += r._order;
    }
    const S = made + E.inv[g], local = Math.min(S, D), fromMade = Math.min(made, local), fromInv = local - fromMade, imp = D - local;
    const impP = wp * IMPORT[g] * (g === 'food' ? ev.foodImport : ev.goodsImport), f = D ? local / D : 0;
    let fees = 0;
    for (const r of rets[g]) {
      const q = r._order; if (!q) continue;
      const ql = q * f, qi = q - ql, cost = ql * wp * 1.06 + qi * impP;
      r.cash -= cost; r._cogs += cost; r.stock[g] += q; fees += ql * wp * .06; F.imports += qi * impP;
    }
    for (const p of prods[g]) { const x = fromMade * wp * p._made / made; p.cash += x; p._rev += x }
    payWh(fromInv * wp + fees); E.inv[g] -= fromInv;
    // surplus: warehouses store what they can (buying at 80%), the rest is exported
    const surplus = made - fromMade, cap = Math.max(0, whStaff * 150 - E.inv[g]), store = Math.min(surplus, cap), expQ = surplus - store;
    if (store > 0 && whStaff) { payWh(-store * wp * .8); E.inv[g] += store }
    const expV = expQ * wp * .8 * E.outside, perUnit = made ? (store * wp * .8 + expV) / made : 0;
    for (const p of prods[g]) { const x = p._made * perUnit; p.cash += x; p._rev += x }
    F.exports += expV;
    E.mkt[g] = {made: Math.round(made), demand: Math.round(D), imported: Math.round(imp), exported: Math.round(expQ), stored: Math.round(E.inv[g]), share: D ? imp / D : 0};
  }
}
// Company books: taxes, dividends, wages and prices, hiring targets, strikes and closures.
function accounts(d) {
  const ti = E.tax.income, infl = Math.max(0, cpi() / (E.cpiPrev || cpi()) - 1); E.cpiPrev = cpi();
  strikesNow = 0; for (const co of E.companies) if (co.alive && co.strikeUntil >= 0) strikesNow++;
  // clinics hold city health contracts: a daily fee per resident, shared by staff
  let clin = 0; for (const co of E.companies) if (co.alive && co.kind === 'health') clin += co._emp.length;
  const capit = clin ? C.population() * 1.3 * E.idx.svc / clin : 0;
  for (const co of E.companies) {
    if (!co.alive) continue;
    const b = B[co.b], S = co.S, pub = co.kind === 'public';
    co.payroll = co._wages;
    if (pub) {
      co.revenue = co._rev; co.costs = co._wages; co.profit = co.revenue - co.costs; co._rev = 0;
      if (b) co.target = clamp(Math.round(b.jobs * S.share * (E.funds < 0 ? .85 : 1)), 1, b.jobs);
      if (infl) co.wage *= 1 + infl * .6;
      strikeCheck(co, d); updatePrice(co); continue;
    }
    if (co.kind === 'health' && capit) { const x = capit * co._emp.length; co.cash += x; co._rev += x; E.funds -= x; F.health += x }
    let costs = co._wages + co._cogs;
    if (b) {
      const pt = (C.TYPES[b.type].size === 'block' ? 4 : 1) * (PROP_TAX[b.district] || 40), util = b.jobs * 2;
      co.cash -= pt + util; E.funds += pt + util; F.propTax += pt + util; costs += pt + util;
      if (co.kind === 'landlord') { const m = co._rev * .35; co.cash -= m; F.imports += m; costs += m }   // upkeep and mortgage interest
    }
    let profit = co._rev - costs;
    if (profit > 0) { const ct = profit * .1; co.cash -= ct; E.funds += ct; F.corpTax += ct; profit -= ct }
    co.revenue = co._rev; co.costs = costs; co.profit = profit; co._rev = 0; co._cogs = 0;
    co.hist.push(profit); if (co.hist.length > 14) co.hist.shift();
    // dividends above a cash buffer go to the owner, or to shareholders outside the city
    const buffer = Math.max(co.payroll, co.target * co.wage) * 8 + 500;
    if (co.cash > buffer && profit > 0) {
      const div = Math.min(co.cash - buffer, profit * 1.5) * .5;
      co.cash -= div;
      if (co.owner >= 0 && C.alive(co.owner)) P.money[co.owner] += div * (1 - ti), E.funds += div * ti, F.incomeTax += div * ti;
      else F.dividendsOut += div, F.imports += div;
    }
    // prices: stock-outs and losses push up, idle stock pushes down
    if (S.sells) {
      const sold = co._sales || 1;
      if (co._lost > sold * .15) co.pm *= 1.025; else if (S.sells.some(g => co.stock[g] > co.use[g] * 5 + 50)) co.pm *= .985;
      if (profit < 0) co.pm *= 1.005;
    } else if (S.price && profit < 0) co.pm *= 1.004;
    co.pm = clamp(co.pm, .7, 1.6); co._salesY = co._sales; co._lostY = co._lost; co._sales = 0; co._lost = 0; updatePrice(co);
    // wages: profitable firms short of staff pay more, loss makers trim
    const avg = co.hist.length ? co.hist.slice(-7).reduce((a, b) => a + b, 0) / Math.min(7, co.hist.length) : 0;   // a week, so weekends don't count as losses
    const staff = b ? b.workers : 0, margin = co.revenue > 0 ? profit / co.revenue : -1;
    if (avg > 0 && margin > .12 && staff < co.target) co.wage *= 1.005; else if (avg < 0) co.wage *= .993;
    if (avg >= 0 && infl) co.wage *= 1 + infl * .5;       // profitable firms keep pay roughly in line with prices
    co.wage = clamp(co.wage, S.wage * .55 * E.idx.svc, S.wage * 2 * E.idx.svc);
    // hiring target follows profit (and outside demand for exporters)
    if (b) {
      if (avg > 0 && margin > .08 && co.cash > co.payroll * 5 && (!S.rate || E.outside > .9)) co.target += Math.max(1, Math.round(b.jobs * .04));
      else if (avg < 0 && co.hist.length > 1 && co.cash < co.payroll * 4) co.target -= Math.max(1, Math.round(staff * .1));
      if (S.rate && E.outside < .88 && rand() < .6) co.target -= Math.max(1, Math.round(staff * .025));   // fewer orders from outside
      // a big pool of job seekers draws outside investment: exporters with some cash expand (this keeps jobs growing with the city)
      else if (S.rate && E.live.unemp > 6 && co.cash > co.payroll * 2 && avg > -co.payroll * .2) co.target += Math.max(1, Math.round(b.jobs * .012 * Math.min(4, E.live.unemp - 5)));
      // busy shops and cafés that keep turning customers away take on staff
      else if (S.sells && co._lostY > (co._salesY || 1) * .2 && co.cash > co.payroll * 2) co.target += 1;
      co.target = clamp(Math.min(co.target, staff + Math.max(2, Math.ceil(staff * .15))), 1, b.jobs);   // firms only post a few openings at a time
      if (staff > co.target + 1) layoff(co, Math.min(staff - co.target, Math.ceil(staff * .15)));
    }
    strikeCheck(co, d);
    // running out of cash: the owner may rescue it, otherwise it closes after days in the red
    if (co.cash < 0) {
      co.lossDays++;
      if (co.lossDays === 3 && co.owner >= 0 && C.alive(co.owner) && P.money[co.owner] > -co.cash + 300 && rand() < .3 + .5 * P.consc[co.owner]) {
        const x = -co.cash + 200; P.money[co.owner] -= x; co.cash += x;
        C.log(`${C.link(co.owner)} put ${money(x)} of savings into <b>${C.esc(co.name)}</b> to keep it afloat.`, 'money', co.owner);
      } else if (co.lossDays >= (co.owner >= 0 ? 5 : 8) && co.kind !== 'landlord') closeCompany(co, `after ${co.lossDays} days of losses`);
    } else co.lossDays = 0;
  }
  openings(d);
}
function layoff(co, n) {
  const list = co._emp.filter(i => i !== co.owner && P.work[i] === co.b);
  list.sort((a, b) => (P.skill[a] + P.consc[a]) - (P.skill[b] + P.consc[b]));
  let k = 0; for (; k < n && k < list.length; k++) { C.setJob(list[k], -1); P.flags[list[k]] &= ~STRIKE }
  F.layoffs += k;
  if (k >= 5) { const m = `<b>${C.esc(co.name)}</b> laid off ${k} workers.`; C.log(m, 'money'); news(m) }
}
// Strikes: at big employers when pay falls well behind prices.
let strikesNow = 0;
function strikeCheck(co, d) {
  if (co.strikeUntil >= 0) {
    if (d >= co.strikeUntil) {
      for (const i of co._emp) P.flags[i] &= ~STRIKE;
      const gap = co.cpi0 * co.wage0 / co.wage / cpi(), raise = Math.max(.03, gap - 1 + .02);
      co.wage *= 1 + raise; co.wage0 = co.wage; co.cpi0 = cpi(); co.strikeUntil = -1;
      const m = `The strike at <b>${C.esc(co.name)}</b> is over: workers won a ${Math.round(raise * 100)}% raise.`; C.log(m, 'money'); news(m);
    }
    return;
  }
  const staff = co._emp.length; if (staff < 30 || strikesNow > 0) return;
  const real = (co.wage / co.wage0) / (cpi() / co.cpi0);
  if (real < .95 && rand() < .3) {
    co.strikeUntil = d + C.ri(1, 3); strikesNow++; let n = 0;
    for (const i of co._emp) if (i !== co.owner) { P.flags[i] |= STRIKE; n++ }
    const m = `<b>Strike!</b> ${n} workers at <b>${C.esc(co.name)}</b> walked out: their pay is ${Math.round((1 - real) * 100)}% behind prices.`;
    C.log(m, 'money'); news(m); C.toast(`Strike at ${co.name}`);
  }
}
// New businesses move into empty buildings when the economy is doing well.
function openings(d) {
  if (!vacantSet.size) return;
  const climate = E.outside * (E.live.unemp > 6 ? 1.3 : 1) * (cpi() > 1.05 ? 1.2 : 1);
  for (const id of [...vacantSet]) {
    const b = B[id]; if (!b) { vacantSet.delete(id); continue }
    if (rand() > .1 * climate) continue;
    const S = sec(b.type), own = S.own ? entrepreneur(500) : -1;
    if (S.own && own < 0 && rand() < .7) continue;
    const invest = own >= 0 ? P.money[own] * .5 : 0;
    if (own >= 0) P.money[own] -= invest;
    const co = createCompany({b: id, owner: own, cash: invest + Math.max(1, Math.round(b.jobs * S.share * .5)) * S.wage * 8});  // + a bank loan from outside
    co.target = Math.max(1, Math.round(b.jobs * S.share * .5));
    if (own >= 0 && P.work[own] !== id) C.setJob(own, id);
    const m = `<b>${C.esc(co.name)}</b> opened in an empty ${C.TYPES[b.type].name.toLowerCase()} on ${C.esc(C.streetName(b))}${own >= 0 ? `, started by ${C.link(own)}` : ''}.`;
    C.log(m, 'money', own >= 0 ? own : undefined); news(m);
  }
}
// Price indices: shortages (more imports than usual) raise prices, gluts lower them; rent follows occupancy.
function indices() {
  for (const g of ['food', 'goods']) {
    const m = E.mkt && E.mkt[g]; if (!m) continue;
    if (E.impBase[g] < 0 || E.lastDay < E.startDay + 3) { E.impBase[g] = m.share; continue }   // first days set the baseline
    const ev = evMult(), shock = (g === 'food' ? ev.foodImport : ev.goodsImport) - 1;
    const glut = m.made > 0 ? clamp(m.exported / m.made - .5, 0, .5) * (g === 'food' ? .3 : .1) : 0;
    const target = clamp((1 + .8 * (m.share - E.impBase[g]) + .35 * shock - glut) * Math.pow(1.0004, E.lastDay), .6, 2.5);
    E.idx[g] += (target - E.idx[g]) * .15;
    E.impBase[g] += (m.share - E.impBase[g]) * .04;
  }
  let res = 0, cap = 0; for (const b of B) if (b && b.res) { res += b.residents; cap += b.res }
  const occ = cap ? res / cap : E.occ0;
  E.idx.rent += (clamp(1 + 2 * (occ - E.occ0), .7, 1.8) * Math.pow(1.0003, E.lastDay) - E.idx.rent) * .08;
  let ms = 0, mn = 0; for (const co of E.companies) if (co.alive && co.kind === 'food') { ms += co.price; mn++ }
  E.meal = mn ? ms / mn : 0;                                  // the going price of a meal out
  if (E.wage0 && E.live.avgWage) E.idx.svc += (clamp(E.live.avgWage / E.wage0, .7, 2) - E.idx.svc) * .2;
  for (const k in E.idx) if (!isFinite(E.idx[k])) E.idx[k] = 1;
}

/* ---------- economic events ---------- */
const EVENTS = {
  boom:      {name: 'Export boom', days: [4, 7], start: m => `<b>Export boom:</b> orders from abroad are up ${Math.round((m - 1) * 100)}%. Firms are hiring.`, end: 'The export boom has cooled off.'},
  recession: {name: 'Recession', days: [5, 9], start: m => `<b>Recession:</b> outside demand has fallen ${Math.round((1 - m) * 100)}%. Firms are cutting back.`, end: 'The recession is over; orders are picking up again.'},
  drought:   {name: 'Drought', days: [3, 5], start: () => '<b>Drought:</b> farm harvests are down by half. Food prices will rise.', end: 'The rains came back; farms are recovering.'},
  shipping:  {name: 'Shipping crisis', days: [3, 6], start: () => '<b>Shipping crisis:</b> a port strike far away makes imports 50% dearer.', end: 'The shipping crisis is over; imports are flowing again.'},
  tourism:   {name: 'Tourist season', days: [4, 7], start: () => '<b>Tourist season:</b> visitors are filling restaurants, cafés and cinemas.', end: 'The tourists have gone home.'},
};
function evMult() {
  const m = {farm: 1, foodImport: 1, goodsImport: 1, tourism: 1};
  for (const e of E.events) { if (e.type === 'drought') m.farm *= .5; if (e.type === 'shipping') { m.foodImport *= 1.5; m.goodsImport *= 1.5 } if (e.type === 'tourism') m.tourism *= 1.35 }
  return m;
}
function events(d) {
  for (let k = E.events.length - 1; k >= 0; k--) { const e = E.events[k]; if (d >= e.until) { E.events.splice(k, 1); C.log(EVENTS[e.type].end, 'money'); news(EVENTS[e.type].end) } }
  if (E.events.length < 2 && rand() < .14) {
    const type = pk(Object.keys(EVENTS));
    const clash = E.events.some(e => e.type === type || (type === 'boom' && e.type === 'recession') || (type === 'recession' && e.type === 'boom'));
    if (!clash) {
      const m = type === 'boom' ? 1.15 + rand() * .15 : type === 'recession' ? .72 + rand() * .13 : 1;
      const def = EVENTS[type], e = {type, name: def.name, mult: m, until: d + C.ri(def.days[0], def.days[1])};
      E.events.push(e); C.log(def.start(m), 'money'); news(def.start(m)); C.toast(def.name);
    }
  }
  if (E.holiday < d && (d + 1) % 7 < 5 && rand() < .04) { E.holiday = d + 1; C.log('<b>Tomorrow is a bank holiday.</b> Offices, factories and warehouses will close for the day.', 'money') }
  // business cycle: a slow wave plus booms and recessions
  let m = 1 + .05 * Math.sin(d / 9) + .02 * C.gauss();
  for (const e of E.events) if (e.mult !== 1) m *= e.mult;
  E.outside = clamp(m, .5, 1.6);
  moodMod();
}
function moodMod() {
  const t = E.tax.income, rec = E.events.some(e => e.type === 'recession'), boom = E.events.some(e => e.type === 'boom');
  C.setMod('econ', 'happiness', clamp(1 - Math.max(0, t - .16) * .7 + Math.max(0, .16 - t) * .3 - (rec ? .03 : 0) + (boom ? .02 : 0), .7, 1.1));
}

/* ---------- hourly: labour market, mood, live stats ---------- */
C.on('newHour', h => { if (!ready) return; try { hourly(); if (h === 9) labourMarket(); if (h % 6 === 0) topCache() } catch (e) { console.error('economy hour', e) } });
function hourly() {
  let emp = 0, job = 0, stu = 0, ret = 0, broke = 0, wsum = 0, wn = 0, cos = 0;
  for (let i = 0; i < C.count; i++) {
    if (!P.alive[i]) continue;
    const f = P.flags[i], age = P.age[i];
    if (f & BROKE) { P.happy[i] = Math.max(0, P.happy[i] - 2.5); broke++ }
    else if (P.money[i] > 2500) P.happy[i] = Math.min(100, P.happy[i] + .6);
    if (f & STRIKE) P.happy[i] = Math.max(0, P.happy[i] - .8);
    if (age >= 65) { if (P.work[i] < 0) ret++ }
    else if (age >= 18) {
      if (P.work[i] >= 0) { emp++; const co = coByB[P.work[i]]; if (co && co.alive) { wsum += wageFor(i, co); wn++ } }
      else if (f & STUDENT) stu++; else job++;
    }
  }
  for (const co of E.companies) if (co.alive) cos++;
  E.live = {employed: emp, jobless: job, students: stu, retired: ret, broke, unemp: emp + job ? 100 * job / (emp + job) : 0, avgWage: wn ? wsum / wn : 0, companies: cos};
}
// Every morning: job seekers apply, firms with openings hire; some employed people switch for better pay.
function labourMarket() {
  const pool = [], teens = [];
  for (let i = 0; i < C.count; i++) {
    if (!P.alive[i]) continue; const age = P.age[i];
    if (P.work[i] < 0) {
      if (age >= 18 && age < 65 && !(P.flags[i] & STUDENT)) { if (rand() < .25 + .35 * P.consc[i]) pool.push(i) }
      else if (age >= 16 && age < 18 && rand() < .08) teens.push(i);
    } else if (age >= 18 && age < 63 && !(P.flags[i] & (OWNER | STRIKE)) && rand() < .02) pool.push(i);
  }
  const open = [];
  for (const co of E.companies) { const b = B[co.b]; if (co.alive && b && co.target > b.workers && !(co.kind === 'public' && E.funds < 0)) open.push(co) }
  shuffle(open);
  for (const co of open) {
    const b = B[co.b], n = Math.min(co.target - b.workers, Math.max(1, Math.ceil(b.jobs * .08)));
    const t = PART_TIME.has(co.type) && teens.length && rand() < .3 ? fill(co, b, 1, teens) : 0;
    F.hires += t + fill(co, b, n - t, pool);
  }
}

/* ---------- stats, chips, panels ---------- */
C.on('stats', s => {
  if (!ready) return;
  s.funds = E.funds; s.gdp = E.y.gdp || 0; s.unempE = E.live.unemp || 0; s.cpi = cpi() * 100; s.wage = E.live.avgWage || 0;
  s.food = E.idx.food * 100; s.goods = E.idx.goods * 100; s.rent = E.idx.rent * 100; s.companies = E.live.companies || 0;
});
C.on('stats_chips', () => ready ? `<span><b>${money(E.funds)}</b> city funds</span><span><b>${(E.live.unemp || 0).toFixed(1)}%</b> jobless</span>` : '');
C.on('stats_panel', () => ready ? `<p class="muted">Economy: GDP ${money(E.y.gdp || 0)} a day · ${E.live.companies} businesses · prices ${Math.round(cpi() * 100)} (start = 100). See the Economy tab.</p>` : '');
let top = [];
function topCache() { top = E.companies.filter(co => co.alive && B[co.b]).sort((a, b) => B[b.b].workers - B[a.b].workers).slice(0, 12) }
const ix = v => Math.round(v * 100);
function econPanel() {
  if (!ready) return '<p class="muted">The economy starts with the city.</p>';
  const y = E.y, L = E.live, hist = C.history.slice(-168).filter(h => h.funds != null);
  const ev = E.events.map(e => `${e.name} (${Math.max(1, e.until - C.day())} more day${e.until - C.day() > 1 ? 's' : ''})`);
  if (E.holiday === C.day()) ev.push('Bank holiday today');
  const line = (k, v) => `<tr><td>${k}</td><td class="n">${money(v)}</td></tr>`;
  const mk = E.mkt || {};
  return `<div class="kpis"><div><b>${money(E.funds)}</b><span>city funds</span></div><div><b>${money(y.gdp || 0)}</b><span>GDP yesterday</span></div><div><b>${(L.unemp || 0).toFixed(1)}%</b><span>unemployed</span></div></div>
  <div class="kpis"><div><b>${money(L.avgWage || 0)}</b><span>average daily wage</span></div><div><b>${ix(cpi())}</b><span>prices (start 100)</span></div><div><b>${L.companies}</b><span>businesses</span></div></div>
  <p class="muted">Food ${ix(E.idx.food)} · goods ${ix(E.idx.goods)} · rent ${ix(E.idx.rent)} · services ${ix(E.idx.svc)} · a meal out ${money(E.price('food'))} · rent ${money(E.price('rent'))}/day</p>
  <p><b>Climate:</b> ${ev.length ? ev.join(', ') : 'business as usual'} · outside demand ${ix(E.outside)}%</p>
  <h3>Income tax: ${Math.round(E.tax.income * 100)}% · sales tax: ${Math.round(E.tax.sales * 100)}%</h3>
  <div class="row"><button data-econ="inc-">Income tax −1%</button><button data-econ="inc+">Income tax +1%</button><button data-econ="sales-">Sales −1%</button><button data-econ="sales+">Sales +1%</button></div>
  <p class="muted">Higher taxes fill the city budget but make people less happy.</p>
  ${hist.length > 2 ? `<h3>City funds, last week</h3>${C.spark(hist.map(h => h.funds), '#d9a532')}<h3>Unemployment</h3>${C.spark(hist.map(h => h.unempE), '#e04848')}<h3>GDP per day</h3>${C.spark(hist.map(h => h.gdp), '#3e7bd6')}<h3>Prices</h3>${C.spark(hist.map(h => h.cpi), '#9a5fd0')}` : ''}
  <h3>City budget yesterday</h3><table><tr><th>In</th><th class="n"></th></tr>${line('Income tax', y.incomeTax || 0)}${line('Sales tax', y.salesTax || 0)}${line('Property tax &amp; utilities', y.propTax || 0)}${line('Company tax', y.corpTax || 0)}${line('Utilities', y.utilities || 0)}
  <tr><th>Out</th><th class="n"></th></tr>${line('Public salaries', y.publicWages || 0)}${line('Pensions', y.pensions || 0)}${line('Unemployment benefit', y.unemp || 0)}${line('Child benefit', y.child || 0)}${line('Student grants', y.student || 0)}${line('Housing benefit', y.housing || 0)}${line('Health care', y.health || 0)}
  <tr><th>Balance</th><th class="n">${money((y.cityIn || 0) - (y.cityOut || 0))}</th></tr></table>
  <h3>Trade yesterday</h3><p class="muted">Exports ${money(y.exports || 0)} · imports ${money(y.imports || 0)} · shoppers spent ${money(y.consumption || 0)} · rent ${money(y.rent || 0)} · bills ${money(y.bills || 0)} · ${y.hires || 0} hires, ${y.layoffs || 0} layoffs, ${y.quits || 0} quit, ${y.retired || 0} retired</p>
  ${['food', 'goods'].map(g => mk[g] ? `<p class="muted"><b>${g === 'food' ? 'Food' : 'Goods'}:</b> local output ${mk[g].made.toLocaleString()} · shops ordered ${mk[g].demand.toLocaleString()} · imported ${Math.round(mk[g].share * 100)}% · exported ${mk[g].exported.toLocaleString()} · in warehouses ${mk[g].stored.toLocaleString()}</p>` : '').join('')}
  <h3>Biggest employers</h3><table><tr><th>Company</th><th class="n">Staff</th><th class="n">Cash</th><th class="n">Profit</th></tr>
  ${top.filter(co => co.alive && B[co.b]).map(co => `<tr><td>${C.blink(co.b)}</td><td class="n">${B[co.b].workers}</td><td class="n">${co.kind === 'public' ? 'city' : money(co.cash)}</td><td class="n">${money(co.profit)}</td></tr>`).join('')}</table>
  <p class="muted">${L.employed.toLocaleString()} working · ${L.jobless.toLocaleString()} looking for work · ${L.students} students · ${L.retired.toLocaleString()} retired · ${L.broke} behind on bills</p>
  <h3>Openings and closures</h3><div class="log">${E.news.slice(0, 14).map(n => `<div><span>${C.stamp(n.t)}</span>${n.html}</div>`).join('') || '<div class="muted">Nothing yet.</div>'}</div>`;
}
C.addTab('economy', 'Economy', econPanel, {order: 30, onClick: e => {
  const t = e.target.closest('[data-econ]'); if (!t) return;
  const k = t.dataset.econ, x = E.tax;
  if (k === 'inc+') x.income = Math.min(.45, x.income + .01); if (k === 'inc-') x.income = Math.max(0, x.income - .01);
  if (k === 'sales+') x.sales = Math.min(.25, x.sales + .01); if (k === 'sales-') x.sales = Math.max(0, x.sales - .01);
  x.income = Math.round(x.income * 100) / 100; x.sales = Math.round(x.sales * 100) / 100;
  moodMod(); C.log(`City Hall set income tax to ${Math.round(x.income * 100)}% and sales tax to ${Math.round(x.sales * 100)}%.`, 'money'); C.refreshPanel();
}});
function style(i) { const c = P.consc[i]; return c > .7 ? 'a careful saver' : c > .4 ? 'sensible with money' : 'a free spender' }
C.on('personSections', i => {
  if (!ready) return '';
  const co = E.employerOf(i), f = P.flags[i], own = f & OWNER ? E.ownerOf(i) : [];
  const tags = [f & STUDENT && 'university student', f & BROKE && 'behind on bills', f & STRIKE && 'on strike', P.age[i] >= 65 && P.work[i] < 0 && 'retired'].filter(Boolean);
  return `<h3>Money</h3><p>Wallet <b>${money(P.money[i])}</b> · income ${money(income[i])}/day after tax · rent ${money(E.rentOf(i))}/day · spent ${money(spentYday[i])} yesterday</p>
  ${co ? `<p>Works at ${C.blink(co.b)} (${C.esc(co.product)}) for ${money(wageFor(i, co))}/day before tax${co.owner >= 0 && co.owner !== i ? `; boss: ${C.link(co.owner)}` : co.owner === i ? '; it’s their own business' : ''}.</p>` : ''}
  ${own.length ? `<p>Owns ${own.map(c => B[c.b] ? C.blink(c.b) : C.esc(c.name)).join(', ')} (cash ${money(own[0].cash)}, profit ${money(own[0].profit)} yesterday).</p>` : ''}
  <p class="muted">${C.cap(style(i))}${tags.length ? ' · ' + tags.join(' · ') : ''}</p>`;
});
C.on('placeSections', b => {
  if (!ready) return '';
  if (b.res && !b.jobs) return `<h3>Housing</h3><p>Rent ${money(rentFor(b))} per adult per day${b.type === 'house' ? ' (mortgage and property tax)' : ''}.</p>`;
  const co = coByB[b.id];
  if (!co || !co.alive) return vacantSet.has(b.id) ? '<h3>Business</h3><p><b>Empty — for lease.</b> The last business here closed.</p>' : '';
  const pub = co.kind === 'public';
  return `<h3>${b.name === co.name ? 'Business' : C.esc(co.name)}</h3><p class="muted">${C.cap(co.kind)} · ${C.esc(co.product)} · founded ${C.stamp(co.founded)}${pub ? ' · run by the city' : co.owner >= 0 ? '' : ' · a corporation'}</p>
  ${co.owner >= 0 ? `<p>Owner: ${C.link(co.owner)}</p>` : ''}
  <table><tr><td>Staff</td><td class="n">${b.workers} of ${b.jobs} (wants ${co.target})</td></tr><tr><td>Wage (average skill)</td><td class="n">${money(co.wage * C.mod('wages'))}/day</td></tr>
  ${co.price ? `<tr><td>Price</td><td class="n">${money(co.price)}</td></tr>` : ''}${b.res ? `<tr><td>Rent per adult</td><td class="n">${money(rentFor(b))}/day</td></tr>` : ''}
  ${pub ? `<tr><td>Daily cost to the city</td><td class="n">${money(co.costs)}</td></tr>` : `<tr><td>Cash</td><td class="n">${money(co.cash)}</td></tr><tr><td>Revenue yesterday</td><td class="n">${money(co.revenue)}</td></tr><tr><td>Costs yesterday</td><td class="n">${money(co.costs)}</td></tr><tr><td>Profit</td><td class="n">${money(co.profit)}</td></tr>`}
  ${co.S.sells ? `<tr><td>Stock</td><td class="n">${co.S.sells.map(g => `${g} ${Math.round(co.stock[g] / Math.max(1, co.use[g]) * 10) / 10} days`).join(', ')}</td></tr>` : ''}</table>
  ${co.hist.length > 2 ? `<p class="muted">Daily profit, last ${co.hist.length} days</p>${C.spark(co.hist, '#3faa6a')}` : ''}${co.lossDays ? `<p><b>In trouble:</b> ${co.lossDays} day${co.lossDays > 1 ? 's' : ''} in the red.</p>` : ''}${co.strikeUntil >= 0 ? '<p><b>Workers are on strike.</b></p>' : ''}`;
});

/* ---------- talking ---------- */
const an = w => (/^[aeiou]/i.test(w) ? 'an ' : 'a ') + w;
C.on('replies', (i, t) => {
  if (!ready) return null;
  const kid = P.age[i] < 18;
  const co = E.employerOf(i), m = P.money[i], r = E.rentOf(i), boss = co && co.owner >= 0 && co.owner !== i ? C.name(co.owner) : null;
  if (/\b(rent|landlord|housing|mortgage)\b/.test(t)) return r ? `Rent is ${money(r)} a day for me${arrears[i] ? ', and I’m behind on it. Scary.' : '. ' + (r > 38 ? 'Downtown isn’t cheap.' : 'It’s manageable.')}` : 'I don’t pay rent; I live with family.';
  if (/\b(price|prices|expensive|inflation|cost of living|cheap)\b/.test(t)) { const c = cpi(); return `A meal out is ${money(E.price('food'))} now. ${c > 1.06 ? 'Everything keeps getting dearer!' : c < .96 ? 'Prices have actually come down a bit.' : 'Prices are about where they were.'}` }
  if (/\b(boss|manager|employer)\b/.test(t)) return co ? (co.owner === i ? `I’m my own boss at ${co.name}.` : boss ? `${boss} owns ${co.name}. ${co.profit > 0 ? 'Business is good, so they’re in a fine mood.' : 'Things are tight, so they’re stressed.'}` : `${co.name} is ${co.kind === 'public' ? 'run by the city' : 'a big company'}; I never see the people at the top.`) : 'No boss right now.';
  if (/\b(company|business|firm|shop)\b/.test(t) && co) return `${co.name} makes its money from ${co.product}. ${co.kind === 'public' ? 'The city pays for it.' : co.profit >= 0 ? `It made ${money(co.profit)} yesterday.` : `It lost ${money(-co.profit)} yesterday, and ${co.lossDays > 2 ? 'I’m worried about my job.' : 'that’s not great.'}`}`;
  if (/\b(job|work|career|unemployed|hiring)\b/.test(t)) return co ? kid ? `I work part-time at ${co.name} after school, ${money(wageFor(i, co))} a day.` : `I’m ${an(C.jobTitle(i))} at ${co.name}, ${money(wageFor(i, co))} a day before tax.${P.flags[i] & STRIKE ? ' We’re on strike right now!' : ''}` : P.flags[i] & STUDENT ? 'I’m studying at the university, living on a student grant.' : P.age[i] >= 65 ? `I’m retired; the pension is ${money(E.policy.pension)} a day.` : P.age[i] < 18 ? 'I’m still in school!' : `I’m looking for work. Unemployment is ${E.live.unemp.toFixed(1)}%, so it’s hard out there.`;
  if (/\b(money|salary|wage|pay|paid|rich|broke|savings|afford|tax|taxes|economy)\b/.test(t)) {
    if (/\btax/.test(t)) return `Income tax is ${Math.round(E.tax.income * 100)}%. ${E.tax.income > .2 ? 'Way too high, if you ask me.' : 'I can live with it.'}`;
    if (/econom|recession|boom/.test(t)) return E.events.length ? `Everyone’s talking about the ${E.events[0].name.toLowerCase()}.` : `It’s steady. ${E.live.unemp.toFixed(1)}% are out of work.`;
    if (kid) return co ? `I’ve saved ${money(m)} from my part-time job!` : 'My parents handle the money. I wish I had more pocket money!';
    return `I’ve got ${money(m)}${income[i] ? ` and bring in about ${money(income[i])} a day` : ''}. ${P.flags[i] & BROKE ? 'Honestly, I’m struggling to pay the bills.' : m > 3000 ? 'I’m doing fine, thanks.' : 'It’s enough to get by.'}`;
  }
  return null;
});
C.on('persona', i => {
  if (!ready) return null;
  const co = E.employerOf(i), r = E.rentOf(i);
  const job = co ? `You work at ${co.name} (${co.product}) earning ${money(wageFor(i, co))} a day${co.owner === i ? ', and you own it' : ''}.` : '';
  const state = P.flags[i] & BROKE ? 'You are behind on your bills and worried about money.' : P.money[i] > 3000 ? 'You are comfortable with money.' : 'Money is tight but okay.';
  return `${job} Rent costs you ${money(r)} a day. ${state}`.trim();
});

/* ---------- saving and loading ----------
   mods.econ = {v, E: the data fields of C.econ, flows (today's F), nextId, companies (without S and the day's
   scratch lists), vacant, names, arr (per-citizen arrays as base64 of their bytes, up to C.count), grocer and
   membership caches (building id -> company id: they steer C.near, which draws from the shared RNG), top}.
   coByB is rebuilt from the companies, co.S from co.type, secCache on demand. */
let restored = false;
const SAVE_V = 1;
const ARRS = {lastWork, lastStudy, studyDays, arrears, skipped, income, rentPaid, spentToday, spentYday};
const ESAVE = ['funds', 'tax', 'policy', 'idx', 'outside', 'events', 'news', 'y', 'live', 'holiday', 'campus', 'inv', 'impBase',
  'occ0', 'lastDay', 'startDay', 'wage0', 'cpiPrev', 'meal', 'gdpHist', 'mkt', 'made'];
const E0 = JSON.parse(JSON.stringify(E));     // first-time values, for resetting after a failed load
const CO_SKIP = new Set(['S', '_emp', '_order', '_eff', '_wages', '_made']);   // the last three are redone each midnight before use
const CO_NUM = {cash: 0, wage: 100, price: 0, revenue: 0, costs: 0, profit: 0, payroll: 0, founded: 0, pm: 1, prod: 1, target: 1, lossDays: 0,
  wage0: 0, cpi0: 1, strikeUntil: -1, _rev: 0, _eff: 0, _wages: 0, _sales: 0, _lost: 0, _cogs: 0, _made: 0};
function toB64(a, n) {
  const u8 = new Uint8Array(a.buffer, a.byteOffset, n * a.BYTES_PER_ELEMENT); let s = '';
  for (let k = 0; k < u8.length; k += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(k, k + 0x8000));
  return btoa(s);
}
function fromB64(str, a) {
  const s = atob(str), u8 = new Uint8Array(a.buffer, a.byteOffset, a.byteLength), n = Math.min(s.length, u8.length);
  for (let k = 0; k < n; k++) u8[k] = s.charCodeAt(k);
}
function resetState() {
  E.companies.length = 0; coByB.length = 0; vacantSet.clear(); usedNames.clear(); grocer.length = 0; top = [];
  for (const ms of MEMBERSHIP) ms.cache.length = 0;
  for (const k in ARRS) ARRS[k].fill(0);
  for (const k in E0) if (k !== 'companies') E[k] = JSON.parse(JSON.stringify(E0[k]));
  for (const k of ESAVE) if (!(k in E0)) delete E[k];
  F = newFlows(); nextId = 1; restored = false;
}
function packCo(co) {
  const o = {};
  for (const k in co) { const v = co[k]; if (CO_SKIP.has(k) || v === undefined || typeof v === 'function') continue; o[k] = v }
  return o;
}
function unpackCo(o) {
  const co = Object.assign({}, o);
  co.type = co.type || 'office'; co.S = sec(co.type); co.kind = co.kind || co.S.kind;
  for (const k in CO_NUM) if (typeof co[k] !== 'number' || !isFinite(co[k])) co[k] = k === 'wage0' ? co.wage : CO_NUM[k];
  if (typeof co.b !== 'number') co.b = -1;
  if (typeof co.owner !== 'number') co.owner = -1;
  co.alive = co.alive !== false; co.name = String(co.name || 'A local business'); co.product = co.product || 'services';
  for (const k of ['stock', 'use', '_used']) co[k] = Object.assign({food: 0, goods: 0}, co[k] || {});
  if (!Array.isArray(co.hist)) co.hist = [];
  co._emp = [];
  return co;
}
// cache arrays indexed by building id -> [[buildingId, companyId], ...]; null (nothing near) is kept as -1
function packCache(cache, keepNull) {
  const out = [];
  for (let id = 0; id < cache.length; id++) { const co = cache[id]; if (co) out.push([id, co.id]); else if (keepNull && co === null) out.push([id, -1]) }
  return out;
}
function unpackCache(list, cache, byId) {
  for (const [id, cid] of list || []) { if (cid < 0) { cache[id] = null; continue } const co = byId.get(cid); if (co) cache[id] = co }
}
C.on('save', mods => {
  try {
    if (!ready) return;
    const n = C.count, arr = {}, e = {};
    for (const k in ARRS) arr[k] = toB64(ARRS[k], n);
    for (const k of ESAVE) if (E[k] !== undefined) e[k] = E[k];
    mods.econ = {v: SAVE_V, day: E.lastDay, count: n, E: e, flows: F, nextId, companies: E.companies.map(packCo),
      vacant: [...vacantSet], names: [...usedNames], arr, grocer: packCache(grocer, false),
      members: MEMBERSHIP.map(ms => packCache(ms.cache, true)), top: top.map(co => co.id)};
  } catch (e) { console.error('economy save', e) }
});
C.on('load', mods => {
  restored = false;
  const s = mods && mods.econ; if (!s || s.v !== SAVE_V || !Array.isArray(s.companies)) return;
  try {
    resetState();
    const byId = new Map();
    for (const o of s.companies) { if (!o) continue; const co = unpackCo(o); E.companies.push(co); byId.set(co.id, co) }
    for (const k of ESAVE) if (s.E && s.E[k] !== undefined) E[k] = s.E[k];
    if (typeof E.funds !== 'number' || !isFinite(E.funds)) E.funds = E0.funds;
    if (typeof E.lastDay !== 'number') E.lastDay = C.day();
    if (typeof E.startDay !== 'number') E.startDay = E.lastDay;
    E.inv ||= {food: 6000, goods: 20000}; E.impBase ||= {food: -1, goods: -1};
    F = Object.assign(newFlows(), s.flows || {});
    let maxId = 0; for (const co of E.companies) if (co.id > maxId) maxId = co.id;
    nextId = Math.max(s.nextId | 0, maxId + 1);
    for (const co of E.companies) if (co.alive && co.b >= 0 && B[co.b]) coByB[co.b] = co;
    for (const id of s.vacant || []) if (B[id] && !coByB[id]) vacantSet.add(id);
    for (const nm of s.names || []) usedNames.add(nm);
    for (const co of E.companies) if (co.name && co.name !== '-') usedNames.add(co.name);
    const n = Math.min(C.count, s.count | 0);
    for (const k in ARRS) if (typeof (s.arr || {})[k] === 'string') { fromB64(s.arr[k], ARRS[k]); ARRS[k].fill(0, n) }
    unpackCache(s.grocer, grocer, byId);
    MEMBERSHIP.forEach((ms, k) => unpackCache((s.members || [])[k], ms.cache, byId));
    top = (s.top || []).map(id => byId.get(id)).filter(Boolean);
    restored = true;
  } catch (e) { console.error('economy load', e); resetState() }
});

/* ---------- map: empty businesses look boarded up ---------- */
C.on('drawStatic', ctx => {
  const T = C.TILE;
  for (const id of vacantSet) { const b = B[id]; if (!b) continue;
    ctx.fillStyle = 'rgba(40,40,40,.45)'; ctx.fillRect(b.x * T + 1, b.y * T + 1, b.w * T - 2, b.h * T - 2);
    ctx.strokeStyle = 'rgba(255,255,255,.6)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.moveTo(b.x * T + 4, b.y * T + 4); ctx.lineTo((b.x + b.w) * T - 4, (b.y + b.h) * T - 4); ctx.stroke() }
});
})();
