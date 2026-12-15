/* Brightwater city engine.
   Holds the map, buildings, thousands of citizens (struct-of-arrays for speed), the clock,
   daily-life decisions, movement on the street grid, drawing with pan/zoom, the AI brain and the UI shell.
   Feature modules plug in through City.on(...) and City.addDecider(...) before City.start(). See MODULES.md. */
const City=(()=>{
const C={};
/* ================= hooks ================= */
const hooks={init:[],generate:[],start:[],newDay:[],newHour:[],tick:[],citizenTick:[],arrive:[],leave:[],
  persona:[],replies:[],personSections:[],placeSections:[],drawWorld:[],drawOverlay:[],
  buildingAdded:[],buildingRemoved:[],born:[],died:[],event:[],stats:[],click:[],drawStatic:[],stats_panel:[],stats_chips:[],save:[],load:[]};
C.hooks=hooks;
C.on=(name,fn)=>{if(!hooks[name])throw new Error('unknown hook '+name);hooks[name].push(fn);return fn};
const run=(name,...a)=>{for(const f of hooks[name])try{f(...a)}catch(e){console.error('hook',name,e)}};
const collect=(name,...a)=>{const out=[];for(const f of hooks[name]){try{const r=f(...a);if(r!=null&&r!=='')Array.isArray(r)?out.push(...r):out.push(r)}catch(e){console.error('hook',name,e)}}return out};
const firstOf=(name,...a)=>{for(const f of hooks[name]){try{const r=f(...a);if(r!=null&&r!==false)return r}catch(e){console.error('hook',name,e)}}return null};
Object.assign(C,{run,collect,firstOf});

/* ================= helpers ================= */
let seed=20261214;
const rand=()=>{seed|=0;seed=seed+0x6D2B79F5|0;let t=Math.imul(seed^seed>>>15,1|seed);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
const ri=(a,b)=>a+Math.floor(rand()*(b-a+1));
const pick=a=>a[Math.floor(rand()*a.length)];
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cap=s=>s.charAt(0).toUpperCase()+s.slice(1);
const gauss=()=>{let u=0,v=0;while(!u)u=rand();while(!v)v=rand();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v)};
Object.assign(C,{rand,ri,pick,clamp,esc,cap,gauss});
C.getSeed=()=>seed;C.setSeed=v=>{seed=v|0};

/* ================= modifiers =================
   Inventions and policies change the city by multiplying named knobs. Read with C.mod(key).
   Known keys (default 1): walkSpeed, carSpeed, workOutput, foodCost, goodsCost, rent, energyUse,
   happiness, buildSpeed, researchSpeed, health, onlineShopping, socialOnline, birthRate, lifespan. */
C.mods={};
C.mod=k=>C.mods[k]??1;
C.setMod=(source,key,mult)=>{C.modSources=C.modSources||{};(C.modSources[key]=C.modSources[key]||{})[source]=mult;
  let m=1;for(const v of Object.values(C.modSources[key]))m*=v;C.mods[key]=m};

/* ================= map ================= */
const TILE=12,W=200,H=150,ROADGAP=10;
Object.assign(C,{TILE,W,H,ROADGAP});
const GRASS=0,ROAD=1,WATER=2,LOT=3,COURT=4,BRIDGE=5;
C.TT={GRASS,ROAD,WATER,LOT,COURT,BRIDGE};
const tiles=new Uint8Array(W*H);C.tiles=tiles;
const tAt=(x,y)=>x<0||y<0||x>=W||y>=H?WATER:tiles[y*W+x];C.tAt=tAt;
const CX=W/2,CY=H/2;C.center=[CX,CY];
const riverX=y=>138+9*Math.sin(y/17)+4*Math.sin(y/7);
C.riverX=riverX;
/* Lots: 3x3 tiles, 8 per 9x9 block (the middle one is a courtyard). Blocks: 9x9 tiles between roads. */
const lots=[];C.lots=lots;
const blocks=[];C.blocks=blocks;
const lotAt=new Int32Array(W*H).fill(-1);C.lotAt=lotAt;
function district(x,y){
  const d=Math.hypot((x-CX)*1,(y-CY)*1.25);
  if(x>riverX(y)+6&&y>CY-10)return'industrial';
  if(d<22)return'downtown';if(d<42)return'midtown';if(d<62)return'suburbs';return'outskirts'}
C.district=district;
function buildMap(){
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){
    let t=GRASS;const rx=riverX(y);const water=Math.abs(x+.5-rx)<3.2;
    if(x%ROADGAP===0||y%ROADGAP===0)t=water?BRIDGE:ROAD;else if(water)t=WATER;
    tiles[y*W+x]=t}
  for(let by=0;by*ROADGAP+ROADGAP<=H;by++)for(let bx=0;bx*ROADGAP+ROADGAP<=W;bx++){
    const x0=bx*ROADGAP+1,y0=by*ROADGAP+1;
    let wet=false;for(let y=y0;y<y0+9;y++)for(let x=x0;x<x0+9;x++)if(tiles[y*W+x]===WATER)wet=true;
    const blk={id:blocks.length,x:x0,y:y0,w:9,h:9,lots:[],district:district(x0+4,y0+4),wet,big:-1};blocks.push(blk);
    if(wet)continue;
    for(let ly=0;ly<3;ly++)for(let lx=0;lx<3;lx++){
      const x=x0+lx*3,y=y0+ly*3;
      if(lx===1&&ly===1){for(let j=0;j<3;j++)for(let i=0;i<3;i++)tiles[(y+j)*W+x+i]=COURT;continue}
      const side=ly===0?'n':ly===2?'s':lx===0?'w':'e';
      const door=side==='n'?[x+1,y0-1]:side==='s'?[x+1,y0+9]:side==='w'?[x0-1,y+1]:[x0+9,y+1];
      const lot={id:lots.length,x,y,w:3,h:3,block:blk.id,district:blk.district,door,building:-1};
      lots.push(lot);blk.lots.push(lot.id);
      for(let j=0;j<3;j++)for(let i=0;i<3;i++){tiles[(y+j)*W+x+i]=LOT;lotAt[(y+j)*W+x+i]=lot.id}}
  }
}

/* ================= building types =================
   res = homes capacity (people), jobs = workers, visit = what people come for, size 'lot' (3x3) or 'block' (9x9). */
C.TYPES={
  house:     {name:'House',res:5,jobs:0,size:'lot',color:'#e9b872',roof:'#c0583f',h:1},
  apartment: {name:'Apartments',res:40,jobs:2,size:'lot',color:'#d7c3a3',roof:'#8a6f5a',h:3},
  tower:     {name:'Residential tower',res:140,jobs:4,size:'lot',color:'#b8c6d6',roof:'#5d7084',h:6},
  shop:      {name:'Shop',res:0,jobs:6,size:'lot',visit:['shop'],color:'#f3d36b',roof:'#d08b2c',h:1},
  supermarket:{name:'Supermarket',res:0,jobs:30,size:'block',visit:['shop','food'],color:'#f6e7a8',roof:'#d9a532',h:1},
  restaurant:{name:'Restaurant',res:0,jobs:10,size:'lot',visit:['food','social'],color:'#f19a7e',roof:'#c2452d',h:1},
  cafe:      {name:'Café',res:0,jobs:5,size:'lot',visit:['food','social'],color:'#e8c4a0',roof:'#8b5a3c',h:1},
  office:    {name:'Office',res:0,jobs:90,size:'lot',color:'#a9c4e0',roof:'#3e5f86',h:5},
  factory:   {name:'Factory',res:0,jobs:120,size:'block',color:'#b9b2a6',roof:'#6b6358',h:2},
  warehouse: {name:'Warehouse',res:0,jobs:25,size:'lot',color:'#c9c0b0',roof:'#7d7466',h:1},
  farm:      {name:'Farm',res:0,jobs:8,size:'block',color:'#b9cf7a',roof:'#7a5a2c',h:0},
  school:    {name:'School',res:0,jobs:35,size:'block',visit:['school'],color:'#f0d9b0',roof:'#b5452f',h:1},
  hospital:  {name:'Hospital',res:0,jobs:150,size:'block',visit:['health'],color:'#f4f4f4',roof:'#d64545',h:3},
  clinic:    {name:'Clinic',res:0,jobs:10,size:'lot',visit:['health'],color:'#eef2f2',roof:'#d66',h:1},
  park:      {name:'Park',res:0,jobs:3,size:'block',visit:['fun','social'],color:'#7fbf6a',roof:'#4f9a4a',h:0},
  gym:       {name:'Gym',res:0,jobs:6,size:'lot',visit:['fun'],color:'#c7d4e8',roof:'#4a6fa5',h:1},
  cinema:    {name:'Cinema',res:0,jobs:12,size:'lot',visit:['fun','social'],color:'#d2b5e0',roof:'#6b3f8a',h:2},
  stadium:   {name:'Stadium',res:0,jobs:40,size:'block',visit:['fun','social'],color:'#cfe3c0',roof:'#8a8a8a',h:2},
  lab:       {name:'Research lab',res:0,jobs:25,size:'lot',color:'#d9f0ee',roof:'#2f8f88',h:2},
  cityhall:  {name:'City hall',res:0,jobs:60,size:'block',color:'#efe6d2',roof:'#8a7a52',h:3},
  power:     {name:'Power plant',res:0,jobs:50,size:'block',color:'#bdbdbd',roof:'#555',h:3},
  site:      {name:'Construction site',res:0,jobs:0,size:'lot',color:'#e2c48a',roof:'#c99a3a',h:0},
};
C.addType=(id,def)=>{C.TYPES[id]=Object.assign({res:0,jobs:0,size:'lot',color:'#ccc',roof:'#888',h:1},def)};

/* ================= buildings ================= */
const B=[];C.B=B;               // building objects (null when removed)
C.byType={};                    // type -> array of live building ids
let staticDirty=true;C.markDirty=()=>{staticDirty=true};
function addBuilding(type,where,opts={}){
  const T=C.TYPES[type];if(!T)throw new Error('type '+type);
  let x,y,w,h,lotIds=[],door;
  if(T.size==='block'){const blk=blocks[where];if(!blk||blk.wet||blk.big>=0)return null;
    if(blk.lots.some(l=>lots[l].building>=0))return null;
    x=blk.x;y=blk.y;w=9;h=9;lotIds=blk.lots.slice();door=lots[blk.lots[1]].door}
  else{const lot=lots[where];if(!lot||lot.building>=0||blocks[lot.block].big>=0)return null;x=lot.x;y=lot.y;w=3;h=3;lotIds=[lot.id];door=lot.door}
  const b={id:B.length,type,x,y,w,h,lots:lotIds,door,level:opts.level||1,name:opts.name||null,
    res:Math.round(T.res*(opts.level||1)),jobs:Math.round(T.jobs*(opts.level||1)),residents:0,workers:0,occ:0,
    district:district(x+w/2,y+h/2),built:C.time||0,data:{}};
  B.push(b);for(const l of lotIds)lots[l].building=b.id;if(T.size==='block')blocks[lots[lotIds[0]].block].big=b.id;
  (C.byType[type]=C.byType[type]||[]).push(b.id);
  staticDirty=true;run('buildingAdded',b);return b}
function removeBuilding(id){
  const b=B[id];if(!b)return;run('buildingRemoved',b);
  for(const l of b.lots)lots[l].building=-1;const blk=blocks[lots[b.lots[0]].block];if(blk.big===id)blk.big=-1;
  const arr=C.byType[b.type];arr.splice(arr.indexOf(id),1);B[id]=null;staticDirty=true}
function changeType(id,type,level){const b=B[id];const arr=C.byType[b.type];arr.splice(arr.indexOf(id),1);
  b.type=type;b.level=level||b.level;const T=C.TYPES[type];b.res=Math.round(T.res*b.level);b.jobs=Math.round(T.jobs*b.level);
  (C.byType[type]=C.byType[type]||[]).push(id);staticDirty=true;run('buildingAdded',b)}
Object.assign(C,{addBuilding,removeBuilding,changeType});
C.bName=b=>b?(b.name||C.TYPES[b.type].name):'nowhere';
C.bLabel=b=>b?(b.name?b.name:`the ${C.TYPES[b.type].name.toLowerCase()} on ${C.streetName(b)}`):'nowhere';
const STREETS=['Oak','Maple','River','King','Queen','Market','Mill','Harbor','Elm','Cedar','Birch','Lake','Hill','Park','Station','Bridge','Union','Vine','Pine','Spring','Garden','Church','High','Orchard','Willow','Ash','Rose','Granite','Copper','Silver'];
C.streetName=b=>{const [dx,dy]=b.door;return dx%ROADGAP===0?`${STREETS[(dx/ROADGAP)%STREETS.length]} Avenue`:`${STREETS[(dy/ROADGAP+11)%STREETS.length]} Street`};
/* Pick a building offering a visit kind or of given types near (x,y): samples k candidates, returns the closest. */
C.near=(types,x,y,k=10,filter)=>{
  const ids=[];for(const t of types)if(C.byType[t])ids.push(...C.byType[t]);
  let best=-1,bd=1e9;if(!ids.length)return -1;
  for(let i=0;i<k;i++){const id=ids[Math.floor(rand()*ids.length)];const b=B[id];if(!b||b.site)continue;if(filter&&!filter(b))continue;
    const d=Math.abs(b.door[0]-x)+Math.abs(b.door[1]-y);if(d<bd){bd=d;best=id}}
  return best};
C.visitTypes=kind=>Object.keys(C.TYPES).filter(t=>(C.TYPES[t].visit||[]).includes(kind));

/* ================= citizens (struct of arrays) ================= */
const MAX=40000;C.MAX=MAX;
const P={
  alive:new Uint8Array(MAX),age:new Float32Array(MAX),sex:new Uint8Array(MAX),fn:new Uint16Array(MAX),ln:new Uint16Array(MAX),
  home:new Int32Array(MAX).fill(-1),work:new Int32Array(MAX).fill(-1),school:new Int32Array(MAX).fill(-1),
  money:new Float32Array(MAX),food:new Float32Array(MAX),energy:new Float32Array(MAX),social:new Float32Array(MAX),fun:new Float32Array(MAX),
  health:new Float32Array(MAX),happy:new Float32Array(MAX),skill:new Float32Array(MAX),creat:new Float32Array(MAX),
  extra:new Float32Array(MAX),consc:new Float32Array(MAX),         // personality: extraversion, conscientiousness (0..1)
  at:new Int32Array(MAX).fill(-1),dest:new Int32Array(MAX).fill(-1),act:new Uint8Array(MAX),until:new Float32Array(MAX),
  x:new Float32Array(MAX),y:new Float32Array(MAX),wp:new Float32Array(MAX*10),wpN:new Uint8Array(MAX),wpI:new Uint8Array(MAX),
  car:new Uint8Array(MAX),moving:new Uint8Array(MAX),partner:new Int32Array(MAX).fill(-1),household:new Int32Array(MAX).fill(-1),
  friends:new Int32Array(MAX*6).fill(-1),shiftStart:new Uint8Array(MAX),shiftLen:new Uint8Array(MAX),bed:new Float32Array(MAX),wake:new Float32Array(MAX),
  flags:new Uint32Array(MAX),
};
C.P=P;C.count=0;C.free=[];          // count = highest index used + 1; free = reusable dead slots
C.info={};                           // per-citizen rich objects made on demand (memories, posts...). C.info[i]
C.ACT=['home','sleep','work','school','eat','shop','fun','social','visit','health','travel','online','errand','build','study','custom'];
const A={};C.ACT.forEach((n,i)=>A[n]=i);C.A=A;
C.actLabel={home:'relaxing at home',sleep:'sleeping',work:'working',school:'at school',eat:'eating out',shop:'shopping',fun:'having fun',
  social:'meeting friends',visit:'visiting friends',health:'seeing a doctor',travel:'on the way',online:'online at home',errand:'running an errand',build:'building',study:'studying',custom:'busy'};
C.FIRST=['Ada','Ben','Cara','Dev','Elena','Femi','Gus','Hana','Ivan','Jada','Kai','Lena','Mo','Nia','Omar','Pia','Quinn','Rosa','Sam','Tara','Uma','Vic','Wen','Xavi','Yara','Zane',
  'Aisha','Bruno','Chen','Dina','Eli','Farah','Gabe','Hugo','Iris','Jonas','Kiko','Luis','Mei','Nico','Olu','Priya','Rafa','Sofia','Theo','Ugo','Vera','Will','Yusuf','Zoe',
  'Amara','Bo','Cleo','Dario','Esme','Finn','Greta','Hiro','Ines','Jack','Kemi','Leo','Maya','Noor','Oscar','Paz','Rin','Sami','Tomas','Una','Vik','Wanda','Yuki','Zara',
  'Ari','Bea','Cyrus','Dalia','Enzo','Fatima','Gio','Hedda','Ida','Jun','Kofi','Lior','Mila','Nate','Orla','Pedro','Ravi','Selin','Tobi','Ula','Viggo','Wren','Ximena','Yosef'];
C.LAST=['Abara','Berg','Castillo','Diallo','Eriksen','Fischer','Garcia','Haddad','Ito','Jensen','Kowalski','Lopez','Mensah','Novak','Okafor','Petrov','Quispe','Rossi','Sato','Tanaka',
  'Ueda','Varga','Wong','Xu','Yilmaz','Zhou','Andersson','Bianchi','Cohen','Dubois','Estrada','Fraser','Gupta','Horvat','Iqbal','Jovanovic','Kim','Larsen','Moreau','Nguyen',
  'Olsen','Park','Reyes','Silva','Torres','Usman','Vogel','Walsh','Yamada','Zielinski','Ahmed','Brooks','Chowdhury','Duarte','Ekwueme','Ferreira','Grant','Hughes','Ivanova','Jung'];
C.name=i=>`${C.FIRST[P.fn[i]%C.FIRST.length]} ${C.LAST[P.ln[i]%C.LAST.length]}`;
C.first=i=>C.FIRST[P.fn[i]%C.FIRST.length];
C.alive=i=>i>=0&&i<C.count&&P.alive[i]===1;
C.isKid=i=>P.age[i]<18;
/* Create a citizen. opts: {age, home, household, ln, money, sex}. Returns index. */
function addCitizen(o={}){
  const i=C.free.length?C.free.pop():C.count++;if(i>=MAX){C.count=MAX;return -1}
  P.alive[i]=1;P.age[i]=o.age??ri(18,70);P.sex[i]=o.sex??(rand()<.5?0:1);P.fn[i]=ri(0,C.FIRST.length-1);P.ln[i]=o.ln??ri(0,C.LAST.length-1);
  P.home[i]=o.home??-1;P.household[i]=o.household??i;P.work[i]=-1;P.school[i]=-1;P.partner[i]=-1;
  P.money[i]=o.money??(P.age[i]<18?0:Math.max(0,200+gauss()*150));
  P.food[i]=60+rand()*40;P.energy[i]=60+rand()*40;P.social[i]=50+rand()*50;P.fun[i]=50+rand()*50;P.health[i]=85+rand()*15;P.happy[i]=60;
  P.skill[i]=clamp(.5+gauss()*.18,0,1);P.creat[i]=clamp(.45+gauss()*.2,0,1);P.extra[i]=rand();P.consc[i]=rand();
  P.at[i]=P.home[i];P.dest[i]=-1;P.act[i]=A.home;P.until[i]=0;P.moving[i]=0;P.flags[i]=0;
  P.bed[i]=P.age[i]<12?20+rand():22+rand()*2;P.wake[i]=P.age[i]<18?6.5+rand()*.5:5.5+rand()*2.5;
  for(let k=0;k<6;k++)P.friends[i*6+k]=-1;
  const hb=B[P.home[i]];if(hb){P.x[i]=hb.door[0];P.y[i]=hb.door[1];hb.residents++;hb.occ++}
  delete C.info[i];run('born',i,o);return i}
function removeCitizen(i,reason){
  if(!C.alive(i))return;run('died',i,reason);
  const hb=B[P.home[i]];if(hb)hb.residents--;const wb=B[P.work[i]];if(wb)wb.workers--;const at=B[P.at[i]];if(at&&!P.moving[i])at.occ--;
  if(P.partner[i]>=0&&P.partner[P.partner[i]]===i)P.partner[P.partner[i]]=-1;
  P.alive[i]=0;P.moving[i]=0;C.free.push(i);delete C.info[i]}
Object.assign(C,{addCitizen,removeCitizen});
C.each=fn=>{for(let i=0;i<C.count;i++)if(P.alive[i])fn(i)};
C.population=()=>{let n=0;for(let i=0;i<C.count;i++)n+=P.alive[i];return n};
C.addFriend=(a,b)=>{if(a===b)return;for(const [x,y] of [[a,b],[b,a]]){let slot=-1;for(let k=0;k<6;k++){const f=P.friends[x*6+k];if(f===y){slot=-2;break}if(f<0||!P.alive[f])slot=slot<0?k:slot}
  if(slot===-2)continue;if(slot<0)slot=Math.floor(rand()*6);P.friends[x*6+slot]=y}};
C.friendsOf=i=>{const o=[];for(let k=0;k<6;k++){const f=P.friends[i*6+k];if(f>=0&&P.alive[f])o.push(f)}return o};
C.setJob=(i,b)=>{const old=B[P.work[i]];if(old)old.workers--;P.work[i]=b;const nb=B[b];if(nb){nb.workers++;
  const T=nb.type;P.shiftStart[i]=['restaurant','cafe','hospital','shop','supermarket','cinema'].includes(T)?pick([7,9,11,14,16]):T==='factory'||T==='power'||T==='warehouse'?pick([6,6,14,22]):T==='farm'?5:T==='school'?8:pick([8,8,9,9,10]);
  P.shiftLen[i]=T==='farm'?9:8}};
C.setHome=(i,b)=>{const o=B[P.home[i]];if(o)o.residents--;P.home[i]=b;if(B[b])B[b].residents++};

/* ================= time ================= */
C.time=7*60;C.speed=2;C.weather='sunny';C.temp=18;
C.DAYS=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];
C.hour=()=>(C.time/60)%24;C.day=()=>Math.floor(C.time/1440);C.weekend=()=>C.day()%7>=5;
C.fmt=(t=C.time)=>{const m=Math.floor(t%1440),h=Math.floor(m/60);return `${(h%12)||12}:${String(m%60).padStart(2,'0')} ${h<12?'AM':'PM'}`};
C.date=(t=C.time)=>{const d=Math.floor(t/1440);return `${C.DAYS[d%7]}, day ${d+1}`};
C.stamp=(t=C.time)=>`Day ${Math.floor(t/1440)+1} ${C.fmt(t)}`;
const LOG=[];let logDirty=true;C.LOG=LOG;
/* Log a city event. kind: 'city'|'life'|'money'|'build'|'net'|'idea'... */
C.log=(html,kind='city',who)=>{LOG.unshift({t:C.time,html,kind,who});if(LOG.length>300)LOG.pop();logDirty=true;run('event',html,kind,who)};
C.toast=text=>{toastMsg={text,until:performance.now()+4500}};let toastMsg=null;

