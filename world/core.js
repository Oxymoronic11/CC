/* Oakhollow core: map, time, villagers, decisions, chat, brain, drawing, UI.
   Feature modules (economy.js, society.js, mind.js, people.js) plug in through Sim.hooks
   and Sim.addDecider before Sim.start() runs. See MODULES.md for the contract. */
const Sim=(()=>{
const S={};
/* ---------------- hooks ---------------- */
const hooks={init:[],start:[],newDay:[],newHour:[],tick:[],villagerTick:[],arrive:[],finish:[],
  chatTopic:[],chatLines:[],chatAfter:[],persona:[],replies:[],inspector:[],cards:[],dialogActions:[],
  drawStatic:[],drawWorld:[],drawOverlay:[],hint:[],remember:[],playerTalkEnd:[]};
S.hooks=hooks;
S.on=(name,fn)=>{if(!hooks[name])throw new Error('unknown hook '+name);hooks[name].push(fn);return fn};
const run=(name,...a)=>{for(const f of hooks[name])try{f(...a)}catch(e){console.error('hook',name,e)}};
const firstOf=(name,...a)=>{for(const f of hooks[name]){try{const r=f(...a);if(r!=null&&r!==false)return r}catch(e){console.error('hook',name,e)}}return null};
const collect=(name,...a)=>{const out=[];for(const f of hooks[name]){try{const r=f(...a);if(r!=null&&r!=='')Array.isArray(r)?out.push(...r):out.push(r)}catch(e){console.error('hook',name,e)}}return out};
S.run=run;S.firstOf=firstOf;S.collect=collect;

/* ---------------- helpers ---------------- */
let seed=11;const rnd=()=>(seed=(seed*16807)%2147483647,(seed-1)/2147483646);
const pick=a=>a[Math.floor(Math.random()*a.length)];
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const cap=s=>s.charAt(0).toUpperCase()+s.slice(1);
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
Object.assign(S,{pick,esc,cap,clamp,rnd:()=>Math.random()});

/* ---------------- map data (modules may add before start) ---------------- */
const TILE=24,W=48,H=30;S.TILE=TILE;S.W=W;S.H=H;
const G=0,ROAD=1,PLAZA=2,WATER=3,FIELD=4,BLD=5,TREE=6,FOUNT=7,DOCK=8,PATH=9;
S.T={G,ROAD,PLAZA,WATER,FIELD,BLD,TREE,FOUNT,DOCK,PATH};
const map=new Uint8Array(W*H);
const at=(x,y)=>x<0||y<0||x>=W||y>=H?BLD:map[y*W+x];
const set=(x,y,v)=>{if(x>=0&&y>=0&&x<W&&y<H)map[y*W+x]=v};
const fill=(x,y,w,h,v)=>{for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)set(i,j,v)};
const COST={[G]:2.5,[ROAD]:1,[PLAZA]:1,[PATH]:1,[DOCK]:1,[FIELD]:1.8};
const walk=(x,y)=>COST[at(x,y)]!==undefined;
Object.assign(S,{at,set,fill,walk});
/* Buildings: id, name (sign), label (used in sentences), x,y,w,h in tiles, door 's' or 'n'. */
S.BL=[
 {id:'bakery',name:'Bakery',label:'the bakery',x:13,y:7,w:5,h:4,door:'s',roof:'#c8553d',wall:'#f3dcae'},
 {id:'tavern',name:'The Mossy Mug',label:'the Mossy Mug',x:29,y:6,w:7,h:5,door:'s',roof:'#7b4a2b',wall:'#e9d2a3'},
 {id:'smithy',name:'Smithy',label:'the smithy',x:29,y:19,w:5,h:4,door:'n',roof:'#4b4f59',wall:'#c3b39b'},
 {id:'school',name:'Schoolhouse',label:'the schoolhouse',x:13,y:19,w:6,h:4,door:'n',roof:'#3f6e9e',wall:'#f0e4ca'},
 {id:'h1',name:"Bea's cottage",label:"Bea's cottage",x:3,y:3,w:4,h:3,door:'s',roof:'#b5623f',wall:'#efd9b6'},
 {id:'h2',name:'Ironwood house',label:'the Ironwood house',x:8,y:3,w:5,h:3,door:'s',roof:'#6a5a8c',wall:'#e6dcc6'},
 {id:'h3',name:'Ashby farmhouse',label:'the Ashby farmhouse',x:39,y:3,w:5,h:3,door:'s',roof:'#9b7b2f',wall:'#efe0bc'},
 {id:'h5',name:"Pip's shack",label:"Pip's shack",x:16,y:25,w:4,h:3,door:'n',roof:'#4f7f8a',wall:'#d9ccb0'},
];
/* Free building plots a module can use (all clear of roads and trees): */
S.PLOTS=[{x:3,y:19,w:4,h:3,door:'n'},{x:43,y:8,w:4,h:3,door:'s'},{x:41,y:24,w:5,h:3,door:'n'},{x:16,y:2,w:4,h:3,door:'s'}];
S.LOC={};
S.LAMPS=[[19,11],[28,11],[19,18],[28,18],[12,13],[35,13]];
const BENCH=[33,25];

function buildMap(){
  fill(0,14,W,2,ROAD);fill(23,1,2,28,ROAD);fill(19,11,10,8,PLAZA);fill(23,14,2,2,FOUNT);
  fill(37,17,10,5,FIELD);
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const dx=(x+.5-8.5)/4.8,dy=(y+.5-26.5)/2.9;if(dx*dx+dy*dy<1)set(x,y,WATER)}
  const LOC=S.LOC;
  for(const b of S.BL){b.label=b.label||b.name;fill(b.x,b.y,b.w,b.h,BLD);const dx=b.x+Math.floor(b.w/2);
    b.dx=dx;b.ent=[dx,b.door==='s'?b.y+b.h:b.y-1];b.kind='bld';LOC[b.id]=b;b.windows=[];
    for(let i=b.x;i<b.x+b.w;i++)if(Math.abs(i-dx)>=1&&(i-b.x)%2===0)b.windows.push(i)}
  const line=(x0,y0,x1,y1)=>{let x=x0,y=y0;for(;;){if(at(x,y)===G)set(x,y,PATH);if(x===x1&&y===y1)break;if(y!==y1)y+=Math.sign(y1-y);else x+=Math.sign(x1-x)}};
  for(const b of S.BL){const [ex,ey]=b.ent;
    if(b.id==='h5'){line(17,24,22,24);continue}
    if(ey<14||ey>15)line(ex,ey,ex,ey<14?13:16);
    if(b.pathTo)line(...b.pathTo)}
  line(8,23,8,16);line(25,26,33,26);line(36,16,36,19);
  for(let y=23;y<=25;y++)set(8,y,DOCK);
  LOC.square={id:'square',label:'the town square',kind:'spot',tiles:[]};
  for(let y=11;y<19;y++)for(let x=19;x<29;x++){const d=Math.max(Math.abs(x-23.5),Math.abs(y-14.5));if(at(x,y)===PLAZA&&d>=1.5&&d<=3.5&&!(x===23||x===24))LOC.square.tiles.push([x,y])}
  LOC.field={id:'field',label:'the farm field',kind:'spot',tiles:[]};
  for(let y=17;y<22;y++)for(let x=37;x<47;x+=2)LOC.field.tiles.push([x,y]);
  LOC.dock={id:'dock',label:'the fishing dock',kind:'spot',tiles:[[8,25],[8,24]]};
  LOC.park={id:'park',label:'the park bench',kind:'spot',tiles:[[33,26],[34,26],[33,27],[34,27]]};
  seed=5;
  for(let k=0;k<260;k++){const x=Math.floor(rnd()*W),y=Math.floor(rnd()*H);if(at(x,y)!==G)continue;
    let ok=true;for(let j=-1;j<=1;j++)for(let i=-1;i<=1;i++){const t=at(x+i,y+j);if(t===PATH||t===ROAD||t===BLD||t===DOCK)ok=false}
    for(const b of S.BL)if(Math.abs(b.ent[0]-x)<2&&Math.abs(b.ent[1]-y)<2)ok=false;
    for(const p of S.PLOTS)if(x>=p.x-1&&x<=p.x+p.w&&y>=p.y-2&&y<=p.y+p.h+1)ok=false;
    if(x>=30&&x<=37&&y>=25&&y<=28&&!(y===28||x===30||x===37))ok=false;
    if(S.LAMPS.some(([a,b])=>a===x&&b===y))ok=false;
    if(ok)set(x,y,TREE)}
}

/* ---------------- pathfinding ---------------- */
function astar(sx,sy,tx,ty){
  sx=clamp(sx,0,W-1);sy=clamp(sy,0,H-1);
  if(!walk(tx,ty))return null;
  const N=W*H,g=new Float32Array(N).fill(1e9),from=new Int32Array(N).fill(-1),done=new Uint8Array(N);
  const s=sy*W+sx,t=ty*W+tx,heap=[[0,s]];g[s]=0;
  const push=e=>{heap.push(e);let i=heap.length-1;while(i>0){const p=(i-1)>>1;if(heap[p][0]<=heap[i][0])break;[heap[p],heap[i]]=[heap[i],heap[p]];i=p}};
  const pop=()=>{const top=heap[0],last=heap.pop();if(heap.length){heap[0]=last;let i=0;for(;;){const l=2*i+1,r=l+1;let m=i;if(l<heap.length&&heap[l][0]<heap[m][0])m=l;if(r<heap.length&&heap[r][0]<heap[m][0])m=r;if(m===i)break;[heap[m],heap[i]]=[heap[i],heap[m]];i=m}}return top};
  while(heap.length){const [,c]=pop();if(done[c])continue;done[c]=1;if(c===t)break;
    const cx=c%W,cy=(c-cx)/W;
    for(const [dx,dy] of [[1,0],[-1,0],[0,1],[0,-1]]){const nx=cx+dx,ny=cy+dy;if(!walk(nx,ny))continue;const n=ny*W+nx,ng=g[c]+COST[at(nx,ny)];
      if(ng<g[n]){g[n]=ng;from[n]=c;push([ng+Math.abs(nx-tx)+Math.abs(ny-ty),n])}}}
  if(from[t]<0&&t!==s)return null;
  const out=[];for(let c=t;c!==s&&c>=0;c=from[c])out.push([c%W,Math.floor(c/W)]);return out.reverse();
}
S.astar=astar;

