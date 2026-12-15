/* ============================================================================
   Brightwater lives module: whole human lives, from birth to death.

   It handles ageing and birthdays, health that changes with age, colds and flu,
   dating, moving in together, weddings and separations, pregnancy and birth at
   the hospital, adoption, and growing up: daycare, school, moving out, a first
   job and retirement. When someone dies it writes an obituary, holds a funeral,
   lets the family grieve, passes on their money and rehomes any children left.
   It also keeps memories, writes life stories, makes conversations richer, adds
   a "Life" section to the Person tab and adds a Lives tab.

   TIME: a life runs faster than a day. C.lives.yearDays game days make one year
   of age (the default is 4, so a 30-day game covers 7.5 years). All rates below
   are written per year and converted, so changing yearDays keeps the balance.

   WORDS: for family words, P.sex 1 means female and 0 means male
   (mother/father, wife/husband...). The engine itself doesn't say.

   PERFORMANCE: nothing runs per citizen per step. Ageing, health, pregnancy and
   death run in one cheap pass each game hour. Relationships and growing up run
   once a day. Meeting people uses the `arrive` hook, which is O(1) per arrival.
   Rich data lives in C.info[i].mem (at most 12 memories), and there is one small
   family record per person (kept for a while after death, for family trees).

   PUBLIC API  (C.lives)
     yearDays                         game days per year of age (default 4)
     rates                            tunable yearly rates (fertility, divorce...)
     remember(i, text, imp=5)         add a memory (first-person works best); keeps 12
     memories(i) -> [{t,text,imp,age}]   oldest first
     family(i) -> {partner, kids, parents, siblings, grandparents, grandkids, dating, status}
                                      living citizen indices (-1 or [] when none)
     story(i) -> string               a short life story
     status(i) -> 'child'|'single'|'dating'|'living together'|'married'|'widowed'|'divorced'
     birthdayIn(i) -> game days until the next birthday
     year(t = C.time) -> city year (year 1 = the first yearDays days)
     die(i, cause)                    end a life properly (obituary, funeral, grief, inheritance)
     startDating(a,b,how), moveIn(a,b), marry(a,b), separate(a,b)
     findHome(x, y, need, notId) -> building id with room, or -1
     record(i) -> family record {u,n,s,p:[uids],k:[uids],b,d,da,why,orig,m,loss,...}
     byUid(u) -> living index or -1
     stats                            {births, deaths, weddings, separations, adoptions, today, hist, ages}
     feed                             recent life events, newest first (capped)
   FLAGS: bit 0 = pregnant, bit 1 = sick, bit 2 = grieving.
   MODIFIERS READ: birthRate, lifespan, health. No new keys.
   ADDS: a 'cemetery' building type (Brightwater Cemetery), where funerals are held.
   SAVES: everything above (mods.lives); an older save without it gets families rebuilt from households.
   ============================================================================ */