/* ================= decisions =================
   A decider: (i, ctx) => plan | null. plan = {act:'work', b:buildingId, until:absTime | dur:minutes, data?}
   ctx = {h, day, weekend, night, rain}. Highest priority first. */
const deciders=[];C.deciders=deciders;
C.addDecider=(id,pri,fn)=>{const k=deciders.findIndex(d=>d.id===id);if(k>=0)deciders.splice(k,1);deciders.push({id,pri,fn});deciders.sort((a,b)=>b.pri-a.pri)};
C.removeDecider=id=>{const k=deciders.findIndex(d=>d.id===id);if(k>=0)deciders.splice(k,1)};
const inWin=(h,a,b)=>a<b?h>=a&&h<b:h>=a||h<b;C.inWin=inWin;
const untilHour=hh=>{let m=hh*60-(C.time%1440);if(m<=0)m+=1440;return C.time+m};C.untilHour=untilHour;
C.addDecider('sleep',100,(i,c)=>{
  const night=inWin(c.h,P.bed[i],P.wake[i]);
  if(night||P.energy[i]<8)return{act:'sleep',b:P.home[i],until:night?untilHour(P.wake[i]):C.time+120};return null});
C.addDecider('health',95,(i,c)=>P.health[i]<35&&c.h>=7&&c.h<20?{act:'health',b:C.near(C.visitTypes('health'),P.x[i],P.y[i]),dur:90}:null);
C.addDecider('school',80,(i,c)=>{if(P.age[i]<5||P.age[i]>=18||c.weekend||c.h<7.5||c.h>=15)return null;
  if(P.school[i]<0||!B[P.school[i]])P.school[i]=C.near(['school'],P.x[i],P.y[i],12);if(P.school[i]<0)return null;
  return{act:'school',b:P.school[i],until:untilHour(15)}});