/* ---------------- villagers (modules may push more before start) ---------------- */
S.PEOPLE=[
 {id:'bea',name:'Bea',job:'baker',desc:'the cheerful village baker',traits:'chatty, warm, nosy, loves gossip, laughs easily',
  home:'h1',workAt:'bakery',work:[5,13],sleep:[21,5],fav:'square',shirt:'#e07a5f',hair:'#6b3e26',skin:'#f1c7a1',money:30,workLabel:'baking bread',
  quips:['Fresh bread waits for no one!','Have you tried my honey loaf? It is the talk of the town.','Oh, I do love a bit of news.'],
  workMem:['baked a big batch of honey bread','burned a tray of rolls and had to start over','sold out of cinnamon buns before noon'],
  react:['Oh my goodness, really?','No! Tell me everything.','Well, I never!']},
 {id:'tomas',name:'Tomas',job:'tavern keeper',desc:'the tavern keeper of The Mossy Mug',traits:'calm, wise, a little tired, dry humour, knows everyone',
  home:'tavern',workAt:'tavern',work:[11,24],worksRestDay:true,sleep:[1,9],fav:'dock',shirt:'#3d8a6b',hair:'#2b2b2b',skin:'#a8714e',money:60,workLabel:'running the tavern',
  quips:['Everyone ends up at the Mug sooner or later.','Pull up a stool, friend.','I hear a lot, behind that bar.'],
  workMem:['served a full house at the Mossy Mug','broke up an argument about turnips at the bar','tapped a fresh barrel of cider'],
  react:['Hm. Can’t say I’m surprised.','Is that so? I’ll keep an ear out.','Ha. Oakhollow never gets dull.']},
 {id:'fern',name:'Fern',job:'farmer',desc:'the village farmer',traits:'practical, blunt, hardworking, worries about the weather and her crops',
  home:'h3',workAt:'field',work:[6,16],sleep:[21,5],fav:'park',shirt:'#c9a227',hair:'#a0522d',skin:'#e8b58e',money:25,workLabel:'tending the crops',
  quips:['The turnips will not plant themselves.','Rain or shine, the field needs me.','Less talk, more work, I always say.'],
  workMem:['pulled a whole row of turnips','chased crows off the cabbages','fixed the broken fence by the field'],
  react:['Huh. Well, that’s something.','Hmph. Doesn’t help my turnips.','Really? Strange times.']},
 {id:'gus',name:'Gus',job:'blacksmith',desc:'the village blacksmith, married to Mira',traits:'gruff, loud laugh, big-hearted, proud of his work, adores his wife Mira',
  home:'h2',workAt:'smithy',work:[8,17],sleep:[22,6],fav:'tavern',shirt:'#8c3b3b',hair:'#3b2a20',skin:'#d39b72',money:40,workLabel:'hammering at the forge',
  quips:['Nothing a good hammer can’t fix!','Ha! You look like you need a new pair of boots nailed.','Mira says I talk too loud. HA!'],
  workMem:['forged a new plough blade for Fern','fixed the hinge on the school door','made a horseshoe so shiny you can see your face in it'],
  react:['HA! You don’t say!','Hmph. Interesting.','Well, hammer my thumb!']},
 {id:'mira',name:'Mira',job:'teacher',desc:'the schoolteacher, married to Gus',traits:'curious, bookish, kind, asks lots of questions, a bit of a worrier',
  home:'h2',workAt:'school',work:[8,15],sleep:[22,6],fav:'park',shirt:'#5b7fc7',hair:'#1f1a17',skin:'#c68b62',money:35,workLabel:'teaching the children',
  quips:['Did you know owls cannot move their eyes?','Every day is a chance to learn something.','Oh, I have so many questions for you.'],
  workMem:['taught the children their times tables','read the class a story about dragons','found a frog in her desk drawer, again'],
  react:['Fascinating! Why do you think that happened?','Oh dear. Is everyone all right?','How curious!']},
 {id:'pip',name:'Pip',job:'retired sailor',desc:'an old retired sailor who fishes every day',traits:'old, forgetful, tells tall tales about the sea, cheerful, a bit deaf',
  home:'h5',workAt:'dock',work:[7,11],worksRestDay:true,sleep:[21,6],fav:'square',shirt:'#3a5a78',hair:'#e8e8e8',skin:'#e2b48f',money:15,workLabel:'fishing off the dock',
  quips:['Back in my sailing days, the waves were taller than the tavern!','Eh? Speak up, youngster.','The fish are biting today, I can feel it in my knees.'],
  workMem:['caught three little perch','swears he saw a fish as big as a boat','fell asleep holding his fishing rod'],
  react:['Eh? Oh! Well, fancy that.','Reminds me of a storm off the Saltcoast, it does.','Ha! In my day that would never happen.']},
];
/* Starting opinions, [a,b,value]; modules may push more. */
S.BONDS=[['gus','mira',8],['mira','gus',8],['bea','tomas',4],['fern','pip',-1],['pip','bea',3],['tomas','gus',3]];
S.P=[];S.byId={};
const pair=(a,b)=>a.id<b.id?a.id+'|'+b.id:b.id+'|'+a.id;S.pair=pair;
const player={x:23.5,y:17,path:[],cloak:'#7a4fb5',name:'the traveler'};S.player=player;

/* ---------------- time, weather, events ---------------- */
S.T0=6*60+40;S.time=S.T0;S.speed=2.5;S.weather='sunny';
/* Festivals by day number: name shown and used by villagers. Day 0 is Monday. */
S.FEST={2:'Lantern Night',5:'Lantern Night',9:'Lantern Night',12:'Lantern Night'};
const DAYS=['Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'];S.DAYS=DAYS;
const hourOf=()=>(S.time/60)%24,dayOf=()=>Math.floor(S.time/1440);
const inWin=(h,[a,b])=>a<b?h>=a&&h<b:h>=a||h<b;
const untilHour=hh=>{let m=hh*60-(S.time%1440);if(m<=0)m+=1440;return m};
function fmt(t=S.time){const m=Math.floor(t%1440),h=Math.floor(m/60),mm=String(m%60).padStart(2,'0');return `${(h%12)||12}:${mm} ${h<12?'AM':'PM'}`}
const dayName=(t=S.time)=>DAYS[Math.floor(t/1440)%7];
const stamp=()=>`${dayName().slice(0,3)} ${fmt()}`;
const festival=()=>S.FEST[dayOf()]||null;
Object.assign(S,{hourOf,dayOf,inWin,untilHour,fmt,stamp,festival,dayName});
const LOGS=[];let logDirty=true;
function log(html){LOGS.unshift(`<div><span>${stamp()}</span>${html}</div>`);if(LOGS.length>120)LOGS.pop();logDirty=true}
S.log=log;
let gidN=0;S.newGid=p=>(p||'g')+(++gidN);
/* Memory: text = first-person line shown in the inspector; gist = third-person news others can retell;
   imp = how far it spreads (each retelling lowers it by 1; 0 means not worth telling). */
function remember(n,text,gist,imp,gid,extra){
  if(gid&&n.mem.some(m=>m.gid===gid))return false;
  const m=Object.assign({t:S.time,text,gist:gist||text,imp:imp||0,gid:gid||S.newGid(),told:new Set()},extra||{});
  n.mem.unshift(m);if(n.mem.length>40)n.mem.pop();run('remember',n,m);return true}
S.remember=remember;
S.EVENTS=[
 {loc:'square',gist:'a merchant caravan stopped in the square selling silk and spices',say:'A merchant caravan has pulled into the square!'},
 {loc:'field',gist:"Fern's goat escaped and ran straight through the field and up the road",say:'A goat is loose by the farm!'},
 {loc:'dock',gist:'someone saw a giant catfish splashing in the pond',say:'Something huge just splashed in the pond!',tag:'catfish'},
 {loc:'school',gist:'the school bell cracked and now it goes clonk instead of ding',say:'The school bell just went… clonk.'},
 {loc:'square',gist:"a letter arrived saying the king's tax collector will visit next week",say:'A royal messenger nailed a letter to the fountain.'},
 {loc:'smithy',gist:'black smoke poured out of the smithy chimney for an hour',say:'Black smoke is pouring from the smithy!'},
 {loc:'tavern',gist:'a travelling bard played songs at the Mossy Mug',say:'A travelling bard is playing at the Mossy Mug.'},
 {loc:'park',gist:'a family of foxes was spotted under the park bench',say:'There are fox cubs under the park bench!'},
];
let todaysEvent=null;
function locXY(id){const L=S.LOC[id];return L.kind==='bld'?L.ent:L.tiles[0]}
S.locXY=locXY;
/* Who would notice something happening at location id right now. */
S.witnesses=(locId,radius=11)=>{const [ex,ey]=locXY(locId);return S.P.filter(n=>!isAsleep(n)&&(n.inside?n.inside===locId:Math.hypot(n.x-ex,n.y-ey)<radius))};
/* Fire a story event: e={loc,gist,say,imp?,tag?}. Witnesses remember it; returns witnesses. */
function fireEvent(e){
  const gid=e.gid||S.newGid('ev');const ws=S.witnesses(e.loc);
  for(const n of ws){remember(n,`Saw it myself: ${e.gist}.`,e.gist,e.imp||3,gid,{tag:e.tag});bubble(n,pick(['What on earth?','Oh!','Would you look at that!']))}
  log(`<b>Something happened:</b> ${esc(e.say)} ${ws.length?`(${ws.length} saw it)`:'(nobody saw it, yet)'}`);
  const [ex,ey]=locXY(e.loc);if(Math.hypot(player.x-ex,player.y-ey)<12)flash(e.say);
  return ws}