(() => {
'use strict';
const C = typeof City !== 'undefined' ? City : null; if (!C || !C.P) return;
const P = C.P, MAX = C.MAX, A = C.A, esc = C.esc;
const PREG = 1, SICK = 2, GRIEF = 4, UNI = 16, OWNER = 32;      // our bits + economy's student/owner bits (read only)

const L = {yearDays: 4};
C.lives = L;
/* Yearly rates. Tuned so 6,000 people stay roughly stable, growing a little when the city is happy. */
L.rates = {
  fertility: .42,      // chance per year that a happy couple of prime age with room at home has a baby
  adoption: .01,       // per year, for couples who can't have a baby together
  dateEnd: .35,        // dating couples who split, per year
  moveIn: .9,          // dating couples who move in together (after ~5 months), per year
  marry: .45,          // couples living together who get married, per year
  split: .04,          // couples living together who split, per year (higher when unhappy)
  divorce: .006,       // married couples, per year (much higher when unhappy, near zero when happy)
  moveOut: .5,         // grown-up kids leaving their parents' home, per year
  accident: .006,      // per person per year (rarely fatal)
};
const YEAR = () => Math.max(.25, +L.yearDays || 4) * 1440;            // game minutes per year of age
const perHour = yr => yr / (24 * Math.max(.25, +L.yearDays || 4));    // yearly rate -> chance per game hour
const perDay = yr => yr / Math.max(.25, +L.yearDays || 4);            // yearly rate -> chance per game day
L.year = (t = C.time) => Math.floor(t / YEAR()) + 1;

/* ---------- per-citizen typed arrays (reset on birth; slots get reused) ---------- */
const U = new Int32Array(MAX);              // unique id per person, so a reused slot never gets confused
const STAGE = new Uint8Array(MAX);          // 0 single, 1 dating, 2 living together, 3 married
const DATE = new Int32Array(MAX).fill(-1);  // index of the person they're dating
const RELT = new Float64Array(MAX);         // when the current relationship stage began
const DUE = new Float64Array(MAX);          // pregnancy: due time
const DAD = new Int32Array(MAX);            // pregnancy: uid of the other parent
const SICKT = new Float64Array(MAX);        // sick until
const SEV = new Uint8Array(MAX);            // 1 cold, 2 flu
const IMMUNE = new Float64Array(MAX);       // can't catch anything until
const MOOD = new Float32Array(MAX);         // happiness push per hour (+joy / -grief), fades by 10% an hour
const ORIENT = new Uint8Array(MAX);         // 0 likes the other sex, 1 the same sex, 2 either

/* ---------- family records: one small object per person, kept a while after death ---------- */
const recs = new Map(); let nextU = 1; const deadQ = [];
function reg(i, orig) {
  U[i] = nextU++;
  const r = {u: U[i], n: C.name(i), i, s: P.sex[i], p: [], k: [], b: C.time - P.age[i] * YEAR(), d: 0, da: 0, why: '',
    orig, m: null, loss: [], ex: 0, div: false, wid: null, movedT: C.time, job: 0, retT: 0, where: ''};
  recs.set(r.u, r); return r;
}
const R = i => recs.get(U[i]) || reg(i, 'grew');
const idx = u => { const r = recs.get(u); return r && r.i >= 0 && P.alive[r.i] && U[r.i] === u ? r.i : -1; };
const alives = us => { const o = []; for (const u of us) { const j = idx(u); if (j >= 0) o.push(j); } return o; };
const nameU = u => { const j = idx(u); if (j >= 0) return C.name(j); const r = recs.get(u); return r ? r.n : 'someone'; };
const firstU = u => nameU(u).split(' ')[0];
L.record = i => (C.alive(i) ? R(i) : null);
L.byUid = idx;

/* ---------- words ---------- */
const NUM = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const num = n => NUM[n] || String(n);
const list = a => a.length < 2 ? (a[0] || '') : a.slice(0, -1).join(', ') + ' and ' + a[a.length - 1];
const parentW = s => s === 1 ? 'mother' : 'father', childW = s => s === 1 ? 'daughter' : 'son', sibW = s => s === 1 ? 'sister' : 'brother';
const gpW = s => s === 1 ? 'grandmother' : 'grandfather', spouseW = s => s === 1 ? 'wife' : 'husband';
const kidsW = n => n === 1 ? 'one child' : `${num(n)} children`;
const ago = t => { const y = Math.max(0, Math.round((C.time - t) / YEAR())); return y < 1 ? 'this year' : y === 1 ? 'a year ago' : `${y} years ago`; };
const when = t => t >= 0 ? `in year ${L.year(t)}` : ago(t);
const days = d => d < 1 ? `${Math.max(1, Math.round(d * 24))} hours` : `${d.toFixed(1)} days`;
const mood = (j, a, b) => P.happy[j] >= 55 ? a : b;
const aJob = i => { const j = C.jobTitle(i); return (/^[aeiou]/i.test(j) ? 'an ' : 'a ') + j; };

/* ---------- memories (C.info[i].mem, max 12) ---------- */
function pushMem(m, e) {
  m.push(e);
  if (m.length > 12) {     // drop the least important, older memories count a little less; never the newest
    let w = 0, ws = 1e9; const now = C.time, Y = YEAR() * 10;
    for (let k = 0; k < m.length - 1; k++) { const s = m[k].imp - (now - m[k].t) / Y; if (s < ws) { ws = s; w = k; } }
    m.splice(w, 1);
  }
}
function info(i) {
  let o = C.info[i]; if (!o) o = C.info[i] = {};
  if (!o.mem) { o.mem = []; seed(i, o.mem); }
  return o;
}
const ageAt = (i, t) => Math.max(0, Math.floor(P.age[i] - (C.time - t) / YEAR()));
/* People who were already in town get a backstory the first time their memories are needed. */
function seed(i, m) {
  const r = R(i), Y = YEAR(), add = (t, text, imp) => pushMem(m, {t, text, imp, age: ageAt(i, t)});
  if (r.orig === 'grew') add(r.b + 6 * Y, 'I started school here in Brightwater.', 3);
  if (r.orig === 'moved') add(r.movedT, 'I moved to Brightwater for a fresh start.', 5);
  if (r.orig === 'adopted') add(r.movedT, `I was adopted and came home to my new family.`, 8);
  if (r.m && r.m.t < 0) add(r.m.t, `I married ${firstU(r.m.u)}.`, 8);
  for (const u of r.k) { const kr = recs.get(u); if (kr && kr.b < 0) add(kr.b, `My ${childW(kr.s)} ${kr.n.split(' ')[0]} was born.`, 9); }
  if (P.work[i] >= 0 && r.job < 0) { const w = C.B[P.work[i]]; if (w) add(r.job, `I started working at ${C.bLabel(w)}.`, 4); }
}
L.remember = (i, text, imp = 5) => {
  if (!C.alive(i) || !text) return;
  pushMem(info(i).mem, {t: C.time, text: String(text).slice(0, 160), imp: +imp || 5, age: Math.floor(P.age[i])});
};
L.memories = i => (C.alive(i) ? info(i).mem.slice().sort((a, b) => a.t - b.t) : []);
const topMem = (i, n) => info(i).mem.slice().sort((a, b) => b.imp - a.imp || b.t - a.t).slice(0, n);
const remember = L.remember;

/* ---------- stats and the life-events feed ---------- */
const S = {births: 0, deaths: 0, weddings: 0, separations: 0, adoptions: 0, today: {b: 0, d: 0, w: 0}, hist: [], ages: [], causes: {}};
L.stats = S;
const feed = []; L.feed = feed;
/* note(kind, parts): parts mix strings (HTML) and {u} people. People become links while they live. */
const ulink = u => { const j = idx(u); if (j >= 0) return C.link(j); const r = recs.get(u); return r ? `<b>${esc(r.n)}</b>` : 'someone'; };
const render = parts => parts.map(p => typeof p === 'string' ? p : ulink(p.u)).join('');
function note(kind, parts, logIt = true, who) {
  feed.unshift({t: C.time, kind, parts}); if (feed.length > 80) feed.pop();
  if (logIt) C.log(render(parts), 'life', who);
}
const who = i => ({u: U[i]});

/* ---------- small helpers ---------- */
const room = h => { const b = C.B[h]; return b && !b.site ? b.res - b.residents : -1; };
let resT = null, jobT = null;
const resTypes = () => resT || (resT = Object.keys(C.TYPES).filter(t => C.TYPES[t].res > 0 && t !== 'site'));
const jobTypes = () => jobT || (jobT = Object.keys(C.TYPES).filter(t => C.TYPES[t].jobs > 0 && !C.TYPES[t].res && !/site/.test(t)));
L.findHome = (x, y, need = 1, notId = -1) => C.near(resTypes(), x, y, 30, b => !b.site && b.res - b.residents >= need && b.id !== notId);
const parentsU = i => R(i).p;
function siblingsU(i) { const r = R(i), o = []; for (const pu of r.p) { const pr = recs.get(pu); if (pr) for (const k of pr.k) if (k !== r.u && !o.includes(k)) o.push(k); } return o; }
function grandU(i) { const o = []; for (const pu of R(i).p) { const pr = recs.get(pu); if (pr) for (const g of pr.p) if (!o.includes(g)) o.push(g); } return o; }
function grandkidsU(i) { const o = []; for (const ku of R(i).k) { const kr = recs.get(ku); if (kr) o.push(...kr.k); } return o; }
const livingKids = i => alives(R(i).k);
function related(a, b) {
  const ra = R(a), rb = R(b);
  if (ra.p.includes(rb.u) || rb.p.includes(ra.u)) return true;
  for (const u of ra.p) if (rb.p.includes(u)) return true;
  return false;
}
function livesWithParent(i) { for (const u of R(i).p) { const j = idx(u); if (j >= 0 && P.home[j] === P.home[i]) return true; } return false; }
const partnerOf = i => { const p = P.partner[i]; return p >= 0 && P.alive[p] && P.partner[p] === i ? p : -1; };
const datingOf = i => { const j = DATE[i]; return j >= 0 && P.alive[j] && DATE[j] === i ? j : -1; };
/* When someone leaves a household they led, the oldest person left takes over. O(N), only on moves and deaths. */
function regroup(i, prefer = -1) {
  const members = [];
  for (let j = 0; j < C.count; j++) if (j !== i && P.alive[j] && P.household[j] === i) members.push(j);
  if (!members.length) return members;
  let head = prefer >= 0 && members.includes(prefer) ? prefer : members[0];
  if (prefer < 0) for (const j of members) if (P.age[j] > P.age[head]) head = j;
  for (const j of members) P.household[j] = head;
  return members;
}
function moveHouse(i, home, household) {
  if (P.home[i] !== home) C.setHome(i, home);
  if (P.household[i] === i && household !== i) regroup(i);
  P.household[i] = household;
}
const sameStatusLabel = i => P.age[i] < 18 ? 'child' : STAGE[i] === 1 ? 'dating' : STAGE[i] === 2 ? 'living together' : STAGE[i] === 3 ? 'married'
  : R(i).wid ? 'widowed' : R(i).div ? 'divorced' : 'single';
L.status = i => (C.alive(i) ? sameStatusLabel(i) : '');

/* ============================================================================
   Cemetery: a quiet green block where funerals are held.
   ============================================================================ */
C.addType('cemetery', {name: 'Cemetery', res: 0, jobs: 2, size: 'block', visit: [], color: '#9fbf8f', roof: '#8aa77c', h: 0});
if (C.jobNames) C.jobNames.cemetery = 'groundskeeper';
function placeCemetery() {
  let best = null, bd = 1e9; const [cx, cy] = C.center;
  for (const b of C.blocks) {
    if (b.wet || b.big >= 0 || (b.district !== 'suburbs' && b.district !== 'outskirts')) continue;
    if (b.lots.some(l => C.lots[l].building >= 0)) continue;
    const d = Math.hypot(b.x + 4 - (cx - 40), b.y + 4 - (cy - 36)); if (d < bd) { bd = d; best = b; }
  }
  if (best) C.addBuilding('cemetery', best.id, {name: 'Brightwater Cemetery'});
}
C.on('generate', placeCemetery);
C.on('drawStatic', ctx => {
  for (const id of C.byType.cemetery || []) {
    const b = C.B[id]; if (!b) continue; const T = C.TILE, px = b.x * T + 1, py = b.y * T + 1, w = b.w * T - 2, h = b.h * T - 2;
    ctx.fillStyle = '#86b673'; ctx.fillRect(px, py, w, h);
    ctx.fillStyle = '#d9cfb4'; ctx.fillRect(px + w / 2 - 2, py, 4, h);
    ctx.fillStyle = '#3f7a3a'; for (let k = 0; k < 6; k++) { ctx.beginPath(); ctx.arc(px + 6 + k * (w - 12) / 5, py + 6, 4.5, 0, 7); ctx.fill(); }
    ctx.fillStyle = '#cfcfc8';
    for (let yy = py + 16; yy < py + h - 6; yy += 9) for (let xx = px + 6; xx < px + w - 6; xx += 8) if (Math.abs(xx + 2 - (px + w / 2)) > 6) ctx.fillRect(xx, yy, 4, 5);
  }
});
const funeralVenue = i => { const c = (C.byType.cemetery || []).find(id => C.B[id]); return c != null ? c : C.near(['park', 'cityhall'], P.x[i], P.y[i], 8); };

/* ============================================================================
   Birth of a record, and the families that already exist at the start
   ============================================================================ */
let started = false; const newcomers = [];
/* The engine's first names carry no sex. So that "mother", "son" and so on sound right, everyone gets a
   first name that fits (names not listed here count as fitting anyone). */
const FEM = new Set('Ada Cara Elena Femi Hana Jada Lena Nia Pia Rosa Tara Uma Yara Aisha Dina Farah Iris Mei Priya Sofia Vera Zoe Amara Cleo Esme Greta Ines Kemi Maya Una Wanda Zara Bea Dalia Fatima Hedda Ida Mila Orla Selin Ula Ximena'.split(' '));
const MASC = new Set('Ben Dev Gus Ivan Mo Omar Xavi Zane Bruno Gabe Hugo Jonas Luis Nico Rafa Theo Ugo Will Yusuf Dario Finn Hiro Jack Leo Oscar Tomas Vik Cyrus Enzo Gio Kofi Nate Pedro Ravi Viggo Yosef'.split(' '));
const fits = (sex, n) => !(sex === 1 ? MASC : FEM).has(n);
function fitName(i) { for (let k = 0; k < 12 && !fits(P.sex[i], C.first(i)); k++) P.fn[i] = C.ri(0, C.FIRST.length - 1); }
const orient = (i, u) => { const h = (Math.imul(u, 2654435761) >>> 0) % 100; ORIENT[i] = h < 90 ? 0 : h < 97 ? 1 : 2; };
C.on('born', (i, o) => {
  fitName(i);
  STAGE[i] = 0; DATE[i] = -1; RELT[i] = C.time; DUE[i] = 0; DAD[i] = 0; SICKT[i] = 0; SEV[i] = 0; IMMUNE[i] = 0; MOOD[i] = 0;
  const r = reg(i, (o && o.lifeOrigin) || (started ? 'moved' : 'grew'));
  orient(i, r.u);
  if (started && !(o && o.lifeOrigin)) { newcomers.push(r.u); if (P.age[i] < 18) r.orig = 'moved'; }
});
/* Work out who is whose parent inside each household, and who is married to whom. */
function inferFamilies(people) {
  const Y = YEAR(), now = C.time, hh = new Map();
  for (const i of people) { const h = P.household[i]; let a = hh.get(h); if (!a) hh.set(h, a = []); a.push(i); }
  for (const mem of hh.values()) {
    const adults = mem.filter(j => P.age[j] >= 18), kids = mem.filter(j => P.age[j] < 18);
    for (const k of kids) { const kr = R(k); if (kr.p.length) continue; if (!started) kr.orig = 'born';
      for (const a of adults) if (P.age[a] - P.age[k] >= 16 && P.age[a] - P.age[k] <= 52 && kr.p.length < 2) { kr.p.push(U[a]); R(a).k.push(U[k]); } }
  }
  for (const i of people) {
    const p = partnerOf(i); if (p < 0 || STAGE[i] >= 2) continue;
    let yrs = C.ri(1, Math.max(1, Math.floor(Math.min(P.age[i], P.age[p]) - 19)));
    for (const k of livingKids(i)) yrs = Math.max(yrs, Math.ceil(P.age[k]) + 1);
    yrs = Math.min(yrs, Math.max(1, Math.floor(Math.min(P.age[i], P.age[p]) - 18)));
    const t = now - yrs * Y; STAGE[i] = STAGE[p] = 3; RELT[i] = RELT[p] = t;
    R(i).m = {u: U[p], t}; R(p).m = {u: U[i], t};
    const o = P.sex[i] === P.sex[p] ? 1 : 0; if (ORIENT[i] !== 2) ORIENT[i] = o; if (ORIENT[p] !== 2) ORIENT[p] = o;
  }
}
C.on('start', () => {
  if (C.resumed) {          // carrying on from a save: the 'load' hook restored everything (or rebuild from an older save)
    try { if (!loaded) rebuildOld(); } catch (e) { console.error('lives rebuild', e); }
    started = true; wrapTalk(); countBands(); return;
  }
  const Y = YEAR(), now = C.time, all = [];
  for (let i = 0; i < C.count; i++) {
    if (!P.alive[i]) continue; all.push(i);
    P.age[i] = Math.min(P.age[i] + C.rand() * .98, 104);              // spread birthdays over the year
    const r = R(i); r.b = now - P.age[i] * Y;
    if (P.age[i] >= 18) { r.orig = C.rand() < .55 ? 'grew' : 'moved'; if (r.orig === 'moved') r.movedT = now - C.ri(1, Math.max(1, Math.floor(P.age[i] - 18))) * Y; }
    if (P.work[i] >= 0) r.job = now - C.rand() * Math.max(0, P.age[i] - 18) * Y * .5 - 1;
  }
  inferFamilies(all);
  started = true; wrapTalk();
});

/* ============================================================================
   Hourly: ageing, health, illness, moods, pregnancy, births and deaths
   ============================================================================ */
const bandsM = new Int32Array(11), bandsF = new Int32Array(11);
let season = 1, vacancy = .05; const inf = [];       // inf[b]: recent sick arrivals at a building (for spreading colds)
L.now = {sick: 0, pregnant: 0, grieving: 0, couples: 0};
const deathQ = [];
C.on('newHour', h => {
  const t = C.time, yH = perHour(1), modL = C.mod('lifespan') || 1, modH = C.mod('health') || 1, modB = C.mod('birthRate');
  season = C.temp < 8 ? 2.2 : C.temp < 14 ? 1.4 : .7;
  const seedP = .0003 * season / modH, accP = perHour(L.rates.accident);
  bandsM.fill(0); bandsF.fill(0); let sick = 0, preg = 0, grief = 0, couples = 0;
  if (newcomers.length) { inferFamilies(alives(newcomers.splice(0))); }
  for (let i = 0; i < C.count; i++) {
    if (!P.alive[i]) continue;
    const a0 = P.age[i], a = a0 + yH; P.age[i] = a;
    const band = a >= 100 ? 10 : (a / 10) | 0; if (P.sex[i]) bandsF[band]++; else bandsM[band]++;
    if ((a | 0) !== (a0 | 0)) birthday(i, a | 0);
    // health drifts toward a ceiling that falls slowly after 45 (the lifespan modifier slows it)
    const ea = a / modL, capH = Math.max(25, Math.min(100, 100 - Math.max(0, ea - 45) * 1.1));
    if (P.flags[i] & SICK) {
      sick++; P.health[i] -= (SEV[i] === 2 ? 2.4 : .8) * (a > 70 ? 1.5 : 1) / modH;
      if (t >= SICKT[i]) { P.flags[i] &= ~SICK; IMMUNE[i] = t + 5 * 1440; if (SEV[i] === 2) remember(i, 'I finally got over the flu.', 3); }
    } else {
      if (P.health[i] > capH) P.health[i] -= .8; else P.health[i] = Math.min(capH, P.health[i] + .7 * modH);
      if (t > IMMUNE[i] && C.rand() < seedP) getSick(i, C.rand() < (C.temp < 10 ? .3 : .1) ? 2 : 1);
    }
    if (a >= 4 && C.rand() < accP) accident(i);
    if (P.health[i] < 1) P.health[i] = 1;
    // joy and grief push happiness for a while, then fade
    const m = MOOD[i];
    if (m !== 0) { P.happy[i] = C.clamp(P.happy[i] + m, 0, 100); const nm = m * .9; MOOD[i] = Math.abs(nm) < .3 ? 0 : nm; if (MOOD[i] > -1) P.flags[i] &= ~GRIEF; else grief++; }
    // pregnancy and babies
    const p = P.partner[i];
    if (p > i && P.alive[p] && P.partner[p] === i) couples++;
    if (P.flags[i] & PREG) { preg++; if (t >= DUE[i]) labour(i, t); }
    else if (P.sex[i] === 1 && a >= 18 && a < 46 && p >= 0 && P.sex[p] === 0 && STAGE[i] >= 2 && P.alive[p] && P.partner[p] === i) {
      if (C.rand() < fertility(i, p, a) * yH * modB) conceive(i, p);
    }
    if (p > i && a >= 25 && a < 56 && P.age[p] >= 25 && P.age[p] < 56 && STAGE[i] >= 2 && P.alive[p] && P.partner[p] === i &&
        (P.sex[i] === P.sex[p] || Math.max(P.sex[i] ? a : 0, P.sex[p] ? P.age[p] : 0) >= 46) && C.rand() < adoptRate(i, p) * yH * modB) adopt(i, p);
    // death: a Gompertz curve, steep after ~75; poor health and illness raise it
    let hz = .0003 + 3.5e-5 * Math.exp(.09 * ea); if (a < 1) hz += .002;
    const hh = P.health[i]; if (hh < 25) hz *= 3; else if (hh < 45) hz *= 1.6;
    if (P.flags[i] & SICK) hz *= a > 65 ? 3 : 1.5;
    if (a > 108 || C.rand() < hz * yH / modH) deathQ.push(i);
  }
  L.now = {sick, pregnant: preg, grieving: grief, couples};
  for (const i of deathQ) L.die(i, causeOf(i));
  deathQ.length = 0;
  for (let b = 0; b < inf.length; b++) if (inf[b]) inf[b] = inf[b] < .2 ? 0 : inf[b] * .75;
  if (h === 11) runFunerals();
  if (h === 14) runWeddings();
});
function causeOf(i) {
  if (P.flags[i] & SICK) return 'illness';
  if (P.age[i] >= 70) return 'old age';
  return P.health[i] < 30 || C.rand() < .85 ? 'illness' : 'an accident';
}
function birthday(i, y) {
  if (y === 5) remember(i, 'I started school. I was nervous, but I made friends on the first day.', 5);
  else if (y === 13) remember(i, 'I became a teenager.', 2);
  else if (y === 18) remember(i, 'I turned 18. A grown-up at last!', 6);
  else if (y === 67 && P.work[i] >= 0 && !(P.flags[i] & OWNER) && !(C.econ && C.econ.handlesRetirement)) {
    const w = C.B[P.work[i]]; remember(i, `I retired from my job as ${aJob(i)}${w ? ' at ' + C.bLabel(w) : ''}.`, 7);
    C.setJob(i, -1); R(i).retT = C.time;
  } else if (y === 100) { remember(i, 'I turned 100. What a life it has been.', 9); note('birthday', ['<b>', who(i), ' turned 100!</b> Happy birthday!']); }
}

/* ---------- illness and accidents ---------- */
function getSick(i, sev) {
  if (P.flags[i] & SICK) return;
  P.flags[i] |= SICK; SEV[i] = sev; SICKT[i] = C.time + (sev === 2 ? 1.2 + C.rand() * 1.5 : .5 + C.rand()) * 1440;
  if (sev === 2) remember(i, 'I came down with the flu and had to stay in bed.', 4);
}
function accident(i) {
  P.health[i] = Math.max(5, P.health[i] - 35 - C.rand() * 20);
  remember(i, P.age[i] < 16 ? 'I fell off my bike and hurt myself badly.' : C.pick(['I slipped on the stairs and ended up in hospital.', 'I had a car accident. Scary, but I was lucky.', 'I broke my arm in a silly fall.']), 6);
}
/* Colds spread where people gather: workplaces, schools, cafés. O(1) per arrival. */
C.on('arrive', (i, b, plan) => {
  const id = b.id, a = P.act[i];
  if (a === A.home || a === A.sleep) return;
  const t = C.time;
  if (P.flags[i] & SICK) inf[id] = (inf[id] || 0) + 1;
  else if (inf[id] > 0 && t > IMMUNE[i] && C.rand() < Math.min(.04, inf[id] * .0025) * season / (C.mod('health') || 1)) getSick(i, C.rand() < (C.temp < 10 ? .25 : .08) ? 2 : 1);
  if (a === A.health && P.health[i] < 40) remember(i, `I went to see a doctor at ${C.bLabel(b)}.`, 2);
  meet(i, b, a);
});

/* ============================================================================
   Babies: fertility, pregnancy, birth at the hospital, adoption
   ============================================================================ */
function fertility(i, p, a) {
  let nk = 0, young = 99; for (const u of R(i).k) { const j = idx(u); if (j >= 0) { nk++; if (P.age[j] < young) young = P.age[j]; } }
  if (young < 1.5) return 0;                                   // a little gap between babies
  const ageF = a < 20 ? .35 : a < 30 ? 1 : a < 35 ? .85 : a < 40 ? .5 : .2;
  const kidF = [1.25, 1, .55, .25, .1][Math.min(4, nk)];
  const space = room(P.home[i]) > 0 ? 1 : .15;
  const hap = C.clamp((P.happy[i] + P.happy[p] - 60) / 60, .3, 1.6);
  const money = P.money[i] + P.money[p] < 60 ? .6 : 1;
  const city = vacancy < .01 ? .5 : vacancy < .03 ? .8 : 1;
  return L.rates.fertility * ageF * kidF * space * hap * money * city;
}
function adoptRate(i, p) {
  if (room(P.home[i]) <= 0 || livingKids(i).length + livingKids(p).length >= 4) return 0;
  return L.rates.adoption * C.clamp((P.happy[i] + P.happy[p] - 60) / 60, .2, 1.5);
}
function conceive(m, p) {
  P.flags[m] |= PREG; DUE[m] = C.time + .75 * YEAR() * (.9 + C.rand() * .2); DAD[m] = U[p];
  remember(m, !livingKids(m).length ? `${C.first(p)} and I found out we're going to have our first baby!` : 'We found out another baby is on the way!', 8);
  remember(p, !livingKids(p).length ? `${C.first(m)} told me we're having a baby. I'm going to be a parent!` : `${C.first(m)} and I are expecting another baby.`, 8);
  MOOD[m] += 3; MOOD[p] += 3;
}
function birthPlan(m) {
  let b = C.near(['hospital'], P.x[m], P.y[m], 6); if (b < 0) b = C.near(['clinic'], P.x[m], P.y[m], 6);
  if (b < 0) return null;
  return {act: 'health', b, dur: 300, label: 'having a baby', lives: 'birth', onArrive: (j, bb) => { deliver(j, bb); }};
}
function labour(m, t) {
  const cur = C.plans.get(m);
  if (cur && cur.lives === 'birth') { if (t > DUE[m] + 1440) deliver(m, null); return; }   // already on the way (or stuck: give birth now)
  const pl = birthPlan(m); if (pl) C.startPlan(m, pl); else deliver(m, null);
}
/* Pregnant mothers whose baby is due go to the hospital first, before anything else. */
C.addDecider('lives-birth', 97, i => (P.flags[i] & PREG) && C.time >= DUE[i] ? birthPlan(i) : null);
const birthsAt = [];
function deliver(m, b) {
  if (!C.alive(m) || !(P.flags[m] & PREG)) return;
  P.flags[m] &= ~PREG;
  const dad = idx(DAD[m]), ln = dad >= 0 ? P.ln[dad] : P.ln[m];
  const c = C.addCitizen({age: 0, home: P.home[m], household: P.household[m], ln, money: 0, lifeOrigin: 'born'});
  if (c < 0) return;
  const taken = new Set([P.fn[m], dad >= 0 ? P.fn[dad] : -1]); for (const k of livingKids(m)) taken.add(P.fn[k]);
  for (let k = 0; k < 12 && (taken.has(P.fn[c]) || !fits(P.sex[c], C.first(c))); k++) P.fn[c] = C.ri(0, C.FIRST.length - 1);
  const r = R(c); r.n = C.name(c); r.b = C.time; r.where = b ? C.bLabel(b) : 'home';
  r.p = [U[m]]; R(m).k.push(r.u);
  if (dad >= 0) { r.p.push(U[dad]); R(dad).k.push(r.u); } else if (DAD[m]) { r.p.push(DAD[m]); const dr = recs.get(DAD[m]); if (dr) dr.k.push(r.u); }
  P.act[c] = A.sleep; P.until[c] = C.time + 60;
  if (b) birthsAt[b.id] = (birthsAt[b.id] || 0) + 1;
  S.births++; S.today.b++;
  const bn = C.first(c), word = childW(P.sex[c]), n = livingKids(m).length, nd = dad >= 0 ? livingKids(dad).length : 0;
  remember(c, `I was born ${b ? 'at ' + C.bLabel(b) : 'at home'}.`, 5);
  remember(m, n === 1 ? `Our ${word} ${bn} was born. The happiest day of my life!` : `Our ${word} ${bn} was born. Our family grew again!`, 10);
  if (dad >= 0) remember(dad, nd === 1 ? `I became a parent! Our ${word} ${bn} was born.` : `Our ${word} ${bn} was born.`, 10);
  for (const p of [m, dad]) if (p >= 0) { MOOD[p] += 6; P.happy[p] = Math.min(100, P.happy[p] + 10); }
  for (const s of alives(siblingsU(c))) { remember(s, `My little ${sibW(P.sex[c])} ${bn} was born.`, 6); MOOD[s] += 2; }
  for (const g of alives(grandU(c))) { remember(g, `I became a grandparent! Little ${bn} was born.`, 8); MOOD[g] += 3; }
  note('birth', ['Baby ', who(c), ` was born ${b ? 'at ' + esc(C.bLabel(b)) : 'at home'} to `, who(m), ...(dad >= 0 ? [' and ', who(dad)] : []), '.'], true, c);
}
function adopt(i, p) {
  const c = C.addCitizen({age: C.ri(0, 6) + C.rand(), home: P.home[i], household: P.household[i], ln: P.ln[i], money: 0, lifeOrigin: 'adopted'});
  if (c < 0) return;
  const r = R(c); r.p = [U[i], U[p]]; R(i).k.push(r.u); R(p).k.push(r.u); r.movedT = C.time;
  S.adoptions++;
  const bn = C.first(c), age = Math.floor(P.age[c]);
  for (const j of [i, p]) { remember(j, `We adopted ${bn}, age ${age}. Welcome to the family!`, 10); MOOD[j] += 6; }
  remember(c, `${C.first(i)} and ${C.first(p)} adopted me. I have a family now.`, 9);
  note('adoption', [who(i), ' and ', who(p), ' adopted ', who(c), `, age ${age}. Welcome to the family!`], true, c);
}

/* ============================================================================
   Little ones and sick people: deciders
   ============================================================================ */
const MEAL = {meal: 1};
function parentFree(i) {
  for (const u of R(i).p) { const j = idx(u); if (j < 0) continue;
    const pl = C.plans.get(j); if (P.act[j] !== A.work && !(P.moving[j] && pl && pl.act === 'work')) return true; }
  return false;
}
/* Babies and toddlers stay home. If every parent is at work, kids 1-4 go to the daycare at a school. */
C.addDecider('lives-little', 90, (i, c) => {
  if (P.age[i] >= 5) return null;
  const h = P.home[i]; if (h < 0 || !C.B[h]) return null;
  if (P.age[i] >= 1 && c.h >= 8 && c.h < 17 && R(i).p.length && !parentFree(i)) {
    const s = C.near(['school'], P.x[i], P.y[i], 6);
    if (s >= 0) return {act: 'school', b: s, until: C.untilHour(17), label: 'at daycare'};
  }
  return {act: 'home', b: h, dur: 60 + C.rand() * 60, label: P.age[i] < 1 ? 'being looked after' : 'playing', data: P.food[i] < 60 ? MEAL : undefined};
});
/* Most sick people stay home and rest (a very low health still sends them to the doctor first). */
C.addDecider('lives-sick', 94, (i, c) => (P.flags[i] & SICK) && P.health[i] >= 35 && c.h >= 7 && c.h < 22 && P.consc[i] > .15 && P.home[i] >= 0 && C.B[P.home[i]]
  ? {act: 'home', b: P.home[i], dur: 120, label: SEV[i] === 2 ? 'in bed with the flu' : 'resting with a cold', data: P.food[i] < 50 ? MEAL : undefined} : null);

/* ============================================================================
   Friends and love: meeting people where they gather
   ============================================================================ */
const lastV = [];      // lastV[building] = the last person who arrived there
const likes = (x, y) => ORIENT[x] === 2 || (ORIENT[x] === 0) === (P.sex[x] !== P.sex[y]);
function compatible(a, b) {
  if (a === b || !P.alive[a] || !P.alive[b]) return false;
  const x = P.age[a], y = P.age[b];
  if (x < 18 || y < 18 || STAGE[a] || STAGE[b] || P.partner[a] >= 0 || P.partner[b] >= 0) return false;
  if (Math.abs(x - y) > 3 + Math.min(x, y) * .18) return false;
  return likes(a, b) && likes(b, a) && !related(a, b);
}
const isFriend = (a, b) => { for (let k = 0; k < 6; k++) if (P.friends[a * 6 + k] === b) return true; return false; };
function meet(i, b, a) {
  const id = b.id, j = lastV[id]; lastV[id] = i;
  if (j === undefined || j === i || !P.alive[j] || P.at[j] !== id || P.moving[j]) return;
  const x = P.age[i], y = P.age[j], fun = a === A.social || a === A.fun || a === A.eat || a === A.visit;
  const ageOk = x < 18 || y < 18 ? x < 18 && y < 18 && Math.abs(x - y) < 4 && x >= 4 && y >= 4 : Math.abs(x - y) < 20;
  if (ageOk && C.rand() < (fun ? .06 : .02) * (.5 + P.extra[i]) && !isFriend(i, j)) {
    C.addFriend(i, j);
    if (C.rand() < .5) { const where = C.bLabel(b); remember(i, `I made a new friend, ${C.name(j)}, at ${where}.`, 3); remember(j, `I made a new friend, ${C.name(i)}, at ${where}.`, 3); }
  }
  if (x >= 18 && y >= 18 && C.rand() < (fun ? .3 : .06) * (.5 + P.extra[i]) * (x > 70 ? .3 : 1) && compatible(i, j)) L.startDating(i, j, `${a === A.work ? 'at work, ' : ''}at ${C.bLabel(b)}`);
}
L.startDating = (a, b, how = '') => {
  if (!compatible(a, b)) return false;
  STAGE[a] = STAGE[b] = 1; DATE[a] = b; DATE[b] = a; RELT[a] = RELT[b] = C.time;
  const line = C.pick(['and we started dating.', 'and there was something special between us.', 'and we couldn\'t stop talking. We\'re seeing each other now.']);
  remember(a, `I met ${C.name(b)} ${how} ${line}`.replace(/\s+/g, ' '), 6); remember(b, `I met ${C.name(a)} ${how} ${line}`.replace(/\s+/g, ' '), 6);
  MOOD[a] += 2; MOOD[b] += 2; return true;
};
function breakUp(a, b) {
  STAGE[a] = STAGE[b] = 0; DATE[a] = DATE[b] = -1;
  remember(a, `Things didn't work out with ${C.first(b)}. We broke up.`, 4); remember(b, `Things didn't work out with ${C.first(a)}. We broke up.`, 4);
  MOOD[a] -= 2; MOOD[b] -= 2;
}
const deps = x => livingKids(x).filter(j => P.age[j] < 18 && P.home[j] === P.home[x]);
/* Move in together: one moves into the other's home, or both (with their kids) find a new one. */
L.moveIn = (a, b) => {
  if (partnerOf(a) >= 0 || partnerOf(b) >= 0 || P.partner[a] >= 0 || P.partner[b] >= 0) return false;
  const da = deps(a), db = deps(b); let home, movers, hh;
  if (P.home[a] >= 0 && P.home[a] === P.home[b]) { home = P.home[a]; movers = []; hh = P.household[a]; }
  else if (room(P.home[a]) >= 1 + db.length && !livesWithParent(a)) { home = P.home[a]; movers = [b, ...db]; hh = P.household[a]; }
  else if (room(P.home[b]) >= 1 + da.length && !livesWithParent(b)) { home = P.home[b]; movers = [a, ...da]; hh = P.household[b]; }
  else { home = L.findHome(P.x[a], P.y[a], 2 + da.length + db.length); if (home < 0) return false; movers = [a, b, ...da, ...db]; hh = a; }
  for (const j of movers) moveHouse(j, home, hh);
  P.partner[a] = b; P.partner[b] = a; STAGE[a] = STAGE[b] = 2; DATE[a] = DATE[b] = -1; RELT[a] = RELT[b] = C.time;
  const where = C.bLabel(C.B[home]);
  remember(a, `${C.first(b)} and I moved in together, at ${where}.`, 7); remember(b, `${C.first(a)} and I moved in together, at ${where}.`, 7);
  MOOD[a] += 2; MOOD[b] += 2; return true;
};
const weddings = [], funerals = [];
L.marry = (a, b) => {
  if (partnerOf(a) !== b) return false;
  STAGE[a] = STAGE[b] = 3; RELT[a] = RELT[b] = C.time;
  R(a).m = {u: U[b], t: C.time}; R(b).m = {u: U[a], t: C.time};
  if (weddings.length < 30) weddings.push({ua: U[a], ub: U[b]});
  return true;
};
/* Weddings happen at 2 PM at a park or city hall; friends and family come along. */
function runWeddings() {
  for (const w of weddings.splice(0, 12)) {
    const a = idx(w.ua), b = idx(w.ub); if (a < 0 || b < 0 || P.partner[a] !== b) continue;
    const venue = C.near(['park', 'cityhall'], P.x[a], P.y[a], 8);
    const where = venue >= 0 ? C.bLabel(C.B[venue]) : 'city hall';
    const guests = new Set([...C.friendsOf(a), ...C.friendsOf(b), ...alives(parentsU(a)), ...alives(parentsU(b)), ...deps(a), ...deps(b)]);
    guests.delete(a); guests.delete(b);
    let n = 0; const fa = C.first(a), fb = C.first(b);
    if (venue >= 0) {
      for (const j of [a, b]) C.startPlan(j, {act: 'social', b: venue, dur: 180, label: 'getting married'});
      for (const g of guests) {
        if (n >= 14) break; if (P.act[g] === A.sleep && !P.moving[g]) continue;
        C.startPlan(g, {act: 'social', b: venue, dur: 150, label: `at ${fa} and ${fb}'s wedding`}); n++;
        remember(g, `I went to ${fa} and ${fb}'s wedding at ${where}. What a lovely day.`, 3);
      }
    }
    S.weddings++; S.today.w++;
    remember(a, `I married ${C.name(b)} at ${where}. ${n ? `${num(n)} friends and family came to celebrate.` : 'Just the two of us.'}`, 9);
    remember(b, `I married ${C.name(a)} at ${where}. ${n ? `${num(n)} friends and family came to celebrate.` : 'Just the two of us.'}`, 9);
    for (const j of [a, b]) { MOOD[j] += 6; P.happy[j] = Math.min(100, P.happy[j] + 10); }
    note('wedding', ['<b>', who(a), ' and ', who(b), ' got married</b> at ', esc(where), n ? `, with ${n} guests.` : '.'], true, a);
  }
}
/* A couple separates: one moves out (only if there's a home to go to); the kids stay. */
L.separate = (a, b) => {
  if (partnerOf(a) !== b) return false;
  const leaver = P.household[b] !== b ? b : a, stay = leaver === a ? b : a;
  const nh = L.findHome(P.x[leaver], P.y[leaver], 1, P.home[stay]); if (nh < 0) return false;
  const married = STAGE[a] === 3;
  moveHouse(leaver, nh, leaver);
  P.partner[a] = P.partner[b] = -1; STAGE[a] = STAGE[b] = 0; RELT[a] = RELT[b] = C.time;
  for (const [x, y] of [[a, b], [b, a]]) {
    const r = R(x); r.m = null; r.ex++; if (married) r.div = true;
    remember(x, married ? `${C.first(y)} and I got divorced. It was hard, but it was the right thing.` : `${C.first(y)} and I split up.`, 7);
    MOOD[x] -= 4;
  }
  S.separations++;
  if (married) note('separation', [who(a), ' and ', who(b), ' have separated.'], true, a);
  return true;
};

/* ============================================================================
   Daily: relationships move on, kids grow up, friendships form and fade
   ============================================================================ */
C.on('newDay', d => {
  if (d > 0) { S.hist.push({d: d - 1, b: S.today.b, dd: S.today.d, w: S.today.w, pop: C.population()}); if (S.hist.length > 60) S.hist.shift(); }
  S.today = {b: 0, d: 0, w: 0};
  resT = jobT = null;
  let res = 0, used = 0; for (const b of C.B) if (b && b.res > 0 && !b.site) { res += b.res; used += b.residents; }
  vacancy = res ? 1 - used / res : 0;
  const t = C.time, Y = YEAR(), rt = L.rates; let jobsLeft = 80;
  for (let i = 0; i < C.count; i++) {
    if (!P.alive[i]) continue; const a = P.age[i]; if (a < 18) continue;
    const st = STAGE[i], p = partnerOf(i);
    if (st < 2 && p >= 0) {             // couples who arrived from elsewhere (migrants) count as married
      if (datingOf(i) >= 0) { const j = DATE[i]; STAGE[j] = 0; DATE[j] = -1; }
      STAGE[i] = STAGE[p] = 3; DATE[i] = DATE[p] = -1; const tm = t - C.ri(1, 10) * Y; RELT[i] = RELT[p] = tm;
      if (!R(i).m) { R(i).m = {u: U[p], t: tm}; R(p).m = {u: U[i], t: tm}; }
    } else if (st === 1) {
      const j = datingOf(i);
      if (j < 0) { STAGE[i] = 0; DATE[i] = -1; }
      else if (i < j) {
        const unhappy = (P.happy[i] + P.happy[j]) / 2 < 45 ? 1.6 : 1;
        if (C.rand() < perDay(rt.dateEnd) * unhappy) breakUp(i, j);
        else if ((t - RELT[i]) / Y > .4 && C.rand() < perDay(rt.moveIn)) L.moveIn(i, j);
      }
    } else if (st >= 2) {
      if (p < 0) { STAGE[i] = 0; }
      else if (i < p) {
        const hp = (P.happy[i] + P.happy[p]) / 2, f = hp < 40 ? 3 : hp < 55 ? 1 : .25;
        if (st === 2 && (t - RELT[i]) / Y > .5 && C.rand() < perDay(rt.marry)) L.marry(i, p);
        else if (C.rand() < perDay((st === 2 ? rt.split : rt.divorce) * f)) L.separate(i, p);
      }
    }
    if (a < 36 && STAGE[i] < 2 && livesWithParent(i) && C.rand() < perDay(rt.moveOut * (a >= 21 || P.work[i] >= 0 ? 1 : .3))) moveOut(i);
    if (P.work[i] < 0 && a < 66 && !(P.flags[i] & UNI) && jobsLeft > 0 && (!C.econ || !R(i).job) && C.rand() < .35) { jobsLeft--; findJob(i); }
  }
  // meeting someone through friends
  for (let s = 0; s < 500 && C.count; s++) {
    const i = C.ri(0, C.count - 1); if (!P.alive[i] || P.age[i] < 18 || STAGE[i] || P.partner[i] >= 0) continue;
    found: for (let k = 0; k < 6; k++) { const f = P.friends[i * 6 + k]; if (f < 0 || !P.alive[f]) continue;
      for (let k2 = 0; k2 < 6; k2++) { const g = P.friends[f * 6 + k2];
        if (g >= 0 && g !== i && compatible(i, g) && C.rand() < .25) { L.startDating(i, g, `through my friend ${C.first(f)}`); break found; } } }
  }
  // friendships fade, especially across big age gaps
  for (let s = 0; s < 120 && C.count; s++) {
    const i = C.ri(0, C.count - 1); if (!P.alive[i]) continue;
    const k = C.ri(0, 5), f = P.friends[i * 6 + k]; if (f < 0) continue;
    if (!P.alive[f]) { P.friends[i * 6 + k] = -1; continue; }
    if (related(i, f) || P.partner[i] === f) continue;
    if (C.rand() < (Math.abs(P.age[i] - P.age[f]) > 20 ? .4 : .1)) {
      P.friends[i * 6 + k] = -1; for (let q = 0; q < 6; q++) if (P.friends[f * 6 + q] === i) P.friends[f * 6 + q] = -1;
      if (P.age[i] >= 12) remember(i, `I lost touch with my friend ${C.name(f)}.`, 2);
    }
  }
});
function moveOut(i) {
  const nh = L.findHome(P.x[i], P.y[i], 1, P.home[i]); if (nh < 0) return;
  moveHouse(i, nh, i);
  remember(i, `I moved out of my parents' place into ${C.bLabel(C.B[nh])}.`, 6);
  for (const p of alives(parentsU(i))) remember(p, `${C.first(i)} moved out. The house feels quiet now.`, 4);
}
function findJob(i) {
  const b = C.near(jobTypes(), P.x[i], P.y[i], 25, b => b.workers < b.jobs && !b.site); if (b < 0) return false;
  const r = R(i), first = !r.job; C.setJob(i, b); r.job = C.time;
  remember(i, first ? `I got my first job, as ${aJob(i)} at ${C.bLabel(C.B[b])}.` : `I found a new job as ${aJob(i)} at ${C.bLabel(C.B[b])}.`, first ? 6 : 4);
  return true;
}

/* ============================================================================
   Death: obituary, grief, inheritance, households, funeral
   ============================================================================ */
let dyingNow = -1;
L.die = (i, cause = 'old age') => {
  if (!C.alive(i)) return;
  dyingNow = i; try { C.removeCitizen(i, cause); } finally { dyingNow = -1; }
};
/* Runs for every removal. Other modules remove people who move away: we tidy up but don't mourn. */
C.on('died', (i, reason) => {
  const r = R(i), why = String(reason || '');
  const real = i === dyingNow || /\b(died|death|dead|old age|illness|accident|passed)\b/i.test(why);
  r.n = C.name(i); r.d = C.time; r.da = P.age[i]; r.why = real ? why : 'moved away'; r.gone = !real;
  const p = partnerOf(i), dj = datingOf(i);
  if (p >= 0) { STAGE[p] = 0; RELT[p] = C.time; }
  if (dj >= 0) { STAGE[dj] = 0; DATE[dj] = -1; }
  const members = regroup(i, p >= 0 ? p : -1);
  if (real) mourn(i, r, p, dj, why);
  orphans(members, i);
  r.i = -1; deadQ.push(r.u);
  if (deadQ.length > 4000) recs.delete(deadQ.shift());     // forget the oldest departed (keeps memory bounded)
});
function addLoss(x, u, rel) { const r = R(x); r.loss.push({u, rel, t: C.time}); if (r.loss.length > 4) r.loss.shift(); }
function mourn(i, r, p, dj, why) {
  const fn = C.first(i), age = Math.floor(r.da), sx = P.sex[i];
  const kids = alives(r.k), parents = alives(r.p), sibs = alives(siblingsU(i)), gk = alives(grandkidsU(i));
  const grieve = (j, amt, text, imp) => { MOOD[j] -= amt; P.flags[j] |= GRIEF; remember(j, text, imp); };
  if (p >= 0) { const pr = R(p); pr.wid = {u: r.u, t: C.time}; pr.m = null; addLoss(p, r.u, r.m ? spouseW(sx) : 'partner');
    grieve(p, 9, `I lost my ${r.m ? spouseW(sx) : 'partner'} ${fn}. I miss ${fn} every day.`, 10); }
  if (dj >= 0) grieve(dj, 6, `${fn}, who I was seeing, passed away. I'm heartbroken.`, 8);
  for (const k of kids) { addLoss(k, r.u, parentW(sx)); grieve(k, 7, `My ${parentW(sx)} ${fn} passed away. I miss ${fn} so much.`, 9); }
  for (const q of parents) { addLoss(q, r.u, childW(sx)); grieve(q, 10, `My ${childW(sx)} ${fn} passed away. No parent should have to face that.`, 10); }
  for (const s of sibs) { addLoss(s, r.u, sibW(sx)); grieve(s, 5, `My ${sibW(sx)} ${fn} passed away.`, 8); }
  for (const g of gk) if (P.age[g] >= 4) grieve(g, 3, `My ${gpW(sx)} ${fn} passed away.`, 7);
  const friends = C.friendsOf(i).slice(0, 6);
  for (const f of friends) if (f !== p && !kids.includes(f)) grieve(f, 2, `My friend ${C.name(i)} passed away.`, 5);
  // inheritance: partner first, then children, otherwise the city
  const money = Math.max(0, P.money[i]); P.money[i] = 0;
  const adults = kids.filter(k => P.age[k] >= 18), heirs = p >= 0 ? [p] : adults.length ? adults : kids;
  if (money > 0) {
    if (heirs.length) { const share = money / heirs.length; for (const h of heirs) { P.money[h] += share; if (share >= 300) remember(h, `I inherited $${Math.round(share).toLocaleString()} from ${fn}.`, 3); } }
    else if (C.econ && typeof C.econ.funds === 'number') C.econ.funds += money;
  }
  // stats
  S.deaths++; S.today.d++; S.ages.push(r.da); if (S.ages.length > 400) S.ages.shift();
  const cause = /old age/.test(why) ? 'old age' : /accident/.test(why) ? 'accident' : 'illness'; S.causes[cause] = (S.causes[cause] || 0) + 1;
  // the funeral, tomorrow at 11 AM
  const att = [p, dj, ...kids, ...parents, ...sibs, ...gk.filter(g => P.age[g] >= 8), ...friends].filter(j => j >= 0).map(j => U[j]);
  const venue = funeralVenue(i);
  if (venue >= 0 && funerals.length < 40) funerals.push({u: r.u, n: r.n, venue, att: [...new Set(att)].slice(0, 16), day: C.day() + 1});
  // obituary
  const how = cause === 'old age' ? 'peacefully' : cause === 'accident' ? 'after an accident' : 'after an illness';
  const job = C.jobTitle(i), life = age < 18 ? `${fn} was only ${age}` : job === 'retired' ? `${fn} was enjoying retirement` : job === 'looking for work' ? `${fn} loved Brightwater` : `${fn} worked as ${aJob(i)}`;
  const sv = []; if (p >= 0) { sv.push(' and is survived by ', who(p)); if (kids.length) sv.push(` and ${kidsW(kids.length)}`); }
  else if (kids.length) { sv.push(' and is survived by '); kids.slice(0, 3).forEach((k, n) => { if (n) sv.push(n === Math.min(3, kids.length) - 1 ? ' and ' : ', '); sv.push(who(k)); }); if (kids.length > 3) sv.push(` and ${num(kids.length - 3)} more`); }
  if (gk.length) sv.push(`${sv.length ? ',' : ' and leaves'} ${num(gk.length)} grandchild${gk.length > 1 ? 'ren' : ''}`);
  note('death', [`<b>${esc(r.n)}</b> (${age}) passed away ${how}. ${life}`, ...sv, '.']);
}
/* Children left without a grown-up at home go to live with family, or a kind foster family. */
function orphans(members, dead) {
  const home = P.home[dead];
  const kids = members.filter(j => P.alive[j] && P.age[j] < 18 && P.home[j] === home);
  if (!kids.length || members.some(j => P.alive[j] && P.age[j] >= 18 && P.home[j] === home)) return;
  const cands = [];
  for (const k of kids) { cands.push(...siblingsU(k)); for (const pu of R(k).p) { const pr = recs.get(pu); if (pr) cands.push(...pr.p); } }
  let g = -1, rel = 'a kind foster family';
  for (const u of cands) { const j = idx(u); if (j >= 0 && P.age[j] >= 21 && P.age[j] < 85 && room(P.home[j]) >= kids.length) { g = j; rel = grandU(kids[0]).includes(u) ? `my ${gpW(P.sex[j])}` : `my ${sibW(P.sex[j])}`; break; } }
  for (let s = 0; g < 0 && s < 400 && C.count; s++) { const j = C.ri(0, C.count - 1); if (P.alive[j] && STAGE[j] === 3 && P.age[j] >= 28 && P.age[j] < 60 && room(P.home[j]) >= kids.length) g = j; }
  if (g < 0) return;
  for (const k of kids) { moveHouse(k, P.home[g], P.household[g]); remember(k, `I went to live with ${rel}, ${C.name(g)}.`, 8); }
  remember(g, `${list(kids.map(k => C.first(k)))} came to live with us.`, 7);
  note('family', [who(g), ' welcomed ', ...kids.flatMap((k, n) => n ? [n === kids.length - 1 ? ' and ' : ', ', who(k)] : [who(k)]), ' into their home.'], true, g);
}
function runFunerals() {
  const d = C.day(), keep = [];
  for (const f of funerals) {
    if (f.day > d) { keep.push(f); continue; }
    if (!C.B[f.venue]) continue;
    const label = `at ${f.n}'s funeral`, where = C.bLabel(C.B[f.venue]); let n = 0;
    for (const u of f.att) { const j = idx(u); if (j < 0 || (P.act[j] === A.sleep && !P.moving[j]) || P.flags[j] & SICK) continue;
      C.startPlan(j, {act: 'social', b: f.venue, dur: 120, label}); n++;
      remember(j, `We said goodbye to ${f.n} at ${where}.`, 4); }
    note('funeral', [`Family and friends gathered at ${esc(where)} to say goodbye to <b>${esc(f.n)}</b>${n ? ` (${n} came)` : ''}.`], n >= 3);
  }
  funerals.length = 0; funerals.push(...keep);
}

/* ============================================================================
   Family queries and life stories
   ============================================================================ */
L.family = i => {
  if (!C.alive(i)) return {partner: -1, kids: [], parents: [], siblings: [], grandparents: [], grandkids: [], dating: -1, status: ''};
  return {partner: partnerOf(i), kids: livingKids(i), parents: alives(parentsU(i)), siblings: alives(siblingsU(i)),
    grandparents: alives(grandU(i)), grandkids: alives(grandkidsU(i)), dating: datingOf(i), status: sameStatusLabel(i)};
};
L.birthdayIn = i => (1 - (P.age[i] % 1)) * L.yearDays;
const kidList = ks => list(ks.map(k => `${C.first(k)} (${Math.floor(P.age[k])})`));
L.story = i => {
  if (!C.alive(i)) return '';
  const r = R(i), f = L.family(i), age = Math.floor(P.age[i]), fn = C.first(i), out = [];
  const origin = r.orig === 'born' ? (r.b >= 0 ? `was born ${r.where ? 'at ' + r.where : 'in Brightwater'} in year ${L.year(r.b)}` : 'was born and raised in Brightwater')
    : r.orig === 'adopted' ? `was adopted by a Brightwater family ${when(r.movedT)}`
    : r.orig === 'moved' ? `moved to Brightwater ${when(r.movedT)}` : 'grew up in Brightwater';
  out.push(`${C.name(i)}, ${age}, ${origin}.`);
  const love = [];
  if (f.partner >= 0) love.push(STAGE[i] === 3 && r.m ? `Married ${C.first(f.partner)} ${when(r.m.t)}` : `Lives with ${C.first(f.partner)}`);
  else if (f.dating >= 0) love.push(`Is dating ${C.first(f.dating)}`);
  else if (r.wid) love.push(`Lost ${firstU(r.wid.u)}, the love of ${fn}'s life, ${when(r.wid.t)}`);
  else if (r.div) love.push('Is divorced');
  if (f.kids.length) love.push(`${love.length ? 'has' : 'Has'} ${kidsW(f.kids.length)}: ${kidList(f.kids.slice(0, 4))}`);
  if (f.grandkids.length) love.push(`${num(f.grandkids.length)} grandchild${f.grandkids.length > 1 ? 'ren' : ''}`);
  if (love.length) out.push(love.join(', ') + '.');
  const w = C.B[P.work[i]];
  out.push(age < 5 ? 'Still little, and the centre of the family.' : age < 18 ? 'Goes to school.' : w ? `Works as ${aJob(i)} at ${C.bLabel(w)}.`
    : r.retT || age >= 65 ? 'Is retired now.' : 'Is looking for work.');
  const lost = r.loss.filter(l => !r.wid || l.u !== r.wid.u).slice(-2);
  if (lost.length) out.push('Lost ' + list(lost.map(l => `a ${l.rel}, ${firstU(l.u)}, ${when(l.t)}`)) + '.');
  if (P.flags[i] & PREG) out.push('Expecting a baby.');
  return out.join(' ');
};

/* ============================================================================
   Talking: richer AI prompts, phrasebook answers from real data, remembering the player
   ============================================================================ */
function familyFacts(i) {
  const f = L.family(i), r = R(i), o = [];
  if (f.partner >= 0) o.push(`${STAGE[i] === 3 ? `married to your ${spouseW(P.sex[f.partner])}` : 'living with your partner'} ${C.name(f.partner)} (${Math.floor(P.age[f.partner])})`);
  else if (f.dating >= 0) o.push(`dating ${C.name(f.dating)}`);
  else if (P.age[i] >= 18) o.push(r.wid ? `widowed (${firstU(r.wid.u)} died ${when(r.wid.t)})` : r.div ? 'divorced' : 'single');
  if (f.kids.length) o.push(`children: ${kidList(f.kids.slice(0, 5))}`);
  if (f.grandkids.length) o.push(`${f.grandkids.length} grandchildren`);
  if (f.parents.length) o.push(`parents: ${list(f.parents.map(j => `your ${parentW(P.sex[j])} ${C.first(j)} (${Math.floor(P.age[j])})`))}`);
  for (const l of r.loss.slice(-2)) o.push(`your ${l.rel} ${firstU(l.u)} died ${when(l.t)}`);
  if (f.siblings.length) o.push(`siblings: ${list(f.siblings.slice(0, 3).map(j => C.first(j)))}`);
  return o.join('; ') || 'no family in town';
}
C.on('persona', i => {
  if (!C.alive(i)) return null;
  const o = info(i), out = [`Your family: ${familyFacts(i)}.`];
  const mem = topMem(i, 5); if (mem.length) out.push('Things you remember: ' + mem.map(m => m.text).join(' '));
  const h = [];
  if (P.flags[i] & PREG) h.push(`you are expecting a baby in about ${days(Math.max(0, DUE[i] - C.time) / 1440)}`);
  if (P.flags[i] & SICK) h.push(SEV[i] === 2 ? 'you have the flu' : 'you have a cold');
  if (P.flags[i] & GRIEF) h.push('you are grieving and feel sad');
  if (P.health[i] < 45) h.push('your health is poor');
  h.push(`your birthday is in ${days(L.birthdayIn(i))} (you'll be ${Math.floor(P.age[i]) + 1})`);
  out.push('Also: ' + h.join(', ') + '.');
  const fr = C.friendsOf(i).slice(0, 3); if (fr.length) out.push(`Friends: ${list(fr.map(C.name))}.`);
  const need = P.food[i] < 30 ? 'food' : P.energy[i] < 25 ? 'sleep' : P.social[i] < 25 ? 'company' : P.fun[i] < 25 ? 'some fun' : '';
  if (need) out.push(`What you want most right now: ${need}.`);
  if ((o.talkN || 0) > 1) out.push(`You have talked with this stranger ${o.talkN - 1} time${o.talkN > 2 ? 's' : ''} before and recognise them.`);
  return out;
});
function familyReply(i) {
  const f = L.family(i), r = R(i), o = [];
  if (P.age[i] < 18) {
    o.push(f.parents.length ? `I live with my ${list(f.parents.map(j => `${parentW(P.sex[j])} ${C.first(j)}`))}.` : 'It’s complicated. I live with people who look after me.');
    if (f.siblings.length) o.push(`And my ${f.siblings.length > 1 ? 'siblings' : sibW(P.sex[f.siblings[0]])} ${list(f.siblings.slice(0, 3).map(j => C.first(j)))}.`);
  } else {
    if (f.partner >= 0) o.push(STAGE[i] === 3 && r.m ? `I'm married to ${C.first(f.partner)}, ${Math.max(1, Math.round((C.time - r.m.t) / YEAR()))} years now.` : `I live with my partner ${C.first(f.partner)}.`);
    else if (f.dating >= 0) o.push(`I'm seeing someone, ${C.first(f.dating)}.`);
    else if (r.wid) o.push(`I lost ${firstU(r.wid.u)} ${when(r.wid.t)}. I still talk to ${firstU(r.wid.u)} sometimes.`);
    if (f.kids.length) o.push(`${f.partner >= 0 ? 'We have' : 'I have'} ${kidsW(f.kids.length)}: ${kidList(f.kids.slice(0, 4))}.`);
    else if (P.flags[i] & PREG) o.push('Our first baby is on the way!');
    if (f.grandkids.length) o.push(`And ${num(f.grandkids.length)} grandchild${f.grandkids.length > 1 ? 'ren' : ''}!`);
    if (!o.length) o.push(f.parents.length ? `It's just me, and my ${list(f.parents.map(j => parentW(P.sex[j])))} across town.` : "It's just me these days.");
  }
  o.push(P.flags[i] & GRIEF ? 'It’s been a hard time for us lately.' : mood(i, 'They mean everything to me.', 'Family can be complicated.'));
  return o.slice(0, 3).join(' ');
}
function loveReply(i) {
  if (P.age[i] < 18) return C.pick(['Ew, I’m just a kid!', 'I’m way too young for that stuff.', 'Romance? I’d rather talk about school.']);
  const f = L.family(i), r = R(i);
  if (f.partner >= 0) return STAGE[i] === 3 ? `I married ${C.first(f.partner)} ${when(r.m ? r.m.t : RELT[i])}. ${mood(i, 'Best decision I ever made.', 'Marriage takes work, you know.')}` : `${C.first(f.partner)} and I live together. Maybe we'll get married one day!`;
  if (f.dating >= 0) return `I'm seeing ${C.first(f.dating)}. It's still early, but I really like them.`;
  if (r.wid) return `My ${r.loss.find(l => l.u === r.wid.u)?.rel || 'partner'} ${firstU(r.wid.u)} passed away ${when(r.wid.t)}. I'm not ready to look for anyone new.`;
  return r.div ? 'I’m divorced. I’m taking things slowly.' : C.pick(['Single! If you know someone nice, tell me.', 'No one special right now. I keep hoping.', "I'm single, and that's okay for now."]);
}
function kidsReply(i) {
  const f = L.family(i);
  if (P.age[i] < 18) return 'Kids? I am a kid!';
  if (P.flags[i] & PREG) return `We have a baby on the way, due in about ${days(Math.max(0, DUE[i] - C.time) / 1440)}!`;
  if (!f.kids.length) { const lost = R(i).loss.find(l => l.rel === 'son' || l.rel === 'daughter'); return lost ? `I lost my ${lost.rel} ${firstU(lost.u)}. I think about them every day.` : P.age[i] < 40 && f.partner >= 0 ? "Not yet. Maybe one day soon." : 'No kids. My friends are my family.'; }
  const k = f.kids[0];
  return `${kidsW(f.kids.length)[0].toUpperCase() + kidsW(f.kids.length).slice(1)}: ${kidList(f.kids.slice(0, 4))}. ${P.age[k] < 5 ? `${C.first(k)} keeps us up at night!` : P.age[k] < 18 ? `${C.first(k)} is doing well at school.` : `${C.first(k)} is all grown up now.`}${f.grandkids.length ? (f.grandkids.length === 1 ? ' And I have a grandchild!' : ` And ${num(f.grandkids.length)} grandchildren!`) : ''}`;
}
function parentsReply(i) {
  const r = R(i), alive = alives(r.p), dead = r.p.filter(u => idx(u) < 0 && recs.get(u));
  const o = alive.map(j => `My ${parentW(P.sex[j])} ${C.first(j)} is ${Math.floor(P.age[j])}${P.home[j] === P.home[i] ? ' and we live together' : ''}.`);
  for (const u of dead) { const pr = recs.get(u); if (!pr.gone) o.push(`My ${parentW(pr.s)} ${pr.n.split(' ')[0]} passed away ${when(pr.d)}. I miss ${pr.n.split(' ')[0]}.`); }
  const gp = alives(grandU(i)); if (gp.length && o.length < 3) o.push(`My ${gpW(P.sex[gp[0]])} ${C.first(gp[0])} is still around too.`);
  return o.length ? o.slice(0, 3).join(' ') : 'My parents live far away from Brightwater. We call each other on Sundays.';
}
function siblingsReply(i) {
  const s = alives(siblingsU(i));
  return s.length ? `I have ${s.length === 1 ? `a ${sibW(P.sex[s[0]])}` : num(s.length) + ' siblings'}: ${kidList(s.slice(0, 4))}.` : "I'm an only child here in Brightwater.";
}
function ageReply(i) {
  const a = Math.floor(P.age[i]), b = L.birthdayIn(i);
  return `I'm ${a}. ${b < 1 ? `My birthday's ${b < .5 ? 'today, almost' : 'tomorrow'}!` : `My birthday is in ${days(b)}, I'll be ${a + 1}.`}${a >= 80 ? ' Not bad, eh?' : ''}`;
}
function healthReply(i) {
  if (P.flags[i] & PREG) return `I'm expecting! The baby is due in about ${days(Math.max(0, DUE[i] - C.time) / 1440)}.`;
  if (P.flags[i] & SICK) return SEV[i] === 2 ? 'I’ve got the flu. Everything aches.' : 'Just a cold. Lots of tea and tissues.';
  const h = P.health[i];
  return h > 80 ? 'Fit as a fiddle, thanks!' : h > 55 ? 'Not bad. A few aches here and there.' : P.age[i] > 65 ? 'My body isn’t what it used to be, but I manage.' : 'Honestly, not great. I should see a doctor.';
}
function lossReply(i) {
  const r = R(i), l = r.loss[r.loss.length - 1];
  if (!l) return 'Thankfully, everyone I love is still here.';
  return `${P.flags[i] & GRIEF ? 'It still hurts. ' : ''}I lost my ${l.rel}, ${firstU(l.u)}, ${when(l.t)}. ${P.flags[i] & GRIEF ? 'Some days are harder than others.' : 'I think about them often.'}`;
}
function plansReply(i) {
  const a = P.age[i], f = L.family(i), r = R(i);
  if (a < 12) return `When I grow up I want to be a ${C.pick(Object.values(C.jobNames || {nurse: 'nurse'}))}!`;
  if (a < 18) return `I turn 18 in ${days((18 - a) * L.yearDays)}. Then I'll get a job and my own place!`;
  if (P.flags[i] & PREG) return 'Getting ready for the baby! The nursery is almost done.';
  if (f.dating >= 0) return `Things with ${C.first(f.dating)} are going well. Maybe we'll move in together.`;
  if (f.partner >= 0 && STAGE[i] === 2) return `I hope ${C.first(f.partner)} and I get married one day.`;
  if (f.partner >= 0 && !f.kids.length && a < 42) return `${C.first(f.partner)} and I are thinking about starting a family.`;
  if (a >= 65) return f.grandkids.length ? 'Spending time with my grandchildren, that’s my plan.' : 'Enjoy my days in the park and see my friends.';
  if (f.partner < 0) return 'Honestly? I’d love to meet someone special.';
  if (P.work[i] < 0) return 'First, find a job. Then we’ll see.';
  return f.kids.length ? `Watching ${C.first(f.kids[0])} grow up. And maybe a holiday.` : 'Work hard, save up, maybe buy a bigger place.';
}
/* The life story in the citizen's own words, for the phrasebook. */
function storyMe(i) {
  const r = R(i), f = L.family(i), o = [], w = C.B[P.work[i]];
  o.push(r.orig === 'moved' ? `I moved here ${when(r.movedT)}.` : r.orig === 'adopted' ? 'I was adopted, and Brightwater became my home.' : 'I was born and raised right here in Brightwater.');
  if (f.partner >= 0) o.push(STAGE[i] === 3 && r.m ? `I married ${C.first(f.partner)} ${when(r.m.t)}${f.kids.length ? ` and we have ${kidsW(f.kids.length)}` : ''}.` : `I live with ${C.first(f.partner)}.`);
  else if (r.wid) o.push(`I lost ${firstU(r.wid.u)}, the love of my life, ${when(r.wid.t)}.`);
  else if (f.kids.length) o.push(`I have ${kidsW(f.kids.length)}.`);
  o.push(P.age[i] < 18 ? 'Right now it’s mostly school and friends.' : w ? `I work as ${aJob(i)} at ${C.bLabel(w)}.` : P.age[i] >= 65 ? 'These days I’m retired.' : 'I’m looking for work at the moment.');
  return o.join(' ');
}
function memoryReply(i) {
  const m = topMem(i, 3); if (!m.length) return 'Nothing special comes to mind.';
  const x = C.pick(m); return `I'll never forget this: ${x.text}${x.t >= 0 ? ` That was in year ${L.year(x.t)}.` : ''}`;
}
C.on('replies', (i, t) => {
  if (!C.alive(i)) return null;
  if (/\bfamil(y|ies)\b/.test(t)) return familyReply(i);
  if (/\b(wife|husband|partner|spouse|married|marry|wedding|girlfriend|boyfriend|dating|single|love|romance|crush)\b/.test(t)) return loveReply(i);
  if (/\b(kids?|children|child|sons?|daughters?|bab(y|ies)|grandkids?|grandchild(ren)?)\b/.test(t)) return kidsReply(i);
  if (/\b(parents?|mom|mum|mother|dad|father|grand(ma|pa|mother|father|parents?))\b/.test(t)) return parentsReply(i);
  if (/\b(brothers?|sisters?|siblings?)\b/.test(t)) return siblingsReply(i);
  if (/\bbirthday\b|how old|\bage\b/.test(t)) return ageReply(i);
  if (/\b(sick|ill|health|healthy|cold|flu|doctor|hospital|pregnant|expecting)\b/.test(t)) return healthReply(i);
  if (/\b(died|death|dead|passed|funeral|grief|grieving|miss|loss|lost)\b/.test(t)) return lossReply(i);
  if (/\b(future|plans?|dreams?|goals?|next year)\b/.test(t)) return plansReply(i);
  if (/(life story|your life|yourself|about you|your story|grow up|grew up|childhood)/.test(t)) return storyMe(i);
  if (/\b(remember|memory|memories|best day|happiest)\b/.test(t)) return memoryReply(i);
  return null;
});
/* The citizen remembers meeting the player (once per conversation). */
function heard(i, text) {
  if (!C.alive(i)) return; const o = info(i);
  if (!o.talkT || C.time - o.talkT > 180) {
    o.talkN = (o.talkN || 0) + 1;
    const fam = /famil|kid|child|partner|wife|husband|mother|father|parent|son|daughter/i.test(text);
    remember(i, o.talkN > 1 ? 'That friendly stranger stopped to chat with me again.' : fam ? 'A stranger stopped me in the street and asked about my family.' : 'I had a nice chat with a stranger in the street.', 3);
  }
  o.talkT = C.time;
}
function wrapTalk() {
  const prev = C.onTalk; if (prev && prev._lives) return;
  const f = (i, text, reply) => { if (prev) { try { prev(i, text, reply); } catch (e) { console.error('onTalk', e); } } try { heard(i, text); } catch (e) { console.error('lives heard', e); } };
  f._lives = 1; C.onTalk = f;
}
wrapTalk();
/* Promotions, firings, inventions from other modules become memories (only when the line names the person). */
C.on('event', (html, kind, w) => {
  if ((kind !== 'money' && kind !== 'idea') || typeof w !== 'number' || !C.alive(w)) return;
  const txt = String(html).replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim(); if (!txt || !txt.includes(C.first(w))) return;
  const imp = /promot/i.test(txt) ? 6 : /fired|laid off|let go|lost (his|her|their) job/i.test(txt) ? 7 : /hired|new job|founded|started a (business|company)|invent/i.test(txt) || kind === 'idea' ? 6 : 0;
  if (imp) remember(w, txt.slice(0, 140), imp);
});

/* ============================================================================
   Saving and loading. The engine saves P (ages, flags, partners...) and C.info (memories);
   we save our typed arrays (up to C.count, as base64), the family records (as compact
   tuples), stats, feed, pending weddings and funerals, all exactly.
   ============================================================================ */
const ARR = {U, STAGE, DATE, RELT, DUE, DAD, SICKT, SEV, IMMUNE, MOOD, ORIENT};
const enc = a => { const u = new Uint8Array(a.buffer, 0, Math.min(C.count, MAX) * a.BYTES_PER_ELEMENT); let s = '';
  for (let k = 0; k < u.length; k += 0x8000) s += String.fromCharCode.apply(null, u.subarray(k, k + 0x8000)); return btoa(s); };
const dec = (a, str) => { if (typeof str !== 'string') return; const b = atob(str), n = Math.min(b.length, a.byteLength), u = new Uint8Array(a.buffer);
  for (let k = 0; k < n; k++) u[k] = b.charCodeAt(k); };
const fx = x => (Number.isFinite(x) ? x : 0);
const pairs = a => { const o = []; for (let k = 0; k < a.length; k++) if (typeof a[k] === 'number') o.push(k, fx(a[k])); return o; };   // sparse [index, value, ...]
const unpairs = (a, src) => { a.length = 0; if (Array.isArray(src)) for (let k = 0; k + 1 < src.length; k += 2) a[src[k]] = src[k + 1]; };
/* A record is a tuple; fields that are usually empty come last and trailing empties are left out.
   The name is kept only for the departed (the living use their current name). */
const RDEF = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, -1];
function packRec(r) {
  const dead = !(r.i >= 0 && P.alive[r.i] && U[r.i] === r.u);
  const a = [r.u, dead ? -1 : r.i, r.s, r.p, r.k, fx(r.b), r.orig === 'grew' ? 0 : r.orig, fx(r.movedT), fx(r.job), r.m ? [r.m.u, fx(r.m.t)] : 0,
    dead || r.n !== C.name(r.i) ? r.n : 0, fx(r.d), fx(r.da), r.why || 0, r.loss.length ? r.loss.flatMap(l => [l.u, l.rel, fx(l.t)]) : 0, r.ex, r.div ? 1 : 0,
    r.wid ? [r.wid.u, fx(r.wid.t)] : 0, fx(r.retT), r.where || 0, r.gone ? 1 : r.gone === false ? 0 : -1];
  let n = a.length; while (n > 5 && a[n - 1] === RDEF[n - 1]) n--;
  a.length = n; return a;
}
function unpackRec(a) {
  const loss = [], l = Array.isArray(a[14]) ? a[14] : []; for (let k = 0; k + 2 < l.length; k += 3) loss.push({u: l[k], rel: l[k + 1], t: l[k + 2]});
  const i = a[1] == null ? -1 : a[1] | 0;
  const r = {u: a[0], n: a[10] ? String(a[10]) : i >= 0 ? C.name(i) : 'someone', i, s: a[2] | 0, p: Array.isArray(a[3]) ? a[3] : [], k: Array.isArray(a[4]) ? a[4] : [],
    b: +a[5] || 0, d: +a[11] || 0, da: +a[12] || 0, why: a[13] || '', orig: a[6] || 'grew', m: a[9] ? {u: a[9][0], t: a[9][1]} : null, loss,
    ex: a[15] | 0, div: !!a[16], wid: a[17] ? {u: a[17][0], t: a[17][1]} : null, movedT: +a[7] || 0, job: +a[8] || 0, retT: +a[18] || 0, where: a[19] || ''};
  if (a[20] === 1) r.gone = true; else if (a[20] === 0) r.gone = false;
  return r;
}
function countBands() {
  bandsM.fill(0); bandsF.fill(0);
  for (let i = 0; i < C.count; i++) if (P.alive[i]) { const a = P.age[i], band = a >= 100 ? 10 : (a / 10) | 0; if (P.sex[i]) bandsF[band]++; else bandsM[band]++; }
}
function resetAll() {
  for (const k in ARR) ARR[k].fill(0); DATE.fill(-1);
  recs.clear(); nextU = 1; deadQ.length = 0; newcomers.length = 0; feed.length = 0; weddings.length = 0; funerals.length = 0;
  inf.length = 0; lastV.length = 0; birthsAt.length = 0;
  Object.assign(S, {births: 0, deaths: 0, weddings: 0, separations: 0, adoptions: 0, today: {b: 0, d: 0, w: 0}, hist: [], ages: [], causes: {}});
}
/* A birth plan's onArrive is a function, which the save drops: put it back. */
function relinkPlans() { for (const [, p] of C.plans) if (p && p.lives === 'birth' && !p.onArrive) p.onArrive = (j, bb) => { deliver(j, bb); }; }
C.on('save', mods => {
  try {
    const arr = {}; for (const k in ARR) arr[k] = enc(ARR[k]);
    const rs = []; for (const r of recs.values()) rs.push(packRec(r));
    mods.lives = {v: 1, yd: L.yearDays, rates: Object.assign({}, L.rates), nextU, n: C.count, arr, recs: rs, deadQ: deadQ.slice(), newcomers: newcomers.slice(),
      S: {births: S.births, deaths: S.deaths, weddings: S.weddings, separations: S.separations, adoptions: S.adoptions, today: Object.assign({}, S.today),
        hist: S.hist.slice(), ages: S.ages.slice(), causes: Object.assign({}, S.causes)},
      feed: feed.map(e => ({t: e.t, kind: e.kind, parts: e.parts.map(x => typeof x === 'string' ? x : {u: x.u})})),
      weddings: weddings.map(w => ({ua: w.ua, ub: w.ub})), funerals: funerals.map(f => ({u: f.u, n: f.n, venue: f.venue, att: f.att.slice(), day: f.day})),
      inf: pairs(inf), lastV: pairs(lastV), birthsAt: pairs(birthsAt), now: Object.assign({}, L.now), vac: vacancy, season};
  } catch (e) { console.error('lives save', e); }
});
let loaded = false;
C.on('load', mods => {
  loaded = false; const s = mods && mods.lives;
  if (!s || s.v !== 1) return;            // an older save: 'start' rebuilds families from what the engine restored
  try {
    resetAll();
    if (+s.yd > 0) L.yearDays = +s.yd;
    if (s.rates) for (const k in L.rates) if (typeof s.rates[k] === 'number') L.rates[k] = s.rates[k];
    for (const k in ARR) dec(ARR[k], s.arr && s.arr[k]);
    for (let i = C.count; i < MAX; i++) DATE[i] = -1;
    let mu = 0;
    for (const a of s.recs || []) { if (!Array.isArray(a)) continue; const r = unpackRec(a); if (!r.u) continue; if (r.i >= 0 && !(P.alive[r.i] && U[r.i] === r.u)) r.i = -1; recs.set(r.u, r); if (r.u > mu) mu = r.u; }
    nextU = Math.max(+s.nextU || 1, mu + 1);
    for (const u of s.deadQ || []) if (recs.has(u)) deadQ.push(u);
    for (const u of s.newcomers || []) newcomers.push(u);
    const st = s.S || {};
    for (const k of ['births', 'deaths', 'weddings', 'separations', 'adoptions']) S[k] = +st[k] || 0;
    S.today = Object.assign({b: 0, d: 0, w: 0}, st.today); S.hist = Array.isArray(st.hist) ? st.hist : []; S.ages = Array.isArray(st.ages) ? st.ages : []; S.causes = st.causes || {};
    if (Array.isArray(s.feed)) feed.push(...s.feed.filter(e => e && Array.isArray(e.parts)).slice(0, 80));
    if (Array.isArray(s.weddings)) weddings.push(...s.weddings);
    if (Array.isArray(s.funerals)) funerals.push(...s.funerals.filter(f => f && Array.isArray(f.att)));
    unpairs(inf, s.inf); unpairs(lastV, s.lastV); unpairs(birthsAt, s.birthsAt);
    if (s.now) L.now = Object.assign({sick: 0, pregnant: 0, grieving: 0, couples: 0}, s.now);
    if (typeof s.vac === 'number') vacancy = s.vac; if (typeof s.season === 'number') season = s.season;
    // anyone alive without a record (should not happen) gets one now
    for (let i = 0; i < C.count; i++) if (P.alive[i]) { const r = recs.get(U[i]); if (!r) { reg(i, 'grew'); orient(i, U[i]); } else r.i = i; }
    relinkPlans(); resT = jobT = null; started = true; loaded = true;
  } catch (e) { console.error('lives load', e); resetAll(); loaded = false; }
});
/* An older save without our part: rebuild sensible lives from the engine's citizens. */
function rebuildOld() {
  resetAll();
  const Y = YEAR(), now = C.time, all = []; let whole = 0;
  for (let i = 0; i < C.count; i++) if (P.alive[i]) { all.push(i); if (P.age[i] % 1 === 0) whole++; }
  const spread = whole > all.length / 2;                          // ages never spread out: spread birthdays over the year
  for (const i of all) {
    if (spread) P.age[i] = Math.min(P.age[i] + C.rand() * .98, 104);
    const adult = P.age[i] >= 18, r = reg(i, adult && C.rand() < .45 ? 'moved' : 'grew'); orient(i, r.u); RELT[i] = now;
    if (r.orig === 'moved') r.movedT = now - C.ri(1, Math.max(1, Math.floor(P.age[i] - 18))) * Y;
    if (P.work[i] >= 0) r.job = now - C.rand() * Math.max(0, P.age[i] - 18) * Y * .5 - 1;
    if (P.flags[i] & SICK) { SEV[i] = 1; SICKT[i] = now + (.3 + C.rand()) * 1440; }
    if (P.flags[i] & GRIEF) MOOD[i] = -3;
  }
  for (const i of all) if (P.flags[i] & PREG) {
    const p = partnerOf(i); if (p >= 0 && P.sex[i] === 1) { DUE[i] = now + C.rand() * .75 * Y; DAD[i] = U[p]; } else P.flags[i] &= ~PREG;
  }
  started = false; inferFamilies(all); started = true;
  let res = 0, used = 0; for (const b of C.B) if (b && b.res > 0 && !b.site) { res += b.res; used += b.residents; }
  vacancy = res ? 1 - used / res : 0; season = C.temp < 8 ? 2.2 : C.temp < 14 ? 1.4 : .7;
  if (!(C.byType.cemetery || []).some(id => C.B[id])) try { placeCemetery(); } catch (e) { console.error('lives cemetery', e); }
  relinkPlans();
}

/* ============================================================================
   UI: Person "Life" section, Place notes, Lives tab, chips
   ============================================================================ */
const box = 'display:inline-block;border:1px solid var(--line);border-radius:8px;padding:3px 8px;margin:2px;font-size:12px;background:var(--chip)';
function personU(u, extra = '') {
  const j = idx(u), r = recs.get(u); if (!r) return '';
  if (j >= 0) return `<span style="${box}">${C.link(j)} <span class="muted">${Math.floor(P.age[j])}${extra}</span></span>`;
  return `<span style="${box};opacity:.75">${esc(r.n)} <span class="muted">${r.gone ? 'moved away' : `died at ${Math.floor(r.da)}`}</span></span>`;
}
function healthText(i) {
  const o = [];
  if (P.flags[i] & PREG) o.push(`expecting a baby (due in ${days(Math.max(0, DUE[i] - C.time) / 1440)})`);
  if (P.flags[i] & SICK) o.push(SEV[i] === 2 ? 'has the flu' : 'has a cold');
  if (P.flags[i] & GRIEF) o.push('grieving');
  const h = P.health[i]; o.push(h > 80 ? 'in good health' : h > 55 ? 'in fair health' : h > 35 ? 'in poor health' : 'very unwell');
  return o.join(' · ');
}
C.on('personSections', i => {
  if (!C.alive(i)) return '';
  const r = R(i), f = L.family(i), age = Math.floor(P.age[i]), st = sameStatusLabel(i);
  const statusTxt = f.partner >= 0 ? `${st === 'married' ? 'married to' : 'living with'} ${C.link(f.partner)}${r.m ? (r.m.t >= 0 ? ` since year ${L.year(r.m.t)}` : ` for ${Math.max(1, Math.round((C.time - r.m.t) / YEAR()))} years`) : ''}`
    : f.dating >= 0 ? `dating ${C.link(f.dating)}` : st === 'widowed' ? `widowed (lost ${esc(firstU(r.wid.u))} ${when(r.wid.t)})` : st;
  const famRow = (label, us, ex) => us.length ? `<p style="margin:4px 0"><span class="muted">${label}</span><br>${us.slice(0, 8).map(u => personU(u, ex ? ex(u) : '')).join('')}</p>` : '';
  const mem = L.memories(i).slice().reverse();
  return `<h3>Life</h3>
  <p><b>Age</b> ${age} · birthday in ${days(L.birthdayIn(i))} <span class="muted">(1 year = ${L.yearDays} days)</span></p>
  <p><b>Love</b> ${statusTxt}</p>
  <p><b>Health</b> ${healthText(i)}</p>
  ${famRow('Parents', r.p)}${famRow('Children', r.k)}${famRow('Brothers and sisters', siblingsU(i))}${famRow('Grandchildren', grandkidsU(i))}
  <h3>Life story</h3><p>${esc(L.story(i))}</p>
  <h3>Memories</h3>${mem.length ? `<div class="log">${mem.map(m => `<div><span>${m.t >= 0 ? `Year ${L.year(m.t)} · ` : ''}age ${m.age}</span>${esc(m.text)}</div>`).join('')}</div>` : '<p class="muted">No memories yet.</p>'}`;
});
C.on('placeSections', b => {
  if (b.type === 'cemetery') { const n = S.deaths; const recent = feed.filter(e => e.kind === 'funeral').slice(0, 5);
    return `<h3>A quiet place</h3><p class="muted">${n} people have been laid to rest here since records began.</p>${recent.length ? `<div class="log">${recent.map(e => `<div><span>${C.stamp(e.t)}</span>${render(e.parts)}</div>`).join('')}</div>` : ''}`; }
  if (birthsAt[b.id]) return `<p><b>${birthsAt[b.id]}</b> babies born here.</p>`;
  return '';
});
C.on('stats_chips', () => `<span><b>${S.today.b}</b> born today</span><span><b>${S.today.d}</b> died today</span>`);
C.on('stats', s => { s.births = S.births; s.deaths = S.deaths; });
C.on('stats_panel', () => `<h3>Lives</h3><p class="muted">${S.today.b} born and ${S.today.d} passed away today · ${S.weddings} weddings so far · ${L.now.sick} people are sick. See the Lives tab.</p>`);
function pyramid() {
  let mx = 1; for (let k = 0; k < 11; k++) mx = Math.max(mx, bandsM[k], bandsF[k]);
  let h = `<div style="display:grid;grid-template-columns:minmax(0,1fr) 3.4em minmax(0,1fr);gap:3px 6px;align-items:center;font-size:12px">
    <span class="muted" style="text-align:right">men</span><span></span><span class="muted">women</span>`;
  for (let k = 10; k >= 0; k--) {
    const m = bandsM[k], w = bandsF[k];
    h += `<div style="display:flex;justify-content:flex-end;align-items:center;gap:4px"><span class="muted">${m}</span><i style="display:block;height:10px;border-radius:3px;background:#5b9bd5;width:${(m / mx * 85).toFixed(1)}%"></i></div>
      <span style="text-align:center">${k === 10 ? '100+' : `${k * 10}–${k * 10 + 9}`}</span>
      <div style="display:flex;align-items:center;gap:4px"><i style="display:block;height:10px;border-radius:3px;background:#d0569a;width:${(w / mx * 85).toFixed(1)}%"></i><span class="muted">${w}</span></div>`;
  }
  return h + '</div>';
}
function tree(i) {
  if (!C.alive(i)) return '<p class="muted">Select someone on the map or in the feed to see their family tree.</p>';
  const r = R(i), p = partnerOf(i);
  const row = (label, us, me) => `<div style="text-align:center;margin:4px 0"><div class="muted" style="font-size:11px">${label}</div>${me || ''}${us.slice(0, 10).map(u => personU(u)).join('') || (me ? '' : '<span class="muted" style="font-size:12px">none known</span>')}</div>`;
  const self = `<span style="${box};border-color:var(--acc);font-weight:700">${esc(C.name(i))} <span class="muted">${Math.floor(P.age[i])}</span></span>${p >= 0 ? `<span class="muted"> &amp; </span>${personU(U[p])}` : ''}`;
  return row('Grandparents', grandU(i)) + row('Parents', r.p) + row(`${esc(C.first(i))}${p >= 0 ? ' and partner' : ''}, brothers and sisters`, siblingsU(i), self)
    + row('Children', r.k) + row('Grandchildren', grandkidsU(i));
}
C.addTab('lives', 'Lives', () => {
  const avg = S.ages.length ? S.ages.reduce((a, b) => a + b, 0) / S.ages.length : 0;
  const hist = S.hist.slice(-30), sel = C.selected();
  return `<div class="kpis"><div><b>${S.today.b}</b><span>born today</span></div><div><b>${S.today.d}</b><span>died today</span></div><div><b>${S.today.w}</b><span>weddings today</span></div></div>
  <div class="kpis"><div><b>${S.births.toLocaleString()}</b><span>births in total</span></div><div><b>${S.deaths.toLocaleString()}</b><span>deaths in total</span></div><div><b>${avg ? avg.toFixed(0) : '–'}</b><span>average age at death</span></div></div>
  <p class="muted">${S.weddings} weddings · ${S.separations} separations · ${S.adoptions} adoptions · ${L.now.couples.toLocaleString()} couples · ${L.now.pregnant} expecting · ${L.now.sick} sick.<br>
  Year ${L.year()} of the city. Life speed: 1 year = ${L.yearDays} days.</p>
  <div class="row">${[2, 4, 8, 16].map(v => `<button class="chip${v === L.yearDays ? ' on' : ''}" data-lyd="${v}">1 year = ${v} days</button>`).join('')}</div>
  ${hist.length > 1 ? `<h3>Births (green) and deaths (grey) per day</h3>${C.spark(hist.map(h => h.b), '#3faa6a')}${C.spark(hist.map(h => h.dd), '#8a8f96')}` : ''}
  <h3>People by age</h3>${pyramid()}
  <h3>Family tree${C.alive(sel) ? ` of ${esc(C.name(sel))}` : ''}</h3>${tree(sel)}
  <h3>Recent life events</h3><div class="log">${feed.slice(0, 40).map(e => `<div class="k-life"><span>${C.stamp(e.t)}</span>${render(e.parts)}</div>`).join('') || '<div class="muted">Nothing yet. Give it a day.</div>'}</div>`;
}, {order: 25, onClick: e => { const b = e.target.closest('[data-lyd]'); if (b) { L.yearDays = +b.dataset.lyd; C.refreshPanel(); } }});
})();