C.addDecider('eat',70,(i,c)=>{if(P.food[i]>35)return null;
  const out=P.money[i]>40&&rand()<.5&&P.age[i]>=14;
  return out?{act:'eat',b:C.near(C.visitTypes('food'),P.x[i],P.y[i]),dur:50}:{act:'home',b:P.home[i],dur:40,data:{meal:1}}});
C.addDecider('work',60,(i,c)=>{const w=P.work[i];if(w<0||!B[w])return null;const s=P.shiftStart[i],e=(s+P.shiftLen[i])%24;
  const wb=B[w];const weekendOff=c.weekend&&!['restaurant','cafe','hospital','shop','supermarket','cinema','stadium','power','farm'].includes(wb.type);
  if(weekendOff||!inWin(c.h,s-.01,e))return null;return{act:'work',b:w,until:untilHour(e)}});
C.addDecider('social',40,(i,c)=>{if(P.social[i]>40||c.h<9||c.h>=22)return null;
  const fr=C.friendsOf(i);if(fr.length&&rand()<.4){const f=pick(fr);if(P.home[f]>=0&&B[P.home[f]])return{act:'visit',b:P.home[f],dur:90}}
  return{act:'social',b:C.near(C.visitTypes('social'),P.x[i],P.y[i]),dur:90}});
C.addDecider('fun',30,(i,c)=>{if(P.fun[i]>40||c.h<8||c.h>=23)return null;
  const outdoor=c.rain?['cinema','gym','cafe']:C.visitTypes('fun');return{act:'fun',b:C.near(outdoor,P.x[i],P.y[i]),dur:100}});
C.addDecider('shop',20,(i,c)=>c.h>=9&&c.h<20&&P.age[i]>=16&&rand()<.06&&P.money[i]>30?{act:'shop',b:C.near(C.visitTypes('shop'),P.x[i],P.y[i]),dur:40}:null);
C.addDecider('home',0,(i,c)=>({act:rand()<.5?'online':'home',b:P.home[i],dur:60+rand()*90}));
function decide(i){
  const h=C.hour(),c={h,day:C.day(),weekend:C.weekend(),rain:C.weather==='rainy'};
  for(const d of deciders){let p=null;try{p=d.fn(i,c)}catch(e){console.error('decider',d.id,e)}
    if(p&&p.b>=0&&B[p.b]){p.by=d.id;return startPlan(i,p)}}
}
C.decide=decide;
const plans=new Map();C.plans=plans;  // i -> plan object while it's going on (for data/onArrive)
function startPlan(i,p){
  plans.set(i,p);const target=B[p.b];
  if(P.at[i]===p.b&&!P.moving[i]){arrive(i);return}
  const from=B[P.at[i]];
  if(from&&!P.moving[i]){from.occ--;run('leave',i,from)}
  P.at[i]=-1;P.dest[i]=p.b;P.act[i]=A.travel;route(i,from?from.door:[P.x[i],P.y[i]],target.door);
}
C.startPlan=startPlan;
function arrive(i){
  const p=plans.get(i);const b=B[P.dest[i]>=0?P.dest[i]:P.at[i]];P.moving[i]=0;
  if(!b){P.at[i]=P.home[i];P.act[i]=A.home;P.until[i]=C.time+30;return}
  P.at[i]=b.id;P.dest[i]=-1;b.occ++;P.x[i]=b.door[0];P.y[i]=b.door[1];
  P.act[i]=A[p&&p.act]??A.home;P.until[i]=p?(p.until||C.time+(p.dur||60)):C.time+60;
  if(p&&p.onArrive){try{if(p.onArrive(i,b)===false){P.until[i]=C.time}}catch(e){console.error(e)}}
  run('arrive',i,b,p)}
/* Manhattan routing on the road grid: start door -> along roads -> target door. */
function route(i,[x1,y1],[x2,y2]){
  const R=ROADGAP,pts=[[x1,y1]];
  const onH=y=>y%R===0,onV=x=>x%R===0;
  const vx=(x,tx)=>{const a=Math.floor(x/R)*R,b=a+R;return Math.abs(a-tx)+Math.abs(a-x)<=Math.abs(b-tx)+Math.abs(b-x)?a:Math.min(b,W-1-(W-1)%R)};
  const hy=(y,ty)=>{const a=Math.floor(y/R)*R,b=a+R;return Math.abs(a-ty)+Math.abs(a-y)<=Math.abs(b-ty)+Math.abs(b-y)?a:Math.min(b,H-1-(H-1)%R)};
  if(onH(y1)&&onH(y2)){if(y1!==y2){const X=vx(x1,x2);pts.push([X,y1],[X,y2])}}
  else if(onV(x1)&&onV(x2)){if(x1!==x2){const Y=hy(y1,y2);pts.push([x1,Y],[x2,Y])}}
  else if(onH(y1)&&onV(x2))pts.push([x2,y1]);
  else if(onV(x1)&&onH(y2))pts.push([x1,y2]);
  pts.push([x2,y2]);
  const n=Math.min(5,pts.length);for(let k=0;k<n;k++){P.wp[i*10+k*2]=pts[k][0];P.wp[i*10+k*2+1]=pts[k][1]}
  P.wpN[i]=n;P.wpI[i]=1;P.x[i]=x1;P.y[i]=y1;P.moving[i]=1;
  const dist=Math.abs(x2-x1)+Math.abs(y2-y1);P.car[i]=dist>28&&P.age[i]>=18?1:0;
}
function moveCitizen(i,dm){
  let d=(P.car[i]?9*C.mod('carSpeed'):1.7*C.mod('walkSpeed'))*dm;
  while(d>0&&P.wpI[i]<P.wpN[i]){const k=i*10+P.wpI[i]*2,tx=P.wp[k],ty=P.wp[k+1],dx=tx-P.x[i],dy=ty-P.y[i],dd=Math.abs(dx)+Math.abs(dy);
    if(dd<=d){P.x[i]=tx;P.y[i]=ty;P.wpI[i]++;d-=dd}else{const f=d/dd;P.x[i]+=dx*f;P.y[i]+=dy*f;d=0}}
  if(P.wpI[i]>=P.wpN[i])arrive(i)}

/* ================= simulation step ================= */
let lastHour=-1,lastDay=-1;
C.ctx=()=>({h:C.hour(),day:C.day(),weekend:C.weekend(),rain:C.weather==='rainy'});
function newDay(){
  const r=rand();C.weather=r<.55?'sunny':r<.8?'cloudy':'rainy';const season=Math.sin((C.day()%28)/28*2*Math.PI);C.temp=Math.round(14+season*10+gauss()*3);
  C.log(`<b>${C.date()}</b>: ${C.weather}, ${C.temp}°C.`,'city');run('newDay',C.day())}
function step(dm){
  C.time+=dm;const h=Math.floor(C.hour()),d=C.day();
  if(d!==lastDay){lastDay=d;newDay()}
  if(h!==lastHour){lastHour=h;run('newHour',h)}
  run('tick',dm);
  const t=C.time,ctxH=C.hour(),night=ctxH<6||ctxH>=22;
  for(let i=0;i<C.count;i++){if(!P.alive[i])continue;
    const a=P.act[i],kid=P.age[i]<18;
    // needs: 0 = desperate, 100 = fully satisfied
    P.food[i]-=(a===A.sleep?.025:.07)*dm;
    P.energy[i]+=(a===A.sleep?.21:a===A.work?-.09:-.065)*dm;
    P.social[i]-=(a===A.sleep?.005:.045*(0.6+P.extra[i]))*dm;
    P.fun[i]-=(a===A.sleep?.005:a===A.work||a===A.school?.06:.03)*dm;
    if(!P.moving[i]){
      if(a===A.eat)P.food[i]+=1.8*dm;else if(a===A.home&&plans.get(i)?.data?.meal)P.food[i]+=1.5*dm;
      else if(a===A.social||a===A.visit){P.social[i]+=.9*dm;P.fun[i]+=.3*dm}
      else if(a===A.fun){P.fun[i]+=.9*dm;P.social[i]+=.2*dm}
      else if(a===A.online){P.fun[i]+=.35*dm;P.social[i]+=.25*dm*C.mod('socialOnline')}
      else if(a===A.health)P.health[i]+=.4*dm;
      else if(a===A.school){P.social[i]+=.15*dm;P.skill[i]=Math.min(1,P.skill[i]+.000025*dm)}
    }
    if(P.food[i]<0)P.food[i]=0;else if(P.food[i]>100)P.food[i]=100;
    if(P.energy[i]<0)P.energy[i]=0;else if(P.energy[i]>100)P.energy[i]=100;
    if(P.social[i]<0)P.social[i]=0;else if(P.social[i]>100)P.social[i]=100;
    if(P.fun[i]<0)P.fun[i]=0;else if(P.fun[i]>100)P.fun[i]=100;
    if(P.health[i]>100)P.health[i]=100;
    // happiness drifts toward a target from needs
    const target=(P.food[i]*.25+P.energy[i]*.2+P.social[i]*.25+P.fun[i]*.15+P.health[i]*.15)*C.mod('happiness')+(P.work[i]<0&&!kid&&P.age[i]<65?-12:0)+(C.weather==='rainy'?-3:0);
    P.happy[i]+=(clamp(target,0,100)-P.happy[i])*.004*dm;
    run('citizenTick',i,dm);
    if(P.moving[i]){moveCitizen(i,dm);continue}
    if(t>=P.until[i])decide(i);
  }
}
C.step=step;