S.fireEvent=fireEvent;
function newDay(){
  const r=Math.random();S.weather=r<.55?'sunny':r<.8?'cloudy':'rainy';
  todaysEvent={e:pick(S.EVENTS),at:(9+Math.random()*9)*60,done:false};
  log(`<b>${dayName()} begins.</b> The sky is ${S.weather}.${festival()?` Tonight is <b>${festival()}</b> in the square!`:''}`);
  if(festival())for(const n of S.P)remember(n,`${festival()} is tonight in the square.`,`${festival()} is tonight in the square`,1,'fest'+dayOf());
  run('newDay',dayOf());
}

/* ---------------- decisions ----------------
   A decider is fn(n, ctx) returning a plan object or null. Highest pri runs first.
   plan = {kind, loc, dur (minutes after arrival) or until (absolute time), label, thought,
           onArrive(n,act)->false to cancel, onTick(n,dm,act), onFinish(n,act), data}
   ctx = {h, day, rest, rain, night, fest} */
const deciders=[];
S.addDecider=(id,pri,fn)=>{const i=deciders.findIndex(d=>d.id===id);if(i>=0)deciders.splice(i,1);deciders.push({id,pri,fn});deciders.sort((a,b)=>b.pri-a.pri)};
S.removeDecider=id=>{const i=deciders.findIndex(d=>d.id===id);if(i>=0)deciders.splice(i,1)};
S.deciders=deciders;
const isAsleep=n=>!!(n.act&&n.act.kind==='sleep'&&!n.path.length);S.isAsleep=isAsleep;
S.addDecider('sleep',100,(n,c)=>{
  if(n.needs.energy<12||(c.night&&n.needs.energy<97))
    return{kind:'sleep',loc:n.home,label:'sleeping',until:c.night?S.time+untilHour(n.sleep[1]):S.time+90,
      thought:c.night?pick(['Bedtime. What a day.','Off to bed, my feet are aching.','Time to sleep.']):'I can barely keep my eyes open… a quick nap.',data:{night:c.night}};
  return null});
/* Default meals (economy.js replaces this decider with a stock-aware one). */
S.addDecider('eat',90,(n,c)=>{
  if(n.needs.hunger<=60)return null;
  let loc=n.home,cost=0;
  if((n.money>=4||n.workAt==='tavern')&&c.h>=7)loc='tavern',cost=n.workAt==='tavern'?0:4;
  else if((n.money>=2||n.workAt==='bakery')&&c.h>=5&&c.h<17)loc='bakery',cost=n.workAt==='bakery'?0:2;
  return{kind:'eat',loc,dur:35,label:loc==='tavern'?'eating stew':loc==='bakery'?'eating a fresh roll':'eating at home',
    thought:pick(['My stomach is growling.','I could eat a horse.','Lunch time, I think.']),
    data:{food:75},onArrive:x=>{x.money-=cost;const owner=S.P.find(o=>o.workAt===loc);if(owner&&owner!==x)owner.money+=cost}}});
S.addDecider('festival',70,(n,c)=>c.fest&&c.h>=19&&c.h<22.5?{kind:'social',loc:'square',dur:40,label:`enjoying ${c.fest}`,thought:`${c.fest}! I love the lights.`}:null);
S.addDecider('work',50,(n,c)=>{
  if(!n.workAt||(c.rest&&!n.worksRestDay)||!inWin(c.h,n.work))return null;
  const left=n.work[1]===24?untilHour(0):untilHour(n.work[1]);
  return{kind:'work',loc:n.workAt,dur:Math.max(20,Math.min(120,left)),label:n.workLabel,
    thought:c.rain&&S.LOC[n.workAt].kind==='spot'?'Ugh, working in the rain again.':pick(['Back to work.','Work, work, work.',`Time for ${n.workLabel}.`,'Lots to do today.'])}});
S.addDecider('social',30,(n,c)=>{
  if(n.needs.social>=45)return null;const loc=c.h>=17||c.rain?'tavern':'square';
  return{kind:'social',loc,dur:60,label:'catching up with neighbours',thought:pick(['I could use some company.','Feeling a bit lonely. Let’s see who is around.','I wonder what the gossip is today.'])}});
S.addDecider('leisure',0,(n,c)=>{
  let loc=n.fav;if(c.h>=20||c.h<5||(c.rain&&S.LOC[loc].kind==='spot'))loc=c.h>=12&&c.h<22&&n.money>3?'tavern':n.home;
  const labels={square:'people-watching by the fountain',park:'relaxing on the park bench',dock:'watching the pond',tavern:'relaxing at the tavern'};
  return{kind:'leisure',loc,dur:50+Math.random()*40,label:labels[loc]||'pottering about at home',
    thought:c.rest?'A day off! Lovely.':pick(['A little free time, at last.','I’ll just take it easy for a bit.','Ahh, peace and quiet.'])}});
function ctxFor(n){const h=hourOf();return{h,day:dayOf(),rest:dayOf()%7===6,rain:S.weather==='rainy',night:inWin(h,n.sleep),fest:festival()}}
S.ctxFor=ctxFor;
function decide(n){
  const c=ctxFor(n);
  for(const d of deciders){let p=null;try{p=d.fn(n,c)}catch(e){console.error('decider',d.id,e)}
    if(p){p.by=d.id;return startPlan(n,p)}}
}
/* Make a villager start a plan right now (modules can call this to interrupt). */
function startPlan(n,p){
  if(n.act&&n.act!==p)n.act=null;
  n.goal=p;if(p.thought)n.thought=p.thought;goTo(n,p.loc)}
S.startPlan=startPlan;S.decide=decide;
function goTo(n,loc){
  const L=S.LOC[loc];if(!L){console.warn('unknown place',loc);n.goal=null;return}
  if(n.inside===loc){n.path=[];arrive(n);return}
  if(n.inside){const b=S.LOC[n.inside];n.x=b.ent[0];n.y=b.ent[1];n.inside=null}
  let tgt=L.kind==='bld'?L.ent:pick(L.tiles);
  if(L.kind==='spot'){const free=L.tiles.filter(t=>!S.P.some(o=>o!==n&&o.destTile&&o.destTile[0]===t[0]&&o.destTile[1]===t[1]));if(free.length)tgt=pick(free)}
  n.dest=loc;n.destTile=tgt;
  n.path=astar(Math.round(n.x),Math.round(n.y),tgt[0],tgt[1])||[tgt];
  if(!n.path.length)arrive(n);
}
function arrive(n){
  const g=n.goal;if(!g)return;const L=S.LOC[g.loc];
  if(L.kind==='bld')n.inside=g.loc;
  const act={kind:g.kind,loc:g.loc,label:g.label,until:g.until||S.time+(g.dur||30),start:S.time,plan:g,data:g.data||{}};
  n.goal=null;
  if(g.onArrive&&g.onArrive(n,act)===false){n.act=null;return}
  n.act=act;run('arrive',n,act);
}
function finish(n){
  const a=n.act;n.act=null;
  if(a.plan&&a.plan.onFinish)try{a.plan.onFinish(n,a)}catch(e){console.error(e)}
  if(a.kind==='work'&&n.workMem&&Math.random()<.45){const w=pick(n.workMem);remember(n,`I ${w}.`,`${n.name} ${w}`,1)}
  run('finish',n,a);
}
S.finish=finish;
const where=n=>n.inside?S.LOC[n.inside].label:n.path.length&&n.dest?`on the way to ${S.LOC[n.dest].label}`:n.act&&S.LOC[n.act.loc]?S.LOC[n.act.loc].label:'out and about';
const doing=n=>n.chat?'chatting with '+n.chat.with:n.talking?'talking with you':n.path.length&&n.goal?`heading to ${S.LOC[n.goal.loc].label}`:n.act?n.act.label:'thinking';
S.where=where;S.doing=doing;

/* ---------------- the brain (swappable) ----------------
   Every line villagers say goes through Brain.complete(messages).
   To plug in another model from the console:  TownBrain.useCustom(async messages => "reply") */
const Brain={mode:'rules',engine:null,busy:false,custom:null,queue:Promise.resolve(),
  ready(){return this.mode==='webllm'?!!this.engine:this.mode==='endpoint'?!!(S.ui.epUrl&&S.ui.epUrl.value.trim()):this.mode==='custom'?!!this.custom:false},
  async complete(messages,max=60){
    const run=async()=>{this.busy=true;try{
      const call=(async()=>{
        if(this.mode==='webllm'){const r=await this.engine.chat.completions.create({messages,max_tokens:max,temperature:.8});return r.choices[0].message.content}
        if(this.mode==='endpoint'){const r=await fetch(S.ui.epUrl.value.trim(),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({model:'local',messages,max_tokens:max,temperature:.8})});
          if(!r.ok)throw new Error('server said '+r.status);const j=await r.json();S.ui.epStatus.textContent='Connected.';return j.choices?.[0]?.message?.content??j.content??j.text}
        if(this.mode==='custom')return await this.custom(messages);
        return null})();
      return await Promise.race([call,new Promise((_,rej)=>setTimeout(()=>rej(new Error('took too long')),25000))]);
    }catch(e){if(this.mode==='endpoint')S.ui.epStatus.textContent='Could not reach the server ('+e.message+'). Using the phrasebook for now.';console.warn(e);return null}
    finally{this.busy=false}};
    const p=this.queue.then(run,run);this.queue=p.catch(()=>{});return p}};
