const $ = selector => document.querySelector(selector);
const app = $('#app');
const dialog = $('#modal');
const PALETTE = ['#c4f582', '#94c5ff', '#ffb78d', '#d2b6ff', '#ffabc6', '#87d9d2', '#e7d78f', '#b6baff'];
const EMOTES = ['欸，欸，哦！！', '干得漂亮！', '小心了！', '抱歉'];
const EMOTE_DURATION_MS = 3000;
const EMOTE_COOLDOWN_MS = 5000;
const ANNOUNCEMENT_MS = 2000;
const FALLBACK_MOVES = {
  charge: {name:'仔',icon:'✦',description:'积蓄力量，获得 1 个仔。',cost:{},color:'mint'},
  guard: {name:'防',icon:'◇',description:'抵挡枪与火球的攻击，并获得 1 个防。',cost:{},color:'blue'},
  hammer: {name:'锤',icon:'⚒',description:'获得锤，克制防御。',cost:{},color:'amber'},
};
let moves = FALLBACK_MOVES;
let reflectable = [];
let resourceNames = {energy:'仔',hammers:'锤',shields:'圣盾',guards:'防'};
let token = sessionStorage.getItem('zaizai-token');
const accountSession = Symbol('account session');
let accountsEnabled = false;
const identityHeaders = () => token && token !== accountSession ? { Authorization: `Bearer ${token}` } : {};
let self = null;
let state = {rooms:[],room:null};
let tutorial = null;
let events;
let timeOffset = 0;
let lastRound = '';
let toastTimer;
const achievementQueue = [];
let achievementPlayer;
let seenAchievements = new Set();
let achievementTimer;
function showNextAchievement() {
  const box = $('#achievement-toast');
  const next = achievementQueue.shift();
  if (!next) { box.hidden = true; achievementTimer = null; return; }
  box.dataset.stars = String(next.stars);
  box.textContent = '成就解锁 · ' + next.title;
  box.hidden = false;
  achievementTimer = setTimeout(showNextAchievement, 3200);
}
let emoteExpiryTimer;
let announcementExpiryTimer;
let emoteReadyAt = 0;
let audioContext;
let inviteHandled = false;
let rulesReady;
let pollingStateKey;
let deferredRender = false;
let renderedSelection = null;
let renderedEmotes = null;
let renderedAnnouncementKey = '';
const ui = {move:null,target:null,reflect:'gun',interruptTarget:null,busy:false,emoteBusy:false,emoteMenu:false,receiveEmotes:localStorage.getItem('zaizai-receive-emotes')!=='false',search:'',filter:'all',sound:localStorage.getItem('zaizai-sound')==='true',statusOpen:{}};
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const icon = (name, size = 20) => {
  const paths = {
    arrow:'<path d="M5 12h14m-6-6 6 6-6 6"/>', plus:'<path d="M12 5v14M5 12h14"/>',
    users:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/><circle cx="9" cy="7" r="4"/>',
    chevron:'<path d="m9 5 7 7-7 7"/>', close:'<path d="m6 6 12 12M6 18 18 6"/>',
    copy:'<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/>',
    check:'<path d="m5 12 4 4L19 6"/>', lock:'<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
    search:'<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 5 5"/>',
    exit:'<path d="M9 5H5v14h4m6-14 7 7-7 7m-6-7h13"/>',
    clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
    sound:'<path d="m11 5-6 4H2v6h3l6 4V5Zm4 3a6 6 0 0 1 0 8m3-11a10 10 0 0 1 0 14"/>',
    mute:'<path d="m11 5-6 4H2v6h3l6 4V5Zm5 4 6 6m0-6-6 6"/>',
    crown:'<path d="m2 7 5 4 5-7 5 7 5-4-3 12H5L2 7Zm3 15h14"/>',
  };
  return `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]||paths.arrow}</svg>`;
};
function avatar(index = 0, variant = 'normal') {
  const color = PALETTE[index % PALETTE.length];
  const eyes = variant==='dead' ? '<path d="m30 36 7 7m0-7-7 7m23-7 7 7m0-7-7 7" stroke="#17201a" stroke-width="3" stroke-linecap="round"/>' : '<ellipse cx="34" cy="39" rx="3" ry="4" fill="#17201a"/><ellipse cx="56" cy="39" rx="3" ry="4" fill="#17201a"/><path d="M40 49q5 5 10 0" fill="none" stroke="#17201a" stroke-width="2.5" stroke-linecap="round"/>';
  const ears = index%3===0 ? '<path d="M24 24 20 8q12-3 19 14M52 22Q62 3 70 10l-4 20" fill="currentColor"/>' : index%3===1 ? '<path d="m23 25 2-18 16 13m13 0L69 8l-2 21" fill="currentColor"/>' : '<ellipse cx="26" cy="21" rx="12" ry="12" fill="currentColor"/><ellipse cx="64" cy="21" rx="12" ry="12" fill="currentColor"/>';
  return `<svg viewBox="0 0 90 80" class="creature" style="color:${color}" aria-hidden="true">${ears}<path d="M13 48c0-24 14-32 32-32s32 8 32 32c0 20-14 24-32 24S13 68 13 48Z" fill="currentColor"/><ellipse cx="24" cy="48" rx="5" ry="3" fill="#fff" opacity=".27"/><ellipse cx="66" cy="48" rx="5" ry="3" fill="#fff" opacity=".27"/>${eyes}</svg>`;
}
function toast(message) {
  $('#toast').textContent = message; $('#toast').classList.add('visible');
  clearTimeout(toastTimer); toastTimer=setTimeout(()=>$('#toast').classList.remove('visible'),3500);
}
async function api(route, body) {
  const res = await fetch(`/api${route}`, {method:body===undefined?'GET':'POST', headers:{'Content-Type':'application/json',...identityHeaders()},...(body===undefined?{}:{body:JSON.stringify(body)})});
  const data=await res.json();
  if (!res.ok) {
    if(res.status===401) { token=null; sessionStorage.removeItem('zaizai-token'); events?.close(); self=null; state={rooms:[],room:null}; tutorial=null; render(); }
    throw new Error(data.error || '连接失败，请重试。');
  }
  return data;
}
async function command(route, body={}) {
  if(ui.busy) return;
  ui.busy=true; render();
  try { await api(route,body); acceptState(await api('/state')); } catch(e){toast(e.message);} finally {ui.busy=false;render();}
}
function sound(type='tick') {
  if(!ui.sound) return;
  try {
    audioContext ||= new (window.AudioContext||window.webkitAudioContext)();
    audioContext.resume();
    const osc=audioContext.createOscillator(), gain=audioContext.createGain();
    osc.connect(gain); gain.connect(audioContext.destination);
    osc.frequency.setValueAtTime(type==='damage'?180:type==='win'?660:440,audioContext.currentTime);
    osc.frequency.exponentialRampToValueAtTime(type==='damage'?65:880,audioContext.currentTime+.18);
    gain.gain.setValueAtTime(.065,audioContext.currentTime);gain.gain.exponentialRampToValueAtTime(.001,audioContext.currentTime+.25);
    osc.start();osc.stop(audioContext.currentTime+.25);
  }catch{}
}
function acceptState(next) {
  if (achievementPlayer !== next.self.id) {
    achievementPlayer = next.self.id;
    achievementQueue.length = 0;
    clearTimeout(achievementTimer);
    achievementTimer = null;
    $('#achievement-toast').hidden = true;
    seenAchievements = new Set(JSON.parse(sessionStorage.getItem('zaizai-achievements:' + achievementPlayer) || '[]'));
  }
  let newAchievement = false;
  for (const item of next.achievements || []) {
    if (seenAchievements.has(item.id)) continue;
    seenAchievements.add(item.id);
    achievementQueue.push(item);
    newAchievement = true;
  }
  if (newAchievement) {
    sessionStorage.setItem('zaizai-achievements:' + achievementPlayer, JSON.stringify([...seenAchievements]));
    if (!achievementTimer) showNextAchievement();
  }
  const key=next.room?`${next.room.id}:${next.room.round}:${next.room.phase}`:'';
  const previous=state.room;
  if(key!==lastRound) {
    if(next.room?.phase==='selecting') {ui.move=null;ui.target=null;ui.interruptTarget=null;sound();}
    if(next.room?.phase==='reveal') sound(next.room.result?.hasDamage?'damage':'tick');
    if(next.room?.phase==='finished'&&next.room.result?.winnerId===self?.id) sound('win');
    if(next.room?.phase==='interrupt') {ui.interruptTarget=null;toast('全场已亮招！流星锤玩家现在可以选择封锁目标。');}
    if(previous?.id!==next.room?.id) {ui.move=null;ui.target=null;ui.emoteMenu=false;}
    lastRound=key;
  }
  state=next;self=next.self;timeOffset=next.serverTime-Date.now();
  scheduleEmoteExpiry(next.room);
  scheduleAnnouncementExpiry(next.room);
  if(tutorial&&state.room){tutorial=null;dialog.close();}
  if(document.activeElement?.matches('select')&&!canPatchSelection())deferredRender=true;
  else {deferredRender=false;render();}
  maybeJoinInvite();
}
function scheduleEmoteExpiry(room) {
  clearTimeout(emoteExpiryTimer);
  const pending=(room?.emotes||[]).filter(emote=>emote.sentAt+EMOTE_DURATION_MS>Date.now()+timeOffset);
  if(!pending.length)return;
  const expiresAt=Math.min(...pending.map(emote=>emote.sentAt+EMOTE_DURATION_MS));
  emoteExpiryTimer=setTimeout(()=>{patchEmotes();scheduleEmoteExpiry(state.room);},Math.max(0,expiresAt-Date.now()-timeOffset));
}
function scheduleAnnouncementExpiry(room) {
  clearTimeout(announcementExpiryTimer);
  const pending=(room?.announcements||[]).filter(item=>item.at+ANNOUNCEMENT_MS>Date.now()+timeOffset);
  if(!pending.length)return;
  const expiresAt=Math.max(...pending.map(item=>item.at+ANNOUNCEMENT_MS));
  announcementExpiryTimer=setTimeout(()=>{render();scheduleAnnouncementExpiry(state.room);},Math.max(0,expiresAt-Date.now()-timeOffset));
}
function emoteKey() {
  return JSON.stringify([(state.room?.emotes||[]).filter(emote=>emote.sentAt+EMOTE_DURATION_MS>Date.now()+timeOffset),ui.emoteMenu,ui.emoteBusy,ui.receiveEmotes,emoteReadyAt]);
}
function patchEmotes() {
  const room=state.room,layer=app.querySelector('.emote-layer'),controls=app.querySelector('.emote-controls');
  if(!room||!layer||!controls)return;
  const key=emoteKey();
  if(key===renderedEmotes)return;
  layer.outerHTML=renderEmoteBubbles(room,['selecting','interrupt','reveal'].includes(room.phase));
  controls.outerHTML=renderEmoteControls();
  renderedEmotes=key;
  tick();
}
async function sendEmote(text) {
  if(ui.emoteBusy||Date.now()<emoteReadyAt)return;
  ui.emoteBusy=true;emoteReadyAt=Date.now()+EMOTE_COOLDOWN_MS;patchEmotes();
  try {
    await api('/game/emote',{text});
    ui.emoteMenu=false;
    acceptState(await api('/state'));
  } catch(error) {toast(error.message);}
  finally {ui.emoteBusy=false;patchEmotes();}
}
async function login(name, account = false) {
  const data=await api('/session',account ? {account:true} : {name,token:typeof token==='string'?token:null});
  token=data.account?accountSession:data.token;self=data.self;moves=data.moves;reflectable=data.reflectable;resourceNames=data.resourceNames;
  if(data.account)sessionStorage.removeItem('zaizai-token');else sessionStorage.setItem('zaizai-token',token);
  const usePolling = location.hostname.endsWith('.trycloudflare.com');
  events?.close();
  acceptState(await api(usePolling?'/state?poll=1':'/state'));
  if (usePolling) {
    pollingStateKey=JSON.stringify({self:state.self,room:state.room,rooms:state.rooms,achievements:state.achievements});
    let closed=false, timer;
    const controller=new AbortController();
    events={close(){closed=true;clearTimeout(timer);controller.abort();}};
    const poll=async()=>{
      try {
        const response=await fetch('/api/state?poll=1',{headers:identityHeaders(),signal:AbortSignal.any([controller.signal,AbortSignal.timeout(10000)]),cache:'no-store'});
        if(response.status===401){events.close();token=null;self=null;state={rooms:[],room:null};sessionStorage.removeItem('zaizai-token');render();return;}
        if(!response.ok)throw new Error('State request failed');
        const next=await response.json();
        if(!closed){
          timeOffset=next.serverTime-Date.now();
          const key=JSON.stringify({self:next.self,room:next.room,rooms:next.rooms,achievements:next.achievements});
          if(key!==pollingStateKey){pollingStateKey=key;acceptState(next);}
          setConnection(true);
        }
      } catch(error) {if(!closed)setConnection(false);}
      if(!closed)timer=setTimeout(poll,500);
    };
    poll();
    return;
  }
  events=new EventSource(token===accountSession?'/api/events':`/api/events?token=${encodeURIComponent(token)}`);
  events.addEventListener('state',event=>{try{acceptState(JSON.parse(event.data));}catch(e){console.error(e);}});
  events.onopen=()=>setConnection(true);
  events.onerror=()=>{
    setConnection(false);
    if(token===accountSession&&events.readyState===EventSource.CLOSED)void api('/state').catch(()=>{});
  };
}
function setConnection(connected) {
  $('#connection').classList.toggle('offline',!connected);
  $('#connection span').textContent=connected?'已连接 · 实时同步':'连接中 · 自动重连';
}
function maybeJoinInvite() {
  if(inviteHandled||!self) return;
  const roomId=new URLSearchParams(location.search).get('room');
  inviteHandled=true;
  if(roomId&&!state.room) {history.replaceState({},'',location.pathname);command('/rooms/join',{roomId});}
}
function openModal(content, width='normal') {
  $('#modal-content').innerHTML=content;dialog.className=width;
  if(!dialog.open)dialog.showModal();
}
function modalHeader(eyebrow,title){return `<div class="modal-header"><div><span class="eyebrow">${eyebrow}</span><h2>${title}</h2></div><button class="icon-button" data-act="close-modal" aria-label="关闭弹窗">${icon('close')}</button></div>`;}
function costLabel(move) {
  const entries=Object.entries(move.cost);
  return entries.length?entries.map(([key,value])=>`${value} ${resourceNames[key]}`).join(' · '):'免费';
}
// Bold numbers inside rule descriptions, applied before esc() so entities stay intact.
const emphasized = value => esc(String(value??'').replace(/\d+/g,m=>'\x01'+m+'\x02')).replace(/\x01/g,'<b>').replace(/\x02/g,'</b>');
function disabled(value) {return value?'disabled':'';}