/* ================= the AI brain (same as Oakhollow) =================
   Everything a citizen says goes through Brain.complete(messages). Plug in your own model:
   CityBrain.useCustom(async messages => "reply") */
const Brain={mode:'rules',engine:null,busy:false,custom:null,queue:Promise.resolve(),
  ready(){return this.mode==='webllm'?!!this.engine:this.mode==='endpoint'?!!(C.ui.epUrl&&C.ui.epUrl.value.trim()):this.mode==='custom'?!!this.custom:false},
  async complete(messages,max=70){
    const go=async()=>{this.busy=true;try{
      const call=(async()=>{
        if(this.mode==='webllm'){const r=await this.engine.chat.completions.create({messages,max_tokens:max,temperature:.8});return r.choices[0].message.content}
        if(this.mode==='endpoint'){const r=await fetch(C.ui.epUrl.value.trim(),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:'local',messages,max_tokens:max,temperature:.8})});
          if(!r.ok)throw new Error('server said '+r.status);const j=await r.json();C.ui.epStatus.textContent='Connected.';return j.choices?.[0]?.message?.content??j.content??j.text}
        if(this.mode==='custom')return await this.custom(messages);return null})();
      return await Promise.race([call,new Promise((_,rej)=>setTimeout(()=>rej(new Error('took too long')),25000))]);
    }catch(e){if(this.mode==='endpoint')C.ui.epStatus.textContent='Could not reach the server ('+e.message+').';console.warn(e);return null}
    finally{this.busy=false}};
    const p=this.queue.then(go,go);this.queue=p.catch(()=>{});return p}};
