/* Oakhollow society module: moods, relationships and life dreams.
   - Mood: n.mood (-100..100) drifts toward a target set by needs, weather and festivals,
     and gets bumped by chats, arguments, meals, gifts and dreams. Sets n.workMult (0.8..1.2).
   - Relationships: arguments, making up, gossip and good chats move opinions.
   - Dreams: one life goal per villager that drives real behaviour and ends in a story beat.
   Exposes Sim.mood, Sim.dreams and Sim.society. Works with core.js alone. */
(()=>{
const S=Sim,{clamp,pick,esc,cap}=S;
const soc=S.society={cafe:false,library:false,catfish:false,args:[]};
const byId=id=>S.byId[id];
const pct=v=>Math.round(clamp(v,0,1)*100);
const op=(a,b)=>a.opinion[b.id]||0;
const asleep=n=>S.isAsleep(n);
const present=(o,loc)=>o.inside===loc||(!!o.act&&o.act.loc===loc&&!o.path.length);
const locOf=n=>[n.inside,n.act&&n.act.loc,n.goal&&n.goal.loc,n.home].find(l=>l&&S.LOC[l])||'square';
const whenStr=t=>{const d=S.dayOf()-Math.floor(t/1440);return d<=0?'earlier today':d===1?'yesterday':'the other day'};

/* ================= mood ================= */
const BASE={bea:24,tomas:12,fern:2,gus:16,mira:10,pip:20};     // natural cheerfulness
const RAIN={bea:-8,tomas:-3,fern:10,gus:-4,mira:-10,pip:-12};  // Fern likes rain for her crops
const TEMPER={bea:.9,tomas:.7,fern:1.3,gus:1.1,mira:.7,pip:1}; // how quick to snap
/* Per-villager state lives in n.soc; created lazily so late-added villagers work too. */
function I(n){
  if(!n.soc){
    n.soc={dayMood:0,glow:0,log:[],best:{},start:{},dream:{}};
    if(typeof n.mood!=='number')n.mood=(BASE[n.id]??14)+8+Math.random()*16-8;
    for(const k in n.opinion)n.soc.best[k]=n.soc.start[k]=n.opinion[k];
    n.workMult=1;
  }
  return n}
function target(n){
  const d=n.needs,h=S.hourOf();let t=(BASE[n.id]??14)+n.soc.dayMood+n.soc.glow;
  if(d.hunger>80)t-=25;else if(d.hunger>62)t-=10;
  if(d.energy<20)t-=28;else if(d.energy<35)t-=16;else if(d.energy<50)t-=6;
  if(d.social<15)t-=20;else if(d.social<30)t-=10;else if(d.social>75)t+=5;
  if(S.weather==='rainy'){t+=RAIN[n.id]??-6;if(n.act&&n.act.kind==='work'&&S.LOC[n.act.loc]&&S.LOC[n.act.loc].kind==='spot'&&!(RAIN[n.id]>0))t-=8}else if(S.weather==='sunny')t+=4;
  if(S.festival()&&h>=17)t+=15;
  if(S.people&&typeof S.people.health==='function'){const hp=+S.people.health(n);if(hp<50)t-=(50-hp)*.5}
  if(n.act&&n.act.loc==='cafe')t+=6;
  return clamp(t,-100,100)}
function bump(n,amt,why){
  if(!n||!amt)return;I(n);n.mood=clamp(n.mood+amt,-100,100);n.soc.glow=clamp(n.soc.glow+amt*.2,-30,30);
  n.soc.log.unshift({t:S.time,amt:Math.round(amt),why:why||''});if(n.soc.log.length>5)n.soc.log.pop()}
const word=n=>{const m=I(n).mood;return m>=45?'cheerful':m>=10?'content':m>=-20?'so-so':m>=-55?'grumpy':'miserable'};
const moodCol=m=>m>=10?'#7fc28a':m>=-20?'#e0c04a':'#d0675a';
S.mood={bump,word,of:n=>I(n).mood,color:moodCol};

/* ================= opinions ================= */
function addOp(a,b,v){I(a);const o=clamp(op(a,b)+v,-10,10);a.opinion[b.id]=o;if(o>(a.soc.best[b.id]??-99))a.soc.best[b.id]=o}
const opWord=v=>v>=7?'adores':v>=4?'close friends':v>=1.5?'friendly':v>-1.5?'neutral':"can't stand";
const lastArg=(a,b)=>soc.args.find(x=>x.k===S.pair(a,b));
soc.opWord=opWord;soc.lastArg=lastArg;

const GRUMPY={hungry:["I'm starving and everything is getting on my nerves.",'Not now. I need food.'],
  tired:["Don't talk to me, I'm dead on my feet.",'Ugh. I could sleep for a week.'],
  weather:['This blasted weather. Ugh.','Lovely day? Hmph. If you say so.'],
  work:[b=>`Work has been a pain all day, ${b.name}.`,'Nothing is going right today.'],
  smalltalk:[b=>`What do you want, ${b.name}?`,'Hmph. Hello, I suppose.',b=>`Oh. It's you, ${b.name}.`]};
const SNAP=[b=>`Must you always be underfoot, ${b.name}?`,b=>`Not now, ${b.name}. I'm not in the mood for your nonsense.`,
  b=>`Honestly, ${b.name}, do you ever stop talking?`,b=>`Oh, wonderful. ${b.name}. Just what my day needed.`];
const line=(l,b)=>typeof l==='function'?l(b):l;

function argument(a,b){
  return{kind:'argument',noMemory:true,noSocial:true,open:line(pick(SNAP),b),
    answer:pick([`Well! No need to bite my head off, ${a.name}.`,'Charming. Good day to you too.',`What has gotten into you, ${a.name}?`,'Fine! Be like that.']),
    prompt:`You're in a foul mood and ${b.name} is getting on your nerves. Snap at ${b.name}: rude but not cruel.`,
    replyHint:`${a.name} is being rude to you for no good reason. React with hurt or irritation.`,
    effects(a,b){const where=S.where(a),gid=S.newGid('arg'),gist=`${a.name} snapped at ${b.name} at ${where}`;
      addOp(a,b,-2);addOp(b,a,-2);bump(a,-10,`argued with ${b.name}`);bump(b,-10,`${a.name} snapped at me`);
      soc.args.unshift({k:S.pair(a,b),a:a.id,b:b.id,t:S.time,where});if(soc.args.length>40)soc.args.pop();
      S.remember(a,`I snapped at ${b.name} at ${where}. I was in a foul mood.`,gist,2,gid,{tag:'argument',about:a.id});
      S.remember(b,`${a.name} snapped at me at ${where}, out of nowhere.`,gist,2,gid,{tag:'argument',about:a.id});
      S.log(`<b>Tempers flare:</b> ${esc(gist)}.`)}}}
function apology(a,b,arg){
  const mine=arg.a===a.id;
  return{kind:'apology',noMemory:true,
    open:mine?`${b.name}, I'm sorry I snapped at you. I was in a foul mood. Friends again?`:`${b.name}, let's not stay cross with each other. I miss our chats.`,
    answer:pick(['Oh, all right. Friends again.','Apology accepted. Come here, you.',"I was being silly too. Let's forget it."]),
    prompt:`You and ${b.name} fell out recently${mine?' because you snapped at them':''}. Apologise warmly and make up.`,
    replyHint:`${a.name} wants to make up after your falling-out. Accept it warmly.`,
    effects(a,b){arg.madeUp=true;const gist=`${a.name} and ${b.name} made up after their falling-out`,gid=S.newGid('makeup');
      for(const [x,y] of [[a,b],[b,a]]){const best=x.soc.best[y.id]??3;addOp(x,y,Math.max(0,Math.min(2.5,best-op(x,y))));bump(x,8,`made up with ${y.name}`)}
      S.remember(a,`Made up with ${b.name}. What a relief.`,gist,1,gid,{tag:'makeup'});S.remember(b,`${a.name} apologised and we made up.`,gist,1,gid,{tag:'makeup'});
      S.log(`<b>${esc(a.name)} and ${esc(b.name)} made up.</b>`)}}}

/* Picks arguments, apologies, dream talk and mood-coloured openers. */
S.on('chatTopic',(a,b,tp)=>{
  I(a);I(b);const o=op(a,b),arg=lastArg(a,b),now=S.time;
  const best=a.soc.best[b.id]??o;
  if(arg&&!arg.madeUp&&now-arg.t>240&&best>=3&&o<best-2&&a.mood>-10&&Math.random()<.5)return apology(a,b,arg);
  if(!arg||now-arg.t>360){
    let p=0;
    if(a.mood<-25)p+=.3+Math.min(.3,(-25-a.mood)/100);else if(a.mood<-10)p+=o<1?.22:.1;
    if(o<-1)p+=.3;
    p*=TEMPER[a.id]??1;if(o>=6)p*=.3;if(b.child)p*=.5;
    if(Math.random()<p)return argument(a,b);
  }
  const g=D.get(a),sp=specs[a.id];
  if(g&&!g.done&&!sp.secret&&g.progress>.15&&Math.random()<.12){const pc=pct(g.progress);
    return{kind:'dream',open:`I'm ${pc}% of the way to my dream, ${b.name}: ${sp.short||sp.text}!`,
      answer:pick(['Good for you! I hope you make it.','Oh, how exciting!','You will get there, I just know it.']),
      prompt:`Tell ${b.name} how your dream is going: ${sp.text} (about ${pc}% there).`,effects:x=>bump(x,3,'talked about my dream')}}
  if(a.mood<-25){
    if(tp.mem)return Object.assign({},tp,{open:tp.mem.gist.startsWith(a.name+' ')?`Hmph. ${tp.mem.text}`:`Hmph. Word is ${tp.mem.gist}. Not that anyone tells me anything.`});
    const k=GRUMPY[tp.kind]?tp.kind:'smalltalk';
    return{kind:tp.kind,open:line(pick(GRUMPY[k]),b),answer:b.mood<-25?pick(['Hmph. Same.','Whatever you say.']):undefined,
      prompt:`You're in a grumpy mood. Grumble briefly to ${b.name} about ${tp.kind==='weather'?'the weather':tp.kind==='work'?'work':'your day'}.`}}
  if(a.mood>50&&!tp.mem&&Math.random()<.5)
    return{kind:tp.kind,open:pick([`What a day, ${b.name}! I feel like singing.`,`${b.name}! Isn't life grand?`,'Everything is going my way today!']),
      prompt:`You're in a wonderful mood. Make cheerful small talk with ${b.name}.`};
  return null});

/* Good chats between cheerful friends deepen friendships. Ordinary chats give diminishing
   returns past 3 (core adds +0.5 per chat), so not everyone ends up adoring everyone. */
S.on('chatAfter',(a,b,tp)=>{
  if(tp.kind==='argument'||tp.kind==='apology')return;
  for(const [x,y] of [[a,b],[b,a]]){I(x);const o=op(x,y);
    if(!tp.noSocial&&o>3)x.opinion[y.id]=o-(o>6?.4:.3);
    if(a.mood>20&&b.mood>20&&o<8)addOp(x,y,o>=3?.4:.3);
    bump(x,y.mood<-25?-3:o>=3?3:1,y.mood<-25?`grumpy chat with ${y.name}`:`chat with ${y.name}`)}});

/* Memories: shortages hurt, gifts help, gossip shifts opinions of the person it is about. */
const NEG=/\b(snapped at|was rude|yelled at|shouted at|stole|cheated|insulted)\b/i;
const POS=/\b(gave|gift|helped|donated|feast|necklace|made up|caught the legendary|café|library)\b/i;
function subjectOf(n,m){
  if(m.about&&byId(m.about))return byId(m.about);
  let best=null,bi=1e9;for(const o of S.P){if(o===n)continue;const i=(m.gist||'').search(new RegExp('\\b'+o.name.replace(/\W/g,'')+'\\b'));if(i>=0&&i<bi){bi=i;best=o}}
  return best}
S.on('remember',(n,m)=>{
  I(n);const g=String(m.gid||'');
  if(g.startsWith('out-')||g.startsWith('nowheat-'))bump(n,-6,'shortages in the village');
  if(m.tag==='gift'||/\bgave me\b/i.test(m.text))bump(n,8,'a gift');
  if(!m.from)return;                      // only second-hand news counts as gossip
  const subj=subjectOf(n,m);if(!subj||subj===n)return;
  if(m.tag==='argument'||NEG.test(m.gist))addOp(n,subj,-.6);else if(POS.test(m.gist))addOp(n,subj,.4)});

/* ================= dreams ================= */
const specs={};
const D=S.dreams={specs,
  register(id,spec){specs[id]=Object.assign({},spec);const n=byId(id);if(n&&spec.money)n.saving=!I(n).soc.dream.done},
  state:n=>I(n).soc.dream,
  get(n){const s=n&&specs[n.id];if(!s)return null;const st=D.state(n);let p=0;
    try{p=st.done?1:clamp(+s.progress(n)||0,0,1)}catch(e){console.error('dream progress',e)}
    return{text:s.text,done:!!st.done,progress:p}},
  /* Coins given toward a dream. The caller handles the giver's wallet. */
  contribute(n,coins,from){
    const s=n&&specs[n.id];coins=+coins;if(!s||D.state(n).done||!(coins>0))return false;
    if(s.contribute){if(s.contribute(n,coins,from)===false)return false}else if(s.money)n.money+=coins;else return false;
    const isPl=from===S.player||from==='player',who=isPl?'The traveler':from&&from.name?from.name:'Someone';
    bump(n,Math.min(20,5+coins/2),'a gift toward my dream');
    if(isPl)n.opPlayer=(n.opPlayer||0)+1.5;else if(from&&from.id&&byId(from.id))addOp(n,from,1);
    S.remember(n,`${who} gave me ${coins} coins toward my dream.`,`${isPl?'the traveler':who} gave ${n.name} ${coins} coins toward ${n.name}'s dream`,2,null,isPl?{about:'player',tag:'gift'}:{tag:'gift'});
    return true},
  /* Marks a dream done and plays the story beat. beat = {loc, gist, say, mine, gid}. */
  complete(n,beat){
    const s=specs[n.id],st=D.state(n);if(!s||st.done)return false;
    st.done=true;st.doneAt=S.time;n.saving=false;
    try{s.onComplete&&s.onComplete(n)}catch(e){console.error('dream onComplete',e)}
    const b=Object.assign({gist:`${n.name}'s dream came true: ${s.text}`,say:`${n.name}'s dream came true!`},beat||{});
    b.gid=b.gid||S.newGid('dream');
    S.remember(n,b.mine||`My dream came true: ${s.text}!`,b.gist,3,b.gid,{tag:'dream'});
    const ws=S.fireEvent({loc:b.loc||locOf(n),gist:b.gist,say:b.say,imp:3,gid:b.gid,tag:'dream'});
    for(const w of ws)if(w!==n)bump(w,6,'good news');
    bump(n,35,'my dream came true');S.flash(b.say);
    return true}};
const done=n=>D.state(n).done;

S.addDecider('dreams',55,(n,c)=>{const s=specs[n.id];if(!s||!s.decider)return null;if(done(n)&&!s.afterDone)return null;return s.decider(n,c)});
/* Without economy.js, savers eat at home or at their own workplace for free. */
S.addDecider('saverEat',91,(n,c)=>{
  if(S.econ||!n.saving||n.needs.hunger<=60)return null;
  const loc=n.workAt==='bakery'&&c.h>=5&&c.h<17?'bakery':n.workAt==='tavern'?'tavern':n.home;
  return{kind:'eat',loc,dur:35,label:'eating at home (saving up)',thought:'Every coin counts. Bread and cheese at home will do.',data:{food:75}}});
/* Once the café opens, villagers sometimes drop by for tea. */
S.addDecider('cafe',1,(n,c)=>{
  if(!soc.cafe||n.id==='bea'||c.h<8||c.h>=17||c.night||c.rain||Math.random()>.3)return null;
  return{kind:'leisure',loc:'cafe',dur:35+Math.random()*25,label:"sipping tea at Bea's café tables",thought:'A bun and a cup of tea in the sun. Perfect.',
    onArrive(x){const bea=byId('bea');if(bea&&x.money>=2){x.money-=2;bea.money+=2}}}});

/* --- Bea: café tables outside the bakery --- */
D.register('bea',{text:'save 120 coins for café tables outside the bakery',short:'café tables outside the bakery',money:true,manual:true,
  doneText:'I did it! My café tables are out front. Come and sit with a bun!',
  progress:n=>n.money/120,
  decider(n,c){if(n.money<120||c.h<13||c.h>=18||c.night)return null;
    return{kind:'dream',loc:'bakery',dur:90,label:'setting up café tables',thought:'Today the café tables go up!',
      onFinish(n){if(n.money<100)return;n.money-=100;
        D.complete(n,{loc:'bakery',gist:'Bea set up little café tables outside the bakery',say:"Bea's café tables are out! Tea and buns in the sunshine.",mine:'I finally set up my café tables outside the bakery!'})}}},
  onComplete(){soc.cafe=true;S.LOC.cafe={id:'cafe',label:"Bea's café tables",kind:'spot',tiles:[[14,11],[16,11],[14,12],[16,12]].filter(([x,y])=>S.walk(x,y))};
    if(!S.LOC.cafe.tiles.length)S.LOC.cafe.tiles=[[15,12]]}});

/* --- Fern: a new iron plough from Gus --- */
D.register('fern',{text:'buy a new iron plough from Gus (45 coins)',short:'a new iron plough',money:true,manual:true,
  doneText:'Got my new iron plough! Best money I ever spent.',
  progress:n=>n.money/45,
  decider(n,c){if(n.money<45||c.rest||c.h<12||c.h>=17||c.night)return null;
    return{kind:'dream',loc:'smithy',dur:30,label:'buying a new iron plough',thought:'Time to get that plough. No more bent blades.',
      onFinish(n){if(n.money<45)return;n.money-=45;const gus=byId('gus');
        if(gus){gus.money+=45;bump(gus,8,'sold Fern a plough');addOp(gus,n,1);addOp(n,gus,1)}
        D.complete(n,{loc:'smithy',gist:'Fern bought a shiny new iron plough from Gus',say:'Fern just bought a brand-new iron plough!',mine:"Bought my new iron plough from Gus. The field won't know what hit it!"})}}},
  onComplete(n){n.plough=true}});

/* --- Gus: a secret silver necklace for Mira --- */
D.register('gus',{text:'secretly forge a silver necklace for Mira',short:'a secret gift for Mira',secret:true,manual:true,
  doneText:'I made Mira a silver necklace. You should have seen her face!',
  progress:n=>Math.min(1,(D.state(n).hours||0)/6),
  decider(n,c){const st=D.state(n);if((st.hours||0)>=6||c.rest||c.h<17||c.h>=19||n.needs.energy<30)return null;
    return{kind:'dream',loc:'smithy',until:S.time+S.untilHour(19),label:'working late on something secret',
      thought:pick(['Mira mustn’t find out…','A little more polish on the silver.','She’s going to love this.']),
      onTick(n,dm,act){st.hours=(st.hours||0)+dm/60;if(st.hours>=6){st.readyAt=S.time;act.stop=true;S.log('<i>Gus is grinning at something small and shiny at the smithy.</i>')}}}}});
function giveNecklace(gus,mira){
  const gid=S.newGid('necklace'),gist='Gus gave Mira a silver necklace he forged in secret';
  S.bubble(gus,'Mira… I made you something.');S.bubble(mira,'Oh, Gus! It’s beautiful!');
  addOp(mira,gus,3);bump(mira,30,'Gus’s necklace');
  S.remember(mira,'Gus gave me a silver necklace he made in secret. I cried a little.',gist,3,gid,{tag:'gift',about:'gus'});
  D.complete(gus,{loc:locOf(gus),gid,gist,say:'Gus gave Mira a silver necklace he forged in secret!',mine:'Gave Mira the silver necklace. She cried. I might have too.'})}
S.on('tick',()=>{const g=byId('gus'),m=byId('mira');if(!g||!m||!specs.gus||done(g))return;const st=D.state(g);if((st.hours||0)<6)return;
  const late=S.time-(st.readyAt||S.time)>1440;
  if(late||(S.together(g,m)&&!asleep(g)&&!asleep(m)&&!g.chat&&!m.chat&&!g.talking&&!m.talking))giveNecklace(g,m)});

/* --- Mira: a school library fund --- */
function addFund(m,amt){const st=D.state(m);st.raised=(st.raised||0)+amt;
  if(st.raised>=60)D.complete(m,{gist:'Mira raised enough money to open a little library at the schoolhouse',say:'The schoolhouse library is opening! Mira did it.',mine:'The library fund is full! The children will have real books.'})}
D.register('mira',{text:'raise 60 coins for a school library',short:'a school library',manual:true,
  doneText:'The library is open! Do come and borrow a book.',
  progress:n=>(D.state(n).raised||0)/60,
  contribute(n,coins){addFund(n,coins)},
  decider(n,c){if(c.h<15.5||c.h>=18.5||c.night)return null;
    const count=loc=>S.P.filter(o=>o!==n&&!asleep(o)&&(present(o,loc)||(o.goal&&o.goal.loc===loc))).length;
    const ct=count('tavern'),cs=count('square'),loc=ct>cs||(ct===cs&&c.rain)?'tavern':'square';
    return{kind:'dream',loc,dur:60,label:'collecting donations for the library',thought:'Every coin is a book for the children.',
      onTick(n,dm,act){const day=S.dayOf();
        for(const o of S.P){if(o===n||asleep(o)||!present(o,act.loc)||o.child||o.saving)continue;I(o);
          if(o.soc.donDay===day||op(o,n)<1||o.money<=15||done(n))continue;
          const amt=2+Math.floor(Math.random()*4);o.money-=amt;o.soc.donDay=day;
          S.remember(o,`Gave ${amt} coins to Mira for the school library.`,`${o.name} donated to Mira's library fund`,0);
          bump(o,3,'gave to the library');bump(n,4,`${o.name} donated`);addOp(n,o,.5);S.bubble(o,'Here, for the books.');
          S.log(`<b>${esc(o.name)}</b> gave ${amt} coins to Mira's library fund.`);addFund(n,amt)}}}},
  onComplete(){soc.library=true}});

/* --- Pip: the legendary pond catfish --- */
const knowsCatfish=n=>n.mem.some(m=>m.tag==='catfish');
function catchCatfish(pip){
  D.complete(pip,{loc:'dock',gist:'Pip caught the legendary pond catfish, as long as a rowing boat',say:'Pip caught the legendary catfish!',mine:'I CAUGHT HIM! The legendary catfish! Sixty years I waited for this.'});
  pip.mood=100;soc.catfish=true;const t=byId('tomas');
  if(t){const price=Math.max(0,Math.min(25,Math.floor(t.money)));t.money-=price;pip.money+=price;bump(t,10,'bought the catfish');
    S.remember(t,`Bought Pip's legendary catfish for ${price} coins. Time for a feast!`,`Tomas bought Pip's giant catfish for a feast`,1);
    S.log(`<b>Pip sold the catfish to Tomas</b> for ${price} coins. Tomas is planning a feast!`)}
  const tv=S.econ&&S.econ.shops&&S.econ.shops.tavern;if(tv&&tv.stock)tv.stock.fish=(tv.stock.fish||0)+6}
D.register('pip',{text:'catch the legendary pond catfish',short:'the legendary catfish',manual:true,
  doneText:'I caught him! The legendary catfish! Did you not hear?',
  progress:n=>Math.min(.9,(D.state(n).hours||0)/40+(knowsCatfish(n)?.15:0)),
  decider(n,c){if(c.h<15||c.h>=18||c.night||c.rain||Math.random()>.3)return null;
    return{kind:'dream',loc:'dock',dur:60,label:'fishing for the old catfish',thought:'He’s down there. I know he is.'}}});

/* --- Tomas: a village feast --- */
function stew(){const tv=S.econ&&S.econ.shops&&S.econ.shops.tavern;return tv&&tv.stock&&typeof tv.stock.stew==='number'?tv:null}
D.register('tomas',{text:'throw a feast for the whole village',short:'a village feast',manual:true,
  doneText:'The feast? Best night the Mug ever had.',
  progress(n){if(soc.catfish)return 1;const tv=stew();if(tv)return tv.stock.stew/15;return(D.state(n).workDays||[]).length/3}});
function feast(t){
  const day=S.dayOf(),gid='feast'+day,name="Tomas's Feast";S.FEST[day]=name;
  const tv=stew();if(tv)tv.stock.stew=Math.max(0,tv.stock.stew-10);
  for(const n of S.P){S.remember(n,n===t?'I am throwing a feast in the square tonight!':'Tomas is throwing a feast in the square tonight!','Tomas is throwing a big feast in the square tonight',1,gid);if(n!==t)bump(n,8,'a feast tonight')}
  D.complete(t,{loc:'tavern',gid,gist:'Tomas is throwing a big feast in the square tonight',say:'Tomas announces a feast in the square tonight! Everyone is invited.',mine:'Announced my feast. Tonight the whole village eats!'})}

/* ================= clock hooks ================= */
S.on('start',()=>{for(const n of S.P){I(n);if(specs[n.id]&&specs[n.id].money)n.saving=!done(n)}});
/* Each morning: a random "which side of the bed" mood, and opinions fade a little toward where they started. */
S.on('newDay',()=>{for(const n of S.P){I(n);n.soc.dayMood=Math.random()*55-38;
  for(const k in n.opinion){const base=n.soc.start[k]??1;n.opinion[k]+=(base-n.opinion[k])*.08}}});
S.on('newHour',h=>{
  for(const n of S.P){I(n);n.soc.glow*=.92;for(const k in n.opinion)if(n.opinion[k]>(n.soc.best[k]??-99))n.soc.best[k]=n.opinion[k]}
  const pip=byId('pip');
  if(pip&&specs.pip&&!done(pip)&&pip.act&&pip.act.loc==='dock'&&!pip.path.length&&!asleep(pip)){const st=D.state(pip);st.hours=(st.hours||0)+1;
    if(Math.random()<(knowsCatfish(pip)?.04:.012))catchCatfish(pip)}
  const t=byId('tomas');
  if(t&&specs.tomas&&!done(t)&&h>=9&&h<16&&!S.FEST[S.dayOf()]&&D.get(t).progress>=1)feast(t);
  for(const id in specs){const n=byId(id),s=specs[id];if(n&&!s.manual&&!done(n)&&D.get(n).progress>=1)D.complete(n)}});
S.on('villagerTick',(n,dm)=>{I(n);n.mood=clamp(n.mood+(target(n)-n.mood)*Math.min(1,dm/150),-100,100);n.workMult=1+n.mood/500});
S.on('finish',(n,a)=>{
  if(a.kind==='eat')bump(n,a.loc===n.home?2:5,a.loc===n.home?'a meal at home':'a good meal');
  if(a.kind==='work'){
    if(!S.econ&&n.saving)n.money+=Math.max(0,(S.time-(a.start??S.time))/60)*2;   // no economy: savers put a little aside
    if(n.id==='tomas'){const st=D.state(n),d=S.dayOf();st.workDays=st.workDays||[];if(!st.workDays.includes(d))st.workDays.push(d)}}});

/* ================= words ================= */
S.on('persona',n=>{I(n);const L=[`You are in a ${word(n)} mood.${n.mood<-25?' It shows: you are short with people.':n.mood>50?' You feel like smiling at everyone.':''}`];
  const g=D.get(n),s=specs[n.id];
  if(g)L.push(g.done?`Your dream came true: ${g.text}. You are proud of it.`:`Your dream: ${g.text} (${pct(g.progress)}% there).${s.secret?' It is a secret, so do not tell anyone.':''}`);
  const others=S.P.filter(o=>o!==n);const love=others.filter(o=>op(n,o)>=7).map(o=>o.name),hate=others.filter(o=>op(n,o)<=-1.5).map(o=>o.name);
  if(love.length)L.push(`You adore ${love.join(' and ')}.`);if(hate.length)L.push(`You can't stand ${hate.join(' or ')} right now.`);
  return L.join('\n')});
function aboutReply(n,o){
  const a=lastArg(n,o);
  if(a&&S.time-a.t<2880){const w=whenStr(a.t);
    if(a.madeUp)return `${o.name}? We had words ${w}, but we've made up since.`;
    if(a.a===o.id)return `${o.name}? Don't get me started. ${o.name} snapped at me ${w}.`;
    return `${o.name}… I was short with ${o.name} ${w}. I should apologise.`}
  const v=op(n,o),w=opWord(v),g=D.get(o),s=specs[o.id];
  let r=w==='adores'?`${o.name}? I adore ${o.name}. Best person in Oakhollow.`:w==='close friends'?`${o.name} is one of my closest friends.`:
    w==='friendly'?`${o.name} is a good sort. Probably ${S.doing(o)} right now.`:w==='neutral'?`${o.name}? We get along well enough.`:`${o.name}? Can't stand ${o.name}, honestly.`;
  if(g&&!g.done&&!s.secret&&v>=1.5&&Math.random()<.35)r+=` Did you know ${o.name} dreams of ${s.short||s.text}?`;
  return r}
S.on('replies',(n,t)=>{
  I(n);if(/\bwhere\b/.test(t))return null;
  const other=S.P.find(o=>o!==n&&new RegExp('\\b'+o.name.toLowerCase().replace(/\W/g,'')+'\\b').test(t));
  const moodQ=/\b(mood|happy|sad|angry|upset|grumpy|cheerful)\b/.test(t),dreamQ=/\b(dreams?|wish(es)?|goals?|hop(e|es|ing))\b/.test(t);
  if(other&&moodQ)return `${other.name}? Seems ${word(other)} today, if you ask me.`;
  if(other&&dreamQ){const g=D.get(other),s=specs[other.id];if(g&&!s.secret)return g.done?`${other.name} did it! ${cap(g.text)}, done and dusted.`:`${other.name} wants to ${g.text}. About ${pct(g.progress)}% there, I'd guess.`;return `${other.name}? Keeps their dreams to themselves.`}
  if(dreamQ){const g=D.get(n),s=specs[n.id];if(!g)return 'Dreams? Oh, I just take each day as it comes.';
    if(g.done)return s.doneText||`My dream came true: ${g.text}!`;
    if(s.secret)return `Can you keep a secret? I'm trying to ${g.text}. I'm about ${pct(g.progress)}% done. Not a word!`;
    return `My dream? To ${g.text}. I'm about ${pct(g.progress)}% of the way there.`}
  if(moodQ){const w=word(n),why=n.soc.log[0];
    return w==='cheerful'?'Honestly? I feel wonderful today!':w==='content'?'Pretty content, thanks for asking.':w==='so-so'?'So-so. Could be better, could be worse.':
      `I'm in a foul mood${why&&why.amt<0?`, if you must know. ${cap(why.why)}.`:'. Don’t ask.'}`}
  if(other)return aboutReply(n,other);
  return null});

/* ================= panels ================= */
const dot=c=>`<span style="display:inline-block;width:9px;height:9px;border-radius:50%;background:${c};margin-right:4px"></span>`;
S.on('inspector',n=>{I(n);const L=n.soc.log[0];
  let h=`<h3>Mood</h3><div class="bars">${S.bar('Mood',(n.mood+100)/2,moodCol(n.mood),Math.round(n.mood))}</div>
    <div class="muted">Feeling ${word(n)}${L?` · last: ${esc(L.why)} (${L.amt>0?'+':''}${L.amt})`:''}</div>`;
  const g=D.get(n);
  if(g)h+=`<h3>Dream</h3><div class="muted">${esc(cap(g.text))}</div><div class="bars">${S.bar('Progress',g.progress*100,n.shirt,g.done?'done':pct(g.progress)+'%')}</div>`;
  const rows=S.P.filter(o=>o!==n).sort((a,b)=>op(n,b)-op(n,a));
  h+=`<h3>Feelings about others</h3><ul class="mem">${rows.map(o=>`<li>${dot(o.shirt)}<b>${esc(o.name)}</b>: ${opWord(op(n,o))} (${op(n,o).toFixed(1)})</li>`).join('')}</ul>`;
  return h});
S.on('cards',()=>{
  let best=null,worst=null;
  for(let i=0;i<S.P.length;i++)for(let j=i+1;j<S.P.length;j++){const a=S.P[i],b=S.P[j],v=(op(a,b)+op(b,a))/2;
    if(!best||v>best.v)best={a,b,v};if(!worst||v<worst.v)worst={a,b,v}}
  if(!best)return null;
  const pairTxt=p=>`<b>${esc(p.a.name)}</b> &amp; <b>${esc(p.b.name)}</b> (${opWord(p.v)})`;
  return{id:'friendships',title:'Friendships',html:`<div class="muted">Closest: ${pairTxt(best)}</div>
    <div class="muted">${worst.v<1?'Worst rivalry':'Coolest pair'}: ${pairTxt(worst)}</div>
    <div style="display:flex;flex-wrap:wrap;gap:2px 12px;font-size:13px;margin-top:6px">${S.P.map(n=>`<span>${dot(n.shirt)}${esc(n.name)} <span class="muted" style="font-size:13px">${word(n)}</span></span>`).join('')}</div>`}});
S.on('cards',()=>{
  const rows=S.P.map(n=>[n,D.get(n)]).filter(([,g])=>g);if(!rows.length)return null;
  return{id:'dreams',title:'Dreams',html:`<div class="bars">${rows.map(([n,g])=>S.bar(`<span title="${esc(g.text)}">${esc(n.name)}</span>`,g.progress*100,n.shirt,g.done?'done':pct(g.progress)+'%')).join('')}</div>
    <div class="muted" style="font-size:12px">${rows.map(([n,g])=>`${esc(n.name)}: ${esc(specs[n.id].secret?'a secret project':specs[n.id].short||g.text)}`).join(' · ')}</div>`}});

/* ================= drawing ================= */
S.on('drawWorld',ctx=>{const T=S.TILE;
  if(soc.cafe){for(const [cx,cy] of [[13.7,11.75],[17.3,11.75]]){const x=cx*T,y=cy*T;
    ctx.fillStyle='rgba(0,0,0,.2)';ctx.beginPath();ctx.ellipse(x+2,y+8,11,4,0,0,7);ctx.fill();
    ctx.fillStyle='#8a5a33';for(const dx of [-11,11]){ctx.beginPath();ctx.arc(x+dx,y+4,3.5,0,7);ctx.fill()}
    ctx.fillStyle='#6e4426';ctx.fillRect(x-1.5,y,3,8);
    ctx.fillStyle='#fff7e3';ctx.beginPath();ctx.ellipse(x,y,8,4.5,0,0,7);ctx.fill();
    ctx.fillStyle='#e07a5f';ctx.beginPath();ctx.ellipse(x,y,8,4.5,0,0,Math.PI);ctx.fill();
    ctx.fillStyle='#c8553d';ctx.fillRect(x-1,y-4,3,3)}}
  if(soc.library){const L=S.LOC.school;if(L){const x=(L.x+L.w/2)*T+10,y=(L.y+L.h)*T-16;
    ctx.fillStyle='#5a3a22';ctx.fillRect(x-14,y-8,28,14);
    ctx.fillStyle='#fff7e3';ctx.beginPath();ctx.moveTo(x,y-4);ctx.lineTo(x-10,y-6);ctx.lineTo(x-10,y+3);ctx.lineTo(x,y+4);ctx.lineTo(x+10,y+3);ctx.lineTo(x+10,y-6);ctx.closePath();ctx.fill();
    ctx.strokeStyle='#3f6e9e';ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(x,y-4);ctx.lineTo(x,y+4);ctx.stroke();ctx.lineWidth=1}}});
})();