// Other players locking a move must not rebuild the arena or native controls.
function selectionKey(){
  const room=state.room;
  if(!self||room?.phase!=='selecting')return null;
  return JSON.stringify({self,room:{...room,submitted:null,ownAction:null,emotes:null},move:ui.move,target:ui.target,reflect:ui.reflect,sound:ui.sound,statusOpen:ui.statusOpen});
}
function canPatchSelection(){
  return renderedSelection!==null&&renderedSelection.key===selectionKey();
}
function validSelection(room,me){
  const move=moves[ui.move],target=room.players.find(p=>p.id===ui.target);
  return !!move&&ui.move!==me.bannedMove&&(!move.target||target?.hp>0)&&(!move.reflect||ui.reflect);
}
function patchSelection(){
  if(!canPatchSelection())return false;
  const room=state.room,me=room.players.find(p=>p.id===self.id);
  const submitted=new Set(room.submitted);
  for(const seat of app.querySelectorAll('.seat[data-id]')){
    const id=seat.dataset.id,player=room.players.find(p=>p.id===id);
    let bubble=seat.querySelector('.action-bubble.locked');
    if(submitted.has(id)&&!bubble){
      bubble=document.createElement('span');bubble.className='action-bubble locked';
      bubble.innerHTML=icon('lock',11)+' 已锁定';seat.prepend(bubble);
    }else if(!submitted.has(id)&&bubble)bubble.remove();
    const canTarget=me.hp>0&&!room.ownAction&&!!moves[ui.move]?.target&&id!==self.id&&player.hp>0;
    // Seats stay clickable at all times (status bar toggle); guard targeting via data-can-target.
    seat.dataset.canTarget=canTarget?'1':'0';
    seat.classList.toggle('targetable',canTarget);
    if(!canTarget)seat.querySelector('.target-check')?.remove();
  }
  const title=app.querySelector('.hud-timer-row h2');
  const heading=me.hp<=0?'正在观战':room.ownAction?'已锁定':'秘密选招';
  if(title.textContent!==heading)title.textContent=heading;
  const count=app.querySelector('.hud-timer-row p');
  const progress=room.players.filter(p=>p.hp>0&&submitted.has(p.id)).length+' / '+room.players.filter(p=>p.hp>0).length+' 已锁定';
  if(count.textContent!==progress)count.textContent=progress;
  const ownAction=JSON.stringify(room.ownAction);
  if(renderedSelection.ownAction!==ownAction){
    app.querySelector('.arena-controls').innerHTML=arsenal(room,me);
    const instruction=app.querySelector('.battle-instruction');
    instruction.textContent=room.ownAction||me.hp<=0?'序号逆时针排列 · 自己始终在最下方':room.players.filter(p=>p.hp>0).length===2?'选择招式 → 默认对手 → 锁定':'选择招式 → 点击目标 → 锁定';
    renderedSelection.ownAction=ownAction;
  }
  for(const button of app.querySelectorAll('.move-card')){
    if(button.disabled!==ui.busy)button.disabled=ui.busy;
  }
  const lock=app.querySelector('[data-act="submit-action"]');
  const lockDisabled=ui.busy||!validSelection(room,me);
  if(lock&&lock.disabled!==lockDisabled)lock.disabled=lockDisabled;
  patchEmotes();
  tick();
  return true;
}
function render() {
  const focused=document.activeElement;
  const focusId=focused?.id;const selectionStart=focused?.selectionStart;const selectionEnd=focused?.selectionEnd;
  const preserved=[...app.querySelectorAll('[data-preserve]')].map(el=>[el.id,el.value]);
  if(state.room?.phase==='selecting'&&!state.room.ownAction&&meAlive(state.room)&&moves[ui.move]?.target){
    const alive=state.room.players.filter(p=>p.hp>0&&!p.left);
    if(alive.length===2)ui.target=alive.find(p=>p.id!==self.id).id;
  }
  if(state.room?.phase==='selecting'&&!state.room.ownAction){
    const me=state.room.players.find(p=>p.id===self.id),move=moves[ui.move];
    if(move&&(me.bannedMove===ui.move||!Object.entries(move.cost).every(([key,n])=>(me[key]??0)>=n))){ui.move=null;ui.target=null;}
  }
  if(patchSelection())return;
  document.body.classList.toggle('in-room',!!self&&!!state.room);
  app.innerHTML=state.room?arenaPage(state.room):tutorial?tutorialPage():!self?landing():lobby();
  attachTutorialCatalog();
  const key=selectionKey();
  renderedSelection=key?{key,ownAction:JSON.stringify(state.room.ownAction)}:null;
  renderedEmotes=emoteKey();
  for(const [id,value] of preserved){const el=document.getElementById(id);if(el)el.value=value;}
  if(focusId&&document.getElementById(focusId)&&app.contains(document.getElementById(focusId))){
    const el=document.getElementById(focusId);el.focus({preventScroll:true});
    try{el.setSelectionRange(selectionStart,selectionEnd);}catch{}
  }
  $('#user-button').classList.toggle('hidden',!self);
  for (const kind of ['login', 'register']) {
    const link = $('#nav-account-' + kind);
    link.classList.toggle('hidden', !accountsEnabled || !self || token===accountSession || !!state.room || !!tutorial);
    link.href = accountHref(kind);
  }
  $('#user-button').innerHTML=self?`<span class="tiny-avatar">${avatar(0)}</span><span>${esc(self.name)}</span>`:'';
  document.title=state.room?`${state.room.name} · 仔仔竞技场`:'仔仔 · ZAIZAI ARENA';
  tick();
  window.ZaizaiFX?.sync({room:state.room,self,previewMove:ui.move,previewTarget:ui.target,interruptTarget:ui.interruptTarget});
}