C.Brain=Brain;
function clean(s,name,maxSent=2){
  if(!s)return null;s=String(s).replace(/<think>[\s\S]*?<\/think>/g,'').replace(/\*[^*]*\*/g,'').trim();
  if(name)s=s.replace(new RegExp('^(\\s*'+name.split(' ')[0]+'[^:]{0,20}:)','i'),'');s=s.replace(/^["“”']+|["“”']+$/g,'').split('\n')[0].trim();
  const parts=s.match(/[^.!?]+[.!?]+/g);if(parts&&parts.length>maxSent)s=parts.slice(0,maxSent).join('').trim();
  if(s.length>260)s=s.slice(0,257).replace(/\s\S*$/,'')+'…';
  if(!s||/as an ai|language model/i.test(s))return null;return s}
C.clean=clean;
/* ask(messages, fallback, {wait, name, maxSent, max}) -> text. wait=false gives up when the brain is busy (background chatter). */
C.ask=async(messages,fallback,o={})=>{if(!Brain.ready()||(Brain.busy&&!o.wait))return fallback;const out=clean(await Brain.complete(messages,o.max||70),o.name,o.maxSent||2);return out||fallback};
C.doing=i=>{if(P.moving[i]){const d=B[P.dest[i]];const p=plans.get(i);return `heading to ${d?C.bLabel(d):'somewhere'}${p?` (${C.actLabel[p.act]||p.act})`:''}`}
  const p=plans.get(i);return `${(p&&p.label)||C.actLabel[C.ACT[P.act[i]]]||'busy'} at ${C.bLabel(B[P.at[i]])}`};
C.jobTitle=i=>{if(P.age[i]<5)return'toddler';if(P.age[i]<18)return'student';const w=B[P.work[i]];if(!w)return P.age[i]>=65?'retired':'looking for work';
  return(C.jobNames[w.type]||'worker')};
C.jobNames={house:'caretaker',apartment:'building manager',tower:'concierge',shop:'shop assistant',supermarket:'supermarket clerk',restaurant:'cook',cafe:'barista',office:'office worker',
  factory:'factory worker',warehouse:'warehouse worker',farm:'farmer',school:'teacher',hospital:'nurse',clinic:'doctor',park:'gardener',gym:'trainer',cinema:'projectionist',
  stadium:'groundskeeper',lab:'researcher',cityhall:'civil servant',power:'engineer',site:'builder'};
C.persona=(i,extra='')=>{const more=collect('persona',i).join('\n');const age=Math.floor(P.age[i]);
  return `You are ${C.name(i)}, a ${age}-year-old ${C.jobTitle(i)} living in the modern city of Brightwater.
It is ${C.date()}, ${C.fmt()}, ${C.weather}. Right now you are ${C.doing(i)}.
You feel: ${feel(i)}. You have ${Math.round(P.money[i])} dollars.
${more}
${extra}
Speak as ${C.first(i)}: one or two short, natural sentences. Never say you are an AI.`};
function feel(i){const f=[];if(P.food[i]<30)f.push('hungry');if(P.energy[i]<25)f.push('exhausted');if(P.social[i]<25)f.push('lonely');if(P.fun[i]<25)f.push('bored');if(P.health[i]<50)f.push('unwell');
  f.push(P.happy[i]>70?'happy':P.happy[i]>45?'okay':P.happy[i]>25?'down':'miserable');return f.join(', ')}
C.feel=feel;

/* ================= drawing ================= */
let cv,ctx,bg,bgx;const cam={x:CX*TILE,y:CY*TILE,z:.55};C.cam=cam;
let selected=-1,selBuilding=-1,follow=false;
C.selected=()=>selected;C.selBuilding=()=>selBuilding;
function drawStatic(){
  bgx.fillStyle='#8fbf6a';bgx.fillRect(0,0,bg.width,bg.height);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const t=tiles[y*W+x],px=x*TILE,py=y*TILE;
    if(t===ROAD||t===BRIDGE){bgx.fillStyle=t===BRIDGE?'#9a8f84':'#6b6f76';bgx.fillRect(px,py,TILE,TILE)}
    else if(t===WATER){bgx.fillStyle='#4f97c9';bgx.fillRect(px,py,TILE,TILE)}
    else if(t===COURT){bgx.fillStyle='#9ccc76';bgx.fillRect(px,py,TILE,TILE)}
    else if(t===GRASS||t===LOT){const d=district(x,y);bgx.fillStyle=d==='downtown'?'#b9bdb4':d==='midtown'?'#a7c48c':d==='industrial'?'#b4b09e':'#93c06c';bgx.fillRect(px,py,TILE,TILE)}}
  // lane markings
  bgx.fillStyle='rgba(255,255,255,.25)';
  for(let y=0;y<H;y+=ROADGAP)for(let x=0;x<W;x+=2)bgx.fillRect(x*TILE+3,y*TILE+TILE/2-.5,5,1);
  for(let x=0;x<W;x+=ROADGAP)for(let y=0;y<H;y+=2)bgx.fillRect(x*TILE+TILE/2-.5,y*TILE+3,1,5);
  for(const b of B){if(!b)continue;drawBuilding(bgx,b)}
  run('drawStatic',bgx);
  staticDirty=false}
function drawBuilding(c,b){
  const T=C.TYPES[b.type],px=b.x*TILE+1,py=b.y*TILE+1,w=b.w*TILE-2,h=b.h*TILE-2;
  if(b.type==='park'){c.fillStyle='#6fb45a';c.fillRect(px,py,w,h);c.fillStyle='#3f8a3c';for(let k=0;k<14;k++){const tx=px+8+((k*37)%(w-16)),ty=py+8+((k*53)%(h-16));c.beginPath();c.arc(tx,ty,5,0,7);c.fill()}
    c.fillStyle='#d9c79a';c.fillRect(px+w/2-1,py,3,h);c.fillRect(px,py+h/2-1,w,3);return}
  if(b.type==='farm'){c.fillStyle='#c2a35c';c.fillRect(px,py,w,h);c.fillStyle='#7fae4a';for(let r=0;r<h;r+=6)c.fillRect(px,py+r,w,3);c.fillStyle='#a8452f';c.fillRect(px+4,py+4,16,12);return}
  if(b.type==='site'){c.fillStyle='#e7cf9a';c.fillRect(px,py,w,h);c.strokeStyle='#d18f1f';c.setLineDash([4,3]);c.strokeRect(px+1,py+1,w-2,h-2);c.setLineDash([]);
    const prog=b.data.progress||0;c.fillStyle='#9a8f84';c.fillRect(px+4,py+h-6,(w-8)*prog,3);c.fillStyle='#e0a21f';c.fillRect(px+w-8,py+2,2,h-10);c.fillRect(px+w-18,py+2,12,2);return}
  if(b.type==='stadium'){c.fillStyle='#9a9a9a';c.beginPath();c.ellipse(px+w/2,py+h/2,w/2,h/2,0,0,7);c.fill();c.fillStyle='#6fb45a';c.beginPath();c.ellipse(px+w/2,py+h/2,w/2-10,h/2-10,0,0,7);c.fill();return}
  const lv=Math.min(4,T.h*(b.level>1?1.3:1));
  c.fillStyle='rgba(0,0,0,.22)';c.fillRect(px+2+lv,py+2+lv,w,h);
  c.fillStyle=T.color;c.fillRect(px,py,w,h);
  c.fillStyle=T.roof;c.fillRect(px+2,py+2,w-4,h-4);
  c.fillStyle='rgba(255,255,255,.18)';c.fillRect(px+2,py+2,w-4,3);
  if(T.h>=3){c.fillStyle='rgba(255,255,255,.35)';for(let yy=py+7;yy<py+h-4;yy+=5)for(let xx=px+5;xx<px+w-5;xx+=5)c.fillRect(xx,yy,2,2)}
  if(b.type==='hospital'||b.type==='clinic'){c.fillStyle='#fff';c.fillRect(px+w/2-6,py+h/2-2,12,4);c.fillRect(px+w/2-2,py+h/2-6,4,12);c.fillStyle='#d64545';c.fillRect(px+w/2-5,py+h/2-1,10,2);c.fillRect(px+w/2-1,py+h/2-5,2,10)}
}
C.drawBuilding=drawBuilding;
function screenToWorld(sx,sy){return[(sx-cv.width/2)/cam.z+cam.x,(sy-cv.height/2)/cam.z+cam.y]}
C.screenToWorld=screenToWorld;
const COLORS={work:'#3e7bd6',school:'#f2b33d',eat:'#e2603e',shop:'#e2a43e',fun:'#9a5fd0',social:'#d0569a',visit:'#d0569a',health:'#e04848',sleep:'#556',home:'#4a9a6a',online:'#4ac0c0',build:'#d18f1f',errand:'#888',study:'#2f8f88',custom:'#888'};
C.COLORS=COLORS;
function darkness(){const h=C.hour();if(h>=7&&h<18)return 0;if(h>=18&&h<21)return(h-18)/3*.55;if(h>=5&&h<7)return(7-h)/2*.55;return .55}
function draw(now){
  if(staticDirty)drawStatic();
  const vw=cv.width,vh=cv.height;
  if(follow&&C.alive(selected)){cam.x=P.x[selected]*TILE;cam.y=P.y[selected]*TILE}
  ctx.setTransform(1,0,0,1,0,0);ctx.fillStyle='#4f97c9';ctx.fillRect(0,0,vw,vh);
  ctx.setTransform(cam.z,0,0,cam.z,vw/2-cam.x*cam.z,vh/2-cam.y*cam.z);
  ctx.imageSmoothingEnabled=cam.z<1;
  ctx.drawImage(bg,0,0);
  const [wx0,wy0]=screenToWorld(0,0),[wx1,wy1]=screenToWorld(vw,vh);
  const tx0=wx0/TILE-2,ty0=wy0/TILE-2,tx1=wx1/TILE+2,ty1=wy1/TILE+2;
  run('drawWorld',ctx,cam,now);
  // moving people and cars
  const small=cam.z<.9;
  for(let i=0;i<C.count;i++){if(!P.alive[i]||!P.moving[i])continue;const x=P.x[i],y=P.y[i];if(x<tx0||x>tx1||y<ty0||y>ty1)continue;
    const p=plans.get(i);const col=COLORS[p?p.act:'home']||'#888';
    const px=x*TILE+TILE/2,py=y*TILE+TILE/2;
    if(P.car[i]){ctx.fillStyle=col;ctx.fillRect(px-3.5,py-2.5,7,5);if(!small){ctx.fillStyle='rgba(255,255,255,.6)';ctx.fillRect(px-1.5,py-2,3,4)}}
    else{ctx.fillStyle=col;ctx.beginPath();ctx.arc(px,py,small?2.2:2.6,0,7);ctx.fill()}}
  // night
  const dk=darkness();
  if(dk>0){ctx.fillStyle=`rgba(10,16,45,${dk})`;ctx.fillRect(wx0,wy0,wx1-wx0,wy1-wy0);
    ctx.globalCompositeOperation='lighter';ctx.fillStyle=`rgba(255,205,120,${dk*.55})`;
    for(const b of B){if(!b||b.occ<=0)continue;if(b.x+b.w<tx0||b.x>tx1||b.y+b.h<ty0||b.y>ty1)continue;
      const n=Math.min(8,1+Math.floor(b.occ/6));for(let k=0;k<n;k++)ctx.fillRect(b.x*TILE+3+((k*7)%(b.w*TILE-8)),b.y*TILE+4+((k*5+((b.id*3)%7))%(b.h*TILE-8)),3,3)}
    ctx.fillStyle=`rgba(255,220,150,${dk*.25})`;
    for(let y=Math.max(0,Math.floor(ty0/ROADGAP)*ROADGAP);y<Math.min(H,ty1);y+=ROADGAP)for(let x=Math.max(0,Math.floor(tx0/ROADGAP)*ROADGAP);x<Math.min(W,tx1);x+=ROADGAP)ctx.fillRect(x*TILE-4,y*TILE-4,TILE+8,TILE+8);
    ctx.globalCompositeOperation='source-over'}
  if(C.weather==='rainy'){ctx.fillStyle='rgba(60,80,120,.12)';ctx.fillRect(wx0,wy0,wx1-wx0,wy1-wy0)}
  run('drawOverlay',ctx,cam,now);
  // selection
  if(selBuilding>=0&&B[selBuilding]){const b=B[selBuilding];ctx.strokeStyle='#ffd34d';ctx.lineWidth=3/cam.z;ctx.strokeRect(b.x*TILE,b.y*TILE,b.w*TILE,b.h*TILE)}
  if(C.alive(selected)){const x=(P.moving[selected]?P.x[selected]:B[P.at[selected]]?.door[0]??P.x[selected])*TILE+TILE/2,y=(P.moving[selected]?P.y[selected]:B[P.at[selected]]?.door[1]??P.y[selected])*TILE+TILE/2;
    ctx.strokeStyle='#ffd34d';ctx.lineWidth=2.5/cam.z;ctx.beginPath();ctx.arc(x,y,9/Math.sqrt(cam.z),0,7);ctx.stroke();
    ctx.font=`700 ${Math.round(13/cam.z)}px Inter, sans-serif`;ctx.textAlign='center';ctx.fillStyle='rgba(0,0,0,.65)';const nm=C.name(selected),tw=ctx.measureText(nm).width+10/cam.z;
    ctx.fillRect(x-tw/2,y-30/cam.z,tw,18/cam.z);ctx.fillStyle='#fff';ctx.fillText(nm,x,y-16/cam.z)}
  ctx.setTransform(1,0,0,1,0,0);
  if(toastMsg&&now<toastMsg.until){ctx.font='700 15px Inter, sans-serif';const tw=ctx.measureText(toastMsg.text).width+28;ctx.fillStyle='rgba(16,22,30,.86)';ctx.beginPath();ctx.roundRect(vw/2-tw/2,12,tw,34,10);ctx.fill();ctx.fillStyle='#ffe9a8';ctx.textAlign='center';ctx.fillText(toastMsg.text,vw/2,34)}
}

/* ================= UI: tabs, panels, input ================= */
const tabs=[];C.tabs=tabs;let activeTab='city';
/* C.addTab(id, title, render()->html, {order, onClick(e)}) */
C.addTab=(id,title,render,o={})=>{tabs.push({id,title,render,order:o.order??50,onClick:o.onClick});tabs.sort((a,b)=>a.order-b.order)};
C.showTab=id=>{activeTab=id;lastPanel='';renderTabs();renderPanel(true)};
C.activeTab=()=>activeTab;
let lastPanel='';
function renderTabs(){C.ui.tabs.innerHTML=tabs.map(t=>`<button class="tab${t.id===activeTab?' on':''}" data-tab="${t.id}">${esc(t.title)}</button>`).join('')}
function renderPanel(force){const t=tabs.find(t=>t.id===activeTab);if(!t)return;let html='';try{html=t.render()}catch(e){console.error(e);html='<p>Something went wrong drawing this panel.</p>'}
  if(force||html!==lastPanel){const sc=C.ui.panel.scrollTop;C.ui.panel.innerHTML=lastPanel=html;C.ui.panel.scrollTop=sc}}
C.refreshPanel=()=>renderPanel(true);
C.selectCitizen=(i,show=true)=>{selected=i;selBuilding=-1;if(show)C.showTab('person')};
C.selectBuilding=(id,show=true)=>{selBuilding=id;if(show)C.showTab('place')};
C.focus=(x,y,z)=>{cam.x=x*TILE;cam.y=y*TILE;if(z)cam.z=z;follow=false};
C.bar=(label,v,col,shown)=>`<div class="bl"><span>${label}</span><div class="bar"><i style="width:${clamp(Math.round(v),0,100)}%;background:${col}"></i></div><span>${shown??Math.round(v)}</span></div>`;
C.link=i=>C.alive(i)?`<a href="#" data-cit="${i}">${esc(C.name(i))}</a>`:'someone who has passed away';
C.blink=id=>B[id]?`<a href="#" data-bld="${id}">${esc(C.bName(B[id]))}</a>`:'a demolished building';
/* Spark line: values array -> inline svg */
C.spark=(vals,col='#3e7bd6',w=260,h=44)=>{if(!vals.length)return'';const mn=Math.min(...vals),mx=Math.max(...vals),r=mx-mn||1;
  const pts=vals.map((v,k)=>`${(k/(Math.max(1,vals.length-1))*w).toFixed(1)},${(h-3-(v-mn)/r*(h-6)).toFixed(1)}`).join(' ');
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline points="${pts}" fill="none" stroke="${col}" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`};
/* City statistics history, sampled hourly. Modules add fields via the stats hook: (s) => {s.key = value}. */
C.history=[];
function sample(){let pop=0,emp=0,adults=0,hap=0,money=0;for(let i=0;i<C.count;i++){if(!P.alive[i])continue;pop++;hap+=P.happy[i];money+=P.money[i];if(P.age[i]>=18&&P.age[i]<65){adults++;if(P.work[i]>=0)emp++}}
  const s={t:C.time,pop,happy:pop?hap/pop:0,unemp:adults?100*(1-emp/adults):0,wealth:pop?money/pop:0};run('stats',s);C.history.push(s);if(C.history.length>24*30)C.history.shift();C.last=s}
C.on('newHour',sample);
function personPanel(){
  const i=selected;if(!C.alive(i))return `<p class="muted">Click a moving dot or car on the map, or a name anywhere, to meet someone. You can also search:</p><input id="who" type="search" placeholder="Search a name…" autocomplete="off"><div id="whoRes"></div>`;
  const hb=B[P.home[i]],wb=B[P.work[i]];
  return `<div class="ph"><h2>${esc(C.name(i))}</h2><div class="muted">${Math.floor(P.age[i])} · ${esc(cap(C.jobTitle(i)))}${wb?` at ${C.blink(wb.id)}`:''}</div></div>
  <div class="row"><button data-do="follow">${follow?'Stop following':'Follow'}</button><button data-do="talk">Talk</button><button data-do="locate">Show on map</button></div>
  <p><b>Now:</b> ${esc(cap(C.doing(i)))}</p>
  <div class="bars">${C.bar('Food',P.food[i],'#e0a44a')}${C.bar('Energy',P.energy[i],'#5b9bd5')}${C.bar('Friends',P.social[i],'#d0569a')}${C.bar('Fun',P.fun[i],'#9a5fd0')}${C.bar('Health',P.health[i],'#e04848')}${C.bar('Happy',P.happy[i],'#3faa6a')}</div>
  <p class="muted">$${Math.round(P.money[i]).toLocaleString()} · lives in ${hb?C.blink(hb.id):'no home'} · skill ${Math.round(P.skill[i]*100)} · creativity ${Math.round(P.creat[i]*100)}</p>
  ${P.partner[i]>=0&&C.alive(P.partner[i])?`<p>Partner: ${C.link(P.partner[i])}</p>`:''}
  ${C.friendsOf(i).length?`<p>Friends: ${C.friendsOf(i).map(C.link).join(', ')}</p>`:''}
  ${collect('personSections',i).join('')}
  <div id="talkBox"></div>`}
function placePanel(){
  const b=B[selBuilding];if(!b)return '<p class="muted">Click a building on the map to see who lives or works there.</p>';
  const T=C.TYPES[b.type];const res=[],wk=[],here=[];
  for(let i=0;i<C.count;i++){if(!P.alive[i])continue;if(P.home[i]===b.id&&res.length<40)res.push(i);if(P.work[i]===b.id&&wk.length<40)wk.push(i);if(P.at[i]===b.id&&!P.moving[i]&&here.length<40)here.push(i)}
  return `<h2>${esc(C.bName(b))}</h2><div class="muted">${esc(T.name)} · ${esc(C.streetName(b))} · ${esc(b.district)}${b.level>1?` · level ${b.level}`:''}</div>
  ${b.res?`<p>${b.residents} of ${b.res} homes filled</p>`:''}${b.jobs?`<p>${b.workers} of ${b.jobs} jobs filled</p>`:''}
  <p><b>Inside now (${b.occ}):</b> ${here.map(C.link).join(', ')||'nobody'}</p>
  ${res.length?`<p><b>Residents:</b> ${res.map(C.link).join(', ')}${b.residents>40?' …':''}</p>`:''}
  ${wk.length?`<p><b>Staff:</b> ${wk.map(C.link).join(', ')}${b.workers>40?' …':''}</p>`:''}
  ${collect('placeSections',b).join('')}`}
function cityPanel(){
  const s=C.last||{};const hist=C.history.slice(-72);
  return `<div class="kpis"><div><b>${(s.pop||0).toLocaleString()}</b><span>people</span></div><div><b>${Math.round(s.happy||0)}</b><span>happiness</span></div><div><b>${(s.unemp||0).toFixed(1)}%</b><span>unemployed</span></div></div>
  <h3>Population, last 3 days</h3>${C.spark(hist.map(h=>h.pop),'#3e7bd6')}
  <h3>Happiness</h3>${C.spark(hist.map(h=>h.happy),'#3faa6a')}
  ${collect('stats_panel').join('')}
  <h3>What's happening</h3><div class="log">${LOG.slice(0,60).map(l=>`<div class="k-${l.kind}"><span>${C.stamp(l.t)}</span>${l.html}</div>`).join('')}</div>`}
C.addTab('city','City',cityPanel,{order:0});
C.addTab('person','Person',personPanel,{order:10});
C.addTab('place','Place',placePanel,{order:20});

/* ---------- talking ---------- */
let talkWith=-1,convo=[];C.talkWith=()=>talkWith;
function ruleReply(i,text){
  const t=text.toLowerCase();if(P.act[i]===A.sleep&&!P.moving[i])return'Zzz… it’s the middle of the night!';
  const mod=firstOf('replies',i,t,text);if(mod)return mod;
  if(/\b(hi|hello|hey|good (morning|evening|afternoon))\b/.test(t))return pick(['Hi there!','Hello! Do I know you?','Hey. Nice day, isn’t it?']);
  if(/how are you|how('| a)?re you|feeling/.test(t))return `Honestly? I feel ${feel(i)}.`;
  if(/what are you doing|doing|up to/.test(t))return `I’m ${C.doing(i)}.`;
  if(/\b(job|work)\b/.test(t))return P.work[i]>=0?`I’m a ${C.jobTitle(i)} at ${C.bLabel(B[P.work[i]])}.`:P.age[i]<18?'I’m still in school!':'I’m between jobs right now. It’s rough.';
  if(/\b(name|who are you)\b/.test(t))return `I’m ${C.name(i)}.`;
  if(/\b(age|old)\b/.test(t))return `I’m ${Math.floor(P.age[i])}.`;
  if(/\b(friend|friends)\b/.test(t)){const f=C.friendsOf(i);return f.length?`My friends? ${f.slice(0,3).map(C.name).join(', ')}.`:'I don’t have many friends here yet.'}
  if(/\b(weather|rain|sun)\b/.test(t))return C.weather==='rainy'?'Pouring again. Typical.':`It’s ${C.weather}, ${C.temp} degrees.`;
  if(/\b(bye|goodbye|see you)\b/.test(t))return'Take care!';
  return pick(['Huh, interesting.','I hadn’t thought about it like that.','Sorry, I’m a bit distracted today.','Ha! You’re funny.'])}
C.ruleReply=ruleReply;
function openTalk(i){talkWith=i;convo=[];C.selectCitizen(i);setTimeout(renderTalk,0)}
function renderTalk(){const box=document.getElementById('talkBox');if(!box||talkWith!==selected)return;
  box.innerHTML=`<div class="dlg"><div class="lines" id="lines">${convo.map(m=>`<div class="ln${m.role==='user'?' me':''}">${esc(m.content)}</div>`).join('')}</div>
  <form id="say"><input id="sayIn" autocomplete="off" maxlength="200" placeholder="Say something to ${esc(C.first(talkWith))}…"><button>Say</button></form></div>`;
  const l=document.getElementById('lines');l.scrollTop=1e9;document.getElementById('sayIn').focus()}
async function playerSays(text){const i=talkWith;if(!C.alive(i)||!text)return;convo.push({role:'user',content:text});renderTalk();
  const sys=C.persona(i,'A stranger (the player) is talking to you on the street.');
  const fb=ruleReply(i,text);convo.push({role:'assistant',content:'…'});renderTalk();
  const reply=await C.ask([{role:'system',content:sys},...convo.slice(0,-1).slice(-8)],fb,{wait:true,name:C.name(i)});
  convo[convo.length-1]={role:'assistant',content:reply};run('event',`talk`,'talk',i);renderTalk();
  if(C.onTalk)C.onTalk(i,text,reply)}
C.openTalk=openTalk;C.playerSays=playerSays;

/* ================= start ================= */
C.config={population:3000};
function generate(){
  buildMap();
  run('generate');   // modules may place special buildings first
  // place big landmarks
  const blkNear=(dx,dy)=>{let best=null,bd=1e9;for(const b of blocks){if(b.wet||b.big>=0||b.lots.some(l=>lots[l].building>=0))continue;const d=Math.hypot(b.x+4-(CX+dx),b.y+4-(CY+dy));if(d<bd){bd=d;best=b}}return best};
  const place=(t,dx,dy)=>{const b=blkNear(dx,dy);if(b)addBuilding(t,b.id)};
  place('cityhall',0,0);place('park',-12,8);place('park',18,-22);place('park',-38,-20);place('hospital',12,14);place('stadium',-30,24);
  place('school',-22,-8);place('school',22,10);place('school',-6,30);place('school',-44,8);place('supermarket',-14,-22);place('supermarket',8,26);place('power',58,30);
  for(const [dx,dy] of [[62,10],[66,22],[52,40],[70,0]])place('factory',dx,dy);
  for(const [dx,dy] of [[-80,-40],[-84,0],[-80,40],[80,-50],[-60,-60],[-50,60]])place('farm',dx,dy);
  // fill lots by district
  for(const lot of lots){if(lot.building>=0||blocks[lot.block].big>=0)continue;const d=lot.district,r=rand();let t=null;
    if(d==='downtown')t=r<.35?'office':r<.6?'tower':r<.72?'restaurant':r<.82?'cafe':r<.9?'shop':r<.94?'cinema':'apartment';
    else if(d==='midtown')t=r<.42?'apartment':r<.52?'shop':r<.6?'restaurant':r<.66?'cafe':r<.7?'office':r<.73?'gym':r<.75?'clinic':r<.77?'lab':r<.9?null:'house';
    else if(d==='suburbs')t=r<.55?'house':r<.6?'shop':r<.62?'cafe':r<.64?'restaurant':r<.65?'clinic':r<.66?'gym':null;
    else if(d==='industrial')t=r<.35?'warehouse':r<.45?'office':r<.5?'lab':null;
    else t=r<.08?'house':null;
    if(t)addBuilding(t,lot.id)}
  // bigger cities: build up (houses -> apartments -> towers) and out (new houses on empty lots) until everyone fits
  const capOf=b=>Math.min(b.res,Math.max(1,Math.floor(b.res/3))*2.6);
  let cap=0;for(const b of B)if(b&&b.res)cap+=capOf(b);
  const want=C.config.population*1.15;let guard=0;
  while(cap<want&&guard++<5000){const lot=lots[ri(0,lots.length-1)];if(blocks[lot.block].big>=0||blocks[lot.block].wet)continue;
    const b=lot.building>=0?B[lot.building]:null,d=lot.district;let t=null;
    if(!b){if(d==='suburbs'||d==='outskirts'&&rand()<.5)t='house';else if(d==='midtown')t='apartment';else if(d==='downtown')t='tower';
      if(t){const nb=addBuilding(t,lot.id);if(nb)cap+=capOf(nb)}continue}
    if(b.type==='house'&&(d==='midtown'||d==='suburbs'&&rand()<.3))t='apartment';
    else if(b.type==='apartment'&&(d==='midtown'||d==='downtown')&&rand()<.5)t='tower';
    else if(d==='downtown'&&(b.type==='office'||b.type==='cinema')&&rand()<.08)t='tower';
    if(t){cap-=b.res?capOf(b):0;changeType(b.id,t);cap+=capOf(B[b.id])}}
  // ...with enough schools, parks, clinics, fun and workplaces for that many people
  const tgt=C.config.population,cnt=t=>(C.byType[t]||[]).length;
  const freeLot=ds=>{for(let k=0;k<400;k++){const l=lots[ri(0,lots.length-1)];if(l.building<0&&blocks[l.block].big<0&&!blocks[l.block].wet&&ds.includes(l.district))return l.id}return -1};
  const want2=[['school',()=>cnt('school')*1700<tgt,'block'],['park',()=>cnt('park')*1400<tgt,'block'],['hospital',()=>cnt('hospital')*9000<tgt,'block'],
    ['supermarket',()=>cnt('supermarket')*2500<tgt,'block'],['clinic',()=>(cnt('clinic')+cnt('hospital')*6)*1300<tgt,'lot',['midtown','suburbs']],
    ['gym',()=>(cnt('gym')+cnt('cinema')+cnt('stadium')*3)*450<tgt,'lot',['midtown','suburbs']],['cinema',()=>(cnt('gym')+cnt('cinema')+cnt('stadium')*3)*450<tgt,'lot',['downtown','midtown']],
    ['shop',()=>(cnt('shop')+cnt('cafe')+cnt('restaurant')+cnt('supermarket')*4)*55<tgt,'lot',['midtown','suburbs']],['cafe',()=>(cnt('shop')+cnt('cafe')+cnt('restaurant')+cnt('supermarket')*4)*70<tgt,'lot',['midtown','downtown','suburbs']],
    ['office',()=>(cnt('office')*90+cnt('lab')*25+cnt('warehouse')*25+cnt('factory')*120)<tgt*.75,'lot',['downtown','midtown','industrial']],
    ['warehouse',()=>(cnt('office')*90+cnt('lab')*25+cnt('warehouse')*25+cnt('factory')*120)<tgt*.75,'lot',['industrial']],
    ['factory',()=>cnt('factory')*2200<tgt,'block'],['farm',()=>cnt('farm')*1500<tgt,'block']];
  for(let round=0;round<60;round++){let any=false;
    for(const [t,need,size,ds] of want2){if(!need())continue;any=true;
      if(size==='block'){const dx=t==='farm'?(rand()<.5?-1:1)*ri(70,90):t==='factory'?ri(50,75):ri(-55,55),dy=ri(-50,50);place(t,dx,dy)}
      else{const l=freeLot(ds);if(l>=0)addBuilding(t,l)}}
    if(!any)break}
  // populate homes up to the target population
  const homes=[];for(const b of B)if(b&&b.res)homes.push(b);
  let made=0,target=C.config.population;homes.sort(()=>rand()-.5);
  outer:for(const hb of homes){let units=Math.max(1,Math.floor(hb.res/3));
    while(units-->0&&hb.residents<hb.res){if(made>=target)break outer;
      const size=Math.min(hb.res-hb.residents,pick([1,1,2,2,2,3,3,4,4,5]));const ln=ri(0,C.LAST.length-1);let first=-1,prev=-1;
      for(let k=0;k<size;k++){const adult=k<2;const age=adult?ri(20,80):ri(0,17);if(!adult&&prev>=0&&P.age[prev]<25)break;
        const i=addCitizen({age,home:hb.id,ln});if(i<0)break outer;if(first<0)first=i;P.household[i]=first;
        if(k===1&&adult&&rand()<.85){P.partner[i]=first;P.partner[first]=i;P.age[i]=clamp(P.age[first]+gauss()*4,20,90)}
        prev=i;made++}}}
  // jobs
  const jobs=[];for(const b of B)if(b&&b.jobs)for(let k=0;k<b.jobs;k++)jobs.push(b.id);jobs.sort(()=>rand()-.5);let jk=0;
  for(let i=0;i<C.count;i++){if(!P.alive[i]||P.age[i]<18||P.age[i]>=66)continue;if(rand()<.05)continue;
    while(jk<jobs.length&&B[jobs[jk]].workers>=B[jobs[jk]].jobs)jk++;if(jk>=jobs.length)break;C.setJob(i,jobs[jk])}
  // friendships: neighbours, coworkers and random links
  for(let i=0;i<C.count;i++){if(!P.alive[i])continue;for(let k=0;k<3;k++){const j=ri(0,C.count-1);if(!P.alive[j])continue;
    const same=P.home[j]===P.home[i]||P.work[j]===P.work[i]&&P.work[i]>=0||Math.abs(P.age[j]-P.age[i])<8;if(same||rand()<.2)C.addFriend(i,j)}}
}
/* ================= saving and loading =================
   The whole city is saved in the browser (IndexedDB) every minute and when the page is hidden, and loaded again on the
   next visit. A save = the engine's state (citizens' typed arrays, buildings, clock, logs, history, plans, info)
   plus whatever each module puts in the 'save' hook: C.on('save', mods => { mods.econ = {...} }).
   On load the engine restores its own state, sets C.resumed = true, runs the 'load' hook with that mods object
   (each module restores its part) and then the usual 'start' hook (modules skip their first-time setup when C.resumed). */
const SAVE_V=1;
const b64=u8=>{let s='';for(let k=0;k<u8.length;k+=0x8000)s+=String.fromCharCode.apply(null,u8.subarray(k,k+0x8000));return btoa(s)};
const unb64=str=>{const s=atob(str),u=new Uint8Array(s.length);for(let k=0;k<s.length;k++)u[k]=s.charCodeAt(k);return u};
const PER={wp:10,friends:6};
function snapshot(){
  const n=C.count,arr={};
  for(const k in P){const a=P[k],len=n*(PER[k]||1);arr[k]=b64(new Uint8Array(a.buffer,0,len*a.BYTES_PER_ELEMENT))}
  const pl=[];for(const [i,p] of plans){const o={};for(const k in p){const v=p[k];if(typeof v!=='function')o[k]=v}pl.push([i,o])}
  const mods={};run('save',mods);
  return {v:SAVE_V,savedAt:Date.now(),name:C.cityName||'Brightwater',seed,time:C.time,weather:C.weather,temp:C.temp,count:n,free:C.free,
    pop:C.population(),config:C.config,modSources:C.modSources||{},cam:{x:cam.x,y:cam.y,z:cam.z},
    P:arr,B:B.map(b=>b?Object.assign({},b):null),byType:C.byType,info:C.info,LOG:LOG.slice(0,200),history:C.history.slice(-24*14),plans:pl,mods}}
function restore(S){
  if(!S||S.v!==SAVE_V)throw new Error('save version');
  buildMap();seed=S.seed|0;C.time=S.time;C.weather=S.weather;C.temp=S.temp;C.config=Object.assign(C.config,S.config||{});
  B.length=0;for(const k in C.byType)delete C.byType[k];
  for(const b of S.B){B.push(b);if(!b)continue;b.data=b.data||{};for(const l of b.lots)lots[l].building=b.id;
    if(C.TYPES[b.type]&&C.TYPES[b.type].size==='block'||b.lots.length>1)blocks[lots[b.lots[0]].block].big=b.id;(C.byType[b.type]=C.byType[b.type]||[]).push(b.id)}
  if(S.byType){for(const k in C.byType)delete C.byType[k];for(const k in S.byType)C.byType[k]=S.byType[k].filter(id=>B[id]&&B[id].type===k)}
  C.count=S.count;C.free=S.free||[];
  for(const k in P){const a=P[k];if(!S.P[k])continue;const u=unb64(S.P[k]);new Uint8Array(a.buffer).set(u.subarray(0,Math.min(u.length,a.byteLength)))}
  C.info=S.info||{};LOG.length=0;LOG.push(...(S.LOG||[]));C.history.length=0;C.history.push(...(S.history||[]));C.last=C.history[C.history.length-1];
  C.modSources={};C.mods={};for(const key in S.modSources||{})for(const src in S.modSources[key])C.setMod(src,key,S.modSources[key][src]);
  plans.clear();for(const [i,p] of S.plans||[])plans.set(i,p);
  if(S.cam)Object.assign(cam,S.cam);C.cityName=S.name;
  C.resumed=true;C.savedMods=S.mods||{};staticDirty=true}
/* gzip when the browser can, so a 10,000-person city is about 1-2 MB */
async function pack(obj){const txt=JSON.stringify(obj);
  if(typeof CompressionStream==='undefined')return new Blob([txt],{type:'application/json'});
  return await new Response(new Blob([txt]).stream().pipeThrough(new CompressionStream('gzip'))).blob()}
async function unpack(blob){const head=new Uint8Array(await blob.slice(0,2).arrayBuffer());
  if(head[0]===0x1f&&head[1]===0x8b)return JSON.parse(await new Response(blob.stream().pipeThrough(new DecompressionStream('gzip'))).text());
  return JSON.parse(await blob.text())}
const DB={db:null,
  open(){if(this.db)return Promise.resolve(this.db);return new Promise((res,rej)=>{let r;try{r=indexedDB.open('brightwater',1)}catch(e){return rej(e)}
    r.onupgradeneeded=()=>r.result.createObjectStore('saves');r.onsuccess=()=>res(this.db=r.result);r.onerror=()=>rej(r.error);r.onblocked=()=>rej(new Error('blocked'))})},
  async put(k,v){const db=await this.open();return new Promise((res,rej)=>{const tx=db.transaction('saves','readwrite');tx.objectStore('saves').put(v,k);tx.oncomplete=()=>res(true);tx.onerror=()=>rej(tx.error);tx.onabort=()=>rej(tx.error)})},
  async get(k){const db=await this.open();return new Promise((res,rej)=>{const tx=db.transaction('saves','readonly');const r=tx.objectStore('saves').get(k);r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)})},
  async del(k){const db=await this.open();return new Promise((res,rej)=>{const tx=db.transaction('saves','readwrite');tx.objectStore('saves').delete(k);tx.oncomplete=()=>res(true);tx.onerror=()=>rej(tx.error)})}};
const withTimeout=(p,ms)=>Promise.race([p,new Promise((_,rej)=>setTimeout(()=>rej(new Error('timeout')),ms))]);
const Saves={last:0,lastTime:-1,busy:false,ok:true,error:'',
  async save(slot='auto',quiet){if(this.busy)return false;this.busy=true;
    try{const t0=performance.now();const S=snapshot();const blob=await pack(S);
      await DB.put(slot,{blob,meta:{savedAt:S.savedAt,day:C.day()+1,time:C.fmt(),pop:S.pop,size:blob.size}});
      this.last=Date.now();this.lastTime=C.time;this.ok=true;this.error='';this.ms=Math.round(performance.now()-t0);this.size=blob.size;renderSaveChip();return true}
    catch(e){console.error('save',e);this.ok=false;this.error=String(e.message||e);renderSaveChip();return false}finally{this.busy=false}},
  async meta(slot='auto'){try{const r=await withTimeout(DB.get(slot),4000);return r?r.meta:null}catch{return null}},
  async loadBlob(slot='auto'){const r=await withTimeout(DB.get(slot),4000);return r?r.blob:null},
  async exportBlob(){return await pack(snapshot())},
  async clear(){try{await DB.del('auto')}catch{}}};
C.saves=Saves;C.snapshot=snapshot;C.pack=pack;C.unpack=unpack;
function renderSaveChip(){const el=document.getElementById('saveChip');if(!el)return;
  if(!Saves.ok){el.textContent='Not saved';el.title=Saves.error;el.classList.add('warn');return}el.classList.remove('warn');
  if(!Saves.last){el.textContent='Save';return}
  const s=Math.round((Date.now()-Saves.last)/1000);el.textContent=s<60?'Saved just now':`Saved ${Math.round(s/60)} min ago`}
function startFresh(){generate();
  for(let i=0;i<C.count;i++)if(P.alive[i]){P.until[i]=C.time+rand()*90;const hb=B[P.home[i]];if(hb){P.x[i]=hb.door[0];P.y[i]=hb.door[1]}P.act[i]=A.sleep}
  run('start');newDay();lastDay=C.day();lastHour=Math.floor(C.hour());sample()}
function resume(S){restore(S);run('load',C.savedMods);run('start');lastDay=C.day();lastHour=Math.floor(C.hour());
  const away=Math.round((Date.now()-S.savedAt)/60000);
  C.log(`<b>Welcome back.</b> ${esc(C.cityName||'Brightwater')} carried on from where you left it (saved ${away<2?'just now':away<120?away+' minutes ago':Math.round(away/60)+' hours ago'}).`,'city');
  C.toast(`Welcome back to ${C.cityName||'Brightwater'}`)}
async function start(){
  ui();run('init');
  const q=new URLSearchParams(location.search);let resumed=false;
  if(!q.has('new')&&!q.has('pop')){
    try{const blob=C.importBlob||await Saves.loadBlob('auto');if(blob){const S=await unpack(blob);resume(S);resumed=true;Saves.last=S.savedAt;Saves.lastTime=C.time}}
    catch(e){console.error('could not load the saved city',e);C.loadError=String(e.message||e);
      if(lots.length){try{await DB.put('broken',await DB.get('auto'))}catch{}location.replace(location.pathname+'?new=1');return}}}
  if(!resumed)startFresh();
  if(C.loadError)C.log(`<b>Your saved city could not be opened</b> (${esc(C.loadError.slice(0,80))}), so a new one was started. The old save was kept aside.`,'city');
  if(q.has('new')||q.has('pop'))try{history.replaceState(null,'',location.pathname)}catch{}
  // autosave every minute of real time (when the clock moved) and when the page is hidden or closed
  setInterval(()=>{if(C.time!==Saves.lastTime&&Date.now()-Saves.last>(C.count>6000?110000:50000))Saves.save('auto')},10000);
  setInterval(renderSaveChip,10000);
  addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden'&&C.time!==Saves.lastTime)Saves.save('auto')});
  addEventListener('pagehide',()=>{if(C.time!==Saves.lastTime)Saves.save('auto')});
  renderSaveChip();
  renderTabs();renderPanel(true);
  let last=performance.now(),panelT=0;
  function loop(now){
    const dt=Math.min(.1,(now-last)/1000);last=now;
    let gm=dt*C.speed;const t0=performance.now();
    while(gm>0&&performance.now()-t0<30){const s=Math.min(gm,1);step(s);gm-=s}
    draw(now);
    if(now-panelT>500){panelT=now;renderPanel(false);renderTop()}
    requestAnimationFrame(loop)}
  requestAnimationFrame(loop);
}
C.start=start;
function renderTop(){const s=C.last||{};C.ui.clock.textContent=`${C.date()} · ${C.fmt()} · ${C.weather}`;
  const chips=[`<span><b>${C.population().toLocaleString()}</b> people</span>`,`<span><b>${Math.round(s.happy||0)}</b> happiness</span>`,...collect('stats_chips')];
  const h=chips.join('');if(C.ui.chips.innerHTML!==h)C.ui.chips.innerHTML=h}
function ui(){
  const $=id=>document.getElementById(id);
  C.ui={clock:$('clock'),chips:$('chips'),tabs:$('tabs'),panel:$('panel'),aiStatus:$('aiStatus'),epUrl:$('epUrl'),epStatus:$('epStatus'),chip:$('brainChip'),model:$('model')};
  cv=$('map');ctx=cv.getContext('2d');C.canvas=cv;C.ctx=ctx;
  bg=document.createElement('canvas');bg.width=W*TILE;bg.height=H*TILE;bgx=bg.getContext('2d');
  const fit=()=>{const r=cv.getBoundingClientRect();const dpr=Math.min(2,window.devicePixelRatio||1);cv.width=Math.round(r.width*dpr);cv.height=Math.round(r.height*dpr);C.dpr=dpr};
  fit();addEventListener('resize',fit);
  // pan & zoom
  let drag=null,moved=false;const pts=new Map();
  cv.addEventListener('pointerdown',e=>{cv.setPointerCapture(e.pointerId);pts.set(e.pointerId,[e.clientX,e.clientY]);drag={x:e.clientX,y:e.clientY,cx:cam.x,cy:cam.y,z:cam.z,d:pts.size===2?dist2():0};moved=false});
  const dist2=()=>{const a=[...pts.values()];return Math.hypot(a[0][0]-a[1][0],a[0][1]-a[1][1])};
  cv.addEventListener('pointermove',e=>{if(!drag)return;pts.set(e.pointerId,[e.clientX,e.clientY]);const dpr=C.dpr;
    if(pts.size===2){if(!drag.d)drag.d=dist2();cam.z=clamp(drag.z*dist2()/drag.d,.25,4);moved=true;return}
    const dx=(e.clientX-drag.x)*dpr,dy=(e.clientY-drag.y)*dpr;if(Math.abs(dx)+Math.abs(dy)>6)moved=true;
    if(moved){follow=false;cam.x=drag.cx-dx/cam.z;cam.y=drag.cy-dy/cam.z}});
  const up=e=>{pts.delete(e.pointerId);if(!drag)return;if(!moved&&pts.size===0)click(e);if(pts.size===0)drag=null};
  cv.addEventListener('pointerup',up);cv.addEventListener('pointercancel',e=>{pts.delete(e.pointerId);drag=null});
  cv.addEventListener('wheel',e=>{e.preventDefault();const r=cv.getBoundingClientRect(),dpr=C.dpr;const sx=(e.clientX-r.left)*dpr,sy=(e.clientY-r.top)*dpr;
    const [wx,wy]=screenToWorld(sx,sy);cam.z=clamp(cam.z*Math.exp(-e.deltaY*.0015),.25,4);const [nx,ny]=screenToWorld(sx,sy);cam.x+=wx-nx;cam.y+=wy-ny},{passive:false});
  function click(e){const r=cv.getBoundingClientRect(),dpr=C.dpr;const [wx,wy]=screenToWorld((e.clientX-r.left)*dpr,(e.clientY-r.top)*dpr);
    const tx=wx/TILE-.5,ty=wy/TILE-.5;
    if(firstOf('click',wx/TILE,wy/TILE,e))return;
    let best=-1,bd=(10/cam.z/TILE)**2+.6;
    for(let i=0;i<C.count;i++){if(!P.alive[i]||!P.moving[i])continue;const d=(P.x[i]-tx)**2+(P.y[i]-ty)**2;if(d<bd){bd=d;best=i}}
    if(best>=0){C.selectCitizen(best);return}
    const x=Math.floor(wx/TILE),y=Math.floor(wy/TILE),l=lotAt[y*W+x];let bid=-1;
    if(l>=0)bid=lots[l].building;if(bid<0&&x>=0&&y>=0){const bk=blocks.find(k=>x>=k.x&&x<k.x+9&&y>=k.y&&y<k.y+9);if(bk&&bk.big>=0)bid=bk.big}
    if(bid>=0)C.selectBuilding(bid)}
  C.ui.tabs.addEventListener('click',e=>{const b=e.target.closest('[data-tab]');if(b)C.showTab(b.dataset.tab)});
  C.ui.panel.addEventListener('click',e=>{
    const a=e.target.closest('[data-cit]');if(a){e.preventDefault();C.selectCitizen(+a.dataset.cit);return}
    const bl=e.target.closest('[data-bld]');if(bl){e.preventDefault();const b=B[+bl.dataset.bld];if(b){C.selectBuilding(b.id);C.focus(b.x+b.w/2,b.y+b.h/2)}return}
    const d=e.target.closest('[data-do]');if(d){const i=selected;
      if(d.dataset.do==='follow'){follow=!follow;if(follow)cam.z=Math.max(cam.z,1.6);renderPanel(true)}
      if(d.dataset.do==='talk')openTalk(i);
      if(d.dataset.do==='locate'){const x=P.moving[i]?P.x[i]:B[P.at[i]]?.door[0],y=P.moving[i]?P.y[i]:B[P.at[i]]?.door[1];C.focus(x,y,Math.max(cam.z,1.5))}}
    const t=tabs.find(t=>t.id===activeTab);if(t&&t.onClick)t.onClick(e)});
  C.ui.panel.addEventListener('submit',e=>{if(e.target.id==='say'){e.preventDefault();const inp=document.getElementById('sayIn');const v=inp.value.trim();inp.value='';playerSays(v)}});
  C.ui.panel.addEventListener('input',e=>{if(e.target.id==='who'){const q=e.target.value.trim().toLowerCase();const out=[];if(q.length>=2)for(let i=0;i<C.count&&out.length<20;i++)if(P.alive[i]&&C.name(i).toLowerCase().includes(q))out.push(i);
    document.getElementById('whoRes').innerHTML=out.map(i=>`<div>${C.link(i)} <span class="muted">${Math.floor(P.age[i])}, ${esc(C.jobTitle(i))}</span></div>`).join('')}});
  // the panel re-renders, so keep the talk box alive while typing
  const origRender=renderPanel;renderPanel=function(force){if(talkWith===selected&&activeTab==='person'&&document.activeElement&&document.activeElement.id==='sayIn'&&!force)return;origRender(force);if(talkWith===selected&&activeTab==='person')renderTalk()};
  // speed
  $('speed').addEventListener('click',e=>{const b=e.target.closest('button');if(!b)return;C.speed=+b.dataset.s;document.querySelectorAll('#speed button').forEach(x=>x.classList.toggle('on',x===b))});
  addEventListener('keydown',e=>{if(['INPUT','TEXTAREA','SELECT'].includes(document.activeElement?.tagName))return;
    if(e.key===' '){e.preventDefault();$('speed').querySelector(C.speed?'[data-s="0"]':'[data-s="2"]').click()}
    if(e.key==='Escape'){selected=-1;selBuilding=-1;follow=false}});
  // brain settings
  const store={get(k){try{return localStorage.getItem('bw.'+k)}catch{return null}},set(k,v){try{localStorage.setItem('bw.'+k,v)}catch{}}};
  const setMode=m=>{Brain.mode=m;document.querySelectorAll('input[name=brain]').forEach(r=>r.checked=r.value===m);store.set('mode',m);
    C.ui.chip.textContent='Words: '+(m==='webllm'?(Brain.engine?'tiny AI':'tiny AI (not loaded)'):m==='endpoint'?'your server':m==='custom'?'custom brain':'phrasebook')};
  C.setBrainMode=setMode;
  document.querySelectorAll('input[name=brain]').forEach(r=>r.onchange=()=>setMode(r.value));
  C.ui.chip.onclick=()=>{const d=$('brainBox');d.showModal?d.showModal():d.setAttribute('open','')};
  $('brainClose').onclick=()=>$('brainBox').close();
  C.ui.epUrl.value=store.get('ep')||'';C.ui.epUrl.onchange=()=>{store.set('ep',C.ui.epUrl.value.trim());C.ui.epStatus.textContent=C.ui.epUrl.value?'Saved.':''};
  $('loadAI').onclick=async()=>{setMode('webllm');const st=C.ui.aiStatus;
    if(!navigator.gpu){st.textContent='This browser has no WebGPU, so the tiny AI can’t run here. Try Chrome or Edge on a computer.';return}
    st.textContent='Loading the AI library…';
    try{const webllm=await import('https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.88/+esm');
      const appConfig={...webllm.prebuiltAppConfig,cacheBackend:(location.protocol!=='file:'&&window.isSecureContext&&'caches' in window)?'cache':'indexeddb'};
      Brain.engine=await webllm.CreateMLCEngine(C.ui.model.value,{appConfig,initProgressCallback:p=>{st.textContent=`${Math.round((p.progress||0)*100)}% · ${p.text||''}`.slice(0,140)}});
      st.textContent='The AI is awake.';setMode('webllm');store.set('model',C.ui.model.value);C.log('<b>The city’s AI brain woke up.</b>','city')}
    catch(e){console.error(e);Brain.engine=null;st.textContent='Could not load the AI here ('+String(e.message||e).slice(0,90)+'). Open the downloaded file in Chrome instead.'}};
  if(store.get('model'))C.ui.model.value=store.get('model');
  setMode(store.get('mode')==='endpoint'?'endpoint':'rules');
  window.CityBrain={useCustom(fn){Brain.custom=fn;setMode('custom')},brain:Brain,city:C};
  const popSel=$('popSel');{const v=+(new URLSearchParams(location.search).get('pop')||store.get('pop')||3000);C.config.population=v;if(popSel)popSel.value=String(v)}
  // the save menu: save now, save to / load from a file, start a new city
  const sb=$('saveBox');if(!sb)return;
  const info=async()=>{const m=await Saves.meta('auto');$('saveInfo').textContent=m?`Your city is saved in this browser: day ${m.day}, ${m.time}, ${m.pop.toLocaleString()} people (${(m.size/1e6).toFixed(1)} MB). It saves itself every minute or two and when you leave.`:
    'Your city saves itself in this browser every minute or two and when you leave, and carries on when you come back.'};
  $('saveChip').onclick=()=>{info();$('saveMsg').textContent='';$('newCity').textContent='Start a new city';sb.showModal?sb.showModal():sb.setAttribute('open','')};
  $('saveClose').onclick=()=>sb.close();
  const msg=t=>{$('saveMsg').textContent=t};
  $('saveNow').onclick=async()=>{msg('Saving…');msg(await Saves.save('auto')?'Saved.':'Could not save here: '+Saves.error);info()};
  $('saveExport').onclick=async()=>{msg('Packing your city…');
    try{const txt=JSON.stringify(snapshot()),name=`brightwater-day${C.day()+1}.json`;
      let dl=null;try{dl=window.claude&&window.claude.use?await withTimeout(window.claude.use('downloads'),3000):null}catch{}
      if(dl){await dl.save({filename:name,data:new Blob([txt])});msg('Saved to a file.');return}
      const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([txt],{type:'application/json'}));a.download=name;document.body.appendChild(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(a.href),60000);msg('Saved to a file in your downloads.')}
    catch(e){msg(e&&e.code==='declined'?'Not saved.':'Could not save a file here ('+String(e.message||e.code||e).slice(0,80)+').')}};
  $('saveImport').onclick=()=>$('saveFile').click();
  $('saveFile').onchange=async e=>{const f=e.target.files[0];if(!f)return;msg('Reading '+f.name+'…');
    try{const S=await unpack(f);if(!S||S.v!==SAVE_V||!S.P)throw new Error('this is not a Brightwater save');
      await DB.put('auto',{blob:await pack(S),meta:{savedAt:S.savedAt,day:Math.floor(S.time/1440)+1,time:C.fmt(S.time),pop:S.pop,size:f.size}});
      msg('Loaded. Opening it…');Saves.lastTime=C.time;location.replace(location.pathname)}
    catch(err){msg('Could not load that file: '+String(err.message||err).slice(0,100))}};
  let sure=false;
  $('newCity').onclick=async()=>{if(!sure){sure=true;$('newCity').textContent='Yes, replace my city';msg('Your current city will be deleted. Save it to a file first if you want to keep it.');return}
    store.set('pop',popSel.value);await Saves.clear();Saves.lastTime=C.time;location.replace(location.pathname+'?new=1&pop='+popSel.value)};
}
return C;
})();
