/* net.js: Brightwater's simulated internet.
   - Chirp, a social network: every citizen aged 13+ has a profile (handle, followers, interests).
     Posts come from a city-wide budget (about 20-60 an hour at 6,000 people), drawn from life:
     meals out, matches at the stadium, jobs gained and lost, new buildings, weather, log events.
     Likes and reposts spread through the follower graph with a cascade model, so a few posts go viral.
   - Trends (hashtag scores with decay), city mood per subject, search trends.
   - Brightwater Daily: morning headlines from city stats, plus breaking news on big events.
   - Messaging between friends who are apart, screen time, online shopping with delivery vans.
   Public API (C.net): post, posts, trending, hype, interest, plus extras listed at the bottom.
   Uses no citizenTick: per-citizen work happens in small batches inside the tick hook. */
(()=>{
'use strict';
const C=typeof City!=='undefined'?City:null;if(!C)return;
const P=C.P,MAX=C.MAX||40000,B=C.B;
const INF=1<<12;                                   // flags bit 12: influencer

/* ---------- private helpers (own RNG so we don't disturb other modules' sequences much) ---------- */
let rs=0x5eed1e55;
const rnd=()=>{rs=rs+0x6D2B79F5|0;let t=Math.imul(rs^rs>>>15,1|rs);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296};
const pk=a=>a[Math.floor(rnd()*a.length)];
const clamp=(v,a,b)=>v<a?a:v>b?b:v;
const esc=s=>C.esc?C.esc(s):String(s);
const hash=i=>(Math.imul(i+1,2654435761)>>>0);
const strip=html=>String(html||'').replace(/<[^>]*>/g,'').replace(/&amp;/g,'&').replace(/&#39;/g,"'").replace(/&quot;/g,'"').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/\s+/g,' ').trim();
const short=(s,n)=>s.length>n?s.slice(0,n-1).replace(/\s\S*$/,'')+'…':s;
const noEmoji=s=>String(s).replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}\u{200D}]/gu,'').replace(/\s+/g,' ').trim();
const ago=t=>{const m=Math.max(0,Math.floor(C.time-t));return m<1?'now':m<60?m+'m':m<1440?Math.floor(m/60)+'h':Math.floor(m/1440)+'d'};
const fmtN=n=>n>=1e4?(n/1e3).toFixed(0)+'k':n>=1e3?(n/1e3).toFixed(1)+'k':String(Math.round(n));
const mod=k=>{try{return C.mod?C.mod(k):1}catch(e){return 1}};
const A=C.A||{};

/* ---------- topics, interests and hashtags ---------- */
const TOPICS=['food','sports','tech','music','city','jobs','fashion','gaming','science','pets','weather','politics','memes','life'];
const TI={};TOPICS.forEach((t,k)=>TI[t]=k);const NT=TOPICS.length;
const TLABEL={music:'music & film',politics:'local council',life:'life'};
const TAGS={food:['#BrightwaterEats','#FoodieBW','#BrunchClub'],sports:['#GoHerons','#BWSports','#Matchday'],tech:['#BrightwaterTech','#Gadgets'],
  music:['#BWMusic','#NowPlaying','#LiveMusic'],city:['#Brightwater','#OurCity','#BWTraffic'],jobs:['#BWJobs','#Hiring','#WorkLife'],fashion:['#BWStyle','#OOTD'],
  gaming:['#BWGamers','#GameNight'],science:['#BWScience','#Research'],pets:['#PetsOfBrightwater','#DogsOfBrightwater'],weather:['#BWWeather'],
  politics:['#BWCouncil','#LocalPolitics'],memes:['#OnlyInBrightwater','#BWMemes'],life:['#BrightwaterLife','#Grateful']};
const KTAGS={school:['#SchoolLife','#StudentLife'],latenight:['#NightOwls'],match:['#Matchday','#GoHerons'],review:['#BrightwaterEats','#FoodieBW'],
  cinema:['#MovieNight'],gym:['#FitBW'],park:['#ParkLife'],delivery:['#ShopOnline'],married:['#JustMarried'],baby:['#NewArrival'],loss:['#RIP'],biz:['#ShopLocal'],jobless:['#Hiring','#BWJobs']};