function attachTutorialCatalog(){
  const sidebar=app.querySelector('.lobby-sidebar');
  if(!sidebar)return;
  const section=document.createElement('section');section.className='panel tutorial-catalog';
  section.innerHTML=`<span class="eyebrow">BEGINNER COURSE</span><h2>新手教程</h2><button class="tutorial-level" data-act="tutorial-start"><span class="tutorial-level-number">01</span><span class="tutorial-level-copy"><strong>关卡1：基础</strong><small>学习仔、锤与枪的基础策略</small></span>${icon('chevron',16)}</button>`;
  sidebar.prepend(section);
}
function startTutorial(){
  if(!self||state.room||ui.busy)return;
  tutorial={round:1,player:{hp:1,energy:0,hammers:0,guards:0},robot:{hp:1,energy:0,hammers:0,guards:0},playerMove:null,robotMove:null,result:null};
  dialog.close();render();
}
function tutorialMove(id){
  if(!tutorial||tutorial.result||state.room)return;
  if(tutorial.round===1){
    if(id!=='charge')return;
    tutorial.player.energy=1;tutorial.robot.energy=1;
    tutorial.round=2;tutorial.playerMove='charge';
    // Commit the robot's hidden choice before the player picks a response.
    tutorial.robotMove=Math.random()<.5?'charge':'guard';
    render();return;
  }
  if(!['hammer','gun'].includes(id))return;
  const {player,robot,robotMove}=tutorial;
  if(robotMove==='charge')robot.energy++;
  else robot.guards++;
  let explanation;
  if(id==='gun'){
    player.energy--;
    if(robotMove==='charge'){
      robot.hp--;explanation='枪消耗 1 个仔，命中正在出仔的机器人，造成 1 点伤害，成功击败对手。';
    }else explanation='枪消耗 1 个仔，但被机器人的防挡住，双方没有受到伤害。';
  }else{
    player.hammers++;
    if(robotMove==='guard'){
      robot.energy--;explanation='锤克制防，扣除机器人 1 个仔；它有仔，因此没有扣血。你同时获得 1 个锤。';
    }else explanation='机器人出仔，获得 1 个仔；锤不会伤害出仔的玩家，你获得 1 个锤。';
  }
  tutorial.playerMove=id;
  tutorial.result={title:robot.hp<=0?'击败机器人':id==='hammer'&&robotMove==='guard'?'成功扣除资源':'本次练习结束',explanation};
  render();showTutorialResult();
}
function tutorialPage(){
  const {round,player,robot,playerMove,robotMove,result}=tutorial;
  const labels={charge:'✦ 仔',hammer:'⚒ 锤',gun:'↗ 枪',guard:'◇ 防'};
  const stats=p=>`生命 ${p.hp} · 仔 ${p.energy} · 锤 ${p.hammers} · 防 ${p.guards}`;
  const previous=round===2&&!result;
  return `<section class="tutorial-page"><div class="tutorial-heading"><div><span class="eyebrow">BEGINNER COURSE · LEVEL 01</span><h1>关卡1：基础</h1></div><button class="text-button" data-act="tutorial-exit">${icon('exit',16)} 退出教程</button></div><div class="tutorial-board"><div class="tutorial-prompt"><span class="eyebrow">${round===2?'预判与应对':'积累资源'}</span><p>${round===2?'机器人将出仔或防。枪能打中出仔的玩家；锤能扣除防守者的仔，防守者无仔时才扣血。选择一招观察结算。':'双方均出仔，各获得 1 个仔，为后续招式积累资源。'}</p></div><div class="tutorial-arena"><div class="tutorial-player"><span class="tutorial-seat-label">你</span><span class="avatar-shell">${avatar(0)}</span><strong>${esc(self.name)}</strong><small>${stats(player)}</small>${playerMove?`<span class="tutorial-action ${playerMove}">${previous?'上回合 · ':''}${labels[playerMove]}</span>`:''}</div><div class="tutorial-arena-center"><span class="tutorial-vs">VS</span><span class="tutorial-round-label">第 ${round} 回合</span></div><div class="tutorial-player robot"><span class="tutorial-seat-label">机器人</span><span class="avatar-shell">${avatar(1,robot.hp<=0?'dead':'normal')}</span><strong>仔仔机器人</strong><small>${stats(robot)}</small>${round===2?`<span class="tutorial-action ${result?robotMove:'charge'}">${previous?'上回合 · '+labels.charge:labels[robotMove]}</span>`:''}</div></div><div class="tutorial-controls">${result?`<p class="tutorial-result-copy">${result.explanation}</p><div class="tutorial-result-actions"><button class="secondary-button" data-act="tutorial-replay">再来一次</button><button class="primary-button" data-act="tutorial-exit">退出新手教程</button></div>`:round===2?'<button class="move-card amber" data-act="tutorial-move" data-id="hammer"><span class="move-glyph">⚒</span><strong>锤</strong><span class="move-cost">预判机器人出防</span></button><button class="move-card red" data-act="tutorial-move" data-id="gun"><span class="move-glyph">↗</span><strong>枪</strong><span class="move-cost">消耗 1 仔 · 预判机器人出仔</span></button>':'<button class="move-card mint tutorial-charge" data-act="tutorial-move" data-id="charge"><span class="move-glyph">✦</span><strong>出仔，继续</strong><span class="move-cost">双方获得 1 个仔</span></button>'}</div></div></section>`;
}
function showTutorialResult(){
  const {result,robotMove}=tutorial;
  openModal(`${modalHeader('TRAINING MATCH',result.title)}<p class="modal-description">机器人出了${robotMove==='charge'?'仔':'防'}。${result.explanation}</p><div class="modal-actions"><button class="secondary-button" data-act="tutorial-replay">再来一次</button><button class="primary-button" data-act="tutorial-exit">退出新手教程</button></div>`);
}

