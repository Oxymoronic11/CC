/* Oakhollow mind module: inner lives, in the spirit of "Generative Agents".
   memory stream -> scored retrieval -> a daily plan each morning -> a reflection each night
   (stored as beliefs that nudge behaviour) -> appointments with the player or between friends.
   Everything works with the phrasebook. When an AI brain is ready, plans and reflections are
   written by the model through Sim.speak, with the rule-based sentence as the fallback.
   Exposes Sim.mind (see MODULES.md) and sets Sim.retrieve. */
(()=>{
if(typeof Sim==='undefined')return;
const S=Sim,DAY=1440,WAIT=45;                 // WAIT: minutes a villager waits after the agreed time
const pick=a=>a[Math.floor(Math.random()*a.length)];
const lc=s=>s?s.charAt(0).toLowerCase()+s.slice(1):'';
const noDot=s=>String(s||'').trim().replace(/[.!\s]+$/,'');
const reEsc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const hasBrain=()=>{try{return !!(S.Brain&&S.Brain.ready())}catch(e){return false}};
const moodWord=n=>{try{return S.mood&&S.mood.word?S.mood.word(n):null}catch(e){return null}};
const bump=(n,v,why)=>{try{if(S.mood&&S.mood.bump)S.mood.bump(n,v,why)}catch(e){}};
const dreamOf=n=>{try{return S.dreams&&S.dreams.get?S.dreams.get(n):null}catch(e){return null}};
/* Per-villager state, created lazily so villagers added by other modules are covered too. */
const st=n=>{if(!n.beliefs)n.beliefs=[];if(!n.appts)n.appts=[];if(!n.flags)n.flags={};if(n.plan==null)n.plan='';return n};
const locLabel=id=>S.LOC[id]?S.LOC[id].label:id;
const whoName=w=>w==='player'?'the traveler':S.byId[w]?S.byId[w].name:String(w);
const dayStart=(t=S.time)=>Math.floor(t/DAY)*DAY;
const when=t=>{const d=Math.floor(t/DAY)-S.dayOf();return `${S.fmt(t)} ${d<=0?(t%DAY>=18*60?'tonight':'today'):d===1?'tomorrow':'on '+S.dayName(t)}`};
const hourWord=h=>h%24===0?'midnight':h===12?'noon':`${h%12||12}${h<12?'am':'pm'}`;
const showLog=n=>n===featured||(S.selected&&S.selected()===n);
const isPl=m=>m.about==='player'||String(m.gid||'').startsWith('pl');
let featured=null,invites=0;const diary=[];

/* ---------------- 1. retrieval: recency + importance + relevance ---------------- */
const STOP=new Set(('the and but for with you your are was were been its this that there here have has had did not '+
  'just about from they them their she his her what when where who how why can will would could should said told saw '+
  'really very much some all one any into then than too also got get now our out off').split(' '));
const words=s=>(String(s||'').toLowerCase().match(/[a-z']{3,}/g)||[]).filter(w=>!STOP.has(w));
const memWords=m=>m._w||(m._w=new Set(words((m.text||'')+' '+(m.gist||''))));
function scored(n,query){
  const mem=n.mem||[];let q=String(query||'');
  const talking=n.talking||(S.talkTo&&S.talkTo()===n);
  // The player's latest line is part of the query (core passes only the 'extra' text).
  if(talking&&n.convo){for(let i=n.convo.length-1;i>=0;i--)if(n.convo[i].role==='user'){q+=' '+n.convo[i].content;break}}
  const qw=new Set(words(q)),ql=q.toLowerCase();
  const named=S.P.filter(o=>o!==n&&ql.includes(o.name.toLowerCase()));
  const aboutPlayer=talking||/travel+er|stranger|player/.test(ql);
  return mem.map(m=>{
    const rec=Math.exp(-Math.max(0,(S.time-(m.t||0))/60)/20);           // e-folding time: 20 game hours
    const dream=m.tag==='dream'||/\bdream/i.test(m.text||'');
    const imp=(m.imp||0)+(isPl(m)?1.5:0)+(dream?1:0)+(m.tag==='belief'?.5:0);
    const mw=memWords(m);let hit=0;for(const w of qw)if(mw.has(w))hit++;
    let rel=qw.size?Math.min(1.5,hit/Math.sqrt(qw.size)):0;
    const txt=((m.text||'')+' '+(m.gist||'')).toLowerCase();
    if(named.some(o=>txt.includes(o.name.toLowerCase())||m.from===o.id))rel+=1;
    if(aboutPlayer&&isPl(m))rel+=.5;
    return{m,s:rec+Math.min(1.2,imp/3)+rel}}).sort((a,b)=>b.s-a.s)}
/* Up to 8 memories, best-scoring, shown newest first (as core's prompt says). */
const retrieve=(n,query)=>scored(n,query).slice(0,8).map(x=>x.m).sort((a,b)=>(b.t||0)-(a.t||0));
S.retrieve=retrieve;

/* ---------------- 2. daily plan ---------------- */
const FAV={square:['people-watching by the fountain','people-watch by the fountain'],park:['relaxing on the park bench','sit a while on the park bench'],
  dock:['watching the pond','watch the water at the dock'],tavern:['relaxing at the tavern','have a drink at the Mossy Mug']};
function chooseErrand(n,c){
  const o=[],ok=id=>S.LOC[id]&&id!==n.workAt&&id!==n.home&&!(c.rain&&S.LOC[id].kind==='spot');
  if(n.flags.stockpile&&n.workAt!=='bakery'&&ok('bakery'))o.push({loc:'bakery',label:'stocking up on bread',phrase:'pick up some extra bread',buy:true});
  if(/gossip|nosy|chatty/.test(n.traits||'')&&ok('square'))o.push({loc:'square',label:'looking for news in the square',phrase:'check the square for news'});
  if(FAV[n.fav]&&ok(n.fav))o.push({loc:n.fav,label:FAV[n.fav][0],phrase:FAV[n.fav][1]});
  const f=S.P.filter(x=>x!==n&&(n.opinion[x.id]||0)>=4&&x.workAt&&S.LOC[x.workAt]&&S.LOC[x.workAt].kind==='bld'&&x.work&&x.work[1]>(n.work?n.work[1]:9)+1)
    .sort((a,b)=>n.opinion[b.id]-n.opinion[a.id])[0];
  if(f&&ok(f.workAt))o.push({loc:f.workAt,label:`visiting ${f.name}`,phrase:`drop by ${locLabel(f.workAt)} to see ${f.name}`});
  if(c.rain&&ok('tavern'))o.push({loc:'tavern',label:'warming up at the Mossy Mug',phrase:'warm up at the Mossy Mug'});
  return o.length&&Math.random()<.85?pick(o):null}
/* Plan pieces as verb phrases ("I'll ..."). The same list feeds the AI prompt. */
function planParts(n,c){
  const p=[],off=c.rest&&!n.worksRestDay;
  if(n.needs.hunger>55)p.push('grab a bite first');
  if(n.workAt&&n.work&&!off){let w=`spend the ${n.work[1]<=13?'morning':'day'} ${n.workLabel||'working'} until ${hourWord(n.work[1])}`;
    if(c.rain&&S.LOC[n.workAt]&&S.LOC[n.workAt].kind==='spot')w+=', even if the rain soaks me';p.push(w)}
  else if(off)p.push('take it slow, since it is my day off');
  const end=dayStart()+DAY;
  for(const a of n.appts)if(a.state==='pending'&&a.at<end)p.push(`meet ${whoName(a.with)} at ${locLabel(a.loc)} at ${S.fmt(a.at)}`);
  if(c.fest)p.push(`enjoy ${c.fest} in the square tonight`);
  const d=dreamOf(n);if(d&&d.text&&!d.done)p.push(`keep working toward my dream (${lc(noDot(d.text))})`);
  if(n.flags.stockpile)p.push('keep a little extra bread at home');
  const mw=moodWord(n);if(mw==='grumpy'||mw==='miserable')p.push('try to shake off this sour mood');
  if(n.needs.social<35)p.push('find someone to talk to');
  return p}
function joinPlan(p,errand){
  let s='I’ll '+(p[0]||'take the day as it comes');
  if(p[1])s+=', then '+p[1];if(p[2])s+=', and '+p[2];
  if(errand)s+=`; maybe I’ll ${errand.phrase} too`;return s+'.'}
function makePlan(n){
  st(n);const c=S.ctxFor(n),errand=chooseErrand(n,c),parts=planParts(n,c),text=joinPlan(parts,errand);
  n.plan=text;n.planT=S.time;n.planBy='rules';
  n.planGoal=errand?Object.assign({day:S.dayOf(),done:false},errand):null;
  const tok=n._planTok=(n._planTok||0)+1;
  const show=()=>{if(showLog(n))S.log(`<b>${S.esc(n.name)}</b> plans the day: “${S.esc(n.plan)}”`)};
  if(!hasBrain())return show();
  S.speak(n,[{role:'system',content:`You are ${n.name}, ${n.desc} in the village of Oakhollow. Personality: ${n.traits}.`},
    {role:'user',content:`It is ${S.dayName()} morning, ${S.weather}. Today you will ${(parts.slice(0,4).join('; ')||'have a free day')}${errand?'; maybe '+errand.phrase:''}. Say your plan for today in ONE short sentence, first person.`}],text,true)
    .then(t=>{if(n._planTok!==tok)return;if(t&&t!==text){n.plan=t;n.planBy='ai'}show()}).catch(()=>{});
}
/* The errand from the plan is a real (low-priority) intention: done once, in free time. */
S.addDecider('plan',20,(n,c)=>{const g=n.planGoal;
  if(!g||g.done||g.day!==c.day||c.h<9||c.night||S.inWin((c.h+1)%24,n.sleep)||!S.LOC[g.loc])return null;
  if(c.rain&&S.LOC[g.loc].kind==='spot')return null;
  return{kind:'leisure',loc:g.loc,dur:40,label:g.label,thought:`Just like I planned: ${g.phrase}.`,
    onArrive(x){g.done=true;if(g.buy&&S.econ&&S.econ.buy)try{S.econ.buy(x,'bakery','bread',2)}catch(e){}}}});

/* ---------------- 3. nightly reflection -> beliefs ---------------- */
function candidates(n,mems){
  const out=[],add=(s,text,about,fx)=>out.push({s:s+Math.random(),text,about,fx});
  const nudge=(id,v)=>()=>{n.opinion[id]=(n.opinion[id]||0)+v};
  const named=t=>S.P.find(o=>o!==n&&t.includes(o.name));
  for(const m of mems){const t=m.text||'',heard=!!m.from;          // heard = gossip retold by someone else
    if(m.tag==='appt-met')heard?add(3,'Word is the traveler keeps their promises.','player',()=>{n.opPlayer+=.3})
      :add(6,'That traveler keeps their word. I like that.','player',()=>{n.opPlayer+=.5});
    if(m.tag==='appt-missed')heard?add(3,'They say the traveler doesn’t keep promises. I’ll be careful.','player',()=>{n.opPlayer-=.5})
      :add(6,'That traveler stood me up. I won’t be so quick to trust them again.','player',()=>{n.opPlayer-=.5});
    if(/snapped at/i.test(t)&&!heard){const o=named(t);if(o){if(/\bI snapped at\b/i.test(t))add(4,`I was too sharp with ${o.name}. I should make it up to them.`,o.id,nudge(o.id,.5));
      else add(4,`I can’t quite trust ${o.name}. They’ve been short with me.`,o.id,nudge(o.id,-1))}}}
  if(mems.some(m=>/^(out-|nowheat-)/.test(String(m.gid||''))))
    add(3.5,'I should keep bread at home. You never know when the shelves will run empty.',null,()=>{n.flags.stockpile=true;n.flags.stockpileT=S.time});
  const cnt={};for(const m of mems){const o=S.P.find(o=>o!==n&&(m.from===o.id||String(m.text||'').startsWith('Chatted with '+o.name)));if(o)cnt[o.id]=(cnt[o.id]||0)+1}
  const top=Object.keys(cnt).sort((a,b)=>cnt[b]-cnt[a])[0];
  if(top&&cnt[top]>=2){const o=S.byId[top];
    add(1.6+cnt[top]*.3,(n.opinion[top]||0)>=6?`${o.name} really is one of my favourite people.`:`I’m growing fond of ${o.name}. We always find something to talk about.`,top,nudge(top,1))}
  const pm=mems.filter(isPl);
  if(pm.length){const v=n.opPlayer||0;
    add(2.5+Math.min(2,pm.length*.5)+Math.abs(v)/4,v>=3?'That traveler is kind. Oakhollow is better with them in it.':v>=-1?'That traveler is an odd one, but I’m curious about them.':'That traveler is rude. I’d rather keep my distance.','player')}
  const ev=mems.find(m=>String(m.gid||'').startsWith('ev'));
  if(ev)add(2.2,`Oakhollow is never dull. I still can’t believe ${noDot(ev.gist)}.`,null);
  if(mems.filter(m=>m.from).length>=3)add(1.3,'News travels fast here. I should mind what I say.',null);
  const d=dreamOf(n);
  if(d&&d.text){const p=+d.progress||0,dt=lc(noDot(d.text));
    if(d.done)add(3,'My dream came true. I still can’t quite believe it.',null);
    else if(p>=.6)add(2.4,`My dream is so close now: ${dt}.`,null);else if(p<.25)add(1.6,`My dream (${dt}) feels far away, but I won’t give up.`,null)}
  const w=moodWord(n);
  if(w==='grumpy'||w==='miserable')add(1.5,'Today was a hard one. Tomorrow has to be better.',null);
  else if(w==='cheerful')add(1.2,'What a good day. Oakhollow treats me well.',null);
  add(.5,n.workLabel?`Another day of ${n.workLabel}. There’s comfort in a simple routine.`:'A quiet day. Sometimes that’s enough.',null);
  out[out.length-1].quiet=true;                                        // too dull to gossip about
  return out}
function storeBelief(n,text,c){
  text=noDot(text)+'.';
  n.beliefs.unshift({t:S.time,text,about:c.about||null});if(n.beliefs.length>6)n.beliefs.length=6;
  S.remember(n,text,`${n.name} has come to believe: "${noDot(text)}"`,c.quiet?0:1,S.newGid(c.about==='player'?'pl-bel':'bel'),{tag:'belief',about:c.about==='player'?'player':undefined});
  diary.unshift({t:S.time,id:n.id,name:n.name,text});if(diary.length>30)diary.pop();
  if(showLog(n))S.log(`<b>${S.esc(n.name)}</b> reflects before bed: “${S.esc(text)}”`)}
function reflect(n){
  st(n);const since=n.reflT!=null?n.reflT:S.time-18*60;n.reflT=S.time;
  if(n.flags.stockpile&&S.time-(n.flags.stockpileT||0)>3*DAY)n.flags.stockpile=false;   // the scare fades
  const mems=n.mem.filter(m=>(m.t||0)>since&&m.tag!=='belief');
  const recent=n.beliefs.slice(0,3).map(b=>b.text);
  const best=candidates(n,mems).filter(c=>!recent.includes(c.text)).sort((a,b)=>b.s-a.s)[0];if(!best)return;
  try{if(best.fx)best.fx()}catch(e){}                     // beliefs nudge opinions and flags
  if(!hasBrain()||!mems.length)return storeBelief(n,best.text,best);
  const list=mems.slice(0,6).map(m=>'- '+m.text).join('\n');
  S.speak(n,[{role:'system',content:`You are ${n.name}, ${n.desc}. Personality: ${n.traits}.`},
    {role:'user',content:`What happened to you today:\n${list}\nIn ONE short first-person sentence, what have you come to believe after today?`}],best.text,true)
    .then(t=>storeBelief(n,t||best.text,best)).catch(()=>storeBelief(n,best.text,best));
}

/* ---------------- 5. appointments ---------------- */
let apptN=0;
function addAppointment(n,o){
  st(n);if(!o||!S.LOC[o.loc]||!(o.at>S.time-5))return null;
  n.appts=n.appts.filter(a=>!(a.state==='pending'&&a.with===o.with&&Math.abs(a.at-o.at)<240));   // a new time replaces a near one
  const a={id:++apptN,loc:o.loc,at:Math.round(o.at),with:o.with||null,why:o.why||'',state:'pending',made:S.time};
  n.appts.push(a);
  while(n.appts.length>8){const i=n.appts.findIndex(x=>x.state!=='pending'&&x.state!=='waiting');if(i<0)break;n.appts.splice(i,1)}
  return a}
const lead=(n,a)=>{const [x,y]=S.locXY(a.loc);return S.clamp((Math.abs(n.x-x)+Math.abs(n.y-y))/1.4+10,15,50)};
const dueAppt=n=>(n.appts||[]).find(a=>a.state==='pending'&&S.time>=a.at-lead(n,a)&&S.time<a.at+WAIT-10);
function apptPlan(n,a){const L=locLabel(a.loc);
  return{kind:'appt',loc:a.loc,until:a.at+WAIT,label:`waiting to meet ${whoName(a.with)}`,data:{appt:a},
    thought:a.with==='player'?`I promised the traveler I’d be at ${L} by ${S.fmt(a.at)}.`:`Off to meet ${whoName(a.with)}.`,
    onArrive(x){if(a.state==='pending')a.state='waiting';
      if(a.with==='player'){S.log(`<b>${S.esc(x.name)}</b> is waiting for you at ${S.esc(L)}.`);S.flash(`${x.name} is waiting for you at ${L}`)}},
    onFinish(x){resolve(x,a)}}}
/* Priority 92: above eat (90), below sleep (100). */
S.addDecider('appointment',92,n=>{const a=dueAppt(n);return a?apptPlan(n,a):null});
function checkMeet(n,a,act){
  if(a.state!=='waiting')return;const L=locLabel(a.loc);
  if(a.with==='player'){const p=S.player;
    if(!((S.talkTo&&S.talkTo()===n)||Math.hypot(p.x-(n.x+.5),p.y-(n.y+.5))<3))return;
    a.state='met';act.until=Math.min(act.until,S.time+25);n.opPlayer=(n.opPlayer||0)+2;
    S.bubble(n,pick(['You came!','There you are! You came!','You came! I knew you would.']));
    S.remember(n,`The traveler kept their promise and met me at ${L}.`,`the traveler kept a promise to meet ${n.name}`,2,`pl-kept-${n.id}-${a.id}`,{about:'player',tag:'appt-met'});
    bump(n,8,'the traveler kept a promise');S.log(`<b>${S.esc(n.name)}</b> met you at ${S.esc(L)}, just as you promised.`);return}
  const o=S.byId[a.with];if(!o)return;
  const here=n.inside?o.inside===n.inside:!o.inside&&!o.path.length&&(Math.hypot(o.x-n.x,o.y-n.y)<3||!!(o.act&&o.act.loc===a.loc));if(!here)return;
  a.state='met';act.until=Math.min(act.until,S.time+40);n.opinion[o.id]=(n.opinion[o.id]||0)+1;bump(n,4,`met ${o.name}`);
  S.remember(n,`Met ${o.name} at ${L}, just as we planned.`,`${n.name} and ${o.name} met up at ${L}`,0,null,{tag:'meetup'});
  if(n.id<o.id&&S.avail(n)&&S.avail(o)&&!S.isAsleep(o)){const k=S.pair(n,o);n.lastChat[k]=o.lastChat[k]=S.time;
    Promise.resolve(S.runChat(n,o,{kind:'meetup',noMemory:true,open:`There you are, ${o.name}! I saved you a seat.`,answer:pick(['Wouldn’t have missed it.','Ah, this is just what I needed.']),
      prompt:`You planned to meet ${o.name} here this evening, and they just arrived. Greet them warmly.`})).catch(()=>{})}}
function resolve(n,a){
  if(a.state==='met'){a.state='done';return}if(a.state!=='waiting')return;
  a.state='missed';const L=locLabel(a.loc);
  if(a.with==='player'){n.opPlayer=(n.opPlayer||0)-2;S.bubble(n,pick(['Hmph. Stood up.','Well. So much for that.','I waited and waited…']));
    S.remember(n,`The traveler stood me up at ${L}. I waited for nothing.`,`the traveler stood ${n.name} up at ${L}`,2,`pl-stood-${n.id}-${a.id}`,{about:'player',tag:'appt-missed'});
    bump(n,-8,'stood up by the traveler');S.log(`<b>${S.esc(n.name)}</b> waited at ${S.esc(L)}, but you never came.`)}
  else{const o=S.byId[a.with];if(o){n.opinion[o.id]=(n.opinion[o.id]||0)-1;
    S.remember(n,`${o.name} never showed up at ${L}.`,`${o.name} stood ${n.name} up at ${L}`,1,null,{tag:'stoodup'})}}}
S.on('villagerTick',(n,dm,acting)=>{
  if(!n.appts||!n.appts.length)return;const act=n.act;
  if(acting&&act&&act.kind==='appt'&&act.data&&act.data.appt)checkMeet(n,act.data.appt,act);
  for(const a of n.appts){
    if(a.state==='pending'&&S.time>a.at+WAIT){a.state='lapsed';if(a.with==='player')S.log(`<i>${S.esc(n.name)} couldn’t make it to your meeting.</i>`)}
    if(a.state==='waiting'&&S.time>a.at+WAIT+10&&!(act&&act.data&&act.data.appt===a))resolve(n,a)}   // interrupted elsewhere
  // Interrupt whatever they are doing once, so they leave in time (deciders only run when free).
  const due=dueAppt(n);if(!due||due.nudged||n.talking||n.chat)return;
  if(act&&act.kind==='appt'||n.goal&&(n.goal.kind==='appt'||n.goal.kind==='sleep'))return;
  if(n.goal&&!act){due.nudged=true;S.startPlan(n,apptPlan(n,due))}
  else if(act&&!(act.kind==='sleep'&&act.data&&act.data.night)){due.nudged=true;act.stop=true}});
/* Friends sometimes agree, while chatting, to meet in the evening. */
S.on('chatAfter',(a,b,tp)=>{
  if(!tp||tp.kind==='meetup'||invites>=2)return;st(a);st(b);const h=S.hourOf();
  if(h<8||h>=16.5||(a.opinion[b.id]||0)<3||(b.opinion[a.id]||0)<2||Math.random()>.25)return;
  const end=dayStart()+DAY;if([a,b].some(x=>x.appts.some(p=>(p.state==='pending'||p.state==='waiting')&&p.at<end)))return;
  const loc=S.festival()&&S.LOC.square?'square':'tavern';if(!S.LOC[loc])return;
  const at=dayStart()+18*60+15*Math.floor(Math.random()*5),L=locLabel(loc);
  if([a,b].some(x=>S.inWin((at%DAY)/60,x.sleep)||S.inWin(((at+WAIT)%DAY)/60,x.sleep)))return;
  invites++;addAppointment(a,{loc,at,with:b.id,why:'a drink and a chat'});addAppointment(b,{loc,at,with:a.id,why:'a drink and a chat'});
  const gid=S.newGid('meet');
  for(const [x,y] of [[a,b],[b,a]])S.remember(x,`Agreed to meet ${y.name} at ${L} at ${S.fmt(at)}.`,`${a.name} and ${b.name} are meeting at ${L} this evening`,1,gid);
  S.waitGame(3).then(()=>{S.bubble(a,`Meet me at ${L} around ${S.fmt(at)}?`);return S.waitGame(3.5)}).then(()=>S.bubble(b,pick(['Wouldn’t miss it!','It’s a date!','See you there.'])));
  S.log(`<b>${S.esc(a.name)}</b> and <b>${S.esc(b.name)}</b> agreed to meet at ${S.esc(L)} at ${S.fmt(at)}.`)});

/* ---------------- player invitations: "meet me at the square at 5pm" ---------------- */
const SYN={square:['town square','square','fountain','plaza'],tavern:['mossy mug','tavern','mug','pub','inn','bar'],bakery:['bakery'],
  park:['park bench','park','bench'],dock:['fishing dock','dock','pond','lake','pier','jetty'],smithy:['smithy','forge','blacksmith'],
  school:['schoolhouse','school','classroom'],field:['farm field','field','farm','crops']};
const NUMW={one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,eleven:11,twelve:12};
const INTENT=/\b(meet|see you|come (to|by|over)|join me|let'?s go|find me|wait for me|i'?ll be at|be at|catch you|hang out)\b/;
function placeIn(t,n){
  const c=[];
  for(const id in S.LOC){const L=S.LOC[id];
    for(const s of [...(SYN[id]||[]),L.name,String(L.label||'').replace(/^the\s+/i,'')]){if(!s)continue;const k=String(s).toLowerCase();
      if(new RegExp('\\b'+reEsc(k)+'\\b').test(t))c.push({id,len:k.length})}}
  if(n&&/\byour (house|home|place|cottage)\b/.test(t)&&S.LOC[n.home])c.push({id:n.home,len:99});
  return c.length?c.sort((a,b)=>b.len-a.len)[0].id:null}
/* Returns an absolute game time, {past:true} for "today" times already gone, or null. */
function timeIn(t){
  let m,h=null,mi=0,ap='';
  if(m=t.match(/\bin (an|one|half an|a few|\d+) (hours?|minutes?|mins?)\b/)){
    const k=m[1]==='an'||m[1]==='one'?1:m[1]==='half an'?.5:m[1]==='a few'?3:+m[1];
    return Math.ceil((S.time+(/^h/.test(m[2])?k*60:k))/5)*5}
  const nw='(\\d{1,2}|'+Object.keys(NUMW).join('|')+')',num=s=>NUMW[s]||+s;
  if(m=t.match(/\b(\d{1,2}):(\d{2})\s*(am|pm|a\.m\.|p\.m\.)?/)){h=+m[1];mi=+m[2];ap=m[3]||''}
  else if(m=t.match(new RegExp('\\b'+nw+"\\s*(am|pm|a\\.m\\.|p\\.m\\.|o'?clock)(?![a-z])"))){h=num(m[1]);ap=m[2]}
  else if(m=t.match(new RegExp('\\b(?:at|around|about|by|after|before|till|until)\\s+'+nw+'\\b(?!\\s*(?:coins?|minutes?|mins?|hours?|days?|people))')))h=num(m[1]);
  const word=/\b(noon|midday|lunch)/.test(t)?12:/\bmidnight\b/.test(t)?24:/\b(dawn|sunrise)\b/.test(t)?6:/\bafternoon\b/.test(t)?15:
    /\b(evening|dinner|supper|sunset|dusk)\b/.test(t)?18:/\btonight\b/.test(t)?20:/\bmorning\b/.test(t)?9:null;
  const fromWord=h==null;if(fromWord){if(word==null)return null;h=word}
  else if(/^p/.test(ap)&&h<12)h+=12;else if(/^a/.test(ap)&&h===12)h=0;
  else if(!/^[ap]/.test(ap)&&h<12&&(word>=15||h<=6))h+=12;     // "at 5" means 5pm; "tonight at 8" means 8pm
  if(h>24||mi>59)return null;
  let d=0,explicit=false;
  if(/\btomorrow\b/.test(t)){d=1;explicit=true}
  else if(/\b(today|tonight|this (morning|afternoon|evening))\b/.test(t))explicit=true;
  else S.DAYS.forEach((nm,i)=>{if(!explicit&&t.includes(nm.toLowerCase())){d=(i-S.dayOf()%7+7)%7||7;explicit=true}});
  let at=dayStart()+d*DAY+h*60+mi;
  if(at<S.time+10){if(explicit&&d===0)return{past:true};
    if(!explicit&&!fromWord&&!/^[ap]/.test(ap)&&h<12&&at+720>=S.time+10)at+=720;else if(!explicit)at+=DAY}
  return at}
/* Reads one player line. Result kinds: agree, declineOp, declineSleep, askWhen, askWhere, past. */
function handleLine(n,raw){
  const t=String(raw||'').toLowerCase().replace(/[’‘]/g,"'");st(n);
  const pend=n._meetAsk&&S.time-n._meetAsk.t<60?n._meetAsk:null;
  const loc=placeIn(t,n),tm=timeIn(t);
  if(!INTENT.test(t)&&!(pend&&(loc||tm)))return null;
  const L=loc||(pend&&pend.loc),at=tm||(pend&&pend.at);
  if(!L&&!at)return null;                                   // "nice to meet you"
  if(at&&at.past){n._meetAsk=L?{t:S.time,loc:L}:null;return{kind:'past',loc:L}}
  if(!L){n._meetAsk={t:S.time,at};return{kind:'askWhere',at}}
  if(!at){n._meetAsk={t:S.time,loc:L};return{kind:'askWhen',loc:L}}
  n._meetAsk=null;
  if((n.opPlayer||0)<-2)return{kind:'declineOp',loc:L};
  if(S.inWin((at%DAY)/60,n.sleep)||S.inWin(((at+30)%DAY)/60,n.sleep))return{kind:'declineSleep',loc:L,at};
  const a=addAppointment(n,{loc:L,at,with:'player',why:'the traveler asked'});if(!a)return null;
  const LL=locLabel(L);
  S.remember(n,`Promised to meet the traveler at ${LL} at ${when(at)}.`,`${n.name} is meeting the traveler at ${LL}`,1,`pl-date-${n.id}-${a.id}`,{about:'player'});
  if(at<dayStart()+DAY&&n.plan)n.plan=noDot(n.plan)+`, and I’m meeting the traveler at ${LL} at ${S.fmt(at)}.`;
  S.log(`<b>${S.esc(n.name)}</b> agreed to meet you at ${S.esc(LL)}, ${when(at)}.`);
  return{kind:'agree',loc:L,a}}
function replyFor(r){const L=r.loc?locLabel(r.loc):'';
  return r.kind==='agree'?pick([`${S.cap(L)} at ${when(r.a.at)}? I’ll be there!`,`It’s a date: ${L}, ${when(r.a.at)}. Don’t keep me waiting!`,`Lovely! See you at ${L} around ${when(r.a.at)}.`])
    :r.kind==='declineOp'?pick(['Meet you? After how you’ve treated me? I don’t think so.','Hmph. I’d rather not.'])
    :r.kind==='declineSleep'?`${S.fmt(r.at)}? I’ll be fast asleep by then! Ask me for something earlier.`
    :r.kind==='askWhen'?`Meet at ${L}? Sure, but when? Name a time.`
    :r.kind==='askWhere'?`Meet at ${S.fmt(r.at)}? All right, but where?`:'That time has already been and gone today! Pick another?'}
function noteFor(r){const L=r.loc?locLabel(r.loc):'';
  return r.kind==='agree'?`The traveler just asked to meet you at ${L} at ${when(r.a.at)}. You said yes: agree and repeat the place and time.`
    :r.kind==='declineOp'?'The traveler just asked to meet you, but you dislike them: refuse.'
    :r.kind==='declineSleep'?`The traveler asked to meet at ${S.fmt(r.at)}, but you will be asleep then: refuse kindly and ask for an earlier time.`
    :r.kind==='askWhen'?`The traveler wants to meet at ${L} but did not say when: ask what time.`
    :r.kind==='askWhere'?`The traveler wants to meet at ${S.fmt(r.at)} but did not say where: ask where.`:'The traveler named a time that has already passed today: say so.'}
/* Core builds the persona (for the AI) before the phrasebook reply, so the player's line is parsed
   once, in whichever hook sees it first, and the result is cached on the message object. */
const parsed=new WeakMap();
function lineResult(n,raw){
  const last=n.convo&&n.convo[n.convo.length-1];
  if(last&&last.role==='user'&&(raw==null||last.content===raw)){if(!parsed.has(last))parsed.set(last,handleLine(n,last.content)||false);return parsed.get(last)}
  return raw!=null?handleLine(n,raw):null}

/* ---------------- 4 + 7. persona lines and phrasebook replies ---------------- */
S.on('persona',n=>{st(n);const o=[];
  if(n.plan)o.push(`Today's plan: ${n.plan}`);
  if(n.beliefs.length)o.push(`Things you've come to believe: ${n.beliefs.slice(0,3).map(b=>noDot(b.text)).join('; ')}.`);
  const up=n.appts.filter(a=>a.state==='pending'||a.state==='waiting');
  if(up.length)o.push(`You plan to meet ${up.map(a=>`${whoName(a.with)} at ${locLabel(a.loc)} at ${when(a.at)}`).join('; ')}.`);
  if(n.talking){const r=lineResult(n);if(r)o.push(noteFor(r))}
  return o.join('\n')||null});
S.on('replies',(n,t,raw)=>{st(n);
  const r=lineResult(n,raw);if(r)return replyFor(r);
  if(/\b(appointments?|our (meeting|date)|are we (still )?meeting|when are we meeting|where are we meeting)\b/.test(t)){
    const up=n.appts.filter(a=>a.with==='player'&&(a.state==='pending'||a.state==='waiting'));
    return up.length?`We’re meeting at ${locLabel(up[0].loc)} at ${when(up[0].at)}. Don’t forget!`:'We haven’t arranged anything. Ask me to meet you somewhere, if you like.'}
  if(/\b(plans?|planning)\b|what will you do|what are you (doing|up to) (today|later|tomorrow|this)|\bwhat\b[^?]*\b(today|tomorrow)\b/.test(t)&&!/weather|time is it|happen|news/.test(t))
    return n.plan?`My plan? ${n.plan}`:'No real plan yet. I’ll see how the day goes.';
  const other=S.P.find(o=>o!==n&&new RegExp('\\b'+o.name.toLowerCase()+'\\b').test(t));
  if(other&&/\b(think|feel|opinion|trust)\b/.test(t)){const b=n.beliefs.find(b=>b.about===other.id);if(b)return `Honestly? ${b.text}`}
  if(/\b(think|feel) (of|about) me\b|\bdo you (like|trust) me\b|\bopinion of me\b/.test(t)){const b=n.beliefs.find(b=>b.about==='player');
    return b?`Honestly? ${b.text}`:(n.opPlayer||0)>=3?'I like you, traveler. You’re good company.':(n.opPlayer||0)<=-2?'I’m not sure about you yet, to be frank.':'I’m still making up my mind about you.'}
  if(/\b(believe|belief|learn(ed|t)|been thinking|on your mind)\b/.test(t))
    return n.beliefs.length?`I’ve come to believe this: ${n.beliefs[0].text}${n.beliefs[1]?' And '+lc(n.beliefs[1].text):''}`:'I haven’t had much time to think, honestly.';
  if(/\b(remember|memory|memories|recall)\b/.test(t)){const m=scored(n,raw).map(x=>x.m).find(m=>m.tag!=='belief');
    return m?`Let me think… ${m.text}`:'Not much, to be honest. Ask me again in a day or two.'}
  return null});

/* ---------------- 6. inspector and the village diary ---------------- */
const STATE={pending:'planned',waiting:'waiting now',met:'met!',done:'met',missed:'stood up',lapsed:'didn’t make it'};
S.on('inspector',n=>{st(n);const E=S.esc,day=t=>S.dayName(t).slice(0,3);
  const ap=n.appts.slice().sort((a,b)=>a.at-b.at);
  return `<h3>Today's plan</h3><div class="muted">${n.plan?E(n.plan):'No plan yet.'}${n.planBy==='ai'?' <small>(written by the AI)</small>':''}</div>
  <h3>Beliefs</h3><ul class="mem">${n.beliefs.map(b=>`<li><span>${day(b.t)}</span>${E(b.text)}</li>`).join('')||'<li>None yet. They reflect at bedtime.</li>'}</ul>
  <h3>Appointments</h3><ul class="mem">${ap.map(a=>`<li><span>${day(a.at)} ${S.fmt(a.at)}</span>${E(S.cap(whoName(a.with)))} at ${E(locLabel(a.loc))} · ${STATE[a.state]||a.state}</li>`).join('')||'<li>None.</li>'}</ul>`});
S.on('cards',()=>({id:'diary',title:'Diary',html:diary.length
  ?`<ul class="mem">${diary.slice(0,6).map(d=>`<li><span>${S.dayName(d.t).slice(0,3)}</span><b>${S.esc(d.name)}:</b> ${S.esc(d.text)}</li>`).join('')}</ul>`
  :'<div class="muted">Villagers write in their diaries at bedtime.</div>'}));

/* ---------------- lifecycle ---------------- */
S.on('newDay',()=>{featured=S.P.length?pick(S.P):null;invites=0});
S.on('start',()=>{for(const n of S.P){st(n);makePlan(n)}});
S.on('finish',(n,act)=>{if(act&&act.kind==='sleep'&&act.data&&act.data.night)makePlan(n)});            // woke up
S.on('arrive',(n,act)=>{if(act&&act.kind==='sleep'&&act.data&&act.data.night&&S.time-(st(n).reflT??-1e9)>10*60)reflect(n)}); // bedtime
S.on('newHour',h=>{for(const n of S.P)if(!S.isAsleep(n)&&!S.inWin(h,n.sleep)&&(n.planT==null||S.time-n.planT>20*60))makePlan(n)});

S.mind={addAppointment,appointments:n=>st(n).appts,makePlan,reflect,retrieve,parse:handleLine,parseTime:timeIn,parsePlace:placeIn,diary};
})();