S.Brain=Brain;
function clean(s,name,maxSent=2){
  if(!s)return null;s=String(s).replace(/<think>[\s\S]*?<\/think>/g,'').replace(/\*[^*]*\*/g,'').replace(/\([^)]*\)/g,'').trim();
  s=s.replace(new RegExp('^(\\s*'+name+'\\s*:)','i'),'').replace(/^["“”']+|["“”']+$/g,'').split('\n')[0].trim();
  const parts=s.match(/[^.!?]+[.!?]+/g);if(parts&&parts.length>maxSent)s=parts.slice(0,maxSent).join('').trim();
  if(s.length>220)s=s.slice(0,217).replace(/\s\S*$/,'')+'…';
  if(!s||/as an ai|language model/i.test(s))return null;return s}
/* speak(n, messages, fallbackText, wait): returns model text or the fallback.
   wait=true queues behind other calls (player talk, plans, reflections); false gives up if busy. */
async function speak(n,messages,fallback,wait){
  if(!Brain.ready()||(Brain.busy&&!wait))return fallback;
  const out=clean(await Brain.complete(messages),n.name);return out||fallback}
S.speak=speak;S.clean=clean;
function feelings(n){const f=[];const d=n.needs;
  if(d.hunger>70)f.push('very hungry');else if(d.hunger>50)f.push('a bit peckish');
  if(d.energy<25)f.push('exhausted');else if(d.energy<45)f.push('tired');
  if(d.social<30)f.push('lonely');if(!f.length)f.push('fine');return f.join(', ')}
S.feelings=feelings;
const opWord=v=>v>=6?'you really like them':v>=2?'friendly':v<=-3?'you are wary of them':'neutral, you do not know them well';
S.opWord=opWord;
function persona(n,extra){
  const mems=(S.retrieve?S.retrieve(n,extra||''):n.mem.slice(0,8)).map(m=>'- '+m.text).join('\n')||'- nothing special lately';
  const more=collect('persona',n).join('\n');
  return `You are ${n.name}, ${n.desc} in the small village of Oakhollow. Personality: ${n.traits}.
It is ${dayName()}, ${fmt()}. The weather is ${S.weather}${festival()?` and tonight is ${festival()}`:''}.
Right now you are ${doing(n)} at ${where(n)}. Your body feels ${feelings(n)}. You have ${Math.round(n.money)} coins.
Other villagers: ${S.P.filter(o=>o!==n).map(o=>`${o.name} the ${o.job}`).join(', ')}.
${more?more+'\n':''}Things you remember, newest first:
${mems}
${extra||''}
Speak as ${n.name}: one or two short, casual sentences. Never say you are an AI. No stage directions.`}
S.persona=persona;

/* ---------------- phrasebook (rules) ---------------- */
function ruleReply(n,text){
  const t=text.toLowerCase(),d=n.needs;
  if(isAsleep(n))return pick(['Zzz… mmph… go away, it’s sleeping time…','*snore*… huh? Come back when the sun is up!']);
  const mod=firstOf('replies',n,t,text);if(mod)return mod;
  const other=S.P.find(o=>o!==n&&new RegExp('\\b'+o.name.toLowerCase()+'\\b').test(t));
  if(/\b(bye|goodbye|see you|farewell|later)\b/.test(t))return pick(['Take care now!','See you around, traveler.','Bye! Come by again.']);
  if(other&&/where/.test(t))return `${other.name}? Last I knew, ${other.name} was ${doing(other)} at ${where(other)}.`;
  if(other){const v=n.opinion[other.id]||0;return v>=6?`${other.name}? The best person I know.`:v>=2?`${other.name} is a good sort. ${other.name} is probably ${doing(other)} right now.`:v<0?`${other.name}… we don’t always see eye to eye.`:`${other.name}? Can’t complain.`}
  if(/\b(news|gossip|heard|happen|rumou?r|new)\b/.test(t)){const m=n.mem.find(m=>m.imp>=1&&!m.told.has('player')&&!(m.gid.startsWith('pl')&&!m.text.includes(' told me')));
    if(m){m.told.add('player');if(m.gist.startsWith(n.name+' '))return 'Well, '+m.text.charAt(0).toLowerCase()+m.text.slice(1);return pick(['Did you hear? ','Well, word is ','Between you and me, '])+m.gist+'.'}return 'Nothing new, I’m afraid. Quiet days in Oakhollow.'}
  if(/how are you|how('| a)?re you|how do you feel|feeling/.test(t)){
    if(d.hunger>65)return 'Honestly? I’m starving. I need to eat soon.';if(d.energy<30)return 'Tired. So very tired.';
    if(d.social<35)return 'A bit lonely, to be honest. Glad you stopped by.';return pick(['Can’t complain!','Doing well, thanks for asking.','Not bad at all.'])}
  if(/what are you doing|what('| i)?s up|busy|doing/.test(t))return `I’m ${doing(n)}. ${n.thought}`;
  if(/\b(name|who are you)\b/.test(t))return `I’m ${n.name}, ${n.desc}.`;
  if(/\b(job|work)\b/.test(t))return `I’m the ${n.job} here. ${pick(n.quips)}`;
  if(/\b(time|clock|hour)\b/.test(t))return `It’s about ${fmt()}.`;
  if(/\b(weather|rain|sun|sky)\b/.test(t))return S.weather==='rainy'?'Wet as a fish out there.':S.weather==='sunny'?'Lovely day, isn’t it?':'Bit grey today.';
  if(/\b(food|eat|hungry|bread|stew|drink)\b/.test(t))return n.workAt==='bakery'?'The bakery has fresh rolls!':'The Mossy Mug does a good stew. Bea’s bakery is nice too.';
  if(/\b(thank|thanks|cheers)\b/.test(t))return 'Any time!';
  if(/^(hi|hello|hey|howdy|good (morning|afternoon|evening)|greetings)/.test(t))
    return n.convo.length<=3?'Hello to you too! What brings you by?':pick([`Hello again!`,`Oh, it’s you! Hello.`]);
  if(t.includes('?'))return pick(['Hmm, I couldn’t tell you.','Good question. No idea!','You’d have to ask Tomas, he knows everything.']);
  return pick([...n.quips,'Is that so?','Ha, you’re an odd one. I like it.']);
}
S.ruleReply=ruleReply;

/* ---------------- villager-to-villager chat ----------------
   Topic: {mem} to share news, or {kind:'hungry'|'tired'|'work'|'weather'|'smalltalk'|<module kind>}.
   chatTopic hook: (a,b,defaultTopic) => topic or null to override.
   chatLines hook: (a,b,topic) => {open, answer, prompt?, effects?(a,b,l1,l2)} or null. */
function pickTopic(a,b){
  const m=a.mem.find(m=>m.imp>=1&&!m.told.has(b.id)&&!b.mem.some(x=>x.gid===m.gid));
  let tp;
  if(m&&Math.random()<.8)tp={mem:m};
  else if(a.needs.hunger>60)tp={kind:'hungry'};else if(a.needs.energy<35)tp={kind:'tired'};
  else tp={kind:pick(['work','weather','smalltalk'])};
  return firstOf('chatTopic',a,b,tp)||tp}
function topicText(a,tp){if(tp.prompt)return tp.prompt;return tp.mem&&tp.mem.gist.startsWith(a.name+' ')?`Tell them about your day: ${tp.mem.text}`:tp.mem?`Share this news: ${tp.mem.gist}.`:tp.kind==='hungry'?'Mention that you are really hungry.':tp.kind==='tired'?'Mention that you are very tired.':tp.kind==='work'?`Mention how ${a.workLabel||'your day'} is going.`:tp.kind==='weather'?`Make a remark about the ${S.weather} weather.`:'Make friendly small talk.'}
function ruleOpen(a,b,tp){
  if(tp.open)return tp.open;
  if(tp.mem&&tp.mem.gist.startsWith(a.name+' '))return pick([`${b.name}, guess what? ${tp.mem.text}`,`You know what, ${b.name}? ${tp.mem.text}`]);
  if(tp.mem)return pick([`${b.name}, did you hear? ${cap(tp.mem.gist)}!`,`Guess what, ${b.name}: ${tp.mem.gist}.`,`Word is ${tp.mem.gist}.`]);
  if(tp.kind==='hungry')return 'I’m so hungry I could eat a whole loaf.';if(tp.kind==='tired')return 'I’m dead on my feet today.';
  if(tp.kind==='work')return `Busy day ${a.workLabel||'today'}, ${b.name}.`;
  if(tp.kind==='weather')return S.weather==='rainy'?'Miserable rain, eh?':S.weather==='sunny'?'What a lovely day!':'Grey old sky today.';
  return pick([`Hello, ${b.name}!`,`How are you keeping, ${b.name}?`,pick(a.quips)])}
function ruleAnswer(b,a,tp){
  if(tp.answer)return tp.answer;
  if(tp.mem&&b.mem.some(x=>x.gid===tp.mem.gid))return 'Yes, I heard that already!';
  if(tp.mem)return pick(b.react);return pick(['Ha, same here.',`Hang in there, ${a.name}.`,'You and me both.',pick(b.quips)])}
const avail=n=>!n.talking&&!n.chat&&!isAsleep(n)&&!(n.goal&&n.goal.kind==='sleep'&&n.inside)&&!n.busyNoChat;
S.avail=avail;
function together(a,b){if(a.inside||b.inside)return a.inside&&a.inside===b.inside;return Math.hypot(a.x-b.x,a.y-b.y)<2.2}
S.together=together;
function chatCheck(){
  const P=S.P;
  for(let i=0;i<P.length;i++)for(let j=i+1;j<P.length;j++){const a=P[i],b=P[j];
    if(!avail(a)||!avail(b)||!together(a,b))continue;const k=pair(a,b);if(S.time-(a.lastChat[k]||-999)<120)continue;
    const p=.25+(200-a.needs.social-b.needs.social)/400;if(Math.random()>p)continue;
    a.lastChat[k]=b.lastChat[k]=S.time;const [s,l]=Math.random()<.5?[a,b]:[b,a];runChat(s,l);return}}
/* Chat pauses are measured in game time, so chats take the same share of the day at any speed. */
const gameWaits=[];
S.waitGame=mins=>new Promise(r=>gameWaits.push({at:S.time+mins,r}));
const wait=ms=>S.waitGame(ms/400);
async function runChat(a,b,forced){
  a.chat={with:b.name,id:b.id};b.chat={with:a.name,id:a.id};
  try{
  const tp=forced||pickTopic(a,b);
  const l1=await speak(a,[{role:'system',content:persona(a,`You just bumped into ${b.name} the ${b.job} at ${where(a)}.`)},{role:'user',content:`${topicText(a,tp)} Say it to ${b.name} in one short sentence.`}],ruleOpen(a,b,tp));
  bubble(a,l1);log(`<b>${a.name}</b> to ${b.name}: “${esc(l1)}”`);
  await wait(1600+l1.length*25);
  const l2=await speak(b,[{role:'system',content:persona(b,`${a.name} the ${a.job} is chatting with you.${tp.replyHint?' '+tp.replyHint:''}`)},{role:'user',content:`${a.name} says to you: "${l1}". Reply to ${a.name} in one short sentence.`}],ruleAnswer(b,a,tp));
  bubble(b,l2);log(`<b>${b.name}</b>: “${esc(l2)}”`);
  if(tp.mem){tp.mem.told.add(b.id);if(tp.mem.imp>=1){const learned=remember(b,tp.mem.gist.startsWith(a.name+' ')?`${a.name} told me: “${tp.mem.text}”`:`${a.name} told me ${tp.mem.gist}.`,tp.mem.gist,tp.mem.imp-1,tp.mem.gid,{from:a.id,tag:tp.mem.tag,about:tp.mem.about});if(learned&&tp.mem.gid.startsWith('pl'))log(`<i>Gossip about you is spreading: ${b.name} heard it from ${a.name}.</i>`)}}
  else if(!tp.noMemory){remember(a,`Chatted with ${b.name} at ${where(a)}.`,`${a.name} and ${b.name} had a chat`,0);remember(b,`Chatted with ${a.name}.`,`${a.name} and ${b.name} had a chat`,0)}
  if(!tp.noSocial)for(const [x,y] of [[a,b],[b,a]]){x.needs.social=Math.min(100,x.needs.social+18);x.opinion[y.id]=(x.opinion[y.id]||0)+.5}
  if(tp.effects)tp.effects(a,b,l1,l2);
  run('chatAfter',a,b,tp,l1,l2);
  await wait(1200);
  }finally{a.chat=b.chat=null}
}
S.runChat=runChat;
function bubble(n,text){n.bubble={text,until:performance.now()+3200+text.length*45}}
S.bubble=bubble;

/* ---------------- talking with the player ---------------- */
let talkTo=null;S.talkTo=()=>talkTo;
let dlg,lines,sayIn;
function addLine(text,me,cls=''){const d=document.createElement('div');d.className='ln '+(me?'me ':'')+cls;d.textContent=text;lines.appendChild(d);lines.scrollTop=1e9;return d}
S.addLine=addLine;
function openTalk(n){
  if(talkTo)closeTalk();talkTo=n;n.talking=true;n.convo=[];select(n);
  dlg.classList.add('open');document.getElementById('dlgWho').textContent=`${n.name}, the ${n.job}`;
  document.getElementById('dlgDot').style.background=n.shirt;lines.innerHTML='';updDlg();renderActions();
  const asleep=isAsleep(n);
  const hello=asleep?'Zzz… (they are fast asleep)':!n.metPlayer?`Oh! A stranger. I’m ${n.name}, ${n.desc}. Welcome to Oakhollow.`:pick(['Hello again, traveler!','Oh, it’s you. Hello!','Back again? What can I do for you?']);
  addLine(hello);if(!asleep){n.convo.push({role:'assistant',content:hello});bubble(n,hello)}
  if(!asleep&&!n.metPlayer){n.metPlayer=true;remember(n,'Met a traveler who is new to Oakhollow.',`a traveler has come to Oakhollow and introduced themself to ${n.name}`,2,'pl-meet-'+n.id)}
  sayIn.focus()}
function closeTalk(){if(!talkTo)return;const n=talkTo;n.talking=false;talkTo=null;dlg.classList.remove('open');
  const said=n.convo.filter(m=>m.role==='user').map(m=>m.content);
  if(said.length){const q=said.find(s=>s.length>12)||said[0];
    remember(n,`Talked with the traveler. They said: “${q.slice(0,80)}”`,`the traveler had a chat with ${n.name} and said "${q.slice(0,60)}"`,3,S.newGid('pl'),{about:'player'});
    log(`You talked with <b>${n.name}</b>. ${n.name} will remember it.`)}
  run('playerTalkEnd',n,said)}
S.openTalk=openTalk;S.closeTalk=closeTalk;
function updDlg(){if(talkTo)document.getElementById('dlgDoing').textContent=`${cap(doing(talkTo))} · ${where(talkTo)}`}
/* dialogActions hook: (n) => [{label, title?, disabled?, run(n) -> optional reply text}] */
function renderActions(){
  const box=document.getElementById('dlgActs');if(!talkTo){box.innerHTML='';return}
  const acts=collect('dialogActions',talkTo);S._acts=acts;
  box.innerHTML=acts.map((a,i)=>`<button type="button" data-act="${i}"${a.disabled?' disabled':''}${a.title?` title="${esc(a.title)}"`:''}>${esc(a.label)}</button>`).join('');
}
S.renderActions=renderActions;
async function playerSays(text){
  const n=talkTo;if(!n||!text)return;addLine(text,true);
  if(isAsleep(n)){n.opPlayer-=1;const r=ruleReply(n,text);addLine(r);bubble(n,r);return}
  const lower=text.toLowerCase();n.opPlayer+=/\b(please|thank|thanks|lovely|great|love|kind)\b/.test(lower)?1.5:/\b(stupid|idiot|hate|ugly|shut up)\b/.test(lower)?-3:.5;
  n.convo.push({role:'user',content:text});
  const typing=addLine(`${n.name} is thinking…`,false,'typing');
  const sys=persona(n,`A traveler (the player) is talking to you. Your feeling about the traveler: ${opWord(n.opPlayer)}.`);
  const reply=await speak(n,[{role:'system',content:sys},...n.convo.slice(-8)],ruleReply(n,text),true);
  typing.remove();if(talkTo!==n)return;n.convo.push({role:'assistant',content:reply});addLine(reply);bubble(n,reply);
}
S.playerSays=playerSays;

/* ---------------- simulation step ---------------- */
let chatAcc=0;
function step(dm){
  const prevDay=dayOf(),prevH=Math.floor(S.time/60);S.time+=dm;
  for(let i=gameWaits.length-1;i>=0;i--)if(gameWaits[i].at<=S.time){gameWaits[i].r();gameWaits.splice(i,1)}
  if(dayOf()!==prevDay)newDay();
  if(Math.floor(S.time/60)!==prevH)run('newHour',Math.floor(hourOf()));
  if(todaysEvent&&!todaysEvent.done&&S.time%1440>=todaysEvent.at){todaysEvent.done=true;fireEvent(todaysEvent.e)}
  run('tick',dm);
  for(const n of S.P){const d=n.needs,sleeping=isAsleep(n),acting=n.act&&!n.path.length;
    d.hunger=Math.min(100,d.hunger+(sleeping?3:6)/60*dm);
    d.energy=clamp(d.energy+(sleeping?12:n.act&&n.act.kind==='work'?-5.5:-4)/60*dm,0,100);
    d.social=clamp(d.social+(sleeping?-1:-4.5)/60*dm,0,100);
    if(acting){
      if(n.act.kind==='eat')d.hunger=Math.max(0,d.hunger-(n.act.data.food||75)/35*dm);
      if(n.act.kind==='social'||n.act.kind==='leisure'){const others=S.P.filter(o=>o!==n&&o.act&&o.act.loc===n.act.loc&&!o.path.length).length;d.social=Math.min(100,d.social+(others?10:2)/60*dm)}
      if(n.act.plan&&n.act.plan.onTick&&!n.talking&&!n.chat)n.act.plan.onTick(n,dm,n.act)}
    run('villagerTick',n,dm,acting);
    if(n.talking||n.chat){if(n.act)n.act.until+=dm;continue}
    if(n.path.length){moveAlong(n,(n.walkSpeed||1.6)*dm);continue}
    if(n.act){if(S.time>=n.act.until||(n.act.kind==='eat'&&d.hunger<5)||n.act.stop)finish(n);else continue}
    decide(n);
  }
  chatAcc+=dm;if(chatAcc>=5){chatAcc=0;chatCheck()}
  for(const n of S.P)if(!n.sawPlayer&&!n.inside&&Math.hypot(n.x-player.x+.5,n.y-player.y+.5)<3.5&&avail(n)){
    n.sawPlayer=true;remember(n,'Spotted a stranger in a purple cloak wandering around town.','a stranger in a purple cloak is wandering around Oakhollow',2,'pl-seen',{about:'player'});bubble(n,pick(['Hm? Who’s that?','A new face in town!','Well, hello there, stranger.']))}
}
S.step=step;
function moveAlong(n,dist){
  while(dist>0&&n.path.length){const [tx,ty]=n.path[0],dx=tx-n.x,dy=ty-n.y,d=Math.hypot(dx,dy);
    if(d<=dist){n.x=tx;n.y=ty;n.path.shift();dist-=d}else{n.x+=dx/d*dist;n.y+=dy/d*dist;dist=0}}
  if(!n.path.length)arrive(n)}

/* ---------------- drawing ---------------- */
let cv,ctx,bg;
function drawStatic(){
  const c=bg.getContext('2d');seed=3;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const t=at(x,y),px=x*TILE,py=y*TILE,v=rnd();
    if(t===ROAD||t===PATH){c.fillStyle=t===ROAD?(v<.5?'#cdb78c':'#c8b286'):'#d6bf92';c.fillRect(px,py,TILE,TILE);c.fillStyle='rgba(120,90,50,.18)';c.fillRect(px+v*18,py+((v*7)%1)*18,4,3)}
    else if(t===PLAZA||t===FOUNT){c.fillStyle=(x+y)%2?'#ddd3c2':'#d3c8b5';c.fillRect(px,py,TILE,TILE);c.strokeStyle='rgba(0,0,0,.06)';c.strokeRect(px+.5,py+.5,TILE-1,TILE-1)}
    else if(t===WATER){c.fillStyle='#4c97c4';c.fillRect(px,py,TILE,TILE)}
    else if(t===FIELD){c.fillStyle='#8b5e3c';c.fillRect(px,py,TILE,TILE);c.fillStyle='#7a5032';c.fillRect(px,py+TILE-6,TILE,3)}
    else{c.fillStyle=v<.33?'#86bb5d':v<.66?'#82b759':'#8bbf62';c.fillRect(px,py,TILE,TILE);
      if(v>.8){c.fillStyle='#6fa64a';c.fillRect(px+6,py+10,2,5);c.fillRect(px+10,py+8,2,7)}
      if(v<.04){c.fillStyle=v<.02?'#f4e285':'#f2a0b6';c.beginPath();c.arc(px+12,py+12,2.5,0,7);c.fill()}}}
  c.strokeStyle='#e8dfc4';c.lineWidth=3;c.beginPath();c.ellipse(8.5*TILE,26.5*TILE,4.8*TILE,2.9*TILE,0,0,7);c.stroke();c.lineWidth=1;
  for(let y=0;y<H;y++)for(let x=0;x<W;x++){const t=at(x,y),px=x*TILE,py=y*TILE;
    if(t===DOCK){c.fillStyle='#9c6b3e';c.fillRect(px+5,py,TILE-10,TILE);c.fillStyle='#7d522c';for(let k=0;k<3;k++)c.fillRect(px+5,py+k*8,TILE-10,1)}}
  const fx=24*TILE,fy=15*TILE;c.fillStyle='rgba(0,0,0,.15)';c.beginPath();c.ellipse(fx+2,fy+6,TILE*1.05,TILE*.8,0,0,7);c.fill();
  c.fillStyle='#a9a39a';c.beginPath();c.arc(fx,fy,TILE*1.0,0,7);c.fill();c.fillStyle='#5fb0dd';c.beginPath();c.arc(fx,fy,TILE*.78,0,7);c.fill();
  c.fillStyle='#bdb7ad';c.beginPath();c.arc(fx,fy,6,0,7);c.fill();
  c.fillStyle='#8a5a33';c.fillRect(BENCH[0]*TILE+2,BENCH[1]*TILE+8,TILE*2-4,8);c.fillStyle='#6e4426';c.fillRect(BENCH[0]*TILE+2,BENCH[1]*TILE+4,TILE*2-4,4);
  for(const [lx,ly] of S.LAMPS){c.fillStyle='#3b3b3b';c.fillRect(lx*TILE+11,ly*TILE+4,3,18);c.fillStyle='#f6dd8a';c.fillRect(lx*TILE+8,ly*TILE+1,9,7)}
  for(let y=0;y<H;y++)for(let x=0;x<W;x++)if(at(x,y)===TREE){const px=x*TILE+12,py=y*TILE+12,v=rnd();
    c.fillStyle='rgba(0,0,0,.18)';c.beginPath();c.ellipse(px+3,py+9,11,5,0,0,7);c.fill();
    c.fillStyle='#6b4a2b';c.fillRect(px-2,py,4,9);
    c.fillStyle=v<.5?'#3f7f3a':'#4a8a3f';c.beginPath();c.arc(px,py-3,11,0,7);c.fill();
    c.fillStyle='rgba(255,255,255,.12)';c.beginPath();c.arc(px-4,py-7,5,0,7);c.fill()}
  for(const b of S.BL){const px=b.x*TILE,py=b.y*TILE,w=b.w*TILE,h=b.h*TILE,wallH=Math.round(h*.45);
    c.fillStyle='rgba(0,0,0,.2)';c.fillRect(px+6,py+8,w,h);
    c.fillStyle=b.wall;c.fillRect(px,py+h-wallH,w,wallH);
    c.fillStyle=b.roof;c.fillRect(px-3,py,w+6,h-wallH);
    c.fillStyle='rgba(255,255,255,.14)';for(let k=py+4;k<py+h-wallH-2;k+=7)c.fillRect(px-3,k,w+6,2);
    c.fillStyle='rgba(0,0,0,.18)';c.fillRect(px-3,py+h-wallH-4,w+6,4);
    const dX=b.dx*TILE+5;c.fillStyle='#5a3a22';
    if(b.door==='s')c.fillRect(dX,py+h-15,14,15);else c.fillRect(dX,py-4,14,8);
    c.font='600 13px Fredoka, Nunito, sans-serif';c.textAlign='center';const tw=c.measureText(b.name).width+12;
    const sy=b.door==='s'?py+4:py+Math.round((h-wallH)/2)-6;
    c.fillStyle='rgba(30,25,15,.72)';c.beginPath();c.roundRect(px+w/2-tw/2,sy,tw,18,6);c.fill();c.fillStyle='#fff7e3';c.fillText(b.name,px+w/2,sy+13)}
  c.strokeStyle='#8c6a43';c.lineWidth=2;c.strokeRect(37*TILE+.5,17*TILE+.5,10*TILE-1,5*TILE-1);c.lineWidth=1;
  run('drawStatic',c);
}
S.redrawStatic=()=>drawStatic();
function winRects(b){const py=b.y*TILE,h=b.h*TILE,wallH=Math.round(h*.45);return b.windows.map(i=>[i*TILE+6,py+h-wallH+6,12,9])}
function drawPerson(x,y,shirt,hair,skin,moving,t,sel,scale=1){
  const px=(x+.5)*TILE,py=(y+.5)*TILE,bob=moving?Math.abs(Math.sin(t/110))*2:0;
  ctx.save();ctx.translate(px,py+9);ctx.scale(scale,scale);ctx.translate(-px,-py-9);
  ctx.fillStyle='rgba(0,0,0,.22)';ctx.beginPath();ctx.ellipse(px,py+9,8,3.5,0,0,7);ctx.fill();
  if(sel){ctx.strokeStyle='#f2b33d';ctx.lineWidth=2.5;ctx.beginPath();ctx.ellipse(px,py+9,12,5.5,0,0,7);ctx.stroke();ctx.lineWidth=1}
  ctx.fillStyle=shirt;ctx.beginPath();ctx.roundRect(px-6,py-4-bob,12,12,4);ctx.fill();
  ctx.fillStyle='rgba(0,0,0,.25)';ctx.fillRect(px-6,py+5-bob,12,3);
  ctx.fillStyle=skin;ctx.beginPath();ctx.arc(px,py-9-bob,6,0,7);ctx.fill();
  ctx.fillStyle=hair;ctx.beginPath();ctx.arc(px,py-11-bob,6,Math.PI,0);ctx.fill();
  ctx.fillStyle='#222';ctx.fillRect(px-3,py-9-bob,1.6,2);ctx.fillRect(px+1.6,py-9-bob,1.6,2);
  ctx.restore();
}
S.drawPerson=(...a)=>drawPerson(...a);
function wrap(text,maxW){const words=text.split(' '),out=[];let cur='';
  for(const w of words){const tst=cur?cur+' '+w:w;if(ctx.measureText(tst).width>maxW&&cur){out.push(cur);cur=w}else cur=tst}
  if(cur)out.push(cur);if(out.length>4){out.length=4;out[3]+='…'}return out}
function drawBubble(px,py,text){
  ctx.font='600 13px Nunito, sans-serif';const ls=wrap(text,210),w=Math.max(...ls.map(l=>ctx.measureText(l).width))+16,h=ls.length*16+10;
  let bx=Math.max(4,Math.min(cv.width-w-4,px-w/2)),by=Math.max(4,py-h-10);
  ctx.fillStyle='#fffdf5';ctx.strokeStyle='rgba(0,0,0,.25)';
  ctx.beginPath();ctx.roundRect(bx,by,w,h,8);ctx.fill();ctx.stroke();
  ctx.beginPath();ctx.moveTo(px-5,by+h);ctx.lineTo(px+5,by+h);ctx.lineTo(px,by+h+7);ctx.fill();
  ctx.fillStyle='#2a2a2a';ctx.textAlign='left';ls.forEach((l,i)=>ctx.fillText(l,bx+8,by+18+i*16))}
function darkness(){const h=hourOf();if(h>=7&&h<18)return 0;if(h>=18&&h<21)return(h-18)/3*.6;if(h>=5&&h<7)return(7-h)/2*.6;return .6}
S.darkness=darkness;
let drops;let selected=null;S.selected=()=>selected;
let flashMsg=null;function flash(text){flashMsg={text,until:performance.now()+4000}}
S.flash=flash;
function draw(now){
  ctx.drawImage(bg,0,0);
  ctx.fillStyle='rgba(255,255,255,.35)';for(let k=0;k<6;k++){const a=now/1400+k*1.7;ctx.fillRect(8.5*TILE+Math.cos(a*1.3+k)*TILE*3.2,26.5*TILE+Math.sin(a+k*2)*TILE*1.6,7,2)}
  const fs=Math.sin(now/200);ctx.fillStyle='rgba(255,255,255,.7)';ctx.beginPath();ctx.arc(24*TILE,15*TILE-3+fs,3,0,7);ctx.fill();
  if(festival()&&hourOf()>=17){for(let x=19;x<=28;x++){ctx.fillStyle=['#f2b33d','#e07a5f','#7fd0a0','#5b7fc7'][x%4];ctx.beginPath();ctx.arc(x*TILE+12,11*TILE+6+Math.sin(x)*2,4,0,7);ctx.fill();ctx.beginPath();ctx.arc(x*TILE+12,18*TILE+18+Math.cos(x)*2,4,0,7);ctx.fill()}}
  run('drawWorld',ctx,now);
  const dk=darkness();
  for(const b of S.BL){const ins=S.P.filter(n=>n.inside===b.id),awake=ins.some(n=>!isAsleep(n));
    ctx.fillStyle=dk>.1&&awake?'#ffd66b':dk>.1?'#3a3f55':'#a9d3e8';for(const [x,y,w,h] of winRects(b))ctx.fillRect(x,y,w,h);
    ins.forEach((n,i)=>{const px=b.x*TILE+b.w*TILE/2-(ins.length-1)*8+i*16,py=b.y*TILE-8;ctx.fillStyle=n.shirt;ctx.strokeStyle='#fff';ctx.lineWidth=2;ctx.beginPath();ctx.arc(px,py,n.small?4.5:6,0,7);ctx.fill();ctx.stroke();
      if(isAsleep(n)){ctx.fillStyle='#fff';ctx.font='700 11px Nunito';ctx.textAlign='center';ctx.fillText('z',px+8,py-6-Math.abs(Math.sin(now/400+i))*3)}});ctx.lineWidth=1}
  const ppl=S.P.filter(n=>!n.inside).map(n=>({y:n.y,f:()=>drawPerson(n.x,n.y,n.shirt,n.hair,n.skin,n.path.length&&!n.chat&&!n.talking,now,selected===n,n.small?.75:1)}));
  ppl.push({y:player.y-.5,f:()=>drawPerson(player.x-.5,player.y-.5,player.cloak,'#f0d28a','#f1c7a1',moving,now,false)});
  ppl.sort((a,b)=>a.y-b.y).forEach(p=>p.f());
  if(dk>0){ctx.fillStyle=`rgba(12,18,48,${dk})`;ctx.fillRect(0,0,cv.width,cv.height);
    ctx.globalCompositeOperation='lighter';
    const glow=(x,y,r,a)=>{const g=ctx.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,`rgba(255,200,110,${a})`);g.addColorStop(1,'rgba(255,200,110,0)');ctx.fillStyle=g;ctx.fillRect(x-r,y-r,r*2,r*2)};
    S.glow=glow;
    for(const [lx,ly] of S.LAMPS)glow(lx*TILE+12,ly*TILE+5,70,dk*.55);
    for(const b of S.BL)if(S.P.some(n=>n.inside===b.id&&!isAsleep(n)))for(const [x,y] of winRects(b))glow(x+6,y+5,30,dk*.6);
    if(festival()&&hourOf()>=19)glow(24*TILE,15*TILE,160,dk*.5);
    glow(player.x*TILE,player.y*TILE,50,dk*.25);
    ctx.globalCompositeOperation='source-over'}
  if(S.weather==='rainy'){ctx.fillStyle='rgba(40,60,90,.12)';ctx.fillRect(0,0,cv.width,cv.height);ctx.strokeStyle='rgba(200,220,255,.5)';ctx.beginPath();
    for(const d of drops){d[1]=(d[1]+9)%cv.height;d[0]=(d[0]+2)%cv.width;ctx.moveTo(d[0],d[1]);ctx.lineTo(d[0]-3,d[1]-10)}ctx.stroke()}
  ctx.font='700 12px Nunito, sans-serif';ctx.textAlign='center';
  for(const n of S.P)if(!n.inside){const px=(n.x+.5)*TILE,py=(n.y+.5)*TILE+24;ctx.fillStyle='rgba(0,0,0,.55)';const tw=ctx.measureText(n.name).width+8;ctx.beginPath();ctx.roundRect(px-tw/2,py-11,tw,15,5);ctx.fill();ctx.fillStyle='#fff';ctx.fillText(n.name,px,py)}
  run('drawOverlay',ctx,now);
  const stackN={};
  for(const n of S.P)if(n.bubble&&now<n.bubble.until){let px,py;if(n.inside){const b=S.LOC[n.inside],k=stackN[b.id]=(stackN[b.id]||0)+1;px=(b.x+b.w/2)*TILE+(k-1)*30;py=b.y*TILE-16-(k-1)*46}else{px=(n.x+.5)*TILE;py=(n.y+.5)*TILE-18}
    drawBubble(px,py,(n.inside?n.name+': ':'')+n.bubble.text)}
  if(flashMsg&&now<flashMsg.until){ctx.font='700 16px Nunito';const tw=ctx.measureText(flashMsg.text).width+24;ctx.fillStyle='rgba(30,25,15,.85)';ctx.beginPath();ctx.roundRect(cv.width/2-tw/2,14,tw,32,10);ctx.fill();ctx.fillStyle='#ffe9a8';ctx.textAlign='center';ctx.fillText(flashMsg.text,cv.width/2,36)}
}

/* ---------------- player control ---------------- */
const keys=new Set();let moving=false;
const typing=()=>document.activeElement&&['INPUT','SELECT','TEXTAREA'].includes(document.activeElement.tagName);
function free(x,y){const r=.28;for(const [dx,dy] of [[-r,-r],[r,-r],[-r,r],[r,r]])if(!walk(Math.floor(x+dx),Math.floor(y+dy)))return false;return true}
function movePlayer(dt){
  let vx=0,vy=0;if(keys.has('a')||keys.has('arrowleft'))vx--;if(keys.has('d')||keys.has('arrowright'))vx++;if(keys.has('w')||keys.has('arrowup'))vy--;if(keys.has('s')||keys.has('arrowdown'))vy++;
  const sp=5*dt;moving=false;
  if(vx||vy){const l=Math.hypot(vx,vy);vx/=l;vy/=l;if(free(player.x+vx*sp,player.y))player.x+=vx*sp;if(free(player.x,player.y+vy*sp))player.y+=vy*sp;moving=true}
  else if(player.path.length){let d=sp;while(d>0&&player.path.length){const [tx,ty]=player.path[0],gx=tx+.5,gy=ty+.5,dx=gx-player.x,dy=gy-player.y,dd=Math.hypot(dx,dy);
    if(dd<=d){player.x=gx;player.y=gy;player.path.shift();d-=dd}else{player.x+=dx/dd*d;player.y+=dy/dd*d;d=0}}moving=true;
    if(!player.path.length&&player.talkGoal){const g=player.talkGoal;player.talkGoal=null;if(nearby().includes(g))openTalk(g)}}
  if(talkTo&&!nearby(2.5).includes(talkTo))closeTalk();
}
function nearby(r=1.7){const out=[];
  for(const n of S.P){if(n.inside){const b=S.LOC[n.inside];if(Math.hypot(b.ent[0]+.5-player.x,b.ent[1]+.5-player.y)<r)out.push(n)}
    else if(Math.hypot(n.x+.5-player.x,n.y+.5-player.y)<r)out.push(n)}
  return out.sort((a,b)=>(a.inside?1:0)-(b.inside?1:0))}
S.nearby=nearby;

/* ---------------- side panels ----------------
   inspector hook: (n) => html string section for the selected villager.
   cards hook: () => {id, title, html} for extra cards in the side column (re-rendered ~2x/second). */
let lastHint='',resHTML='',inHTML='';const cardHTML={};
function select(n){selected=n;renderSide()}
S.select=select;
function bar(label,v,col,shown){return `<span>${label}</span><div class="bar"><i style="width:${clamp(Math.round(v),0,100)}%;background:${col}"></i></div><span>${shown??Math.round(v)}</span>`}
S.bar=bar;
function renderSide(){
  const resEl=S.ui.res,inName=S.ui.inName,inBody=S.ui.inBody;
  const rh=S.P.map(n=>`<button class="r${selected===n?' sel':''}" data-id="${n.id}"><span class="dot" style="background:${n.shirt}"></span><span><b>${esc(n.name)}</b> · ${esc(n.job)}</span><small>${esc(cap(doing(n)))} · ${esc(where(n))}</small></button>`).join('');if(rh!==resHTML){resEl.innerHTML=resHTML=rh}
  if(selected){const n=selected;inName.textContent=`${n.name}, the ${n.job}`;
    inBody.className='';const ih=`<div class="thought">“${esc(n.thought)}”</div>
    <div class="muted">${esc(cap(doing(n)))} · ${esc(where(n))} · ${Math.round(n.money)} coins</div>
    <div class="bars">${bar('Full',100-n.needs.hunger,'#e0a44a')}${bar('Energy',n.needs.energy,'#5b9bd5')}${bar('Company',n.needs.social,'#7fc28a')}</div>
    ${collect('inspector',n).join('')}
    <div class="muted">Thinks of you: ${n.metPlayer||n.sawPlayer?(n.opPlayer>=6?'a dear friend':n.opPlayer>=2?'friendly':n.opPlayer<=-3?'wary':'not sure yet'):'has not noticed you yet'}</div>
    <h3>Remembers</h3><ul class="mem">${n.mem.slice(0,14).map(m=>`<li><span>${dayName(m.t).slice(0,3)} ${fmt(m.t)}</span>${esc(m.text)}</li>`).join('')||'<li>Nothing yet.</li>'}</ul>`;if(ih!==inHTML){inBody.innerHTML=inHTML=ih}}
  for(const c of collect('cards')){let el=document.getElementById('card-'+c.id);
    if(!el){el=document.createElement('div');el.className='card';el.id='card-'+c.id;el.innerHTML=`<h2>${esc(c.title)}</h2><div class="cbody"></div>`;S.ui.cards.appendChild(el)}
    if(cardHTML[c.id]!==c.html){el.querySelector('.cbody').innerHTML=cardHTML[c.id]=c.html}}
  if(logDirty){S.ui.log.innerHTML=LOGS.join('');logDirty=false}
  const nb=nearby();const extra=collect('hint').join(' ');const key=nb.map(n=>n.id).join()+'|'+!!talkTo+'|'+extra;
  if(key!==lastHint){lastHint=key;
    S.ui.hint.innerHTML=(talkTo?'<span>Chatting. Press <kbd>Esc</kbd> or walk away to leave.</span>':nb.length?`<span>Nearby:</span>${nb.map(n=>`<button data-talk="${n.id}">Talk to ${esc(n.name)}${n.inside?' (inside)':''}</button>`).join('')}<span><kbd>E</kbd></span>`:'<span>Walk with <kbd>WASD</kbd> or arrow keys, or tap the map. Walk up to someone and press <kbd>E</kbd> to talk.</span>')+(extra?`<span class="you">${extra}</span>`:'')}
  updDlg();
}
S.renderSide=renderSide;

/* ---------------- start ---------------- */
function start(){
  run('init');
  buildMap();
  S.P.length=0;
  for(const p of S.PEOPLE){S.P.push(Object.assign(p,{x:0,y:0,path:[],act:null,goal:null,inside:p.home,
    needs:Object.assign({hunger:20+Math.random()*25,energy:85,social:55+Math.random()*25},p.needs||{}),
    mem:[],opinion:{},opPlayer:0,metPlayer:false,sawPlayer:false,talking:false,chat:null,bubble:null,thought:'Zzz…',convo:[],lastChat:{}}));
    S.byId[p.id]=p}
  for(const a of S.P)for(const b of S.P)if(a!==b)a.opinion[b.id]=1;
  for(const [a,b,v] of S.BONDS)if(S.byId[a]&&S.byId[b])S.byId[a].opinion[b]=v;
  for(const n of S.P){const b=S.LOC[n.home];n.x=b.ent[0];n.y=b.ent[1];n.inside=n.home;n.act={kind:'sleep',loc:n.home,label:'sleeping',until:S.time+5+Math.random()*50,data:{}}}
  const bea=S.byId.bea;if(bea){bea.act={kind:'work',loc:'bakery',label:'baking bread',until:S.time+60,data:{}};bea.inside='bakery';bea.x=S.LOC.bakery.ent[0];bea.y=S.LOC.bakery.ent[1];bea.thought='Early bird gets the warmest oven.'}
  ui();
  newDay();
  run('start');
  drawStatic();if(document.fonts)document.fonts.ready.then(drawStatic);
  let last=performance.now(),sideT=0;
  function loop(now){
    const dt=Math.min(.1,(now-last)/1000);last=now;
    movePlayer(dt);
    let gm=dt*S.speed;while(gm>0){const s=Math.min(gm,.75);step(s);gm-=s}
    draw(now);
    if(now-sideT>400){sideT=now;renderSide();S.ui.clock.textContent=`${dayName()} ${fmt()} · ${S.weather}${festival()?' · '+festival():''}`}
    requestAnimationFrame(loop)}
  requestAnimationFrame(loop);
}
S.start=start;

function ui(){
  const $=id=>document.getElementById(id);
  S.ui={res:$('res'),inName:$('inName'),inBody:$('inBody'),log:$('log'),hint:$('hint'),cards:$('cards'),clock:$('clock'),
    aiStatus:$('aiStatus'),epUrl:$('epUrl'),epStatus:$('epStatus'),chip:$('brainChip'),model:$('model')};
  cv=$('map');ctx=cv.getContext('2d');cv.width=W*TILE;cv.height=H*TILE;S.ctx=ctx;S.canvas=cv;
  bg=document.createElement('canvas');bg.width=cv.width;bg.height=cv.height;
  drops=Array.from({length:140},()=>[Math.random()*W*TILE,Math.random()*H*TILE]);
  dlg=$('dlg');lines=$('lines');sayIn=$('sayIn');
  $('dlgClose').onclick=closeTalk;
  $('say').onsubmit=e=>{e.preventDefault();const t=sayIn.value.trim();sayIn.value='';playerSays(t)};
  $('dlgActs').addEventListener('click',e=>{const b=e.target.closest('[data-act]');if(!b||!talkTo)return;const a=S._acts[+b.dataset.act];if(!a||a.disabled)return;
    const n=talkTo;const r=a.run(n);if(typeof r==='string'&&r){addLine(r);bubble(n,r);n.convo.push({role:'assistant',content:r})}renderActions()});
  S.ui.res.addEventListener('click',e=>{const b=e.target.closest('[data-id]');if(b)select(S.byId[b.dataset.id])});
  S.ui.hint.addEventListener('click',e=>{const b=e.target.closest('[data-talk]');if(b)openTalk(S.byId[b.dataset.talk])});
  const setSpeed=s=>{S.speed=s;document.querySelectorAll('#speed button').forEach(b=>b.classList.toggle('on',+b.dataset.s===s))};S.setSpeed=setSpeed;
  $('speed').addEventListener('click',e=>{const b=e.target.closest('button');if(b)setSpeed(+b.dataset.s)});
  addEventListener('keydown',e=>{
    if(e.key==='Escape'){closeTalk();return}
    if(typing())return;
    const k=e.key.toLowerCase();
    if(['w','a','s','d','arrowup','arrowdown','arrowleft','arrowright'].includes(k)){keys.add(k);player.path=[];e.preventDefault()}
    if(k==='e'){const nb=nearby();if(nb.length){openTalk(nb[0]);e.preventDefault()}}
    if(k===' '){e.preventDefault();setSpeed(S.speed?0:2.5)}
  });
  addEventListener('keyup',e=>keys.delete(e.key.toLowerCase()));
  addEventListener('blur',()=>keys.clear());
  cv.addEventListener('click',e=>{
    const r=cv.getBoundingClientRect(),x=(e.clientX-r.left)/r.width*W,y=(e.clientY-r.top)/r.height*H;
    let hit=null,best=1;for(const n of S.P)if(!n.inside){const d=Math.hypot(n.x+.5-x,n.y+.2-y);if(d<best){best=d;hit=n}}
    if(!hit)for(const b of S.BL)if(x>=b.x&&x<b.x+b.w&&y>=b.y-.6&&y<b.y+b.h){const ins=S.P.filter(n=>n.inside===b.id);if(ins.length)select(ins[0]);
      const p=astar(Math.floor(player.x),Math.floor(player.y),b.ent[0],b.ent[1]);if(p)player.path=p;return}
    if(hit){select(hit);if(nearby(2.2).includes(hit))openTalk(hit);else{const p=astar(Math.floor(player.x),Math.floor(player.y),Math.round(hit.x),Math.round(hit.y));if(p){player.path=p;player.talkGoal=hit}}return}
    const p=astar(Math.floor(player.x),Math.floor(player.y),Math.floor(x),Math.floor(y));if(p)player.path=p;
  });
  /* brain settings */
  const store={get(k){try{return localStorage.getItem('oak.'+k)}catch{return null}},set(k,v){try{localStorage.setItem('oak.'+k,v)}catch{}}};
  const setMode=m=>{Brain.mode=m;document.querySelectorAll('input[name=brain]').forEach(r=>r.checked=r.value===m);store.set('mode',m);
    S.ui.chip.textContent='Words: '+(m==='webllm'?(Brain.engine?'tiny AI':'tiny AI (not loaded)'):m==='endpoint'?'your server':m==='custom'?'custom brain':'phrasebook')};
  document.querySelectorAll('input[name=brain]').forEach(r=>r.onchange=()=>setMode(r.value));
  S.ui.chip.onclick=()=>{const d=$('brainBox');d.open=true;d.scrollIntoView({behavior:'smooth',block:'center'})};
  S.ui.epUrl.value=store.get('ep')||'';S.ui.epUrl.onchange=()=>{store.set('ep',S.ui.epUrl.value.trim());S.ui.epStatus.textContent=S.ui.epUrl.value?'Saved. Villagers will try this server next time they speak.':''};
  $('loadAI').onclick=async()=>{
    setMode('webllm');const st=S.ui.aiStatus;
    if(!navigator.gpu){st.textContent='This browser has no WebGPU, so the tiny AI can’t run here. Try Chrome or Edge on a computer. The phrasebook keeps working meanwhile.';return}
    st.textContent='Loading the AI library…';
    try{
      const webllm=await import('https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.88/+esm');
      const appConfig={...webllm.prebuiltAppConfig,cacheBackend:(location.protocol!=='file:'&&window.isSecureContext&&'caches' in window)?'cache':'indexeddb'};
      Brain.engine=await webllm.CreateMLCEngine(S.ui.model.value,{appConfig,initProgressCallback:p=>{st.textContent=`${Math.round((p.progress||0)*100)}% · ${p.text||''}`.slice(0,140)}});
      st.textContent='The AI is awake. Villagers now speak with it.';setMode('webllm');store.set('model',S.ui.model.value);log('<b>The villagers’ tiny AI brain woke up.</b>');
    }catch(e){console.error(e);Brain.engine=null;setMode('webllm');
      st.textContent='Could not load the AI here ('+String(e.message||e).slice(0,90)+'). If you opened this as a preview, download the files and open index.html in Chrome. Phrasebook in use meanwhile.'}
  };
  if(store.get('model'))S.ui.model.value=store.get('model');
  setMode(store.get('mode')==='endpoint'?'endpoint':'rules');
  window.TownBrain={useCustom(fn){Brain.custom=fn;setMode('custom')},villagers:S.P,brain:Brain,player,loc:id=>S.LOC[id],sim:S};
}
return S;
})();