function accountHref(kind) {
  const room = new URLSearchParams(location.search).get('room');
  return '/auth/' + kind + (room ? '?' + new URLSearchParams({ room }) : '');
}
function showGuestLogin(){
  openModal(`${modalHeader('GUEST LOGIN','游客登录')}<form id="login-form" aria-label="游客登录"><label class="field-label" for="nickname">临时昵称</label><input class="form-input" id="nickname" name="nickname" placeholder="你的临时昵称" maxlength="12" required autocomplete="nickname" autofocus><p class="modal-description">取个名字就能和朋友开玩。</p><button class="primary-button full-width" type="submit">进入大厅 ${icon('arrow',18)}</button></form>`);
}
function landing(){
  return `<section class="welcome"><div class="welcome-copy"><div class="pill"><i class="live-dot"></i> 随时开一局，朋友即对手</div><h1>蓄一手。<br>等一个<span class="accent">好时机<span class="title-star">✳</span></span>。</h1><p class="welcome-description">看似简单的出招，意想不到的反击。<br>叫上朋友，在这一回合，猜透彼此。</p><div class="login-card home-entry">${accountsEnabled?`<div class="home-entry-row"><a id="account-login" class="primary-button" href="${accountHref('login')}">玄天账号登录</a><a id="account-register" class="secondary-button" href="${accountHref('register')}">注册</a></div>`:''}<button type="button" class="secondary-button home-guest" data-act="guest-login">游客登录</button><div class="home-entry-row"><button class="secondary-button" type="button" data-act="rules">玩法手册</button><button class="secondary-button" type="button" data-act="tutorial-start">新手教程</button></div></div><div class="welcome-facts"><span>${icon('users',17)} 2–8 人同场</span><span>${icon('clock',17)} 同时出招</span><span>♧ 好友联机</span></div></div><div class="welcome-art"><div class="art-grid"></div><div class="art-orbit orbit-one"></div><div class="art-orbit orbit-two"></div><span class="art-coordinate">ARENA_001 / READY TO PLAY</span><span class="floating-tag tag-top">✦ 蓄力中…</span><div class="hero-mascot mascot-one">${avatar(0)}<span class="hero-name">仔仔 <i>READY</i></span></div><div class="hero-mascot mascot-two">${avatar(1)}<span class="hero-name">小蓝 <i>READY</i></span></div><div class="hero-mascot mascot-three">${avatar(2)}<span class="hero-name">橘子 <i>READY</i></span></div><div class="hero-burst">✹</div><span class="floating-tag tag-bottom">下一招，你猜？ ${icon('arrow',16)}</span><div class="art-caption"><span class="live-dot"></span> EVERY ROUND IS A MIND GAME.</div></div></section><section class="onboarding-strip"><div class="strip-heading"><span class="eyebrow">EASY TO PLAY. HARD TO PREDICT.</span><h2>三步，就入局。</h2></div><div><span class="step-number">01</span><h3>叫上你的搭子</h3><p>创建房间，分享链接，集合。</p></div><div><span class="step-number">02</span><h3>悄悄锁定招式</h3><p>蓄力、防御或攻击，同时亮招。</p></div><div><span class="step-number">03</span><h3>活到最后一刻</h3><p>见招拆招，成为最后的幸存者。</p></div></section>`;
}
function lobby(){
  const rooms=state.rooms.filter(r=>(ui.filter==='all'||['waiting','finished'].includes(r.phase))&&`${r.name} ${r.id} ${r.hostName}`.toLowerCase().includes(ui.search.toLowerCase()));
  const waiting=state.rooms.filter(r=>['waiting','finished'].includes(r.phase)&&r.count<r.capacity).length;
  return `<div class="page-heading"><div><span class="eyebrow">THE LOBBY</span><h1>游戏大厅<span class="heading-star">✳</span></h1><p>你好，${esc(self.name)}。找个房间，让这回合有点意思。</p></div><div class="page-heading-actions"><a class="secondary-button" href="/leaderboard">${icon('crown',17)} 天梯排行榜</a><button class="primary-button" data-act="create">${icon('plus')} 创建房间</button></div></div><div class="lobby-layout"><section class="room-list-section"><div class="section-toolbar"><div class="tabs"><button data-act="filter" data-value="all" class="${ui.filter==='all'?'active':''}">全部房间 <span>${state.rooms.length}</span></button><button data-act="filter" data-value="waiting" class="${ui.filter==='waiting'?'active':''}">等待加入 <span>${waiting}</span></button></div><label class="search-box">${icon('search',17)}<input id="search" data-preserve placeholder="搜索房间 / 房间号" value="${esc(ui.search)}" aria-label="搜索房间"></label></div><div class="rooms-grid">${rooms.length?rooms.map(roomCard).join(''):`<div class="empty-state"><span class="empty-illustration">${avatar(0)}</span><h2>${ui.search?'没有找到这个房间':'第一间房，等你来开'}</h2><p>${ui.search?'试试其他名字，或使用房间号加入。':'这里还很安静。创建一个房间，叫朋友来热闹一下。'}</p><button class="secondary-button" data-act="create">${icon('plus',17)} 创建你的房间</button></div>`}</div><div class="lobby-note"><span class="live-dot"></span> 房间状态实时更新 · 所有玩家准备后自动开局</div></section><aside class="lobby-sidebar"><section class="panel quick-join"><span class="eyebrow">GOT AN INVITE?</span><h2>朋友在等你？</h2><p>输入 6 位房间号，直接集合。</p><form id="join-form"><input id="join-code" data-preserve placeholder="例如 A1B2C3" maxlength="6" required autocomplete="off" aria-label="房间号"><button class="secondary-button" type="submit">加入房间 ${icon('arrow',17)}</button></form></section><section class="panel how-to"><span class="eyebrow">A LITTLE HEAD START</span><h2>第一回合，怎么出？</h2><div class="tip-move"><b class="move-mini mint">✦</b><div><strong>仔 · 先蓄力</strong><p>获得 1 个仔，解锁更多招式。</p></div></div><div class="tip-move"><b class="move-mini blue">◇</b><div><strong>防 · 稳一手</strong><p>预判攻击，挡住枪和火球。</p></div></div><div class="tip-move"><b class="move-mini amber">⚒</b><div><strong>锤 · 破防专家</strong><p>敲击防御，还能积攒流星锤。</p></div></div><button class="text-button accent" data-act="rules">查看全部 14 种招式 ${icon('arrow',16)}</button></section><div class="sidebar-quote">“再来一局，这次我肯定猜到。”<span>—— 每一个仔仔玩家</span></div></aside></div>`;
}
function roomCard(room,index){
  const playing=['selecting','interrupt','reveal'].includes(room.phase), full=room.count>=room.capacity;
  return `<article class="room-card"><div class="room-card-top"><span class="room-symbol" style="--room-color:${PALETTE[index%8]}">${['✳','◈','✹','⬡'][index%4]}</span><span class="status-pill ${playing?'playing':full?'full':''}"><i></i>${playing?'对局中':full?'已满员':'等待加入'}</span></div><h2>${esc(room.name)}</h2><p class="room-owner">${esc(room.hostName)} 的主场 <span>#${room.id}</span></p><div class="room-card-bottom"><span>${icon('users',17)} <b>${room.count}</b> / ${room.capacity}</span><button class="join-button" data-act="join" data-id="${room.id}" ${disabled(playing||full||ui.busy)}>${playing?`第 ${room.round} 回合`:full?'房间已满':'加入房间'} ${icon('arrow',16)}</button></div></article>`;
}
function arenaPage(room){
  const me=room.players.find(p=>p.id===self.id);
  const inGame=['selecting','interrupt','reveal'].includes(room.phase);
  const alive=room.players.filter(p=>p.hp>0);
  const host=room.hostId===self.id;
  const phaseNames={waiting:'等待玩家',selecting:'秘密选招',interrupt:'流星锤封锁',reveal:'亮招 · 结算',finished:'本局结束'};
  return `<div class="game-room"><div class="game-layout"><section class="battle-panel"><div class="battle-toolbar"><div class="battle-toolbar-main"><span class="battle-round"><i class="live-dot"></i> ${inGame?'ROUND '+String(room.round).padStart(2,'0'):'THE ARENA'} <b>/</b> ${inGame?alive.length+' 人存活':room.players.filter(p=>!p.left).length+' / '+room.capacity+' 人'} <small>${phaseNames[room.phase]}</small></span><span class="battle-instruction">${room.phase==='selecting'&&!room.ownAction&&me.hp>0?(alive.length===2?'选择招式 → 默认对手 → 锁定':'选择招式 → 点击目标 → 锁定'):room.phase==='interrupt'&&room.ownAction?.move==='meteor'?'点击头像选择封锁目标（包括自己）':'序号逆时针排列 · 自己始终在最下方'}</span></div><div class="battle-room-tools"><span class="battle-room-name" title="${esc(room.name)}">${esc(room.name)}</span>${!inGame&&host?'<select id="capacity-select" aria-label="调整房间人数" '+disabled(ui.busy)+'>'+Array.from({length:7},(_,i)=>i+2).map(n=>'<option value="'+n+'" '+(n===room.capacity?'selected':'')+' '+disabled(n>0&&n<room.players.filter(p=>!p.left).length)+'>'+n+' 人</option>').join('')+'</select>':''}<button class="icon-button" data-act="sound" title="${ui.sound?'关闭':'开启'}音效" aria-label="${ui.sound?'关闭':'开启'}音效">${icon(ui.sound?'sound':'mute')}</button><button class="icon-button" data-act="invite" title="邀请朋友" aria-label="邀请朋友">${icon('copy')}</button><button class="icon-button" data-act="leave" title="退出房间" aria-label="退出房间">${icon('exit')}</button></div></div><div class="arena ${room.phase==='reveal'&&room.result?.hasDamage?'arena-damage':''}"><button class="arena-panel-button" data-act="show-leaderboard">${icon('trophy',15)} 排行榜</button><button class="history-button" data-act="show-history">${icon('clock',15)} 战况记录</button><div class="arena-circle circle-outer"></div><div class="arena-circle circle-inner"></div><div class="arena-cross horizontal"></div><div class="arena-cross vertical"></div><span class="arena-wordmark">ZAIZAI / ARENA</span>${renderSeats(room,inGame)}  ${renderEmoteControls()}${renderAnnouncements(room)}<div class="arena-hud">${renderCenter(room,me)}</div><div class="arena-controls">${inGame?arsenal(room,me):`<div class="center-welcome"><span class="center-symbol">✳</span><h2>${room.phase==='finished'?'好戏，还可以再来一场':'人齐了，就开场'}</h2><p>所有在房玩家准备后自动开局</p><button class="${me.ready?'secondary-button prepared':'primary-button'}" data-act="ready" ${disabled(ui.busy)}>${icon(me.ready?'check':'arrow',16)} ${me.ready?'已准备 · 点击取消':'我准备好了'}</button></div>`}</div></div><div class="battle-caption"><span>↶ 序号从小到大 · 逆时针环绕</span><span class="match-progress">第 ${room.gameNumber||1} 局 · ${inGame?'第 '+room.round+' 回合':'全员准备自动开局'}</span><div class="battle-caption-actions"><button class="text-button" data-act="rules">全部招式 ${icon('arrow',12)}</button></div></div></section></div></div>`;
}