const TOPIC_MOOD={food:'Eating out',sports:'The Herons',city:'City life',jobs:'Work',weather:'The weather',tech:'Gadgets and apps',music:'Music and films',gaming:'Games',fashion:'Fashion'};
const tagTopic={};for(const t of TOPICS)for(const g of TAGS[t])tagTopic[g.toLowerCase()]=t;
const normTag=s=>{s=String(s||'').replace(/^#/,'').replace(/[^A-Za-z0-9 ]/g,' ').trim();if(!s)return null;
  const w=s.split(/\s+/);return '#'+(w.length>1?w.map(x=>x.charAt(0).toUpperCase()+x.slice(1)).join(''):s).slice(0,28)};

/* ---------- per-citizen compact state (typed arrays; rich bits live in C.info[i].net) ---------- */
const intr=new Uint8Array(MAX*NT);     // interest 0..255 per topic
const fol=new Float32Array(MAX);       // followers
const bonus=new Float32Array(MAX);     // followers earned by viral posts (slowly decays)
const nposts=new Uint16Array(MAX);
const ndm=new Uint32Array(MAX);
const screen=new Uint8Array(MAX);      // screen-time propensity 0..255
const lastWork=new Int32Array(MAX).fill(-2);
const bedShift=new Float32Array(MAX);  // how much later heavy users go to bed (hours)
const topicAvg=new Float32Array(NT).fill(.4);
const scr=i=>screen[i]/255;
const isInf=i=>(P.flags[i]&INF)!==0;
function setup(i){
  const a=P.age[i],ex=P.extra[i];
  screen[i]=clamp(.22+ex*.3+(a>=13&&a<20?.38:a<30?.2:a<45?.08:a>=65?-.12:0)+(rnd()-.5)*.25,0,1)*255|0;
  const o=i*NT,teen=a<20,old=a>=55,w=B[P.work[i]],wt=w?w.type:'';
  for(let t=0;t<NT;t++){let v=20+rnd()*85;const n=TOPICS[t];
    if(teen&&(n==='gaming'||n==='memes'||n==='music'||n==='fashion'))v+=60;
    if(old&&(n==='politics'||n==='city'||n==='pets'||n==='weather'))v+=50;
    if(old&&(n==='gaming'||n==='memes'))v-=40;
    if(n==='science'&&(wt==='lab'||wt==='hospital'))v+=90;
    if(n==='tech'&&(wt==='office'||wt==='lab'))v+=50;
    if(n==='jobs'&&a>=18&&a<65&&P.work[i]<0)v+=90;
    if(n==='food'&&(wt==='restaurant'||wt==='cafe'))v+=70;
    if((n==='sports'||n==='music')&&ex>.6)v+=30;
    intr[o+t]=clamp(v,0,255)|0}
  for(let k=0,np=2+(rnd()<.5);k<np;k++)intr[o+Math.floor(rnd()*NT)]=170+rnd()*85|0;   // a couple of passions
  fol[i]=0;bonus[i]=0;nposts[i]=0;ndm[i]=0;lastWork[i]=P.work[i];bedShift[i]=0;
}
/* Followers come from friends, coworkers, the person's reach and earned bonus (virality). */
function calcFollowers(i){
  if(P.age[i]<13){fol[i]=0;return}
  let f=0;for(let k=0;k<6;k++){const x=P.friends[i*6+k];if(x>=0&&P.alive[x])f+=1.5}
  const w=B[P.work[i]];if(w)f+=Math.min(40,w.workers)*.35;
  f+=hash(i)%28;f*=.6+P.extra[i]*.8;fol[i]=f+bonus[i]}
const following=i=>P.age[i]<13?0:Math.round(C.friendsOf(i).length*1.5+(hash(i*7)%60)+12+influencers.length*.4);
/* C.info[i].net = {handle, dms:[...]} is saved by the engine as JSON. The profile's recent posts are the same objects as in
   the feed, so they live in a non-enumerable 'posts' property (skipped by JSON); our 'save' hook stores them once, by id. */
function hidePosts(n,arr){try{delete n.posts}catch(e){}Object.defineProperty(n,'posts',{value:arr,writable:true,configurable:true,enumerable:false});return n}
function net(i){const inf=(C.info[i]||(C.info[i]={}));let n=inf.net;
  if(!n||typeof n!=='object')n=inf.net={dms:[]};
  if(!Array.isArray(n.dms))n.dms=[];
  const d=Object.getOwnPropertyDescriptor(n,'posts');if(!d||d.enumerable||!Array.isArray(d.value))hidePosts(n,d&&Array.isArray(d.value)?d.value:[]);
  return n}
/* Handles like @adaberg92, made once and cached on the profile. */
function handle(i){const n=net(i);if(n.handle)return n.handle;
  const f=C.first(i).toLowerCase().replace(/[^a-z]/g,''),l=C.name(i).split(' ').pop().toLowerCase().replace(/[^a-z]/g,''),h=hash(i^P.fn[i]<<8);
  const d=String(h%100).padStart(2,'0'),s=h%5;
  return n.handle='@'+(s===0?f+l.slice(0,4)+d:s===1?f+'_'+l:s===2?f.charAt(0)+l+d:s===3?l+f.slice(0,2):f+l+(h%9+1))}

/* ---------- vocabulary and templates (leading +, - or ~ marks sentiment) ---------- */
const V={
  dish:['ramen','margherita pizza','lamb shawarma','pad thai','mushroom risotto','fish tacos','bibimbap','veggie burger','butter chicken','cinnamon buns','avocado toast','pho','falafel wrap','carbonara','dumplings','fried chicken','poke bowl','lentil soup','cheesecake','croissants','flat white','iced latte','banana bread','eggs benedict','sushi platter','paella','mac and cheese','tiramisu','jollof rice','fish and chips'],
  praise:['Ten out of ten.','Absolutely worth it.','Will be back tomorrow, no shame.','The chef deserves a raise.','Best in the city, fight me.','Huge portions.','Still thinking about it.','Hidden gem, go before it gets busy.','Lovely staff too.','Exactly what I needed today.'],
  meh:['It was fine.','Solid, nothing special.','Decent for a weekday.','Good but not great.','Fine if you are nearby.'],
  gripe:['Waited 40 minutes.','Way too salty.','Prices went up again.','Lukewarm and sad.','So loud I could not hear myself think.','Tiny portion for the price.','They forgot half my order.','Not what it used to be.'],
  rival:['Rivertown Rovers','Millbrook FC','Port Ashby','the Eastvale Eagles','Kingsport United','Granite City'],
  player:['Okafor','Silva','Berg','Tanaka','Mensah','Rossi','Novak','Haddad'],
  gadget:['the new Pulse 7 phone','a smart kettle','noise-cancelling headphones','a folding e-bike','the Orbit smartwatch','a robot vacuum','a VR headset','a mechanical keyboard'],
  app:['RideNow','QuickBite','StudyBuddy','BrightPay','the bus app','my banking app'],
  band:['The Copper Kites','Neon Harbor','Lena and the Lanterns','Static Orchard','Velvet Tram','DJ Mapleleaf','The River Rats','Sunday Static'],
  song:['Midnight on Market Street','Paper Moons','Bridge Lights','Slow Rain','Northbound','Glass Houses'],
  film:['Harbor of Ghosts','Speed Limit','The Last Tram','Moonlit Orchard','Robot Mayor','Silent Station'],
  garment:['vintage denim jacket','yellow raincoat','pair of chunky trainers','linen shirt','wool coat','bucket hat','green cardigan'],
  game:['Tram Tycoon','Starfall Arena','Pocket Farm','Dungeon Diner','Kart Kingdom','Block Builder'],
  sci:['battery chemistry','urban beekeeping','fusion power','soil microbes','tiny robots','river ecology','sleep science','solar paint'],
  pet:['dog','cat','rabbit','parrot','tortoise','puppy'],
  petname:['Biscuit','Pepper','Mochi','Captain','Noodle','Luna','Waffles','Ziggy','Pickles','Juniper'],
  issue:['bike lanes on {street}','a new bus route','fixing the potholes','longer library hours','the city budget','more parks in {district}','the parking tax','late night trams','the river cleanup'],
  meme:['the {street} roundabout','the pigeons','the one bus that never comes','arguing about the best {dish}'],
  item:['a new lamp','running shoes','a board game','groceries','a phone case','a plant','headphones','a coffee grinder'],
};
const T={
  food:['+Just had the {dish} at {place}. {praise}','~Cooking {dish} tonight. Wish me luck.','+Weekend plan: {dish} and absolutely nothing else.','-Why is {dish} so expensive in {district} now?','~Best {dish} in Brightwater? Go.','+Homemade {dish} came out perfect for once.','~Food truck on {street} selling {dish}. Is it good?','+Brunch with {friend}. The {dish} never disappoints.'],
  review_hi:['+{rating}/5 for the {dish} at {place}. {praise}','+Lunch at {place}: the {dish} was {good}. {praise}','+Shoutout to {place}. {praise}','+Treated myself to {dish} at {place}. {praise}'],
  review_mid:['~{rating}/5 at {place}. {meh}','~{place} was packed tonight. The {dish} was okay. {meh}','~Tried the {dish} at {place}. {meh}'],
  review_lo:['-{rating}/5 at {place}. {gripe}','-Not impressed with {place} today. {gripe}','-Ordered the {dish} at {place}. {gripe} Never again.'],
  sports:['~Who else is watching {team} tonight?','+{team} are on a roll. Nobody can stop us.','-The referee last night owes this city an apology.','~Hot take: {player} is the best player {team} ever had.','+5k along the river before work. Legs are jelly. #RunBrightwater','~Pickup football in the park on {day}. Who is in?'],
  match_pre:['~Big game tonight: {team} vs {rival}. Who is going? #Matchday','+Got my tickets for {team} vs {rival}! #GoHerons','~Predictions for {team} vs {rival}? I say 2-1.'],
  match_win:['+{team} {us}-{them} {rival}! What a night at the stadium. #GoHerons','+Still shaking. {us}-{them}! {player} was everywhere tonight.','+That atmosphere at the stadium tonight. {team} win {us}-{them}!'],
  match_lose:['-Lost {us}-{them} to {rival}. Long walk home. #GoHerons','-{us}-{them}. I need a minute. Or a week.','-How do we lose {us}-{them} to {rival}? Unreal.'],
  match_draw:['~{us}-{them} against {rival}. Fair result, honestly.','~A draw. {player} nearly won it at the end though.'],
  gym:['+New personal best at {place} today. #BWSports','~Leg day. Send help.','+Back at the gym after a month off. Small steps.','-Someone at {place} left their weights everywhere again.'],
  tech:['+Finally got {gadget}. Life changing, honestly.','-Phone battery at 4% and it is not even noon.','~Is it just me or is Chirp slow today?','-{app} crashed again right at checkout.','+Coded until 2am and it finally works. #DevLife','~Thinking about getting {gadget}. Opinions?','~Anyone else get a weird update on {app} today?'],
  music:['+{band} live tonight was unreal. #LiveMusic','~Cannot stop listening to "{song}" by {band}. #NowPlaying','+Just saw {film} at {place}. Go see it.','-{film} was two hours I will never get back.','~Anyone want to start a band? I have a tambourine and ambition.','+Busker on {street} playing "{song}". Made my day.','~Is {band} coming back to Brightwater this year?'],
  cinema:['+Just saw {film} at {place}. Go see it.','-{film} was two hours I will never get back.','~{film} tonight with {friend}. No spoilers please.','+The ending of {film}. I have questions.'],
  city:['-Traffic on {street} is a parking lot right now. #BWTraffic','+Sunset over the river tonight. This city.','~Why are there always roadworks on {street}?','+The park in {district} is lovely this time of year.','-The bus just did not show up. Again.','~{district} people, what was that noise?','+A neighbour fixed my bike for free. Brightwater, you are alright.','-Rent in {district} is getting ridiculous.','+Morning walk down {street}. Everyone said hi.'],
  park:['+Long walk in {place} with {friend}.','+Picnic in {place}. Ducks were aggressive but worth it.','~Someone is flying a huge kite in {place}. Respect.'],
  jobs:['-{day} again. Coffee, please.','+Shoutout to my team at {work}. Best colleagues ever.','~Anyone know if {company} is hiring?','-Meetings that could have been emails: a memoir.','+Got a raise! Celebrating at {place} tonight.','~Looking for work in {district}. Open to anything. #Hiring','~Lunch break at {work}. Ten minutes of peace.'],
  hired:['+First day at {work} tomorrow. Nervous but excited! #BWJobs','+Signed the contract with {company} today. New chapter!','+Employed again! Thank you to everyone who shared my posts.'],
  fired:['-Lost my job at {work} today. If anyone is hiring, I am a hard worker. #BWJobs','-Well, {company} let me go. Time for a fresh start, I guess.','-Job hunting again. Any leads in {district}? #Hiring'],
  jobless:['-Job hunting again. Any leads in {district}? #Hiring','~Day 4 of applying for jobs. Coffee is my coworker now.','~Anyone know if {company} is hiring?','+Got a callback for an interview! Fingers crossed. #BWJobs','-Sent out ten applications today. Zero replies so far.'],
  fashion:['+Thrifted a {garment} for five dollars. Unbeatable.','~Is the {garment} back in style or is it just me?','+Outfit of the day: {garment} and confidence. #OOTD','-Spilled coffee on my new {garment}. Of course.','~Where do people in Brightwater even buy shoes?'],
  shopfind:['+Found the perfect {garment} at {place}.','~{place} has a sale on. You are welcome.','-Queue at {place} was out the door.'],
  gaming:['+Finally beat the last boss in {game}. #BWGamers','-Lost five ranked matches in a row in {game}. Taking a break.','~Who is up for {game} tonight? #GameNight','+The {game} update is actually good??','~Unpopular opinion: {game} was better before the update.'],
  science:['+Fascinating talk about {sci} today. #BWScience','~Did you know octopuses have three hearts? Now you do.','~Reading about {sci} instead of sleeping. Normal behaviour.','+Kids at the library asked me about {sci} and I talked for an hour.'],
  lab:['+Our team at {work} got results that might actually work.','+Big day at {place}. Cannot say more yet. #Research','~Experiment number 47. Still waiting. #Research','+Results on {sci} look promising. Cautiously excited.'],
  pets:['+{petname} the {pet} learned a new trick today.','-{petname} ate my headphones.','~Lost {pet} near {street}. Answers to {petname}. Please share!','+Long walk with {petname}. Best part of the day.','~Is it normal for a {pet} to stare at the wall for an hour?'],
  rain:['-Rain again. My umbrella has given up. #RainyDay','~Perfect weather for staying in. #RainyDay','-Soaked on the way to work. Brightwater, why.'],
  hot:['-{temp} degrees. I am melting. #Heatwave','+{temp} degrees and everyone is at the river. #Heatwave','~Who has the best ice cream in town? Asking for {temp} reasons.'],
  sunny:['+{temp} degrees and sunny. Everyone get outside! #SunnyBrightwater','+Blue skies over Brightwater today.','~Sunny {day}. Park or nap?'],
  cold:['-{temp} degrees this morning. Where are my gloves?','~Hot chocolate weather. #BWWeather'],
  cloudy:['~Grey skies again. Classic Brightwater.','~Forecast says cloudy all day. Planning accordingly. #BWWeather'],
  politics:['~The council meets tonight about {issue}. Who is going? #BWCouncil','-Not convinced about the plan for {issue}.','+Finally some progress on {issue}. #BWCouncil','~Hot take: {issue} should be the council\'s priority.','-Wrote to the council about {issue}. No reply yet.'],
  memes:['~Brightwater drivers when it rains: absolute chaos.','~Me: I will sleep early tonight. Also me at 1am: scrolling Chirp.','~The pigeons on {street} have formed a government.','~Every {day} I promise myself I will go to the gym. Every {day}.','~If you can survive {meme} you can survive anything.','~Brightwater weather has two settings and both are wrong.','~Petition to make {dish} the official food of Brightwater.','~The squirrels in {district} are organised now. Be warned.'],
  life:['~Big day today. Feeling all the feelings. #BrightwaterLife','+Grateful for good friends. Thanks {friend}.','~Sunday reset: laundry, plants, existential thoughts.','+Called my mum today. Do it, people.'],
  married:['+Married the love of my life today. Thank you, Brightwater! #BrightwaterLife','+We did it! Best day ever. #JustMarried'],
  baby:['+Welcome to the world, little one. Tired but so happy. #BrightwaterLife','+Our family just got bigger. Sleep is a distant memory.'],
  loss:['-Rest in peace, {name}. The city feels quieter without you.','-Lost someone special today. Hug your people.'],
  biz:['+Opened the doors today. Come say hi! #ShopLocal','+It is real now. Thank you for believing in us. #ShopLocal'],
  react:['~Did everyone see this? {excerpt}','+Good news for once: {excerpt}','~Just read: {excerpt} Thoughts?','-Not thrilled about this: {excerpt}','~This again? {excerpt}'],
  opened:['+The new {btype} on {street} is finally open! #NewInBrightwater','~Another {btype} in {district}? Okay then. #NewInBrightwater','+Went to the new {btype} on {street} today. Love it.','-The new {btype} on {street} took forever to build. Was it worth it?'],
  trend:['~Can someone explain why {trend} is everywhere today?','+Okay, I finally get the {trend} hype.','-Not another {trend} post. Please.','~My whole feed is {trend} right now.','+Count me in on {trend}.','~{friend} will not stop talking about {trend}.'],
  hype:['+Just tried {trend}. Honestly impressive.','~Everyone at {work} is talking about {trend}.','-Is {trend} really worth the money?','+{trend} is going to change this city. Calling it now.'],
  delivery:['+Package arrived in under an hour. Love living here.','-Delivery van parked on the pavement on {street} again.','~Ordered {item} online. The waiting begins.','+Doorstep delivery and I did not even put shoes on.'],
  latenight:['~Who is still up? #NightOwls','~Midnight snack run, anyone?','-Cannot sleep. Scrolling until I can.'],
  school:['-Three tests this week. Send snacks.','~Group project and I am the group.','+Got an A on the {sci} project!'],
};
const DMS=['you up?','running 10 min late, sorry!','dinner on {day}?','did you see the {trend} stuff lol','call me when you can','we should catch up soon','can you feed {petname} tomorrow?','ok that meeting was wild','are you going to the {team} game?','lol','bring snacks','home safe. thanks for today'];

/* ---------- daily match at the stadium (keeps sports posts consistent) ---------- */
let match={rival:'Millbrook FC',us:1,them:1};
const TEAM='the Herons';
function newMatch(){match={rival:pk(V.rival),us:Math.floor(rnd()*4),them:Math.floor(rnd()*3)}}

/* ---------- filling templates ---------- */
const STREET_FALLBACK=['Oak Street','Market Street','River Avenue','King Street','Mill Street','Harbor Avenue'];
function randomB(types){for(const t of types){const ids=C.byType[t];if(ids&&ids.length){const b=B[pk(ids)];if(b)return b}}return null}
function companyName(b){try{if(C.econ&&C.econ.companyOf&&b){const co=C.econ.companyOf(b.id);if(co&&co.name)return co.name}}catch(e){}return b?(b.name||'the '+C.TYPES[b.type].name.toLowerCase()):'the council'}
const BTN={apartment:'apartment block',tower:'residential tower',cafe:'café',cityhall:'city hall',power:'power plant',lab:'research lab'};
const btypeName=t=>BTN[t]||(C.TYPES[t]?C.TYPES[t].name.toLowerCase():t);
const placeName=b=>b.name||`the ${C.TYPES[b.type].name.toLowerCase()} on ${C.streetName(b)}`;
function friendName(i){const f=C.friendsOf(i);return f.length?C.first(pk(f)):pk(C.FIRST)}
function fill(tpl,i,x){
  return tpl.replace(/\{(\w+)\}/g,(m,k)=>{
    if(x&&x[k]!=null)return x[k];
    switch(k){
      case 'place':{const b=B[x&&x.b]||randomB(['restaurant','cafe']);return b?placeName(b):'that place downtown'}
      case 'street':{const b=B[x&&x.b]||(P.home[i]>=0&&B[P.home[i]]);return b?C.streetName(b):pk(STREET_FALLBACK)}
      case 'district':{const b=B[P.home[i]];return b?b.district:'midtown'}
      case 'friend':return friendName(i);
      case 'team':return TEAM;case 'rival':return match.rival;case 'us':return match.us;case 'them':return match.them;
      case 'temp':return C.temp;case 'weather':return C.weather;case 'day':return C.DAYS[C.day()%7];
      case 'work':{const b=B[P.work[i]];return b?(b.name||'the '+C.TYPES[b.type].name.toLowerCase()):'work'}
      case 'company':{const b=B[P.work[i]]||randomB(['office','factory','shop']);return companyName(b)}
      case 'good':return pk(['perfect','incredible','so good','spot on','unreal']);
      case 'rating':return x&&x.rating||3;
      case 'trend':{const tr=trending();return tr.length?pk(tr.slice(0,4)).tag:'#Brightwater'}
      case 'name':return x&&x.name||'old friend';
      case 'gadget':{try{if(C.ideas&&C.ideas.list){const ok=C.ideas.list.filter(d=>d&&d.name&&(d.adoption||0)>.05);if(ok.length&&rnd()<.5)return pk(ok).name}}catch(e){}return pk(V.gadget)}
      default:{const arr=V[k];return arr?fill(pk(arr),i,x):m}}})}
/* Turn a template list into {text, sent}. */
function compose(list,i,x){const tpl=pk(list);const c=tpl.charAt(0);const sent=c==='+'?1:c==='-'?-1:0;
  return{text:fill(tpl.slice(1),i,x),sent:sent*(.5+rnd()*.5)}}

/* ---------- state ---------- */
const posts=[],viral=[],headlines=[],pending=[],searches=new Map(),trends=new Map(),moods=new Map(),ratings=new Map();
const influencers=[];const vans=[],orderQ=[],dmSamples=[];
let dmsYesterday=0,pid=0,started=false,popN=0,adultsN=0,onlineNow=0,postsToday=0,postsYesterday=0,postsHour=0,dmsToday=0,deliveriesToday=0,deliveriesYesterday=0,ordersToday=0;
let acc=0,cascT=0,onlineT=0,batchPos=0,aiBusy=false,lastBreaking=-1e9,hires=new Map(),layoffs=new Map();
const hourPosts=[];                       // posts per hour, last 48 hours
const MAXPOSTS=400;

/* activity curve: share of the hourly post budget by hour of day */
const CURVE=[.35,.2,.1,.06,.05,.1,.35,.8,1,.9,.85,.95,1.25,1,.9,.95,1.05,1.2,1.4,1.55,1.6,1.5,1.2,.7];
const onlineShare=h=>.04+.3*CURVE[Math.floor(h)%24]/1.6;

/* ---------- trends and moods ---------- */
function bump(tag,amt,topic){const k=normTag(tag);if(!k)return 0;const key=k.toLowerCase();
  let e=trends.get(key);if(!e){if(trends.size>=180)pruneTrends();e={tag:k,score:0,hist:[],posts:0,topic:topic||tagTopic[key]||'memes'};trends.set(key,e)}
  e.score+=amt;if(topic&&!tagTopic[key])tagTopic[key]=topic;return e.score}
function pruneTrends(){const arr=[...trends.values()].sort((a,b)=>a.score-b.score);for(let k=0;k<30&&k<arr.length;k++)trends.delete(arr[k].tag.toLowerCase())}
function trending(n=10){const out=[];for(const e of trends.values())if(e.score>.4)out.push(e);out.sort((a,b)=>b.score-a.score);
  return out.slice(0,n).map(e=>({tag:e.tag,score:Math.round(e.score*10)/10,topic:e.topic,hist:e.hist,posts:e.posts}))}
function feel(subj,label,s,w=.08){if(!subj)return;let m=moods.get(subj);
  if(!m){if(moods.size>=40){let old=null;for(const [k,v] of moods)if(!old||v.last<old[1].last)old=[k,v];if(old)moods.delete(old[0])}
    m={label,v:0,n:0,last:C.time};moods.set(subj,m)}
  m.v+=(clamp(s,-1,1)-m.v)*w;m.n++;m.last=C.time}

/* ---------- posting ---------- */
/* C.net.post(i, text, {topic, kind, tags, b, subj, subjLabel, sent}) -> post. Bypasses the rate budget. */
function post(i,text,o={}){
  if(!C.alive(i)||P.age[i]<13||!text)return null;
  text=noEmoji(text);text=text.charAt(0).toUpperCase()+text.slice(1);
  const tags=[...new Set([...(o.tags||[]).map(normTag).filter(Boolean),...(text.match(/#[A-Za-z]\w*/g)||[])])].slice(0,4);
  const topic=TI[o.topic]!=null?o.topic:(tags.length&&tagTopic[tags[0].toLowerCase()])||'life';
  if(!/#[A-Za-z]/.test(text)&&rnd()<.7){const g=pk(TAGS[topic]);tags.push(g);text+=' '+g}
  for(const g of tags)if(!text.includes(g))text+=' '+g;
  const banger=rnd()<.035;
  const q=.12+Math.pow(rnd(),2.2)*1.05+(banger?.55+rnd()*.5:0)+(isInf(i)?.1:0);
  const p={id:++pid,i,name:C.name(i),handle:handle(i),t:C.time,text,topic,tags,kind:o.kind||'post',b:o.b??-1,
    subj:o.subj||null,sent:o.sent||0,q,likes:0,reposts:0,lf:0,rf:0,seen:0,exposed:Math.max(3,fol[i]*(.5+rnd()*.3)),by:[],viral:false,ai:false};
  posts.unshift(p);if(posts.length>MAXPOSTS)posts.pop();
  const n=net(i);n.posts.unshift(p);if(n.posts.length>5)n.posts.pop();
  if(nposts[i]<65535)nposts[i]++;postsToday++;postsHour++;
  for(const g of tags){bump(g,1,topic);const e=trends.get(g.toLowerCase());if(e)e.posts++}
  if(p.subj)feel(p.subj,o.subjLabel||p.subj,p.sent);
  if(o.rating&&p.b>=0){const r=ratings.get(p.b)||{sum:0,n:0};r.sum+=o.rating;r.n++;ratings.set(p.b,r)}
  return p}
/* Make a post from a spec {i, kind, b, x}; templates first, then maybe let the AI rewrite it. */
function author(spec){
  const i=spec.i;if(!C.alive(i)||P.age[i]<13)return null;
  const x=Object.assign({b:spec.b},spec.x||{});let list,topic=spec.topic||'life',subj=spec.subj||null,subjLabel=spec.subjLabel,rating=0,tags=spec.tags||[];
  const b=B[spec.b];
  switch(spec.kind){
    case 'review':{const qb=((hash(spec.b*13)%100)/100-.5)*1.6;rating=clamp(Math.round(2.9+(P.happy[i]-55)/30+C.gauss()*.9+qb),1,5);x.rating=rating;
      list=rating>=4?T.review_hi:rating===3?T.review_mid:T.review_lo;topic='food';break}
    case 'match':list=C.hour()<19&&C.hour()>=6?T.match_pre:match.us>match.them?T.match_win:match.us<match.them?T.match_lose:T.match_draw;topic='sports';subj='stadium';subjLabel='The stadium';break;
    default:list=T[spec.kind]||T[topic]||T.life}
  if(b&&!subj){if(b.data&&b.data.netNew&&C.time-b.built<7*1440){subj=b.name?'b'+b.id:'new:'+b.type;subjLabel=b.name||('the new '+btypeName(b.type))}
    else{try{const co=C.econ&&C.econ.companyOf&&C.econ.companyOf(b.id);if(co&&co.name){subj='co:'+co.name;subjLabel=co.name}}catch(e){}}}
  if(topic==='politics'&&!subj){subj='council';subjLabel='City council'}
  if(!subj&&TOPIC_MOOD[topic]){subj='t:'+topic;subjLabel=TOPIC_MOOD[topic]}
  const c=compose(list,i,x);
  if(KTAGS[spec.kind]&&!/#[A-Za-z]/.test(c.text)&&rnd()<.75)tags=[...tags,pk(KTAGS[spec.kind])];
  if(rating){c.sent=(rating-3)/2}
  const p=post(i,c.text,{topic,kind:spec.kind||topic,tags,b:spec.b??-1,subj,subjLabel,sent:spec.sent??c.sent,rating});
  if(p)maybeAI(p,spec);
  return p}
/* The AI brain writes a fraction of posts: the template post appears now and is swapped when the model answers. */
function maybeAI(p,spec){
  try{if(aiBusy||!C.Brain||!C.Brain.ready()||rnd()>.3)return;aiBusy=true;
    const tags=p.tags.join(' ');const about=strip(p.text.replace(/#[A-Za-z]\w*/g,'')).slice(0,90);
    const msgs=[{role:'system',content:`You are ${C.name(p.i)}, ${Math.floor(P.age[p.i])}, ${C.jobTitle(p.i)} in the city of Brightwater. Write one short social media post, under 25 words, casual, no emoji, no hashtags.`},
      {role:'user',content:`Post about: ${about}`}];
    C.ask(msgs,null,{wait:false,maxSent:2,max:50,name:C.name(p.i)}).then(t=>{aiBusy=false;
      if(!t)return;t=noEmoji(t).replace(/#[A-Za-z]\w*/g,'').trim();if(t.length<6)return;p.text=short(t,200)+' '+tags;p.ai=true}).catch(()=>{aiBusy=false})}
  catch(e){aiBusy=false}}
/* Per-kind cooldown so a hiring spree doesn't flood the feed. */
const coolT={};const cool=(k,min)=>{if(C.time-(coolT[k]??-1e9)<min)return false;coolT[k]=C.time;return true};
/* Event-driven candidates wait in a small queue and use the same budget. */
function want(spec,prio=1){if(!started)return;spec.t=C.time;spec.prio=prio;
  if(pending.length>=30){let lo=0;for(let k=1;k<pending.length;k++)if(pending[k].prio<pending[lo].prio||pending[k].prio===pending[lo].prio&&pending[k].t<pending[lo].t)lo=k;
    if(pending[lo].prio>prio)return;pending.splice(lo,1)}
  pending.push(spec)}
function takePending(){
  for(let k=pending.length-1;k>=0;k--){const s=pending[k];if(C.time-s.t>150||!C.alive(s.i))pending.splice(k,1)}
  let best=-1;for(let k=0;k<pending.length;k++)if(best<0||pending[k].prio>pending[best].prio||pending[k].prio===pending[best].prio&&pending[k].t>pending[best].t)best=k;
  if(best<0)return null;
  // big news always goes first; everyday moments share the budget with ambient chatter
  if(pending[best].prio<3&&rnd()<.45)return null;
  return pending.splice(best,1)[0]}
/* Pick a topic for citizen i, weighted by interests. */
function topicFor(i){const o=i*NT;let tot=0;for(let t=0;t<NT;t++)tot+=intr[o+t]*intr[o+t];let r=rnd()*tot;
  for(let t=0;t<NT;t++){r-=intr[o+t]*intr[o+t];if(r<=0)return TOPICS[t]}return'life'}
/* Who is online enough to post right now? */
function onlineWeight(i){if(!P.alive[i]||P.age[i]<13)return 0;const a=P.act[i];if(a===A.sleep&&!P.moving[i])return 0;const s=scr(i);
  if(P.moving[i])return .04*s;if(a===A.online)return .9;if(a===A.home)return .45*s+.05;if(a===A.work||a===A.school)return .14*s;return .3*s}
function ambient(){
  let i=-1;
  if(influencers.length&&rnd()<.1){const c=pk(influencers);if(C.alive(c)&&onlineWeight(c)>0)i=c}
  for(let k=0;k<12&&i<0;k++){const c=Math.floor(rnd()*C.count);if(rnd()<onlineWeight(c))i=c}
  if(i<0)return null;
  const h=C.hour(),tr=trending(5);
  let kind=topicFor(i);
  if(tr.length&&rnd()<.15){const e=pk(tr);return author({i,kind:'trend',topic:e.topic,x:{trend:e.tag},tags:[e.tag]})}
  if((h>=23||h<4)&&rnd()<.4)kind='latenight';
  else if(kind==='weather')kind=C.weather==='rainy'?'rain':C.temp>=27?'hot':C.temp<=4?'cold':C.weather==='sunny'?'sunny':'cloudy';
  else if(P.age[i]<18&&rnd()<.25)kind='school';
  else if(kind==='jobs'&&P.work[i]<0&&P.age[i]>=18&&P.age[i]<65)kind='jobless';
  const topic={rain:'weather',hot:'weather',cold:'weather',sunny:'weather',cloudy:'weather',latenight:'memes',school:'life',jobless:'jobs'}[kind]||kind;
  return author({i,kind,topic})}
function makeOne(){const s=takePending();if(s)return author(s);return ambient()}

/* ---------- cascade: likes and reposts spread through followers over hours ---------- */
function reposter(p){
  const src=p.by.length&&rnd()<.5?p.by[p.by.length-1]:p.i;
  if(rnd()<.55){const f=C.friendsOf(src);if(f.length){const r=pk(f);if(P.age[r]>=13)return r}}
  if(influencers.length&&rnd()<.04){const r=pk(influencers);if(C.alive(r))return r}
  const t=TI[p.topic]??0;
  for(let k=0;k<6;k++){const r=Math.floor(rnd()*C.count);if(P.alive[r]&&P.age[r]>=13&&intr[r*NT+t]>110)return r}
  return -1}
function cascade(){
  const on=onlineShare(C.hour()),pop=Math.max(50,popN),vm=mod('virality');
  const viralR=Math.max(8,Math.round(18*pop/6000)),viralL=Math.max(40,Math.round(160*pop/6000));
  for(let k=0;k<posts.length;k++){const p=posts[k];if(C.time-p.t>2160)break;
    const pool=p.exposed-p.seen;if(pool<.3)continue;
    const ns=pool*on*.6;p.seen+=ns;
    const ap=p.q*(.6+.8*topicAvg[TI[p.topic]??0])*vm;
    const fat=Math.max(0,1-p.exposed/pop);
    const nl=ns*Math.min(.9,.12*ap+.03);p.lf+=nl;
    p.rf+=ns*.03*ap*ap*fat;
    let newR=Math.min(6,Math.floor(p.rf)-p.reposts);
    for(let r=0;r<newR;r++){const who=reposter(p);p.reposts++;if(who<0)continue;
      if(p.by.length<8&&!p.by.includes(who))p.by.push(who);
      p.exposed=Math.min(pop,p.exposed+fol[who]*.8*fat)}
    if(p.rf>p.reposts+1)p.rf=p.reposts+1;
    p.likes=Math.floor(p.lf);
    if(newR>0||nl>1)for(const g of p.tags)bump(g,newR*.35+nl*.015);
    if(p.subj&&newR>0){const m=moods.get(p.subj);if(m)m.v+=(p.sent-m.v)*Math.min(.1,.006*newR)}
    if(!p.viral&&(p.reposts>=viralR||p.likes>=viralL)&&p.exposed>=3*Math.max(30,fol[p.i]))goViral(p)}}
function goViral(p){
  p.viral=true;viral.unshift(p);if(viral.length>30)viral.pop();
  if(C.alive(p.i)){bonus[p.i]+=25+p.reposts*2+rnd()*40;calcFollowers(p.i)}
  for(const g of p.tags)bump(g,4);
  if(p.subj){const m=moods.get(p.subj);if(m)m.v+=(p.sent-m.v)*.15}
  const ex=short(strip(p.text),90);
  try{C.log(`${C.alive(p.i)?C.link(p.i):esc(p.name)} is going viral on Chirp: “${esc(ex)}”`,'net',p.i)}catch(e){}
  if(C.time-lastBreaking>240&&rnd()<.5){lastBreaking=C.time;
    addHeadline(pk([`Chirp post by ${p.handle} about ${TLABEL[p.topic]||p.topic} takes Brightwater by storm`,`"${short(ex.replace(/(\s#\w+)+$/,'').trim(),48)}": local ${({'looking for work':'jobseeker',retired:'retiree'})[C.jobTitle(p.i)]||C.jobTitle(p.i)} goes viral`,`${p.tags[0]||'One post'} has the whole city talking`]),'viral')}
  if(C.alive(p.i)&&!isInf(p.i)&&fol[p.i]>=infLine()&&influencers.length<maxInf())makeInfluencer(p.i)}
const infLine=()=>100;
const maxInf=()=>Math.max(3,Math.round(popN/250));
function makeInfluencer(i){if(isInf(i))return;P.flags[i]|=INF;influencers.push(i);
  try{C.log(`${C.link(i)} (${esc(handle(i))}) is Brightwater's newest Chirp influencer with ${fmtN(fol[i])} followers.`,'net',i)}catch(e){}}

/* ---------- news: Brightwater Daily ---------- */
function addHeadline(text,kind='news'){text=noEmoji(text).replace(/\s+/g,' ').trim();if(!text)return;
  if(headlines.slice(0,12).some(h=>h.text===text))return;
  const h={t:C.time,text:text.charAt(0).toUpperCase()+text.slice(1),kind,ai:false};headlines.unshift(h);if(headlines.length>40)headlines.pop();
  try{if(C.Brain&&C.Brain.ready()&&rnd()<.5)C.ask([{role:'system',content:'You write punchy local newspaper headlines for the Brightwater Daily. Reply with one headline under 12 words, no quotes.'},{role:'user',content:h.text}],null,{wait:false,maxSent:1,max:30})
    .then(t=>{if(!t)return;t=noEmoji(t).replace(/^["'“”]+|["'“”.]+$/g,'').trim();if(t.length>8&&t.length<120){h.orig=h.text;h.text=t;h.ai=true}}).catch(()=>{})}catch(e){}
  return h}
function topOf(map){let best=null,bn=0;for(const [k,v] of map)if(v>bn){bn=v;best=k}return best==null?null:[best,bn]}
function morningNews(){
  const H=C.history||[],now=H[H.length-1],then=H[Math.max(0,H.length-25)],out=[];
  if(now&&then&&H.length>12){
    const du=now.unemp-then.unemp,u=now.unemp.toFixed(1);
    const th=topOf(hires),tl=topOf(layoffs);
    if(du<=-.2)out.push(th&&th[1]>=2?`Unemployment falls to ${u}% as ${companyName(B[th[0]])} hires ${th[1]}`:`Unemployment falls to ${u}%`);
    else if(du>=.2)out.push(tl&&tl[1]>=2?`Jobless rate climbs to ${u}% after ${companyName(B[tl[0]])} cuts ${tl[1]} jobs`:`Unemployment rises to ${u}%`);
    else if(th&&th[1]>=3)out.push(`${companyName(B[th[0]])} takes on ${th[1]} new staff; jobless rate steady at ${u}%`);
    const dp=now.pop-then.pop;if(Math.abs(dp)>=Math.max(3,then.pop*.004))out.push(dp>0?`Brightwater grows to ${now.pop.toLocaleString()} residents`:`Population dips to ${now.pop.toLocaleString()}`);
    const dh=now.happy-then.happy;if(Math.abs(dh)>=1.5)out.push(dh>0?`City mood brightens: happiness index up to ${Math.round(now.happy)}`:`Residents feeling the strain as happiness slips to ${Math.round(now.happy)}`)}
  if(C.temp>=27)out.push(`Heatwave: ${C.temp}°C expected`);else if(C.temp<=3)out.push(`Cold snap: ${C.temp}°C, wrap up warm`);
  else if(C.weather==='rainy')out.push(pk([`Umbrellas out: rain all day, ${C.temp}°C`,`Wet ${C.DAYS[C.day()%7]} ahead for commuters`]));
  else if(C.weather==='sunny'&&C.weekend())out.push(`Sunny ${C.DAYS[C.day()%7]}: parks expected to be packed`);
  const tr=trending(3);if(tr.length)out.push(pk([`${tr[0].tag} tops Chirp as ${tr[0].posts||'dozens of'} posts flood in`,`Why is everyone talking about ${tr[0].tag}?`,`${tr[0].tag} leads the trends; ${tr[1]?tr[1].tag+' close behind':'nothing else comes close'}`]));
  if(deliveriesYesterday>=10)out.push(`Online orders: ${deliveriesYesterday} parcels delivered across the city yesterday`);
  if(match&&rnd()<.6&&C.day()>0)out.push(match.us>match.them?`Herons beat ${match.rival} ${match.us}-${match.them}`:match.us<match.them?`Herons fall ${match.us}-${match.them} to ${match.rival}`:`Herons and ${match.rival} share the points, ${match.us}-${match.them}`);
  try{if(C.econ&&Array.isArray(C.econ.companies)){const cs=C.econ.companies.filter(c=>c&&c.alive!==false&&c.name);if(cs.length){const top=cs.reduce((a,b)=>(b.revenue||0)>(a.revenue||0)?b:a);if((top.revenue||0)>0&&rnd()<.6)out.push(`${top.name} leads local business with $${Math.round(top.revenue).toLocaleString()} in sales`)}}}catch(e){}
  const mo=[...moods.values()].filter(m=>m.n>=4&&C.time-m.last<1440).sort((a,b)=>Math.abs(b.v)-Math.abs(a.v))[0];
  // softer stories: searches, the best-rated place, messages
  const sq=[...searches].sort((a,b)=>b[1]-a[1])[0];if(sq&&rnd()<.5)out.push(`Searches for "${sq[0]}" spike across Brightwater`);
  let br=null;for(const [id,r] of ratings)if(B[id]&&r.n>=3&&(!br||r.sum/r.n>br[1].sum/br[1].n))br=[id,r];
  if(br&&rnd()<.4)out.push(`Readers' pick: ${placeName(B[br[0]])} rated ${(br[1].sum/br[1].n).toFixed(1)}/5 on Chirp`);
  if(dmsYesterday>1000&&rnd()<.3)out.push(`Residents swapped ${dmsYesterday.toLocaleString()} messages yesterday`);
  if(mo&&Math.abs(mo.v)>.25){const ml=mo.label.replace(/^The /,'the ');out.push(mo.v>0?`Residents warm to ${ml}, Chirp posts show`:`Grumbling grows online over ${ml}`)}
  const big=(C.LOG||[]).filter(l=>C.time-l.t<1440&&(l.kind==='build'||l.kind==='idea'||l.kind==='money')).slice(0,2);
  for(const l of big)out.push(short(strip(l.html).replace(/\.$/,''),90));
  // the paper prints up to five stories, most important first
  for(const t of out.slice(0,5).reverse())addHeadline(t,'morning');
  hires=new Map();layoffs=new Map()}
function breaking(html,kind){if(C.time-lastBreaking<120)return;const t=strip(html);if(t.length<12)return;lastBreaking=C.time;
  addHeadline((kind==='idea'?'Innovation: ':kind==='build'?'New in town: ':'Business: ')+short(t.replace(/\.$/,''),90),'breaking')}

/* ---------- search trends ---------- */
function sampleSearches(){
  for(const [k,v] of searches){const nv=v*.7;if(nv<.3)searches.delete(k);else searches.set(k,nv)}
  const h=C.hour(),add=(q,w=1)=>searches.set(q,(searches.get(q)||0)+w);
  for(let s=0;s<220;s++){const i=Math.floor(rnd()*C.count);if(!P.alive[i]||P.age[i]<12||(P.act[i]===A.sleep&&!P.moving[i]))continue;
    if(P.food[i]<35)add(h>=22||h<5?'late night food':pk(['restaurants near me','cheap lunch brightwater','pizza delivery']));
    if(P.age[i]>=18&&P.age[i]<65&&P.work[i]<0)add(pk(['jobs near me','who is hiring brightwater','cv template']));
    if(P.energy[i]<25)add(pk(['how to sleep better','strongest coffee near me']));
    if(P.social[i]<30)add(pk(['things to do with friends','meetups brightwater']));
    if(P.fun[i]<30)add(pk(['what to do this weekend','cinema times brightwater','board game cafe']));
    if(P.health[i]<55)add(pk(['clinic opening hours','cold and flu remedies']));
    if(P.money[i]<25&&P.age[i]>=18)add(pk(['cheap eats','how to save money']));
    if(P.age[i]<18&&rnd()<.15)add(pk(['homework help','is school open tomorrow']),.5);
    if(rnd()<.08){const t=topicFor(i);add({food:'best brunch in town',sports:'herons tickets',tech:'phone deals',music:'concerts this week',city:'road closures today',jobs:'average salary brightwater',fashion:'vintage shops',gaming:'game release dates',science:'science museum hours',pets:'dog parks near me',weather:'weather tomorrow',politics:'council meeting agenda',memes:'funny pigeon videos',life:'weekend ideas'}[t]||'brightwater news',.6)}}
  if(C.weather==='rainy')add('umbrella delivery',3);if(C.temp>=27)add('ice cream near me',4);if(C.temp<=4)add('winter coats sale',3);
  const tr=trending(2);if(tr.length)add(tr[0].tag,3);
  if(searches.size>60){const arr=[...searches].sort((a,b)=>a[1]-b[1]);for(let k=0;k<arr.length-60;k++)searches.delete(arr[k][0])}}

/* ---------- messaging, screen time and job watch (batched: each citizen once per game hour) ---------- */
function batchCitizen(i){
  if(!P.alive[i])return;
  const w=P.work[i];if(lastWork[i]!==-2&&w!==lastWork[i]){
    if(w>=0){hires.set(w,(hires.get(w)||0)+1);if(P.age[i]>=13&&rnd()<.3&&B[w]&&cool('hired',40))want({i,kind:'hired',topic:'jobs',b:w,x:{company:companyName(B[w])}},2)}
    else if(lastWork[i]>=0){const ob=B[lastWork[i]];layoffs.set(lastWork[i],(layoffs.get(lastWork[i])||0)+1);
      if(P.age[i]>=13&&rnd()<.3&&ob&&cool('fired',40))want({i,kind:'fired',topic:'jobs',b:ob.id,x:{work:ob.name||'the '+C.TYPES[ob.type].name.toLowerCase(),company:companyName(ob)}},2)}
    fol[i]&&calcFollowers(i)}
  lastWork[i]=w;
  if(P.age[i]<10||P.moving[i]||P.act[i]===A.sleep)return;
  const s=scr(i);
  // direct messages to a friend who is somewhere else
  if(rnd()<.22*(.5+P.extra[i])*(.3+s)){const k=Math.floor(rnd()*6),f=P.friends[i*6+k];
    if(f>=0&&P.alive[f]&&P.at[f]!==P.at[i]&&!(P.act[f]===A.sleep&&!P.moving[f])){
      ndm[i]++;ndm[f]++;dmsToday++;const sm=mod('socialOnline');
      P.social[i]=Math.min(100,P.social[i]+2.5*sm);P.social[f]=Math.min(100,P.social[f]+1.5*sm);
      if(rnd()<.08){const d={t:C.time,from:i,to:f,text:fill(pk(DMS),i,null)};
        for(const x of [i,f]){const n=net(x);n.dms.unshift(d);if(n.dms.length>2)n.dms.pop()}
        dmSamples.unshift(d);if(dmSamples.length>20)dmSamples.pop()}}}
  // screen time: heavy users get a little fun and a small happiness cost
  if(s>.62&&(P.act[i]===A.online||P.act[i]===A.home)){P.fun[i]=Math.min(100,P.fun[i]+1);P.happy[i]=Math.max(0,P.happy[i]-.5*(s-.55)*mod('screenTime'))}}

/* ---------- online shopping and delivery vans ---------- */
const VANCAP=30;
function roadRoute(x1,y1,x2,y2){const R=C.ROADGAP,W=C.W,H=C.H,pts=[[x1,y1]];
  const onH=y=>y%R===0,onV=x=>x%R===0;
  const vx=(x,tx)=>{const a=Math.floor(x/R)*R,b=a+R;return Math.abs(a-tx)+Math.abs(a-x)<=Math.abs(b-tx)+Math.abs(b-x)?a:Math.min(b,W-1-(W-1)%R)};
  const hy=(y,ty)=>{const a=Math.floor(y/R)*R,b=a+R;return Math.abs(a-ty)+Math.abs(a-y)<=Math.abs(b-ty)+Math.abs(b-y)?a:Math.min(b,H-1-(H-1)%R)};
  if(onH(y1)&&onH(y2)){if(y1!==y2){const X=vx(x1,x2);pts.push([X,y1],[X,y2])}}
  else if(onV(x1)&&onV(x2)){if(x1!==x2){const Y=hy(y1,y2);pts.push([x1,Y],[x2,Y])}}
  else if(onH(y1)&&onV(x2))pts.push([x2,y1]);else if(onV(x1)&&onH(y2))pts.push([x1,y2]);
  pts.push([x2,y2]);return pts}
function order(i){
  const hb=B[P.home[i]];if(!hb)return;ordersToday++;
  const src=C.near(['warehouse','supermarket','shop'],hb.door[0],hb.door[1],6);const sb=B[src];
  try{if(C.econ&&C.econ.pay&&sb){const co=C.econ.companyOf&&C.econ.companyOf(sb.id);const amt=(C.econ.price&&C.econ.price('goods'))||20;if(co)C.econ.pay(i,co,amt)}}catch(e){}
  const o={i,home:hb.id,src:sb?sb.id:-1,t:C.time};
  if(vans.length<VANCAP&&sb)dispatch(o);else{orderQ.push(o);if(orderQ.length>200)deliver(orderQ.shift())}}
function dispatch(o){const sb=B[o.src],hb=B[o.home];if(!sb||!hb){deliver(o);return}
  const pts=roadRoute(sb.door[0],sb.door[1],hb.door[0],hb.door[1]);vans.push({o,pts,k:1,x:pts[0][0],y:pts[0][1],dx:1,dy:0,back:false,wait:0})}
function deliver(o){deliveriesToday++;const i=o.i;if(!C.alive(i))return;P.happy[i]=Math.min(100,P.happy[i]+1.5);P.fun[i]=Math.min(100,P.fun[i]+4);
  if(rnd()<.05)want({i,kind:'delivery',topic:'city',b:o.home},1)}
function moveVans(dm){
  for(let k=vans.length-1;k>=0;k--){const v=vans[k];
    if(v.wait>0){v.wait-=dm;continue}
    let d=6*mod('carSpeed')*dm;
    while(d>0&&v.k<v.pts.length){const [tx,ty]=v.pts[v.k],dx=tx-v.x,dy=ty-v.y,dd=Math.abs(dx)+Math.abs(dy);
      if(dd>0){v.dx=Math.sign(dx);v.dy=Math.sign(dy)}
      if(dd<=d){v.x=tx;v.y=ty;v.k++;d-=dd}else{const f=d/dd;v.x+=dx*f;v.y+=dy*f;d=0}}
    if(v.k>=v.pts.length){
      if(!v.back){deliver(v.o);v.back=true;v.wait=4;const sb=B[v.o.src];
        if(sb){v.pts=roadRoute(v.x,v.y,sb.door[0],sb.door[1]);v.k=1}else vans.splice(k,1)}
      else{vans.splice(k,1);if(orderQ.length)dispatch(orderQ.shift())}}}}
/* Replace the 'shop' decider (same priority 20): the same trigger, but some shopping happens online. */
C.addDecider('shop',20,(i,c)=>{
  if(!(c.h>=9&&c.h<20&&P.age[i]>=16&&C.rand()<.06&&P.money[i]>30))return null;
  const pOn=clamp((.12+.35*scr(i))*mod('onlineShopping'),0,.92);
  if(P.at[i]===P.home[i]&&P.home[i]>=0&&!P.moving[i]&&rnd()<pOn)
    return{act:'online',b:P.home[i],dur:15+rnd()*20,label:'shopping online',onArrive:(j)=>{order(j)}};
  return{act:'shop',b:C.near(C.visitTypes('shop'),P.x[i],P.y[i]),dur:40}});

/* ---------- hooks ---------- */
function countOnline(){let n=0;for(let i=0;i<C.count;i++){if(!P.alive[i]||P.age[i]<10)continue;const a=P.act[i];
  if(a===A.online&&!P.moving[i])n++;else if(a!==A.sleep&&screen[i]>165)n+=.35}onlineNow=Math.round(n)}
function refreshAll(){
  let pop=0,adults=0;const sum=new Float64Array(NT);
  for(let i=0;i<C.count;i++){if(!P.alive[i])continue;pop++;if(P.age[i]>=13)adults++;const o=i*NT;for(let t=0;t<NT;t++)sum[t]+=intr[o+t];calcFollowers(i)}
  popN=pop;adultsN=adults;for(let t=0;t<NT;t++)topicAvg[t]=pop?sum[t]/pop/255:.4}
/* a handful of popular accounts to start with; more emerge from viral posts */
function seedInfluencers(){
  const cand=[];for(let i=0;i<C.count;i++)if(P.alive[i]&&P.age[i]>=16&&P.age[i]<60)cand.push(i);
  cand.sort((a,b)=>P.extra[b]*P.creat[b]-P.extra[a]*P.creat[a]);
  for(let k=0;k<Math.min(cand.length,Math.max(2,Math.round(popN/1500)));k++){const i=cand[k*3];if(i==null)break;bonus[i]=120+rnd()*300;calcFollowers(i);P.flags[i]|=INF;influencers.push(i)}}
C.on('start',()=>{
  if(C.resumed){
    // resuming a saved city: the 'load' hook already restored everything; an older save without our part gets rebuilt
    if(!loaded){try{rebuildFromOld()}catch(e){console.error('net rebuild',e)}}
    started=true;return}
  for(let i=0;i<C.count;i++)if(P.alive[i])setup(i);
  refreshAll();newMatch();seedInfluencers();
  started=true;countOnline();sampleSearches();
  addHeadline(`Welcome to the Brightwater Daily: ${popN.toLocaleString()} residents and counting`,'morning')});

/* ---------- saving and loading ---------- */
const NET_V=1;
const b64=u8=>{let s='';for(let k=0;k<u8.length;k+=0x8000)s+=String.fromCharCode.apply(null,u8.subarray(k,k+0x8000));return btoa(s)};
const unb64=str=>{const s=atob(str),u=new Uint8Array(s.length);for(let k=0;k<s.length;k++)u[k]=s.charCodeAt(k);return u};
const packArr=(a,len)=>b64(new Uint8Array(a.buffer,0,Math.min(a.length,len)*a.BYTES_PER_ELEMENT));
function unpackArr(a,str){if(typeof str!=='string')return false;const u=unb64(str);const n=Math.floor(Math.min(u.length,a.byteLength)/a.BYTES_PER_ELEMENT)*a.BYTES_PER_ELEMENT;
  new Uint8Array(a.buffer).set(u.subarray(0,n));return true}
const BASE_TAGS=new Set(Object.keys(tagTopic));
/* posts as arrays: feed posts keep their cascade state; profile-only or old viral posts are frozen (no longer spread) */
const PF=['id','i','name','handle','t','text','topic','tags','kind','b','subj','sent','q','likes','reposts','lf','rf','seen','exposed','by','viral','ai'];
const encPost=p=>PF.map(k=>k==='viral'||k==='ai'?(p[k]?1:0):p[k]);
/* frozen posts (profile-only, or viral ones that left the feed) no longer spread: keep only what is shown */
const encOld=p=>{const alive=C.alive(p.i);return [p.id,p.i,p.t,p.text,p.topic,p.kind,p.b,p.likes,p.reposts,p.viral?1:0,p.ai?1:0,Math.round((p.sent||0)*1e3)/1e3,p.subj,
  alive&&p.name===C.name(p.i)?0:p.name,alive&&p.handle===handle(p.i)?0:p.handle]};
function decPost(a){const p={};PF.forEach((k,j)=>p[k]=a[j]);p.viral=!!p.viral;p.ai=!!p.ai;
  if(!Array.isArray(p.tags))p.tags=[];if(!Array.isArray(p.by))p.by=[];p.text=String(p.text||'');p.likes=+p.likes||0;p.reposts=+p.reposts||0;
  for(const k of ['q','sent','lf','rf','seen','exposed'])p[k]=+p[k]||0;if(p.b==null)p.b=-1;return p}
function decOld(a){const [id,i,t,text,topic,kind,b,likes,reposts,vir,ai,sent,subj,name,hd]=a;
  return {id,i,name:name||(C.alive(i)?C.name(i):''),handle:hd||(C.alive(i)?handle(i):''),t,text:String(text||''),topic:topic||'life',tags:(String(text||'').match(/#[A-Za-z]\w*/g)||[]).slice(0,4),
    kind:kind||'post',b:b??-1,subj:subj||null,sent:+sent||0,q:0,likes:+likes||0,reposts:+reposts||0,lf:+likes||0,rf:+reposts||0,seen:0,exposed:0,by:[],viral:!!vir,ai:!!ai}}
const PROF_MAX=3,extraMax=()=>Math.max(3000,Math.round(popN*.5));
function snapNet(){
  const n=C.count,rec=[],olds=[],have=new Set();
  for(const p of posts)if(p&&!have.has(p.id)){have.add(p.id);rec.push(encPost(p))}
  const addOld=p=>{if(p&&!have.has(p.id)){have.add(p.id);olds.push(encOld(p))}};
  for(const p of viral)addOld(p);
  // the newest few posts of each profile (shown on the person page): everyone's latest post first, then older ones, newest first
  const extra=[];
  for(const k in C.info){const nn=C.info[k]&&C.info[k].net;if(!nn||!Array.isArray(nn.posts))continue;
    nn.posts.slice(0,PROF_MAX).forEach((p,r)=>{if(p&&!have.has(p.id))extra.push([r,p])})}
  extra.sort((a,b)=>a[0]-b[0]||b[1].t-a[1].t);for(const [,p] of extra.slice(0,extraMax()))addOld(p);
  const prof=[];
  for(const k in C.info){const nn=C.info[k]&&C.info[k].net;if(!nn||!Array.isArray(nn.posts)||!nn.posts.length)continue;
    const ids=nn.posts.slice(0,PROF_MAX).filter(p=>p&&have.has(p.id)).map(p=>p.id);if(ids.length)prof.push([+k,...ids])}
  const bon=[],lw=[];for(let i=0;i<n;i++){if(bonus[i])bon.push([i,bonus[i]]);if(lastWork[i]!==P.work[i])lw.push([i,lastWork[i]])}
  const tt={};for(const k in tagTopic)if(!BASE_TAGS.has(k))tt[k]=tagTopic[k];
  return {v:NET_V,count:n,rs,
    intr:packArr(intr,n*NT),fol:packArr(fol,n),nposts:packArr(nposts,n),ndm:packArr(ndm,n),screen:packArr(screen,n),bedShift:packArr(bedShift,n),
    bonus:bon,lastWork:lw,topicAvg:Array.from(topicAvg),popN,adultsN,
    posts:rec,old:olds,feed:posts.map(p=>p.id),viral:viral.map(p=>p.id),prof,
    headlines:headlines.map(h=>Object.assign({},h)),pending:pending.slice(),dmSamples:dmSamples.slice(),
    searches:[...searches],trends:[...trends.values()].map(e=>[e.tag,e.score,e.hist,e.posts,e.topic]),tagTopic:tt,
    moods:[...moods].map(([k,m])=>[k,m.label,m.v,m.n,m.last]),ratings:[...ratings].map(([b,r])=>[b,r.sum,r.n]),
    influencers:influencers.slice(),vans,orderQ,hires:[...hires],layoffs:[...layoffs],hourPosts:hourPosts.slice(),match,coolT,
    c:{pid,postsToday,postsYesterday,postsHour,dmsToday,dmsYesterday,deliveriesToday,deliveriesYesterday,ordersToday,onlineNow,acc,cascT,onlineT,batchPos,lastBreaking}}}
function clearState(){
  posts.length=0;viral.length=0;headlines.length=0;pending.length=0;influencers.length=0;vans.length=0;orderQ.length=0;dmSamples.length=0;hourPosts.length=0;
  searches.clear();trends.clear();moods.clear();ratings.clear();hires=new Map();layoffs=new Map();for(const k in coolT)delete coolT[k];
  intr.fill(0);fol.fill(0);bonus.fill(0);nposts.fill(0);ndm.fill(0);screen.fill(0);lastWork.fill(-2);bedShift.fill(0);topicAvg.fill(.4)}
const num=(v,d=0)=>typeof v==='number'&&isFinite(v)?v:d;
function loadNet(s){
  clearState();const n=C.count;
  if(typeof s.rs==='number')rs=s.rs|0;
  unpackArr(intr,s.intr);unpackArr(fol,s.fol);unpackArr(nposts,s.nposts);unpackArr(ndm,s.ndm);unpackArr(screen,s.screen);unpackArr(bedShift,s.bedShift);
  for(const [i,v] of s.bonus||[])if(i>=0&&i<MAX)bonus[i]=v;
  for(let i=0;i<n;i++)lastWork[i]=P.work[i];for(const [i,v] of s.lastWork||[])if(i>=0&&i<MAX)lastWork[i]=v;
  if(Array.isArray(s.topicAvg))s.topicAvg.forEach((v,t)=>{if(t<NT)topicAvg[t]=num(v,.4)});
  popN=num(s.popN);adultsN=num(s.adultsN);
  const byId=new Map();for(const a of s.posts||[]){try{const p=decPost(a);if(p.id!=null)byId.set(p.id,p)}catch(e){}}
  for(const a of s.old||[]){try{const p=decOld(a);if(p.id!=null&&!byId.has(p.id))byId.set(p.id,p)}catch(e){}}
  for(const id of s.feed||[]){const p=byId.get(id);if(p&&posts.length<MAXPOSTS)posts.push(p)}
  for(const id of s.viral||[]){const p=byId.get(id);if(p)viral.push(p)}
  // profiles: every saved net profile gets its hidden posts list back
  for(const k in C.info){const nn=C.info[k]&&C.info[k].net;if(nn&&typeof nn==='object')hidePosts(nn,[])}
  for(const row of s.prof||[]){const i=row[0];if(!(i>=0&&i<n)||!P.alive[i])continue;const nn=net(i);nn.posts=row.slice(1).map(id=>byId.get(id)).filter(Boolean)}
  for(const h of s.headlines||[])if(h&&h.text)headlines.push(h);
  for(const sp of s.pending||[])if(sp&&typeof sp.i==='number')pending.push(sp);
  for(const d of s.dmSamples||[])if(d)dmSamples.push(d);
  for(const [q,v] of s.searches||[])searches.set(q,v);
  for(const k in s.tagTopic||{})tagTopic[k]=s.tagTopic[k];
  for(const [tag,score,hist,np,topic] of s.trends||[])if(tag)trends.set(String(tag).toLowerCase(),{tag,score:num(score),hist:Array.isArray(hist)?hist:[],posts:num(np),topic:topic||'memes'});
  for(const [k,label,v,cnt,last] of s.moods||[])moods.set(k,{label,v:num(v),n:num(cnt),last:num(last,C.time)});
  for(const [b,sum,cnt] of s.ratings||[])ratings.set(b,{sum,n:cnt});
  for(const i of s.influencers||[])if(C.alive(i)&&isInf(i))influencers.push(i);
  for(const v of s.vans||[])if(v&&v.o&&Array.isArray(v.pts))vans.push(v);
  for(const o of s.orderQ||[])if(o)orderQ.push(o);
  hires=new Map(s.hires||[]);layoffs=new Map(s.layoffs||[]);
  for(const x of s.hourPosts||[])hourPosts.push(num(x));
  if(s.match&&s.match.rival)match=s.match;
  Object.assign(coolT,s.coolT||{});
  const c=s.c||{};
  pid=num(c.pid);for(const p of byId.values())if(p.id>pid)pid=p.id;
  postsToday=num(c.postsToday);postsYesterday=num(c.postsYesterday);postsHour=num(c.postsHour);dmsToday=num(c.dmsToday);dmsYesterday=num(c.dmsYesterday);
  deliveriesToday=num(c.deliveriesToday);deliveriesYesterday=num(c.deliveriesYesterday);ordersToday=num(c.ordersToday);onlineNow=num(c.onlineNow);
  acc=num(c.acc);cascT=num(c.cascT);onlineT=num(c.onlineT);batchPos=num(c.batchPos);lastBreaking=num(c.lastBreaking,-1e9);aiBusy=false;
  // citizens the save doesn't cover (should not happen) get a fresh profile
  if(num(s.count)<n)for(let i=num(s.count);i<n;i++)if(P.alive[i])setup(i);
  if(!popN)refreshAll()}
/* An older save without our part: keep what the engine saved (handles, influencer flags, profile posts) and rebuild the rest. */
function rebuildFromOld(){
  clearState();
  for(let i=0;i<C.count;i++)if(P.alive[i]){setup(i);
    const s=scr(i);bedShift[i]=P.age[i]>=13&&s>.6?Math.min(.75,(s-.6)*2):0}   // assume the old bedtime shift was already applied
  const byId=new Map();
  for(const k in C.info){const nn=C.info[k]&&C.info[k].net;if(!nn||typeof nn!=='object')continue;
    const d=Object.getOwnPropertyDescriptor(nn,'posts'),old=d&&Array.isArray(d.value)?d.value:[];
    const mine=[];for(const a of old){if(!a||a.id==null||typeof a.text!=='string')continue;let p=byId.get(a.id);if(!p){p=decPost(PF.map(f=>a[f]));byId.set(p.id,p)}mine.push(p)}
    hidePosts(nn,mine);const i=+k;if(i>=0&&i<C.count)nposts[i]=mine.length;if(!Array.isArray(nn.dms))nn.dms=[]}
  const all=[...byId.values()].sort((a,b)=>b.t-a.t);
  for(const p of all){if(posts.length<MAXPOSTS)posts.push(p);if(p.viral&&viral.length<30)viral.push(p);if(p.id>pid)pid=p.id}
  for(let i=0;i<C.count;i++)if(P.alive[i]&&isInf(i)){if(P.age[i]>=13){influencers.push(i);bonus[i]=120+rnd()*300}else P.flags[i]&=~INF}
  refreshAll();newMatch();if(!influencers.length)seedInfluencers();
  started=true;countOnline();sampleSearches()}
let loaded=false;
C.on('save',mods=>{try{mods.net=snapNet()}catch(e){console.error('net save',e)}});
C.on('load',mods=>{loaded=false;try{const s=mods&&mods.net;if(s&&s.v===NET_V){loadNet(s);loaded=true}}catch(e){console.error('net load',e);loaded=false}});
C.on('born',i=>{setup(i);calcFollowers(i)});
C.on('died',i=>{const k=influencers.indexOf(i);if(k>=0)influencers.splice(k,1);P.flags[i]&=~INF});
C.on('newDay',()=>{
  if(!started)return;newMatch();postsYesterday=postsToday;postsToday=0;dmsYesterday=dmsToday;dmsToday=0;deliveriesYesterday=deliveriesToday;deliveriesToday=0;ordersToday=0;
  // bonus followers fade slowly; recompute everyone, refresh influencer status
  for(let i=0;i<C.count;i++){if(!P.alive[i])continue;bonus[i]*=.97;
    // screen time pushes bedtime of heavy users a little later (applied as a delta so others' changes survive)
    const s=scr(i),sh=P.age[i]>=13&&s>.6?Math.min(.75,(s-.6)*2):0;
    if(sh!==bedShift[i]){P.bed[i]=Math.min(23.9,P.bed[i]-bedShift[i]+sh);bedShift[i]=sh}}
  refreshAll();
  for(let k=influencers.length-1;k>=0;k--){const i=influencers[k];if(!C.alive(i)||fol[i]<90){if(C.alive(i))P.flags[i]&=~INF;influencers.splice(k,1)}}
  for(const m of [...moods])if(C.time-m[1].last>4*1440)moods.delete(m[0])});
C.on('newHour',h=>{
  if(!started)return;
  hourPosts.push(postsHour);if(hourPosts.length>48)hourPosts.shift();postsHour=0;
  for(const e of trends.values()){e.hist.push(Math.round(e.score*10)/10);if(e.hist.length>24)e.hist.shift();e.score*=.8;if(e.score<.05&&e.hist.every(v=>v<.3))trends.delete(e.tag.toLowerCase())}
  sampleSearches();
  if(h===7)morningNews();
  if(h===7||h===13){const k=C.weather==='rainy'?'rain':C.temp>=27?'hot':C.temp<=4?'cold':C.weather==='sunny'?'sunny':'cloudy';
    for(let n=0;n<2;n++){const i=Math.floor(rnd()*C.count);if(P.alive[i]&&P.age[i]>=13&&intr[i*NT+TI.weather]>90)want({i,kind:k,topic:'weather'},1)}}
  for(const m of moods.values())m.v*=.995});
C.on('tick',dm=>{
  if(!started)return;
  // post budget: ~40 posts per game hour at 6,000 people, shaped by the time of day
  const h=Math.floor(C.hour());
  acc+=dm*clamp(popN/6000,.12,2.5)*40*CURVE[h]/60*mod('postRate');
  let guard=0;while(acc>=1&&guard++<4){acc-=1;try{makeOne()}catch(e){console.error('net post',e)}}
  if(acc>3)acc=3;
  // one sixtieth of citizens per game minute: DMs, screen time, job changes
  const per=Math.ceil(C.count/60*dm);
  for(let n=0;n<per;n++){if(batchPos>=C.count)batchPos=0;batchCitizen(batchPos++)}
  cascT+=dm;if(cascT>=10){cascT=0;try{cascade()}catch(e){console.error('net cascade',e)}}
  onlineT+=dm;if(onlineT>=10){onlineT=0;countOnline()}
  if(vans.length)moveVans(dm)});
C.on('arrive',(i,b,p)=>{
  if(!started||!b||P.age[i]<13)return;const r=rnd();const t=b.type;
  if(r>.05)return;   // cheap early exit: most arrivals never become posts
  if(p&&p.act==='work'){if(t==='lab'&&r<.006)want({i,kind:'lab',topic:'science',b:b.id},1);return}   // staff don't review their own workplace
  // first visitors of a newly opened public place talk about it
  if(b.data&&b.data.netNew&&C.TYPES[t].visit&&C.time-b.built<3*1440&&r<.02){want({i,kind:'opened',topic:'city',b:b.id,x:{btype:btypeName(t)}},2);return}
  if(t==='restaurant'||t==='cafe'){if(r<.03)want({i,kind:'review',topic:'food',b:b.id},2)}
  else if(t==='stadium')want({i,kind:'match',topic:'sports',b:b.id},2);
  else if(t==='cinema'){if(r<.03)want({i,kind:'cinema',topic:'music',b:b.id},1)}
  else if(t==='gym'){if(r<.015)want({i,kind:'gym',topic:'sports',b:b.id},1)}
  else if(t==='park'){if(r<.01)want({i,kind:rnd()<.4?'pets':'park',topic:rnd()<.4?'pets':'city',b:b.id},1)}
  else if(t==='shop'||t==='supermarket'){if(r<.006)want({i,kind:'shopfind',topic:'fashion',b:b.id},1)}
});
C.on('buildingAdded',b=>{
  if(!started||!b||b.type==='site'||b.type==='house')return;
  b.data=b.data||{};b.data.netNew=1;const nm=btypeName(b.type);
  const big=!['apartment','shop','cafe','restaurant','office','warehouse','gym','clinic'].includes(b.type);
  if(big||cool('opened',90))for(let n=0;n<3;n++){let i=-1;for(let k=0;k<10&&i<0;k++){const c=Math.floor(rnd()*C.count);if(P.alive[c]&&P.age[c]>=13&&(!B[P.home[c]]||B[P.home[c]].district===b.district||k>6))i=c}
    if(i>=0)want({i,kind:'opened',topic:'city',b:b.id,x:{btype:nm},sent:.2+rnd()*.6-(n===2?.7:0)},3)}
  bump('#NewInBrightwater',2,'city');
  if(['stadium','hospital','school','park','cinema','supermarket','factory','office','lab','cityhall','power','tower'].includes(b.type)&&C.time-lastBreaking>60){
    lastBreaking=C.time;addHeadline(`New ${nm} opens on ${C.streetName(b)}`+(b.name?`: ${b.name}`:''),'breaking')}});
/* Any log line of kind life/money/build/idea may spawn posts from the people involved. */
C.on('event',(html,kind,who)=>{
  if(!started||!(kind==='life'||kind==='money'||kind==='build'||kind==='idea'))return;
  try{
    const text=strip(html),lo=text.toLowerCase();
    const ids=[];if(typeof who==='number')ids.push(who);else if(Array.isArray(who))for(const w of who)if(typeof w==='number')ids.push(w);
    const re=/data-cit="(\d+)"/g;let m;while((m=re.exec(html))&&ids.length<4){const x=+m[1];if(!ids.includes(x))ids.push(x)}
    const me=ids.find(x=>C.alive(x)&&P.age[x]>=13);
    const bold=/<b>([^<]{3,40})<\/b>/.exec(html);
    if(kind==='idea'){const nm=bold?bold[1]:null;if(nm){bump(nm,3,'tech');feel('idea:'+nm.toLowerCase(),nm,.3)}
      if(me!=null&&rnd()<.6)want({i:me,kind:'hype',topic:'tech',x:{trend:normTag(nm||'Innovation')},tags:nm?[nm]:[]},3)}
    if(kind==='life'&&me!=null){
      if(/married|wedding/.test(lo))want({i:me,kind:'married',topic:'life'},3);
      else if(/baby|born|gave birth/.test(lo))want({i:me,kind:'baby',topic:'life'},3);
      else if(/died|passed away|funeral/.test(lo)){const dead=ids.find(x=>!C.alive(x));const fr=dead!=null?null:C.friendsOf(me);
        const by=fr&&fr.length?pk(fr):me;if(C.alive(by)&&rnd()<.6)want({i:by,kind:'loss',topic:'life',x:{name:dead!=null?'old friend':C.first(me)}},2)}
      else if(rnd()<.25)want({i:me,kind:'react',topic:'life',x:{excerpt:short(text,90)}},1)}
    if(kind==='money'&&/tax/.test(lo))feel('council','City council',-.3);
    if((kind==='money'||kind==='build')&&me!=null&&/opened|founded|launch|started a/.test(lo))want({i:me,kind:'biz',topic:'jobs'},3);
    // a random interested citizen reacts to the news
    if(rnd()<.35&&!/\b(house|houses|apartments?|construction started)\b/i.test(text)){const topic=kind==='idea'?'tech':kind==='build'?'city':kind==='money'?'jobs':'life';
      for(let k=0;k<8;k++){const c=Math.floor(rnd()*C.count);if(P.alive[c]&&P.age[c]>=13&&intr[c*NT+TI[topic]]>120){want({i:c,kind:'react',topic,x:{excerpt:short(text,90)}},1);break}}}
    if(kind!=='life'&&!/\b(house|houses|apartments?)\b/i.test(text)&&(bold||/opened|founded|invent|closed|bankrupt|hires|record/.test(lo)))breaking(html,kind);
  }catch(e){console.error('net event',e)}});
C.on('stats',s=>{s.online=onlineNow;s.posts=hourPosts[hourPosts.length-1]||0});
C.on('stats_chips',()=>started?`<span><b>${onlineNow.toLocaleString()}</b> online</span>`:'');
C.on('stats_panel',()=>{const tr=trending(3);if(!started)return'';
  return `<h3>Online</h3><p class="muted">${postsToday} Chirp posts today${tr.length?` · trending ${tr.map(t=>esc(t.tag)).join(', ')}`:''}${headlines[0]?` · Daily: “${esc(headlines[0].text)}”`:''}</p>`});

/* ---------- drawing: white delivery vans ---------- */
C.on('drawOverlay',(ctx)=>{
  if(!vans.length)return;const TL=C.TILE;
  for(const v of vans){const px=v.x*TL+TL/2,py=v.y*TL+TL/2,hz=v.dx!==0;const w=hz?10:7,h=hz?7:10;
    ctx.fillStyle='#f7f7f2';ctx.fillRect(px-w/2,py-h/2,w,h);ctx.strokeStyle='#5b6470';ctx.lineWidth=1;ctx.strokeRect(px-w/2,py-h/2,w,h);
    ctx.fillStyle='#2b3a4a';if(hz)ctx.fillRect(v.dx>0?px+w/2-2.5:px-w/2+.5,py-h/2+1,2,h-2);else ctx.fillRect(px-w/2+1,v.dy>0?py+h/2-2.5:py-h/2+.5,w-2,2)}});

/* ---------- UI: the Internet tab ---------- */
let view='feed',feedMode='latest';
/* A wide bar row: the engine's C.bar label column is narrow, so long labels get their own grid. */
const wbar=(label,v,col,shown)=>`<div style="display:grid;grid-template-columns:minmax(0,1fr) 38% 3.2em;gap:8px;align-items:center;font-size:13px"><span>${label}</span><div class="bar"><i style="width:${clamp(Math.round(v),0,100)}%;background:${col}"></i></div><span style="text-align:right">${shown}</span></div>`;
const tagHtml=s=>esc(s).replace(/(^|\s)(#[A-Za-z]\w*)/g,'$1<span style="color:var(--link)">$2</span>');
function postHtml(p){
  const who=C.alive(p.i)?C.link(p.i):esc(p.name);
  return `<div class="post"><div>${who} <span class="muted">${esc(p.handle)}${isInf(p.i)&&C.alive(p.i)?' · influencer':''} · ${ago(p.t)} · ${esc(TLABEL[p.topic]||p.topic)}</span></div>
  <div>${tagHtml(p.text)}</div><div class="muted">${fmtN(p.likes)} like${p.likes===1?'':'s'} · ${fmtN(p.reposts)} repost${p.reposts===1?'':'s'}${p.viral?' · <b>viral</b>':''}${p.ai?' · written by the AI':''}${p.b>=0&&B[p.b]&&p.kind!=='opened'?' · at '+C.blink(p.b):''}</div></div>`}
function nav(){const b=(id,t)=>`<button class="chip${view===id?' on':''}" data-netv="${id}">${t}</button>`;
  return `<div class="row">${b('feed','Feed')}${b('trending','Trending')}${b('news','News')}${b('search','Search')}</div>`}
function render(){
  if(!started)return'<p class="muted">The internet is waking up…</p>';
  const ad=Math.max(1,adultsN);
  let h=`<h2>Brightwater online</h2><div class="kpis"><div><b>${onlineNow.toLocaleString()}</b><span>online now</span></div><div><b>${postsToday}</b><span>posts today</span></div><div><b>${deliveriesToday}</b><span>deliveries today</span></div></div>
  <p class="muted">${dmsToday.toLocaleString()} messages sent today · ${Math.round(100*onlineNow/ad)}% of teens and adults online · ${vans.length} vans on the road · ${influencers.length} influencers</p>${nav()}`;
  if(view==='feed'){
    h+=`<div class="row"><button class="chip${feedMode==='latest'?' on':''}" data-netf="latest">Latest</button><button class="chip${feedMode==='viral'?' on':''}" data-netf="viral">Viral</button><button class="chip${feedMode==='top'?' on':''}" data-netf="top">Top today</button></div>`;
    let list=feedMode==='viral'?viral:feedMode==='top'?posts.filter(p=>C.time-p.t<1440).sort((a,b)=>b.likes+b.reposts*5-a.likes-a.reposts*5):posts;
    list=list.slice(0,25);
    h+=`<h3>Chirp</h3><div class="feed">${list.map(postHtml).join('')||'<p class="muted">Nothing yet.</p>'}</div>`}
  else if(view==='trending'){
    const tr=trending(10);
    h+=`<h3>Trending on Chirp</h3><table><tr><th>Tag</th><th>Last 24 hours</th><th class="n">Score</th></tr>${tr.map(t=>{      const ref=t.hist.length>=3?t.hist[t.hist.length-3]:0;
      return `<tr><td>${esc(t.tag)}<div class="muted">${esc(TLABEL[t.topic]||t.topic)} · ${t.score>ref*1.15+.3?'rising':t.score<ref*.85?'cooling':'steady'}</div></td><td style="width:40%">${t.hist.length>1?C.spark([...t.hist,t.score],'#d0569a',120,28):''}</td><td class="n">${t.score.toFixed(1)}</td></tr>`}).join('')}</table>`;
    const ms=[...moods].filter(m=>m[1].n>=2).sort((a,b)=>(a[0].startsWith('t:')-b[0].startsWith('t:'))||b[1].last-a[1].last).slice(0,9).map(m=>m[1]);
    if(ms.length)h+=`<h3>City mood</h3><p class="muted">How people feel, from what they post.</p><div class="bars">${ms.map(m=>wbar(esc(short(m.label,30)),50+m.v*50,m.v>=0?'#3faa6a':'#e0604a',m.v>.15?'warm':m.v<-.15?'sour':'mixed')).join('')}</div>`;
    const tp=TOPICS.map((t,k)=>[t,topicAvg[k]]).sort((a,b)=>b[1]-a[1]).slice(0,6);
    h+=`<h3>What people follow</h3><div class="bars">${tp.map(([t,v])=>wbar(esc(cap(TLABEL[t]||t)),v*100*1.4,'#4ac0c0',Math.round(v*100)+'%')).join('')}</div>`;
    if(hourPosts.length>2)h+=`<h3>Posts per hour</h3>${C.spark(hourPosts,'#3e7bd6')}`}
  else if(view==='news'){
    h+=`<h3>Brightwater Daily</h3><div class="log">${headlines.slice(0,20).map(x=>`<div><span>${C.stamp(x.t)}</span><b>${esc(x.text)}</b>${x.kind==='breaking'?' <span>breaking</span>':''}${x.ai?' <span>AI edit</span>':''}</div>`).join('')||'<p class="muted">The first edition comes out at 7 AM.</p>'}</div>`}
  else{
    const top=[...searches].sort((a,b)=>b[1]-a[1]).slice(0,10),mx=top.length?top[0][1]:1;
    h+=`<h3>People searched for…</h3><div class="bars">${top.map(([q,v])=>wbar(esc(q),v/mx*100,'#e2a43e',fmtN(v*10))).join('')}</div>`;
    h+=`<p class="muted">Based on what people need right now: hunger, jobs, boredom, the weather.</p>`;
    if(dmSamples.length)h+=`<h3>Overheard in DMs</h3><div class="log">${dmSamples.slice(0,6).map(d=>`<div><span>${ago(d.t)}</span>${C.link(d.from)} to ${C.link(d.to)}: “${esc(d.text)}”</div>`).join('')}</div>`}
  return h}
const cap=s=>s.charAt(0).toUpperCase()+s.slice(1);
C.addTab('net','Internet',render,{order:40,onClick:e=>{
  const v=e.target.closest('[data-netv]');if(v){view=v.dataset.netv;C.refreshPanel();return}
  const f=e.target.closest('[data-netf]');if(f){feedMode=f.dataset.netf;C.refreshPanel()}}});
C.on('personSections',i=>{
  if(!started)return'';if(P.age[i]<13)return `<h3>Online</h3><p class="muted">Too young for Chirp. ${P.age[i]>=8?'Plays games on a tablet sometimes.':''}</p>`;
  const n=C.info[i]&&C.info[i].net,hrs=(scr(i)*5+.5).toFixed(1);
  const ps=n&&Array.isArray(n.posts)?n.posts.slice(0,3):[];const dm=n&&Array.isArray(n.dms)?n.dms.slice(0,2):[];
  const tops=TOPICS.map((t,k)=>[t,intr[i*NT+k]]).sort((a,b)=>b[1]-a[1]).slice(0,3).map(x=>TLABEL[x[0]]||x[0]).join(', ');
  return `<h3>Online</h3><p><b>${esc(handle(i))}</b>${isInf(i)?' · <b>influencer</b>':''} · ${fmtN(fol[i])} followers · ${fmtN(following(i))} following · ${nposts[i]} posts · ${ndm[i]} messages</p>
  <p class="muted">Into ${esc(tops)} · about ${hrs} h a day on screens${bedShift[i]>0?' (stays up later because of it)':''}</p>
  ${ps.length?`<div class="feed">${ps.map(postHtml).join('')}</div>`:''}
  ${dm.length?`<p class="muted">Recent messages: ${dm.map(d=>`${d.from===i?'to '+esc(C.alive(d.to)?C.first(d.to):'someone'):'from '+esc(C.alive(d.from)?C.first(d.from):'someone')}: “${esc(d.text)}”`).join(' · ')}</p>`:''}`});
C.on('placeSections',b=>{
  const r=ratings.get(b.id);const ps=posts.filter(p=>p.b===b.id).slice(0,3);if(!r&&!ps.length)return'';
  return `<h3>On Chirp</h3>${r?`<p>Rated <b>${(r.sum/r.n).toFixed(1)}/5</b> from ${r.n} review${r.n>1?'s':''}</p>`:''}${ps.length?`<div class="feed">${ps.map(postHtml).join('')}</div>`:''}`});

/* ---------- talking: persona lines and phrasebook replies ---------- */
const lastPost=i=>{const n=C.info[i]&&C.info[i].net;return n&&Array.isArray(n.posts)&&n.posts[0]?n.posts[0]:null};
C.on('persona',i=>{
  if(!started||P.age[i]<13)return null;const tr=trending(3).map(t=>t.tag).join(', ');const lp=lastPost(i);
  return `On the social network Chirp you are ${handle(i)} with ${fmtN(fol[i])} followers${isInf(i)?' (a local influencer)':''}.${tr?` Trending in Brightwater right now: ${tr}.`:''}${lp?` Your last post: "${short(strip(lp.text),120)}"`:''}${headlines[0]?` Today's Brightwater Daily headline: "${headlines[0].text}".`:''}`});
C.on('replies',(i,t)=>{
  if(!started||!/\b(internet|online|chirp|trending|trend|news|post|posted|posting|headline)\b/.test(t))return null;
  if(P.age[i]<13)return pk(['My parents say I am too young for Chirp. So unfair.','I only play games on the tablet.']);
  const tr=trending(3),lp=lastPost(i),hd=headlines[0],vp=viral[0];
  if(/trend/.test(t))return tr.length?`Everyone’s on about ${tr[0].tag} right now${tr[1]?`, and ${tr[1].tag}`:''}. ${pk(['I don’t get it either.','Honestly, I’m into it.','It’ll be something else tomorrow.'])}`:'Nothing much is trending. Quiet day online.';
  if(/news|headline/.test(t))return hd?`The Daily says: “${hd.text}.” ${pk(['Wild, right?','Saw it this morning.','Typical Brightwater.'])}`:'I haven’t read the paper today.';
  if(/post|chirp/.test(t))return lp?`I’m ${handle(i)} on Chirp. Last thing I posted was “${short(strip(lp.text),90)}” — ${lp.likes} likes${lp.likes>20?', not bad!':'.'}`:`I’m ${handle(i)} on Chirp, but I mostly just scroll. ${fmtN(fol[i])} followers though!`;
  return `${scr(i)>.6?'Honestly I’m online way too much.':'I check my phone now and then.'} About ${onlineNow.toLocaleString()} people are online right now.${vp&&C.time-vp.t<2880?` Did you see that post from ${vp.handle}? Everyone shared it.`:''}`});

/* ---------- public API ---------- */
C.net={
  posts,viral,headlines,
  post:(i,text,o)=>{try{return post(i,text,o||{})}catch(e){console.error(e);return null}},
  trending:(n)=>trending(n),
  hype:(tag,amount=1)=>{const k=normTag(tag);if(!k)return 0;const s=bump(k,+amount||1,tagTopic[k.toLowerCase()]||'tech');
    // a hyped product also gets people talking about it
    if(started&&rnd()<Math.min(.8,(+amount||1)/4)){for(let n=0;n<8;n++){const c=Math.floor(rnd()*C.count);if(P.alive[c]&&P.age[c]>=13&&intr[c*NT+TI.tech]>100){want({i:c,kind:'hype',topic:'tech',x:{trend:k},tags:[k]},2);break}}}
    return s},
  interest:(i,tag)=>{if(!C.alive(i))return 0;const raw=String(tag||'').toLowerCase().replace(/^#/,'');let t=TI[raw];
    if(t==null){const tp=tagTopic['#'+raw]||(trends.get(normTag(tag||'')?.toLowerCase()||'')||{}).topic;t=TI[tp];if(t==null)return .3+.4*scr(i)*.5;
      const e=trends.get((normTag(tag)||'').toLowerCase());const heat=e?Math.min(1,e.score/20):0;return clamp(intr[i*NT+t]/255*(.6+.4*heat)+.15*heat,0,1)}
    return intr[i*NT+t]/255},
  handle,followers:i=>fol[i]||0,isInfluencer:isInf,online:()=>onlineNow,
  news:(text)=>addHeadline(text,'breaking'),
  mood:(subj)=>{const m=moods.get(subj);return m?m.v:0},moods,searches,vans,
  stats:()=>({postsToday,postsYesterday,dmsToday,dmsYesterday,deliveriesToday,deliveriesYesterday,ordersToday,onlineNow,influencers:influencers.length,hourPosts:hourPosts.slice(),vans:vans.length}),
  topics:TOPICS,
};
})();