function roomPage(room){
  const me=room.players.find(p=>p.id===self.id);
  const inGame=['selecting','interrupt','reveal'].includes(room.phase);
  const alive=room.players.filter(p=>p.hp>0);
  const phaseNames={waiting:'等待玩家',selecting:'秘密选招',interrupt:'流星锤封锁',reveal:'亮招 · 结算',finished:'本局结束'};
  return `<div class="game-room"><div class="room-heading"><div class="room-heading-left"><button class="icon-button back-button" data-act="leave" aria-label="返回大厅">${icon('exit')}</button><div><div class="room-breadcrumb">游戏大厅 ${icon('chevron',12)} <span>房间 #${room.id}</span></div><h1>${esc(room.name)} <span class="status-pill ${inGame?'playing':''}"><i></i>${phaseNames[room.phase]}</span></h1></div></div><div class="room-tools"><button class="icon-button" data-act="sound" title="${ui.sound?'关闭':'开启'}音效" aria-label="${ui.sound?'关闭':'开启'}音效">${icon(ui.sound?'sound':'mute')}</button><button class="secondary-button small" data-act="invite">${icon('copy',16)} 邀请朋友</button></div></div><div class="game-layout"><section class="battle-panel"><div class="battle-toolbar"><span><i class="live-dot"></i> ${inGame?'ROUND '+String(room.round).padStart(2,'0'):'THE ARENA'} <b>/</b> ${inGame?alive.length+' 人存活':room.players.filter(p=>!p.left).length+' / '+room.capacity+' 位玩家'}</span><span class="battle-instruction">${room.phase==='selecting'&&!room.ownAction&&me.hp>0?'选择招式 → 点击目标 → 锁定':room.phase==='interrupt'&&room.ownAction?.move==='meteor'?'点击头像选择封锁目标（包括自己）':'序号逆时针排列 · 自己始终在最下方'}</span></div><div class="arena ${room.phase==='reveal'&&room.result?.hasDamage?'arena-damage':''}"><div class="arena-circle circle-outer"></div><div class="arena-circle circle-inner"></div><div class="arena-cross horizontal"></div><div class="arena-cross vertical"></div><span class="arena-wordmark">ZAIZAI / ARENA</span>${renderSeats(room,inGame)}<div class="arena-hud">${renderCenter(room,me)}</div><div class="arena-controls">${inGame?arsenal(room,me):`<div class="center-welcome"><span class="center-symbol">✳</span><h2>${room.phase==='finished'?'好戏，还可以再来一场':'人齐了，就开场'}</h2><p>所有在房玩家准备后自动开局</p><button class="${me.ready?'secondary-button prepared':'primary-button'}" data-act="ready" ${disabled(ui.busy)}>${icon(me.ready?'check':'arrow',16)} ${me.ready?'已准备 · 点击取消':'我准备好了'}</button></div>`}</div></div><div class="battle-caption"><span>↶ 序号从小到大 · 逆时针环绕</span><span>第 ${room.gameNumber||1} 局 · ${inGame?'第 '+room.round+' 回合':'全员准备自动开局'}</span><button class="text-button" data-act="rules">全部招式 ${icon('arrow',12)}</button></div></section><aside class="battle-sidebar">${inGame?combatSidebar(room,me):waitingSidebar(room,me)}</aside></div></div>`;
}
function playerStatus(player,open){
  const extra='<span class="seat-extra'+(open?'':' hidden')+'"><span class="seat-resources">圣盾 '+(player.shields??0)+' · 锤 '+(player.hammers??0)+' · 防 '+(player.guards??0)+'</span>'+(player.bannedMove?'<span class="seat-ban">雪崩禁用：'+esc(moves[player.bannedMove]?.name||player.bannedMove)+'</span>':'')+'</span>';
  return '<span class="seat-vitals"><span class="heart">♥</span> '+Math.max(0,player.hp)+' <span class="seat-dot">·</span> ✦ '+player.energy+'</span><span class="seat-toggle" aria-hidden="true">其他资源：'+(open?'▾':'▸')+'</span>'+extra;
}
function revealedMove(room,action){
  let label=moves[action.move]?.name||action.move;
  if(action.reflect)label+='：'+(moves[action.reflect]?.name||action.reflect);
  else if(action.target&&Object.keys(room.actions||{}).length>2)label+=' → '+(room.players.find(p=>p.id===action.target)?.name||'已离场玩家');
  return label;
}
function renderActionTable(room){
  const players=[...room.players].sort((a,b)=>a.seat-b.seat),slots=players.length;
  if(!slots)return '';
  const selfIndex=Math.max(0,players.findIndex(p=>p.id===self.id));
  const density=(Math.min(slots,8)-2)/6,orbitX=22+density*2,orbitY=15-density*1.5;
  const width=Math.round(92-density*28),height=Math.round(66-density*20),font=Math.round(14-density*2);
  const actions=players.map((p,i)=>{
    const action=room.actions?.[p.id];
    if(!action)return '';
    const angle=Math.PI/2-(i-selfIndex)/slots*Math.PI*2;
    const x=50+Math.cos(angle)*orbitX,y=50+Math.sin(angle)*orbitY;
    const muted=room.result?.muted?.includes(p.id);
    const frozen=room.phase==='reveal'&&!!room.result?.avalanche;
    const description=revealedMove(room,action);
    const status=[action.automatic?'自动':'',muted?'封锁':''].filter(Boolean).join(' · ');
    const textLength=[...description].length;
    const expanded=description.includes('→');
    const actionWidth=width+(expanded&&slots<=4?Math.min(90,24+Math.max(0,textLength-8)*5):0);
    const lineCapacity=Math.max(2,Math.floor((actionWidth-12)/(font*.9)));
    const textLines=expanded?Math.max(1,Math.ceil(textLength/lineCapacity)):1;
    const actionHeight=height+(expanded?4+Math.max(0,textLines-1)*Math.ceil(font*1.05):0);
    return `<span class="table-action ${moves[action.move]?.color||''} ${muted?'muted':''} ${expanded?'expanded':''} ${frozen?'is-frozen':''}" data-player-id="${p.id}" title="${p.seat+1}号 · ${esc(description)}${status?' · '+status:''}" aria-label="${p.seat+1}号：${esc(description)}${status?' · '+status:''}" style="left:${x}%;top:${y}%;--table-action-width:${actionWidth}px;--table-action-height:${actionHeight}px;--table-action-font:${font}px;--table-action-lines:${textLines}"><span class="table-action-seat">${p.seat+1}号${status?` · ${esc(status)}`:''}</span><span class="table-action-icon">${esc(moves[action.move]?.icon||'')}</span><span class="table-action-move">${esc(description)}</span></span>`;
  }).join('');
  return `<div class="action-table" aria-label="本回合已公开招式">${actions}</div>`;
}
function seatRating(player){
  if(!player.registered) return '<span class="seat-rating guest">游客</span>';
  const value=Number.isInteger(player.rating)?player.rating:'—';
  const label=player.ratingPending?'天梯分更新中（显示上次确认分数）':value==='—'?'天梯分暂不可用':'天梯分';
  return '<span class="seat-rating'+(player.ratingPending?' pending':'')+'" title="'+label+'" aria-label="'+label+'：'+value+'">'+value+(player.ratingPending?'…':'')+'</span>';
}
function renderSeats(room,inGame){
  const players=[...room.players].filter(p=>inGame||!p.left).sort((a,b)=>a.seat-b.seat);
  const slots=inGame?players.length:Math.max(room.capacity,players.length);
  const selfIndex=Math.max(0,players.findIndex(p=>p.id===self.id));
  return Array.from({length:slots},(_,i)=>{
    // CSS y points down: decreasing angles draw increasing numbers counterclockwise.
    const angle=Math.PI/2-(i-selfIndex)/slots*Math.PI*2;
    const x=50+Math.cos(angle)*39,y=50+Math.sin(angle)*36;
    const p=players[i];
    if(!p)return `<div class="seat empty-seat" style="left:${x}%;top:${y}%"><span class="avatar-shell empty-avatar">${icon('plus',20)}</span><span>等待加入</span></div>`;
    const isMe=p.id===self.id,dead=inGame&&p.hp<=0;
    const canTarget=meAlive(room)&&((room.phase==='selecting'&&!room.ownAction&&moves[ui.move]?.target&&!isMe&&!dead)||(room.phase==='interrupt'&&room.ownAction?.move==='meteor'&&!room.interruptSubmitted.includes(self.id)&&!dead));
    const selected=inGame&&(room.phase==='interrupt'?ui.interruptTarget:ui.target)===p.id;
    const muted=inGame&&room.result?.muted?.includes(p.id);
    const delta=room.phase==='reveal'?room.result?.changes?.[p.id]:null;
    let bubble='';
    if(!inGame)bubble=`<span class="action-bubble readiness-bubble ${p.ready?'ready-bubble':'not-ready-bubble'}" data-ready="${p.ready}">${icon(p.ready?'check':'clock',11)} ${p.ready?'已准备':'未准备'}</span>`;
    else if(room.phase==='selecting'&&room.submitted.includes(p.id))bubble=`<span class="action-bubble locked">${icon('lock',11)} 已锁定</span>`;
    return `<button class="seat ${isMe?'is-me':''} ${dead?'is-dead':''} ${canTarget?'targetable':''} ${selected?'target-selected':''} ${muted?'is-muted':''}" style="left:${x}%;top:${y}%;--player-color:${PALETTE[p.seat%8]}" data-act="target" data-id="${p.id}" data-seat="${p.seat+1}" data-can-target="${canTarget?1:0}" aria-label="${p.seat+1}号 ${esc(p.name)}${isMe?'，你':''}${dead?'，已阵亡':inGame?'，生命 '+p.hp:p.ready?'，已准备':'，未准备'}">${bubble}<span class="avatar-shell">${avatar(p.seat,dead?'dead':'normal')}${room.hostId===p.id?'<span class="host-badge" title="房主">'+icon('crown',12)+'</span>':''}${!p.connected?'<span class="disconnected-badge" title="连接中">!</span>':''}${selected&&canTarget?'<span class="target-check">'+icon('check',12)+'</span>':''}</span><span class="seat-name"><span class="seat-label"><span class="seat-number">${p.seat+1}号</span> ${esc(p.name)} ${isMe?'<b>你</b>':''}</span>${seatRating(p)}</span><span class="seat-detail" data-act="toggle-status" data-id="${p.id}" title="展开 / 收起状态栏">${playerStatus(p,!!ui.statusOpen[p.id])}</span>${delta?.damage?'<span class="damage-float">−'+delta.damage+' ♥</span>':''}${delta?.healing?'<span class="heal-float">+'+delta.healing+' ♥</span>':''}</button>`;
  }).join('')+(['interrupt','reveal'].includes(room.phase)?renderActionTable(room):'')+renderEmoteBubbles(room,inGame);
}
function renderEmoteBubbles(room,inGame){
  const visible=(room.emotes||[]).filter(emote=>emote.playerId!==self.id&&Date.now()+timeOffset<emote.sentAt+EMOTE_DURATION_MS&&ui.receiveEmotes);
  const players=[...room.players].filter(p=>inGame||!p.left).sort((a,b)=>a.seat-b.seat);
  const slots=inGame?players.length:Math.max(room.capacity,players.length);
  if(!slots)return '<div class="emote-layer" aria-live="polite"></div>';
  const selfIndex=Math.max(0,players.findIndex(p=>p.id===self.id));
  const bubbles=visible.map(emote=>{
    const index=players.findIndex(p=>p.id===emote.playerId);
    if(index<0)return '';
    const angle=Math.PI/2-(index-selfIndex)/slots*Math.PI*2;
    const x=50+Math.cos(angle)*39,y=50+Math.sin(angle)*36;
    return `<span class="emote-bubble ${x<=50?'emote-right':'emote-left'}" style="left:${x}%;top:${y}%">${esc(emote.text)}</span>`;
  }).join('');
  return `<div class="emote-layer" aria-live="polite">${bubbles}</div>`;
}
function renderEmoteControls(){
  const remaining=Math.max(0,Math.ceil((emoteReadyAt-Date.now())/1000));
  const ownEmote=[...(state.room?.emotes||[])].reverse().find(emote=>emote.playerId===self.id&&Date.now()+timeOffset<emote.sentAt+EMOTE_DURATION_MS);
  return `<div class="emote-controls" style="left:calc(50% + 37px);top:calc(86% - 37px)" data-menu-open="${ui.emoteMenu}">${ownEmote?`<span class="emote-bubble emote-own-bubble" aria-live="polite">${esc(ownEmote.text)}</span>`:''}<button class="emote-launcher" data-act="toggle-emote-menu" aria-label="发送表情" aria-expanded="${ui.emoteMenu}" title="发送表情">☺</button>${ui.emoteMenu?`<div class="emote-menu" role="group" aria-label="选择表情">${EMOTES.map(text=>`<button class="emote-option" data-act="send-emote" data-text="${text}" ${disabled(ui.emoteBusy||remaining>0)}>${esc(text)}</button>`).join('')}<button class="emote-receive" data-act="toggle-emote-receive">${ui.receiveEmotes?'屏蔽其他人的表情':'恢复显示其他人的表情'}</button><span class="emote-cooldown"${remaining?'':' hidden'}>还需 ${remaining} 秒</span></div>`:''}</div>`;
}
function meAlive(room){return room.players.some(p=>p.id===self.id&&p.hp>0);}
// Screen broadcasts: only the headline inside the quotes, sized as large as the arena allows.
function activeAnnouncements(room=state.room){
  return (room?.announcements||[]).filter(item=>Date.now()+timeOffset-item.at<ANNOUNCEMENT_MS);
}
function announcing(){return activeAnnouncements().length>0;}
function renderAnnouncements(room){
  const items=activeAnnouncements(room);
  if(!items.length){renderedAnnouncementKey='';return '';}
  const key=items.map(item=>item.id).join('|');
  const animate=key!==renderedAnnouncementKey;
  renderedAnnouncementKey=key;
  return `<div class="arena-announcement${animate?'':' announce-static'}" role="status" aria-live="assertive">${items.map(item=>`<span>${esc(item.text)}</span>`).join('')}</div>`;
}
function renderCenter(room,me){
  if(room.phase==='waiting')return '<span class="eyebrow">WAITING FOR PLAYERS</span><h2>等待开场</h2><span class="center-badge">'+room.players.filter(p=>p.ready&&!p.left).length+' / '+room.players.filter(p=>!p.left).length+' 已准备</span>';
  if(room.phase==='finished'){
    const result=room.lastMatch;
    return '<span class="eyebrow">MATCH '+room.gameNumber+' / FINISHED</span><h2 class="final-winner">'+(result?.winnerId?'♛ '+esc(result.winnerName)+' 获胜！':'◇ 本局平局')+'</h2><p>结果已锁定 · 共 '+(result?.round||room.round)+' 回合</p><span class="center-badge">'+room.players.filter(p=>p.ready&&!p.left).length+' / '+room.players.filter(p=>!p.left).length+' 已准备再来</span>';
  }
  if(room.phase==='selecting')return '<span class="eyebrow">ROUND '+String(room.round).padStart(2,'0')+'</span><div class="hud-timer-row"><span class="center-timer" data-timer>15</span><div><h2>'+(me.hp<=0?'正在观战':room.ownAction?'已锁定':'秘密选招')+'</h2><p>'+room.submitted.filter(id=>room.players.some(p=>p.id===id&&p.hp>0)).length+' / '+room.players.filter(p=>p.hp>0).length+' 已锁定</p></div></div>';
  if(room.phase==='interrupt')return '<span class="eyebrow">INTERRUPT PHASE</span><h2>✹ 流星锤封锁</h2><span class="center-badge"><span data-timer>12</span>s 后自动结算</span>';
  return '<span class="eyebrow">ROUND '+String(room.round).padStart(2,'0')+' / REVEAL</span><h2>'+(room.result?.finished?(room.lastMatch?.winnerId?'♛ '+esc(room.lastMatch.winnerName)+' 获胜！':'◇ 本局平局'):room.result?.hasDamage?'⚔ 交锋已结算':'✦ 无人受伤')+'</h2><span class="center-badge"><span data-timer>2</span>s 后'+(room.result?.finished?'进入准备':'进入下一回合')+'</span>';
}
function waitingSidebar(room,me){
  const members=room.players.filter(p=>!p.left),host=room.hostId===self.id;
  return `<section class="panel room-settings"><div class="panel-title-row"><h2>${room.phase==='finished'?'再来一局':'房间设置'}</h2><span class="eyebrow">${host?'HOST':'PLAYER'}</span></div><div class="setting-row"><span>房间人数</span>${host?'<select id="capacity-select" aria-label="调整房间人数" '+disabled(ui.busy)+'>'+Array.from({length:7},(_,i)=>i+2).map(n=>'<option value="'+n+'" '+(n===room.capacity?'selected':'')+' '+disabled(n<members.length)+'>'+n+' 人</option>').join('')+'</select>':'<b>'+room.capacity+' 人</b>'}</div><div class="setting-row"><span>准备进度</span><b>${members.filter(p=>p.ready).length} / ${members.length}</b></div><button class="${me.ready?'secondary-button prepared':'primary-button'} full-width" data-act="ready" ${disabled(ui.busy)}>${icon(me.ready?'check':'arrow',16)} ${me.ready?'已准备 · 点击取消':room.phase==='finished'?'准备，再来一局':'我准备好了'}</button><p class="helper-text">${members.length<2?'邀请至少一位朋友开始吧。':'所有在房玩家准备后自动开局。'}</p></section>${logPanel(room)}${leaderboardPanel(room)}`;
}
function combatSidebar(room,me){
  const action=room.ownAction;
  return `<section class="panel my-status"><div class="panel-title-row"><h2>我的状态</h2><span class="status-pill ${me.hp<=0?'full':''}"><i></i>${me.hp<=0?'观战中':'存活'}</span></div><div class="resource-grid"><div><span class="heart">♥</span><b>${Math.max(me.hp,0)}</b><small>生命</small></div><div><span class="mint-text">✦</span><b>${me.energy}</b><small>仔</small></div><div><span class="amber-text">⚒</span><b>${me.hammers}</b><small>锤</small></div><div><span class="blue-text">⬡</span><b>${me.shields}</b><small>圣盾</small></div></div><div class="turn-status">${icon(action?'lock':'clock',16)} ${me.hp<=0?'本局已阵亡，等待下一局':room.phase==='selecting'?action?`已锁定：${esc(moves[action.move].name)}${action.target?' → '+esc(room.players.find(p=>p.id===action.target)?.name):''}`:`等待出招 · ${room.submitted.length}/${room.players.filter(p=>p.hp>0).length} 已锁定`:room.phase==='interrupt'?'流星锤封锁阶段':'本回合已结算'}</div></section>${logPanel(room)}${leaderboardPanel(room)}`;
}
function logPanel(room){
  const entries=room.history||[];
  return '<section class="panel battle-log"><div class="panel-title-row"><h2>战况速递</h2><span class="eyebrow">历史战报</span></div><div class="log-content">'+(entries.length?entries.map(entry=>'<div class="log-round"><span>第 '+(entry.gameNumber||room.gameNumber)+' 局 · ROUND '+String(entry.round).padStart(2,'0')+'</span>'+entry.logs.map(l=>'<p class="log-entry log-'+l.type+'"><i>'+({damage:'↗',death:'×',block:'◇',reflect:'↩',heal:'♥',gain:'✦',avalanche:'❄',mute:'✹',clash:'⚔',drain:'⚒'}[l.type]||'·')+'</i><span>'+esc(l.text)+'</span></p>').join('')+'</div>').join(''):'<div class="empty-log"><span>⌁</span><p>交锋之后，自有答案。</p><small>已结算的回合战报会自动记录于此。</small></div>')+'</div></section>';
}
function leaderboardPanel(room){
  const result=room.lastMatch,current=result?.gameNumber===room.gameNumber;
  return '<section class="panel leaderboard"><div class="panel-title-row"><h2>排行榜</h2><span class="eyebrow">房间累计胜场</span></div>'+(result?'<div class="match-result" data-game="'+result.gameNumber+'"><span>第 '+result.gameNumber+' 局'+(current?' · 本局结果':' · 上局结果')+'</span><strong>'+(result.winnerId?'♛ '+esc(result.winnerName)+' 获胜':'◇ 平局')+'</strong><small>'+result.round+' 回合 · 结果已锁定</small></div>':'<p class="ranking-note">每局结束实时更新，重新开局继续累计。</p>')+'<ol class="ranking-list">'+(room.leaderboard||[]).map((p,i)=>'<li class="'+(p.id===self.id?'ranking-self':'')+'" data-player="'+p.id+'"><span class="rank-number">'+String(i+1).padStart(2,'0')+'</span><span class="rank-name">'+esc(p.name)+(p.id===self.id?' <b>你</b>':'')+(!p.present?' <small>已离开</small>':'')+'</span><strong class="rank-wins">'+p.wins+' <small>胜</small></strong></li>').join('')+'</ol></section>';
}
function arsenal(room,me){
  if(me.hp<=0)return '<section class="spectator-banner"><span>'+avatar(me.seat,'dead')+'</span><div><h2>正在观战</h2><p>你已阵亡，本局无法操作。<br>结束后准备即可重新加入。</p></div></section>';
  if(room.phase==='interrupt'){
    const can=room.ownAction?.move==='meteor'&&!room.interruptSubmitted.includes(self.id);
    return '<section class="interrupt-panel"><span class="eyebrow">METEOR HAMMER</span><h2>'+(can?'封锁谁的招式？':'等待流星锤封锁')+'</h2><p>'+(can?'必须选择一名存活玩家，可选自己；超时封锁右侧相邻存活玩家。':'全部招式已亮出，封锁结束后结算。')+'</p>'+(can?'<div class="interrupt-controls"><span>'+(ui.interruptTarget?'目标：'+esc(room.players.find(p=>p.id===ui.interruptTarget)?.name):'请选择封锁目标')+'</span><button class="primary-button" data-act="interrupt" '+disabled(!ui.interruptTarget||ui.busy)+'>确认封锁 '+icon('arrow',13)+'</button></div>':'<span class="center-badge">'+(room.interruptSubmitted.includes(self.id)?'已确认':'等待选择')+'</span>')+'</section>';
  }
  if(room.phase==='reveal')return '';
  if(room.ownAction){
    const move=moves[room.ownAction.move],target=room.players.find(p=>p.id===room.ownAction.target);
    return '<section class="locked-selection '+move.color+'"><span class="move-glyph">'+move.icon+'</span><span class="eyebrow">MOVE LOCKED</span><h2>已锁定 · '+esc(move.name)+'</h2><p>'+(target?'目标：'+esc(target.name):room.ownAction.reflect?'反弹：'+esc(moves[room.ownAction.reflect].name):'等待其他玩家出招')+'</p><span class="center-badge">'+icon('lock',11)+' 全员锁定后同时亮招</span></section>';
  }
  const selectedMove=moves[ui.move];
  const valid=validSelection(room,me);
  const available=Object.entries(moves).filter(([id,move])=>id!==me.bannedMove&&Object.entries(move.cost).every(([key,n])=>(me[key]??0)>=n));
  return '<section class="arsenal'+(available.length>6?' many-moves':'')+'"><div class="moves-grid">'+available.map(([id,move])=>'<button class="move-card '+move.color+' '+(ui.move===id?'selected':'')+'" data-act="move" data-id="'+id+'" '+disabled(ui.busy)+' title="'+esc(move.description)+'" aria-pressed="'+(ui.move===id)+'"><span class="move-glyph">'+move.icon+'</span><strong>'+move.name+'</strong><span class="move-cost">'+costLabel(move)+'</span></button>').join('')+'</div><div class="action-bar">'+(selectedMove?.reflect?'<select id="reflect-select" aria-label="金盾反弹招式">'+reflectable.map(id=>'<option value="'+id+'" '+(id===ui.reflect?'selected':'')+'>反弹 · '+moves[id].name+'</option>').join('')+'</select>':'')+'<button class="primary-button lock-button" data-act="submit-action" '+disabled(!valid||ui.busy)+'>'+icon('lock',15)+' 锁定招式</button></div></section>';
}

async function showRules(){
  try { await rulesReady; } catch { toast('玩法加载失败，请检查连接后重试。'); return; }
  openModal(`${modalHeader('THE PLAYBOOK','见招拆招 · 玩法手册')}<div class="rules-intro"><p>初始 <b>1 点生命</b>，生命无上限。所有人同时选择招式、同时结算。生命 ≤ 0 即阵亡，最后一名幸存者获胜；同时全部阵亡为平局。</p><div><span>✦ 仔</span><span>⚒ 锤</span><span>⬡ 圣盾</span><span>◇ 防</span><small>四种资源独立累积，用于支付不同招式。</small></div></div><div class="rules-moves">${Object.entries(moves).map(([,move])=>`<div class="rule-move"><span class="move-mini ${move.color}">${move.icon}</span><div><strong>${move.name}</strong><span class="rule-cost">${costLabel(move)}</span><p>${emphasized(move.description)}</p></div></div>`).join('')}</div><div class="rules-notes"><h3>每回合如何推进</h3><p>选招最多 15 秒，所有存活玩家锁定后立即亮招。超时自动使用「仔」；若「仔」被雪崩禁用，则自动使用「防」。有人使用流星锤时，先留出 12 秒选择封锁目标，必须选择一名存活玩家（可选自己），不能跳过；超时未确认时默认封锁右侧相邻存活玩家，跳过阵亡或离场者，末位绕回首位，再统一结算。</p><p>无人受伤展示 2 秒；有人受到实际伤害展示 5 秒，随后自动进入下一回合。阵亡玩家只能观战。对局结束后，所有在房玩家再次准备即可开新局。</p><h3>雪崩与防</h3><p>每次有效使用防获得 1 个防，雪崩消耗 3 个防。雪崩本回合不禁招：从下回合起，施放者禁用防，其他玩家各自禁用施放回合所选招式，持续到新的有效雪崩整体覆盖旧限制。限制不随施放者阵亡或离房消失，新一局重置。</p><p>同回合多人施放雪崩时合并为一次覆盖：所有有效施放者禁用防，其他玩家禁用各自所选招式。被流星锤封锁的雪崩仍消耗防，但不覆盖限制；被封锁的防不获得防次数。头像下方公开展示生命、仔、圣盾、锤与防的当前数量，以及雪崩禁用的招式。</p><h3>锤带盾与多锤结算</h3><p>锤带盾消耗 1 个圣盾，需指定一名其他存活玩家，同时具备锤和防的防御效果。锤与锤带盾都能敲击使用防或锤带盾的目标；每把锤分别结算，有仔扣 1 仔，无仔扣 1 生命。例如 1 个仔被 3 把锤指定，扣 1 仔和 2 生命。</p><p>锤带盾是独立招式，增加 1 次锤，不增加防，也不视为使用圣盾。雪崩禁用锤或防时仍可选择锤带盾；只有禁用锤带盾本身才不能选择。被流星锤封锁后仍消耗圣盾，但攻击和防御效果失效。</p><h3>边界规则说明</h3><p>火球的相邻玩家按环形站位中的存活顺序计算，去重且不伤及使用者。互相命中的有点数攻击逐对比较，低点数只对该对手失效，同点数对彼此的攻击抵消，双方不因此受伤；群攻对其他目标仍照常结算。</p><p>所有消耗先扣除，再结算效果；生命回复与伤害同时结算。天使与黑天使生效时，本回合累计受到的伤害至多 1 点；被流星锤封锁时不回复生命，也失去伤害上限保护。明确的反弹效果优先于攻击点数比较。反弹最多一次，反弹回来的攻击仍可被原施法者的防御抵挡。流星锤只对仍生效的圣盾和金盾造成 1 点破盾伤害；封锁对方的盾后不触发破盾，封锁自己则流星锤攻击失效；多把流星锤的封锁同时生效，封锁已选定后不会互相撤销，但被封锁招式的其他效果全部失效。</p><p>离线保留席位 60 秒，可刷新重连；超时后自动离房，对局中视为弃权。人数上限由房主在非对局期间调整，实际人数至少 2 人且全员准备就能开局。</p></div>`, 'wide');
}
function showCreate(){
  openModal(`${modalHeader('YOUR ROOM, YOUR GAME','开个房间，等朋友来')}<form id="create-form"><label class="field-label" for="room-name">房间名称 <span>最多 20 字</span></label><input class="form-input" id="room-name" name="name" maxlength="20" placeholder="${esc(self.name)}的房间" autocomplete="off"><label class="field-label" for="room-capacity">房间人数 <span>房主可在开局前调整</span></label><select class="form-input" id="room-capacity" name="capacity">${Array.from({length:7},(_,i)=>i+2).map(n=>`<option value="${n}" ${n===4?'selected':''}>${n} 人</option>`).join('')}</select><div class="create-note">${icon('users',18)} 2 人起玩，全员准备后自动开始。</div><button class="primary-button full-width" type="submit">创建房间 ${icon('arrow',18)}</button></form>`);
}
async function copyText(value,success){
  try{await navigator.clipboard.writeText(value);toast(success);}catch{
    openModal(`${modalHeader('INVITE YOUR FRIENDS','复制后发给朋友')}<p class="helper-text">浏览器限制了自动复制，请长按或选中下方内容手动复制。</p><input class="form-input" id="manual-copy" value="${esc(value)}" readonly aria-label="邀请信息">`);
    $('#manual-copy').select();
  }
}
function showLeave(){
  if(!['selecting','interrupt','reveal'].includes(state.room?.phase))return command('/rooms/leave');
  openModal(`${modalHeader('LEAVE THE ARENA','要先离开战场吗？')}<p class="modal-description">本局离开将视为弃权，无法重新加入正在进行的对局。</p><div class="modal-actions"><button class="secondary-button" data-act="close-modal">继续对局</button><button class="danger-button" data-act="confirm-leave">离开房间</button></div>`);
}
document.addEventListener('click',async event=>{
  const el=event.target.closest('[data-act]');if(!el||el.disabled)return;
  const act=el.dataset.act,id=el.dataset.id;
  // Screen broadcasts lock every play action while they are on screen.
  if(announcing()&&act!=='close-modal')return;
  if(act==='close-modal')return dialog.close();
  if(act==='tutorial-start')return startTutorial();
  if(act==='tutorial-replay')return tutorialReplay();
  if(act==='tutorial-next')return tutorialNext();
  if(act==='tutorial-interrupt')return tutorialInterrupt(id);
  if(act==='tutorial-exit'){tutorial=null;dialog.close();render();return;}
  if(act==='tutorial-move')return tutorialMove(id);
  if(act==='guest-login')return showGuestLogin();
  if(act==='rules')return showRules();
  if(act==='show-history')return openModal(`${modalHeader('ROUND HISTORY','战况记录')}${logPanel(state.room)}`,'wide');
  if(act==='show-leaderboard')return openModal(`${modalHeader('ROOM RANKING','排行榜')}${leaderboardPanel(state.room)}`);
  if(act==='create')return showCreate();
  if(act==='join')return command('/rooms/join',{roomId:id});
  if(act==='filter'){ui.filter=el.dataset.value;render();return;}
  if(act==='ready')return command('/rooms/ready');
  if(act==='leave')return showLeave();
  if(act==='confirm-leave'){dialog.close();return command('/rooms/leave');}
  if(act==='invite')return copyText(`${location.origin}/?room=${state.room.id}`,'邀请链接已复制，发给朋友来集合！');
  if(act==='copy-code')return copyText(state.room.id,'房间号已复制');
  if(act==='sound'){ui.sound=!ui.sound;localStorage.setItem('zaizai-sound',String(ui.sound));sound();render();toast(ui.sound?'音效已开启':'音效已关闭');return;}
  if(act==='toggle-emote-menu'){ui.emoteMenu=!ui.emoteMenu;patchEmotes();return;}
  if(act==='toggle-emote-receive'){ui.receiveEmotes=!ui.receiveEmotes;localStorage.setItem('zaizai-receive-emotes',String(ui.receiveEmotes));patchEmotes();return;}
  if(act==='send-emote')return sendEmote(el.dataset.text);
  if(act==='move'){
    ui.move=id;ui.target=null;sound();render();
    return;
  }
  if(act==='toggle-status'){ui.statusOpen[id]=!ui.statusOpen[id];render();return;}
  if(act==='target'){
    if(el.dataset.canTarget!=='1')return;
    if(state.room.phase==='interrupt')ui.interruptTarget=id;else ui.target=id;
    sound();render();
    return;
  }
  if(act==='submit-action')return command('/game/action',{round:state.room.round,move:ui.move,target:ui.target,reflect:ui.reflect});
  if(act==='interrupt')return command('/game/interrupt',{round:state.room.round,target:ui.interruptTarget});
  if(act==='signout'){
    if(token===accountSession){
      try {
        const res=await fetch('/auth/logout',{method:'POST'});
        if(!res.ok)throw new Error('退出失败，请重试。');
        if(!(await res.json()).revoked)toast('已退出仔仔。暂未能通知账号中心，可在主站退出所有设备。');
      }catch(e){toast(e.message);return;}
    }else{
      if(state.room)await command('/rooms/leave');
      if(state.room)return;
    }
    events?.close();token=null;self=null;tutorial=null;sessionStorage.removeItem('zaizai-token');state={rooms:[],room:null};dialog.close();render();
  }
});
document.addEventListener('submit',async event=>{
  const form=event.target;
  if(!['login-form','join-form','create-form'].includes(form.id))return;
  event.preventDefault();
  if(form.id==='login-form'){
    const input=form.elements.nickname, name=input.value.trim(), button=form.querySelector('button');
    if(button.disabled)return;
    if(!name){input.value='';input.reportValidity();return;}
    button.disabled=true;
    try{await login(name);if(dialog.contains(form))dialog.close();}
    catch(e){toast(e.message);input.focus();}
    finally{button.disabled=false;}
    return;
  }
  if(form.id==='join-form')return command('/rooms/join',{roomId:$('#join-code').value.trim()});
  if(form.id==='create-form'){
    if(ui.busy)return;
    const body={name:$('#room-name').value.trim(),capacity:Number($('#room-capacity').value)};
    ui.busy=true;const button=form.querySelector('button[type=submit]');button.disabled=true;
    try{await api('/rooms/create',body);dialog.close();}catch(e){toast(e.message);}finally{ui.busy=false;button.disabled=false;render();}
  }
});
document.addEventListener('input',event=>{if(event.target.id==='search'){ui.search=event.target.value;render();}});
document.addEventListener('change',event=>{
  if(event.target.id==='capacity-select')command('/rooms/capacity',{capacity:Number(event.target.value)});
  if(event.target.id==='reflect-select'){ui.reflect=event.target.value;render();}
});
document.addEventListener('focusout',()=>{
  if(deferredRender)setTimeout(()=>{
    if(deferredRender&&!document.activeElement?.matches('select')){deferredRender=false;render();}
  },0);
});
$('#user-button').addEventListener('click',()=>{
  if(token===accountSession){
    if(state.room || tutorial) window.open('/profile?from=game','_blank','noopener');
    else location.assign('/profile');
    return;
  }
  openModal(`${modalHeader('TEMPORARY IDENTITY','这一局，你是 '+esc(self.name))}<p class="modal-description">无需账号。昵称只用于对局展示，刷新页面可以重连。每个浏览器标签页使用独立的临时身份。</p><button class="secondary-button full-width" data-act="signout">${state.room?'退出房间并更换昵称':'更换临时昵称'} ${icon('arrow',17)}</button>`);
});
dialog.addEventListener('click',event=>{if(event.target===dialog){const r=dialog.getBoundingClientRect();if(event.clientX<r.left||event.clientX>r.right||event.clientY<r.top||event.clientY>r.bottom)dialog.close();}});
function tick(){
  const emoteRemaining=Math.max(0,Math.ceil((emoteReadyAt-Date.now())/1000));
  for(const button of document.querySelectorAll('[data-act="send-emote"]'))button.disabled=ui.emoteBusy||emoteRemaining>0;
  const cooldown=document.querySelector('.emote-cooldown');
  if(cooldown){cooldown.hidden=emoteRemaining===0;cooldown.textContent=`还需 ${emoteRemaining} 秒`;}
  const room=state.room;if(!room?.deadline)return;
  const left=Math.max(0,Math.ceil((room.deadline-Date.now()-timeOffset)/1000));
  document.querySelectorAll('[data-timer]').forEach(el=>{el.textContent=left;el.classList.toggle('timer-urgent',left<=5&&room.phase==='selecting');});
}
setInterval(tick,200);
rulesReady=api('/rules').then(data=>{moves=data.moves;reflectable=data.reflectable;resourceNames=data.resourceNames;}).catch(error=>{console.error(error);});
render();
async function restoreIdentity(){
  const params=new URLSearchParams(location.search);
  if(params.get('account')==='failed'){
    params.delete('account');history.replaceState({},'',location.pathname+(params.size?'?'+params:''));
    toast('玄天账号登录未完成，请重试。');
  }
  const guest=token;
  try{
    const status=await fetch('/auth/session',{signal:AbortSignal.timeout(3000)}).then(res=>res.json());
    accountsEnabled=status.enabled;render();
    if(status.signedIn&&!self){await login(undefined,true);return;}
  }catch(e){if(accountsEnabled)toast(e.message);}
  if(guest&&!self){
    token=guest;
    try{await login();}catch(e){token=null;self=null;sessionStorage.removeItem('zaizai-token');render();toast(e.message);}
  }
}
restoreIdentity();
