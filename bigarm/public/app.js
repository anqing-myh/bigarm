import { MOVES, EQUIPMENT, RESOURCE_NAMES, BASE_RESOURCE_NAMES, availableMoves, shieldLabel } from '/rules/engine.js';
import { searchMoves, blessingTotal, blessingLimit, combatChanges, statusRound } from '/interaction.js';

const $ = selector => document.querySelector(selector);
const app = $('#app'), modal = $('#modal'), modalContent = $('#modal-content');
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let token = sessionStorage.getItem('bigarm-token'), data = null, key = '', busy = false, offset = 0;
const accountSession = Symbol('account session');
let accountsEnabled = false;
const ui = { move: 'basicB', targets: [], search: '', direction: 'clockwise', blessing: {}, roomName: '', capacity: 10 };
let composing = false, feedback = [], feedbackId = 0, feedbackTimer;
let punchFx = [], punchFxId = 0, punchStamp = '';
let basicFx = [], basicFxId = 0;
let delayedProjectiles = [];
const BASIC_FX = Object.fromEntries(Array.from('BZFYSC', letter => [`basic${letter}`, `/fx/basic-${letter.toLowerCase()}.png`]));
// 飞行道具：火轮、飞刀、镖的图标从攻击者飞向目标；镖的图案在飞行中自转，火轮与飞刀只按航向定角；飞刀停在目标身前，命中后由扎刀特效接续。
const PROJECTILE_FX = { fireWheel: { img: '/fx/fireWheel.png', glyph: '◉' }, flyingKnife: { img: '/fx/flyingKnife.png', glyph: '▲', stopShort: 100 }, dart: { img: '/fx/dart.png', glyph: '✦', spin: true } };
const fxImages = new Map();
const fxQueue = new Map();
const reducedFx = matchMedia('(prefers-reduced-motion: reduce)');
let fxActive = 0, fxBackground = 0;

// The return value is sampled once per effect so late images never replace a live fallback.
function loadMoveImage(move, foreground = true) {
  const url = BASIC_FX[move] ?? PROJECTILE_FX[move]?.img;
  if (!url || reducedFx.matches) return null;
  const cached = fxImages.get(url);
  if (cached?.ready) {
    fxImages.delete(url); fxImages.set(url, cached);
    return url;
  }
  if (!cached || (cached.retryAt && Date.now() >= cached.retryAt)) {
    fxQueue.set(url, foreground || fxQueue.get(url) === true);
    pumpFxImages();
  }
  return null;
}

function pumpFxImages() {
  if (reducedFx.matches) { fxQueue.clear(); return; }
  // Reserve one of the two slots for selected moves or revealed actions.
  while (fxActive < 2 && fxQueue.size) {
    const next = [...fxQueue].find(([, foreground]) => foreground) ?? (!fxBackground && fxQueue.entries().next().value);
    if (!next) break;
    const [url, foreground] = next;
    fxQueue.delete(url);
    const image = new Image();
    const entry = { image, ready: false };
    fxImages.set(url, entry);
    fxActive++;
    if (!foreground) fxBackground++;
    image.fetchPriority = foreground ? 'high' : 'low';
    const timeout = setTimeout(() => image.removeAttribute('src'), 8000);
    image.src = url;
    image.decode().then(() => { entry.ready = true; }, () => {
      entry.image = null;
      entry.retryAt = Date.now() + 30000;
    }).finally(() => {
      clearTimeout(timeout);
      fxActive--;
      if (!foreground) fxBackground--;
      // Retain recently used decoded images, but cap memory as the catalog grows.
      for (const [key, value] of fxImages) {
        if (fxImages.size <= 24) break;
        if (value.ready || value.retryAt) fxImages.delete(key);
      }
      pumpFxImages();
    });
  }
}

function fxArt(src, fallback, spinning = false) {
  const spin = spinning ? ' spin' : '';
  return src ? `<img src="${src}" alt="" class="fx-art${spin}">` : `<span class="fx-art fx-fallback${spin}">${esc(fallback)}</span>`;
}
const spellDescriptions = {
  shock: '指定另一名玩家，移除一件可被小电移除的装备，由受术者选择。自己本回合 2 级免伤。',
  phoenixGuard: '本回合获得 2 级免伤与 2 级免控。', ghostDodge: '使用当回合及下回合拥有超闪防法，共 2 回合；不获得基础超闪，但获得一个幽灵闪招式资源。',
  chainDodge: '使用当回合及后两回合拥有闪防法，共 3 回合，不计入基础闪避连续次数。', voidDodge: '仅使用当回合拥有超闪防法；当回合及后两回合免疫单体、双目标和溅射，共 3 回合，包括回旋镖。普通群攻仍需其他防护。',
  thunderDodge: '本回合获得 2 级免伤与 2 级免控。', heal: '在攻击前恢复自己 1 生命，先按生命上限截顶。', guardSix: '免费防住本回合六拳合一；不获得基础资源，但获得一个同名招式资源。',
  axi: '回合最开始流失 1 体力，不能免疫或用祝福减免；本回合优先无敌（2 级免伤、2 级免控）。',
  crucio: '使用者本回合无敌（1 级免伤和 1 级免控）。指定另一名玩家，施加 1 级有害控制。从下一回合起持续 15 回合：实际选择基础闪或超闪时，在回合最开始流失 2 体力。重复施加刷新时长，不叠加流失量。',
};
const specialDescriptions = {
  tripleKick: 'R3 将非指定对手发来的攻击投递改为打回原来源；可被锤锤锤取消，改目标后判互攻，自攻击不与自己抵消。',
  sunPunch: 'R2 将非指定对手发来的有害独立法术（小电、钻心咒、诅咒）反射给原来源；可被锤锤锤取消，不反射 R1 禁法或 R4 打落。',
  ber: '互攻时克制刀。', knife: '真伤绕过普通挡伤盾；普通低点或等点仍可命中，但不能绕过 ber 克制、免疫或防法。', torch: '目标当回合出基础方盾时改为 2 伤害。',
  fireWheel: '两段各 0.5，每段命中（含打盾）获得 1 圆盾。闪只防第一段，圆盾或超闪防两段。',
  quake: '选择一人时点数 15、伤害 1；选择两名不同玩家时点数 7.5、各伤害 1。闪电盾正常免疫地震且不消耗；其他原有盾交互保留。', knifePoint: '互攻时克制成本含大臂的攻击，被其余攻击克制；镜像抵消。',
  sixFists: '基础动作均不能防；自己本回合 1 级免伤、1 级免控。', boomerang: '按方向从邻座分配 3、4、5…点，全体单体投递初始入队按点数排序；每人伤害 1，可被虚无闪防。',
  phoenix: '攻击前获得 3 祝福值，不要求命中。', phoenixFlame: '主目标 2 伤害，左右存活邻居各溅射 1；去重且不伤自己，仅主目标穿泡级。',
  meteor: '每名以基础/等效防法防住的目标让自己另受一次 0.5 真伤。每次独立，不能合并用祝福减伤。',
  upheaval: '命中后尝试以 1 级控制将空中目标打落，影响后续攻击。', balance: '目标出基础大臂/攒/方盾/圆盾/闪/超闪分别伤害 1/0.5/1.5/2/2.5/3.5；任意非基础行动可防，但仍互攻。',
  gun: '除实际选择基础闪或超闪外，其他任何行动都可防住。',
  flyingKnife: '本回合只支付成本并锁定目标，下一回合攻击一次；届时可以另选一个新行动。',
  cloudArrow: 'R4 对来源不是自己指定目标的攻击获得 2 级免伤，锤锤锤不能取消。连续穿透泡沫级盾；完整三层幽灵盾整面消失并挡住本次，残缺幽灵盾整面消失后继续穿透。',
  punchKick: '连续穿透泡沫级盾；完整三层幽灵盾整面消失并挡住本次，残缺幽灵盾整面消失后继续穿透。',
  arcLight: '参与互攻时点数高低关系反转，等点仍抵消；不改变伤害排序，也不反转特殊克制。',
  hammer3: '最开始独立施加 2 级禁法，取消目标本回合新施放的普通法术及其招式资源收益，不依赖攻击命中。锤锤锤本身不被禁法取消，固有防护、旧状态、法术伤害和命中回调保留。',
  ghostArrows: '消耗 2 个已积存的幽灵闪招式资源，不消耗基础资源或已有闪避状态。群体 2 法术伤害，穿泡级。',
  ghostSword: '消耗 2 个幽灵闪招式资源；回合最开始自己流失 1 体力。基础攒或纯法术/辅助行动可防，单纯法术攻击不算含法术效果。',
  ghostFinisher: '消耗 1 个幽灵闪和 1 个虚无闪招式资源。真伤，任何非基础行动可防；基础闪和超闪不能直接防住。',
};
function describe(m) {
  if (spellDescriptions[m.id]) return spellDescriptions[m.id];
  if (m.type === 'equipment') {
    const d = EQUIPMENT[m.id];
    if (d.defense) return `持有时额外获得${RESOURCE_NAMES[d.defense]}防法；实际出对应基础动作时，在回合开始移除此防护器。泡沫盾级，1盾位。`;
    if (d.frogWard) return '泡沫盾级，1盾位；持有期间使场上出青蛙来了的人自爆。消耗4个青蛙没来招式库存。';
    if (d.budget !== undefined) return '最多持有1面，1盾位，位于避雷针内侧、普通盾外侧。命中后结算：点数不超过剩余预算时扣预算挡住；超预算则挡一次后消失。使其消失的攻击含刀或剑则继续投递。';
    if (d.powerBonus) return '泡沫盾级，1盾位；持有时攻击点数+4，两面可叠加为+8。';
    if (d.powerPerLayer) return '消耗两面真实沉默之盾合成；幽灵盾级，3层，每层增加4攻击点数，剩余盾层数即盾位数。';
    if (d.immuneShock) return '外层盾，1盾位；持有期间免疫小电，挡一次攻击后消失。';
    return d.producer ? `对应基础动作总共获得 3 个${RESOURCE_NAMES[d.producer]}。每种生产器最多 1 件，生产器总共最多 2 件。`
      : m.id === 'ghost' ? '消耗两面泡沫盾合成三层盾，每掉一层减少一盾位；通常穿泡级扣两层，穿云箭和拳打脚踢另按整盾穿透规则处理。'
      : d.immuneAll ? '免疫未明确无视或穿透雷达的攻击，可被小电移除。'
      : d.immuneResource ? `免疫成本含${RESOURCE_NAMES[d.immuneResource]}的攻击${d.immuneMove ? '，额外免疫凤之烈焰' : ''}；不匹配时可挡一次伤害并消失。四种元素盾合计最多 2 件。`
      : '抵挡一次普通伤害后消失，没有伤害溢出，真伤不能用普通盾挡住。';
  }
  return [m.description, specialDescriptions[m.id], m.type === 'attack' && m.duration && '包含施放当回合，之后仍可正常出招；目标死亡则此持续效果消失。'].filter(Boolean).join(' ');
}
function cost(m) { return [...Object.entries(m.cost).map(([k, n]) => `${n} ${RESOURCE_NAMES[k]}`), ...Object.entries(m.materials || {}).map(([k, n]) => `${n} 面真实${EQUIPMENT[k].name}`)].join(' · ') || '免费'; }
function avatar(seat = 0, overlay = '') {
  return `<div class="avatar palette-${seat % 10}">${overlay}<svg viewBox="0 0 120 100" aria-hidden="true"><path d="M18 83C-3 63 8 20 29 19L41 4 51 18Q68 10 87 23L107 17 104 40Q124 87 88 92L32 92Z" fill="currentColor"/><path d="M37 52Q42 45 47 52M73 52Q78 45 83 52" fill="none" stroke="#22301d" stroke-width="5" stroke-linecap="round"/><path d="M52 65Q60 74 70 64" fill="none" stroke="#22301d" stroke-width="4" stroke-linecap="round"/><circle cx="30" cy="65" r="6" fill="#e78d8544"/><circle cx="90" cy="65" r="6" fill="#e78d8544"/></svg></div>`;
}
// 拳的招式插画：出招是一记带墨迹的拳头，命中再爆出四散墨刺。
function punchArt(kind) {
  const fist = `<g class="ink"><path pathLength="100" class="a" d="M 46 80 C 41 74 39 64 40 54 C 41 46 41 40 46 36"/><path pathLength="100" class="a" d="M 46 36 C 47 27 55 25 56 33 C 57 25 65 24 66 32 C 67 24 75 25 76 34 C 79 30 83 35 81 40"/><path pathLength="100" class="a" d="M 81 40 C 86 42 87 48 83 52 C 80 55 77 56 77 61 C 77 67 76 72 72 76"/><path pathLength="100" class="a" d="M 72 76 C 67 80 57 81 48 79"/><path pathLength="100" class="b" d="M 49 58 C 45 63 45 70 49 74"/><path pathLength="100" class="c" d="M 56 33 L 56 41"/><path pathLength="100" class="c" d="M 66 32 L 66 40"/><path pathLength="100" class="c" d="M 76 34 L 76 42"/><path pathLength="100" class="c" d="M 77 53 C 73 55 71 58 72 62"/><path pathLength="100" class="b" d="M 47 84 L 46 94"/><path pathLength="100" class="b" d="M 56 85 L 57 99"/><path pathLength="100" class="b" d="M 66 83 L 65 91"/></g>`;
  const spikes = kind === 'hit' ? `<g class="spikes"><path d="M 45 33 C 34 25 22 16 13 10 C 26 20 37 29 44 38 Z"/><path d="M 56 27 C 54 17 55 9 59 1 C 62 10 62 18 62 28 Z"/><path d="M 72 31 C 82 23 91 16 100 11 C 90 21 82 28 77 36 Z"/><path d="M 81 45 C 91 43 99 44 106 46 C 99 49 91 50 81 50 Z"/><path d="M 38 44 C 26 43 16 44 7 46 C 16 48 26 49 38 48 Z"/><path d="M 39 29 C 34 21 32 13 31 6 C 36 14 40 22 42 30 Z"/><path d="M 83 34 C 89 29 95 25 101 23 C 95 30 90 35 86 38 Z"/></g>` : '';
  return `<svg viewBox="0 0 120 120" aria-hidden="true">${spikes}${fist}</svg>`;
}
// 飞行轨迹：墨拳沿攻击者到目标的连线飞出，身后拖一道渐隐墨迹；火轮/飞刀/镖以图标本体飞行。
function punchFlights() {
  return punchFx.filter(f => f.kind === 'fly').map(f => {
    const trail = `<span class="punch-trail" data-punch-trail="${f.id}" aria-hidden="true"></span>`;
    if (f.projectile) {
      return `${trail}<span class="punch-fx punch-fly projectile ${f.projectile.spin ? 'spin' : 'aim'}" data-punch-flight="${f.id}" aria-hidden="true">${fxArt(f.image, f.projectile.glyph, f.projectile.spin)}</span>`;
    }
    return `${trail}<span class="punch-fx punch-fly" data-punch-flight="${f.id}" aria-hidden="true">${punchArt('cast')}</span>`;
  }).join('');
}
function toast(message) { $('#toast').textContent = message; $('#toast').hidden = false; clearTimeout(toast.timer); toast.timer = setTimeout(() => { $('#toast').hidden = true; }, 4500); }
function connected(ok) { $('#connection').classList.toggle('offline', !ok); $('#connection span').textContent = ok ? '实时联机' : '正在重连'; }
async function api(path, body, method = 'POST') {
  const response = await fetch(path, { method, headers: { ...(token && token !== accountSession ? { Authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}) }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(16000) });
  const result = await response.json();
  if (!response.ok) { if (response.status === 401) { token = null; sessionStorage.removeItem('bigarm-token'); data = null; key = ''; render(); } throw new Error(result.error || '请求失败'); }
  return result;
}
function receive(next) {
  if (data && next.revision < data.revision) return;
  const newRound = next.room?.phase === 'selecting' && (data?.room?.round !== next.room.round || data?.room?.gameNumber !== next.room.gameNumber);
  if (newRound) { ui.move = 'basicB'; ui.targets = []; ui.search = ''; }
  if (data?.room?.pending?.id !== next.room?.pending?.id) ui.blessing = {};
  if (data?.room?.id !== next.room?.id) {
    fxQueue.clear();
    if (next.room) for (const move of [...Object.keys(BASIC_FX), 'dart']) loadMoveImage(move, false);
  }
  if (data?.room?.id !== next.room?.id || data?.room?.gameNumber !== next.room?.gameNumber) { feedback = []; punchFx = []; basicFx = []; delayedProjectiles = []; }
  const now = Date.now();
  feedback = feedback.filter(f => f.until > now);
  feedback.push(...combatChanges(data?.room, next.room).map(f => ({ ...f, id: ++feedbackId, start: now, until: now + 2400 })));
  detectActionFx(next.room, now);
  punchFx = punchFx.filter(f => f.until > now);
  basicFx = basicFx.filter(f => f.until > now);
  clearTimeout(feedbackTimer);
  const untils = [...feedback.map(f => f.until), ...punchFx.map(f => f.until), ...basicFx.map(f => f.until)];
  if (untils.length) feedbackTimer = setTimeout(() => { const t = Date.now(); feedback = feedback.filter(f => f.until > t); punchFx = punchFx.filter(f => f.until > t); basicFx = basicFx.filter(f => f.until > t); key = ''; render(); }, Math.min(...untils) - now + 20);
  offset = next.serverTime - Date.now(); data = next; connected(true); render();
}
// 揭晓回合时：为每记拳生成出招墨拳与飞行轨迹，为火轮/镖放出图标飞行，为每个基础动作在本人头像上盖一枚印记。
// 飞刀延迟一回合才攻击：出招回合先记录，下一回合揭晓时再放出飞行，记录到生命伤害时钉入目标 1 秒。超时自动出的大臂不触发印记。
function detectActionFx(room, now) {
  if (!room || room.phase !== 'reveal' || !room.actions) return;
  const stamp = `${room.id}:${room.gameNumber}:${room.round}`;
  if (stamp === punchStamp) return;
  punchStamp = stamp;
  const hits = (room.result?.damage || []).filter(d => d.move === 'punch' && d.amount > d.blessing);
  for (const shot of delayedProjectiles) if (room.round === shot.castRound + 1) {
    const image = loadMoveImage('flyingKnife');
    punchFx.push({ id: ++punchFxId, kind: 'fly', fromId: shot.fromId, targetId: shot.targetId, projectile: shot.projectile, image, start: now + 130, until: now + 2000 });
    // 被防法防住或被互攻抵消时没有伤害事件，不显示扎刀。
    if ((room.result?.damage || []).some(d => d.move === 'flyingKnife' && d.amount > d.blessing && d.source === shot.fromId && d.target === shot.targetId)) punchFx.push({ id: ++punchFxId, playerId: shot.targetId, fromId: shot.fromId, kind: 'stuck', image, start: now + 740, until: now + 1740 });
  }
  delayedProjectiles = delayedProjectiles.filter(shot => room.round <= shot.castRound);
  for (const [playerId, action] of Object.entries(room.actions)) {
    if (!action.automatic && Object.hasOwn(BASIC_FX, action.move)) basicFx.push({ id: ++basicFxId, playerId, move: action.move, image: loadMoveImage(action.move), start: now + 120, until: now + 1800 });
    const projectile = PROJECTILE_FX[action.move], projectileTarget = action.targets?.[0];
    if (projectile && projectileTarget) {
      const image = loadMoveImage(action.move);
      if (MOVES[action.move]?.delay) delayedProjectiles.push({ fromId: playerId, targetId: projectileTarget, projectile, castRound: room.round });
      else punchFx.push({ id: ++punchFxId, kind: 'fly', fromId: playerId, targetId: projectileTarget, projectile, image, start: now + 130, until: now + 2000 });
    }
    if (action.move !== 'punch') continue;
    const targetId = action.targets?.[0];
    punchFx.push({ id: ++punchFxId, playerId, kind: 'cast', start: now, until: now + 1600 });
    if (targetId) punchFx.push({ id: ++punchFxId, kind: 'fly', fromId: playerId, targetId, start: now + 130, until: now + 1600 });
    for (const hit of hits) if (hit.source === playerId) punchFx.push({ id: ++punchFxId, playerId: hit.target, kind: 'hit', start: now + 470, until: now + 1600 });
  }
}
async function refresh() { if (!token) return; const identity = token; const next = await api('/api/state', undefined, 'GET'); if (identity === token) receive(next); }async function polling() { try { await refresh(); } catch { connected(false); } finally { setTimeout(polling, 800); } }
function show(content) { modal.dataset.kind = ''; modalContent.innerHTML = content; if (!modal.open) modal.showModal(); }
function accountHref(kind) {
  const room = new URLSearchParams(location.search).get('room');
  return '/auth/' + kind + (room ? '?' + new URLSearchParams({ room }) : '');
}
function showGuestLogin() {
  show('<h2>游客登录</h2><form id="login" aria-label="游客登录"><label for="nickname">临时昵称</label><input class="invite-field" id="nickname" name="name" maxlength="12" required placeholder="你在战场上的名字" autocomplete="nickname" autofocus><button class="primary-button full-width" type="submit">进入大厅 ↗</button></form>');
}
function home() {
  return `<section class="hero"><div><span class="pill"><span class="live-dot"></span> 与朋友，共赴一场策略对决</span><h1>积蓄力量，<br>见招拆招<span class="accent">。</span></h1><p>六种资源，百般变化。<br>蓄力、造盾、预判——在同时亮招的瞬间，决定胜负。</p><div class="login-card home-entry">${accountsEnabled?`<div class="home-entry-row"><a id="account-login" class="primary-button" href="${accountHref('login')}">玄天账号登录</a><a id="account-register" class="secondary-button" href="${accountHref('register')}">注册</a></div>`:''}<button type="button" class="secondary-button home-guest" data-act="guest-login">游客登录</button><div class="home-entry-row"><button class="secondary-button" type="button" data-act="rules">招式手册</button></div></div></div><div class="hero-art" aria-label="大臂竞技场插画"><div class="art-grid"></div><div class="orbit outer"></div><div class="orbit"></div><span class="art-label">BIGARM / ROUND 01</span><div class="hero-creature">${avatar(0)}</div><div class="hero-creature two">${avatar(1)}</div><div class="hero-creature three">${avatar(2)}</div><span class="float-card">✦ 积蓄，等待时机</span><span class="float-card lower">◇ 护盾，守住每一招</span><span class="art-bottom">● 同时选择 · 同时亮招 · 一起开局</span></div></section><section class="steps"><div><span class="eyebrow">HOW TO PLAY</span><h2>三步，进入战场。</h2></div><div><h3>01 / 叫上朋友</h3><p>创建房间，分享房间号或邀请链接。</p></div><div><h3>02 / 选择招式</h3><p>积蓄六种资源，制造护盾，指定目标。</p></div><div><h3>03 / 同时亮招</h3><p>比较攻击点数，完成选盾与减伤，决出胜者。</p></div></section>`;
}
function lobby() {
  return `<div class="page-heading"><div><span class="eyebrow">THE LOBBY</span><h1>下一场对决，等你入席 <span class="accent">✦</span></h1><p>你好，${esc(data.self.name)}。创建一个房间，或加入朋友的战场。</p></div></div><div class="lobby"><section class="room-grid">${data.rooms.length ? data.rooms.map(r => `<article class="room-card"><span class="status-pill">${r.phase === 'waiting' || r.phase === 'finished' ? '等待入席' : '正在对局'}</span><h2>${esc(r.name)}</h2><p class="room-id"># ${r.id}</p><footer><span>${r.count} / ${r.capacity} 人 · ${r.spectators || 0} 人观战</span><button class="text-button accent" data-act="join" data-id="${r.id}" >${['selecting', 'choice', 'reveal'].includes(r.phase) || r.count >= r.capacity ? '进入观战' : '加入房间'} ↗</button></footer></article>`).join('') : '<div class="empty"><b>战场还很安静。</b><p>创建第一个房间，叫上朋友一起开始。</p><span class="accent">✦</span></div>'}</section><aside><section class="panel"><span class="eyebrow">YOUR ARENA</span><h2>创建房间</h2><form id="create"><input name="name" aria-label="房间名称" maxlength="20" placeholder="给房间起个名字" value="${esc(ui.roomName)}"><label>人数上限 <select name="capacity">${Array.from({ length: 9 }, (_, i) => i + 2).map(n => `<option ${n === ui.capacity ? 'selected' : ''}>${n}</option>`).join('')}</select></label><button class="primary-button">创建并进入 ↗</button></form></section><section class="panel"><h2>加入朋友</h2><form id="join"><input name="roomId" aria-label="房间号" maxlength="6" placeholder="输入 6 位房间号" required><button class="secondary-button">加入房间 →</button></form></section><button class="text-button" data-act="rules">查看完整招式手册 →</button></aside></div>`;
}
const nameOf = id => data.room.players.find(p => p.id === id)?.name || '玩家';
function statuses(room, p) {
  const grouped = new Map();
  for (const e of p.effects.filter(e => e.end >= statusRound(room))) {
    const key = e.move || e.id, previous = grouped.get(key);
    const status = { name: e.name || MOVES[e.move]?.name || (e.kind === 'defense' ? `${BASE_RESOURCE_NAMES[e.value]}防法` : '范围免疫'), start: e.start, end: e.end, positive: e.positive !== false };
    if (previous) { previous.start = Math.min(previous.start, e.start); previous.end = Math.max(previous.end, e.end); }
    else grouped.set(key, status);
  }
  return [...grouped.values()];
}
function statusBadges(room, p) {
  return statuses(room, p).map(e => `<span class="status-effect ${e.positive ? 'positive' : 'negative'}" title="${esc(e.name)} · 第${e.start}～${e.end}回合">${esc(e.name)}${e.start > statusRound(room) ? ' · 待生效' : ' · ' + (e.end - statusRound(room) + 1)}</span>`).join('');
}
function stockEntries(p) { return Object.entries(RESOURCE_NAMES).filter(([id]) => !Object.hasOwn(BASE_RESOURCE_NAMES, id) && p.resources[id] > 0); }
function showStock(id = data.self.id) {
  const p = data.room.players.find(p => p.id === id);
  show(`<h2>${esc(p.name)}的招式库存</h2><p class="fine">每次出招获得同名库存；禁法取消的新法术不获得库存。库存、实际护盾和持续状态分别保存。</p><div class="stock-list">${stockEntries(p).map(([key, name]) => `<div><b>${esc(name)}</b><span>× ${p.resources[key]}</span></div>`).join('') || '<p class="fine">尚未积存招式资源。</p>'}</div>`);
}
function basicMoveButton(m, me, basics, room) {
  const cursed = 'SC'.includes(m.resource) && me.effects.some(e => e.kind === 'curse' && e.value === 'dodgeLifeLoss' && e.start <= room.round && e.end >= room.round);
  const allowed = basics.includes(m);
  const title = [!allowed && '连续闪避限制，本回合不可用', cursed && '钻心咒：选择后在回合最开始流失 2 点体力，无法免疫'].filter(Boolean).join('；');
  return `<button class="basic-action ${ui.move === m.id ? 'selected' : ''} ${cursed ? 'cursed-dodge' : ''}" data-act="move" data-id="${m.id}" aria-pressed="${ui.move === m.id}" title="${esc(title)}" ${allowed ? '' : 'disabled'}>${esc(m.name)}<small>+${me.shields.some(s => EQUIPMENT[s.type].producer === m.resource) ? 3 : 1}</small></button>`;
}
function resultSummary(room) {
  const lines = [...(room.result?.damage || []).map(d => `${esc(nameOf(d.target))} −${d.amount - d.blessing}`), ...(room.result?.lifeLoss || []).map(d => `${esc(nameOf(d.target))} 体力 −${d.amount}`)];
  return lines.join(' · ') || '本回合无生命伤害或体力流失';
}
function seats(room) {
  const members = room.players.filter(p => !p.left), ownIndex = Math.max(0, members.findIndex(p => p.id === data.self.id));
  const revealed = room.actions || {};
  return members.map((p, index) => {
    const action = revealed[p.id], selected = ui.targets.includes(p.id);
    const m = MOVES[ui.move], canTarget = !room.isSpectator && room.phase === 'selecting' && !room.ownAction && ['single', 'dual', 'splash'].includes(m?.target) && p.id !== data.self.id && p.hp > 0;
    const bubble = action ? `${MOVES[action.move]?.name || ''}${action.targets?.length ? ' → ' + action.targets.map(id => nameOf(id)).join('、') : ''}` : room.submitted.includes(p.id) ? '已锁定' : p.ready ? '已准备' : '';
    const effects = feedback.filter(f => f.playerId === p.id), fx = punchFx.filter(f => f.playerId === p.id);
    // 每个基础招式有专属印记动画：大臂发力、攒聚墨点、圆盾张环、方盾落定、闪疾避、超闪爆闪。
    const ownStamp = basicFx.find(f => f.playerId === p.id);
    const stamps = basicFx.filter(f => f.playerId === p.id).map(f => {
      const letter = f.move.slice(-1).toLowerCase();
      const dots = letter === 'z' ? '<i class="gather-dot"></i>'.repeat(5) : '';
      return `<span class="move-fx fx-${letter}" data-basic-fx="${f.id}" aria-hidden="true">${dots}${fxArt(f.image, MOVES[f.move].name)}</span>`;
    }).join('');
    return `<button class="seat ${p.id === data.self.id ? 'mine' : ''} ${(p.defeated ?? p.hp <= 0) ? 'dead' : ''} ${selected ? 'selected' : ''} ${canTarget ? 'targetable' : ''} ${effects.some(f => f.kind === 'damage') ? 'taking-damage' : ''} ${fx.some(f => ['hit', 'stuck'].includes(f.kind)) ? 'punch-target' : ''} ${ownStamp ? `stamp-${ownStamp.move.slice(-1).toLowerCase()}` : ''}" data-act="seat" data-id="${p.id}" data-position="${(index - ownIndex + members.length) % members.length}" data-count="${members.length}" aria-label="${esc(p.name)}，${p.hp} 生命${canTarget ? '，选择目标' : ''}">${bubble ? `<span class="bubble">${esc(bubble)}</span>` : ''}${avatar(p.seat, stamps)}<strong>${p.seat + 1}. ${esc(p.name)}${p.id === data.self.id ? ' · 你' : ''}</strong><span class="vitals">♥ ${p.hp} / ${p.maxHp}${p.resources.Q ? ' · 祝 ' + p.resources.Q : ''}</span><span class="resources">${Object.entries(BASE_RESOURCE_NAMES).filter(([k]) => k !== 'Q').map(([k, name]) => `<span>${name} ${p.resources[k]}</span>`).join('')}</span><span class="equipment-line">${p.shields.map(s => EQUIPMENT[s.type].name).join(' · ') || (p.connected ? '暂无装备' : '暂时离线')}</span><span class="seat-effects">${statusBadges(room, p)}</span>${effects.length ? `<span class="combat-feedback" role="status">${effects.map(f => `<span class="combat-fx ${f.kind}" data-feedback="${f.id}">${esc(f.text)}</span>`).join('')}</span>` : ''}${fx.length ? `<span class="punch-fx-layer" aria-hidden="true">${fx.map(f => f.kind === 'stuck' ? `<span class="punch-fx stuck" data-punch="${f.id}" data-punch-stuck="${f.id}">${fxArt(f.image, PROJECTILE_FX.flyingKnife.glyph)}</span>` : `<span class="punch-fx ${f.kind}" data-punch="${f.id}">${punchArt(f.kind)}</span>`).join('')}</span>` : ''}</button>`;
  }).join('');
}
function detail(m) {
  if (!m) return '';
  if (m.implementationStatus !== 'ready') return `<b>${esc(m.name)}</b> · ${esc(cost(m))}<p class="fine">V3 判定待确认，暂未开放选择。</p><p>${esc(describe(m))}</p>`;
  const actionGuards = { exceptDodgeAction: '除基础闪、超闪外的任意行动', ZOrSpell: '攒防法或纯法术/辅助行动', COrSpell: '超闪防法或纯法术/辅助行动', nonBasicAction: '任意非基础行动', basicOrAttackOnly: '装备及纯法术/辅助行动；攻击不能直接防住' };
  const guardText = actionGuards[m.guardRule] || (m.guardByRound ? '各回合依次：' + m.guardByRound.map(g => [...g].map(k => RESOURCE_NAMES[k]).join('/')).join(' → ') : m.id === 'balance' ? '任意非基础行动' : m.id === 'sixFists' ? '防六拳合一及适用免疫' : [...(m.guard || '')].map(k => RESOURCE_NAMES[k]).join(' / ') || '无基础防法');
  return `<b>${esc(m.name)}</b> · ${esc(cost(m))}<p>${esc(describe(m))}</p>${m.type === 'attack' ? `<div class="detail-stats"><span>${m.target === 'dual' ? '7.5 / 单目标15' : m.target === 'path' ? '3、4、5…' : m.power / 10} 点</span><span>${({ single: '单目标', all: '其他所有存活者', dual: '一至两个目标', splash: '主目标及存活邻居', path: '方向路径单体' })[m.target]}</span><span>${m.air ? '可对空' : '不对空'}</span><span>防法：${guardText}</span>${m.pierce?.length ? `<span>穿透：${m.pierce.join(' / ').replace('foam', '泡级').replace('electric', '闪级').replace('radar', '雷达')}</span>` : ''}${m.ignore?.length ? `<span>无视：${m.ignore.join(' / ').replace('foam', '泡级').replace('electric', '闪级').replace('radar', '雷达')}</span>` : ''}</div>` : ''}`;
}
function choicePanel(room) {
  const c = room.pending, mine = c.playerId === data.self.id;
  const title = { shock: '小电生效 · 选择移除装备', shield: '攻击命中 · 选择承伤护盾', healTransfer: '天闪凌云 · 选择减伤与治疗', blessing: '伤害结算 · 选择本次祝福减伤', discard: '装备超限 · 选择必要弃置' }[c.kind];
  if (!mine) return `<section class="panel choice-panel"><h2>${title}</h2><p>等待 ${esc(nameOf(c.playerId))} 完成选择。</p><span class="clock" data-countdown></span></section>`;
  if (c.kind === 'healTransfer') return `<section class="panel choice-panel"><h2>${title}</h2><p>选整数x=0～3：伤害变为6−2x，你另流失x点体力；${esc(nameOf(c.source))} 回复x血，超上限时提高上限。体力流失不能减免；剩余伤害再处理祝福和诅咒。</p><div class="choice-options">${c.options.map(o => `<button class="choice-option" data-act="choice" data-id="${o.id}">${esc(o.label)}</button>`).join('')}</div></section>`;
  if (c.kind === 'blessing') return `<section class="panel choice-panel blessing-panel"><h2>${title}</h2><p>可用 ${c.budget} 点，剩余 <b id="blessing-left"></b> 点。每次伤害分别减伤，至少保留大于 0 的伤害。</p><form id="blessing"><div class="blessing-events">${c.events.map(e => `<div class="blessing-event" data-event="${e.id}"><div class="blessing-heading"><b>${esc(MOVES[e.move].name)}</b><span>${esc(nameOf(e.source))} → ${e.amount} 伤害</span></div><div class="blessing-controls"><div class="blessing-shortcuts">${[1, 2, 3, 4, 5].map(n => `<button type="button" class="blessing-quick" data-act="bless" data-id="${e.id}" data-value="${n}" aria-label="${esc(MOVES[e.move].name)}减伤${n}点">${n}</button>`).join('')}</div><label>用 <input type="number" inputmode="numeric" name="${e.id}" min="0" max="${blessingLimit(c, ui.blessing, e.id)}" step="1" value="${esc(ui.blessing[e.id] ?? 0)}" required aria-label="${esc(MOVES[e.move].name)}的祝福减伤"> 点</label><button type="button" class="text-button" data-act="bless" data-id="${e.id}" data-value="0">不用</button></div><p class="fine blessing-outcome"></p></div>`).join('')}</div><p id="blessing-error" class="validation-error" role="status"></p><button class="primary-button">确认减伤</button></form></section>`;
  return `<section class="panel choice-panel"><h2>${title}</h2><p>${c.kind === 'discard' ? '每个方案均只弃置恢复上限所必要的装备。' : '从当前合法对象中选择一项，结算会继续。'}</p><div class="choice-options">${c.options.map(o => `<button class="choice-option" data-act="choice" data-id="${esc(o.id)}">${esc(o.label)}</button>`).join('')}</div></section>`;
}
function arsenal(room, me) {
  const content = actionPanel(room, me);
  const eligible = !room.isSpectator && me && !me.defeated && !me.left && ['selecting', 'reveal'].includes(room.phase) && !room.result?.finished;
  if (!eligible || !room.ownAction && !room.premoveNotice) return content;
  const queue = room.premoveQueue || [];
  return `<div class="queued-controls">${content}<section class="panel premove-panel"><div class="premove-heading"><h2>预走队列</h2><button class="text-button" data-act="premove-clear" ${busy || !queue.length && !room.premoveNotice ? 'disabled' : ''}>清空预走</button></div><ol class="premove-queue" aria-label="预走队列">${queue.map(id => `<li>${esc(MOVES[id].name)}</li>`).join('')}</ol>${queue.length ? '' : '<p class="fine">队列为空</p>'}${room.ownAction ? `<div class="premove-buttons">${Object.values(MOVES).filter(m => m.type === 'basic').map(m => `<button class="secondary-button small" data-act="premove" data-id="${m.id}" ${busy ? 'disabled' : ''}>${esc(m.name)}</button>`).join('')}</div><p class="fine">点击追加，下一回合自动锁定队头。闪避连续限制仍生效。</p>` : ''}${room.premoveNotice ? `<p class="validation-error" role="status">${esc(room.premoveNotice)}</p>` : ''}</section></div>`;
}
function actionPanel(room, me) {
  if (room.isSpectator) return `<section class="panel spectator-panel"><h2>正在观战</h2><p>你不参加当前对局，可点击头像查看玩家状态。未亮招的选择仍然保密。</p>${room.phase === 'choice' ? `<p>等待 ${esc(nameOf(room.pending.playerId))} 完成回合选择。</p>` : ''}${['waiting', 'finished'].includes(room.phase) ? `<button class="primary-button" data-act="participate" ${room.players.filter(p => !p.left).length >= room.capacity ? 'disabled' : ''}>入座参加下一局</button><p class="fine">有空位时可入座，之后点击准备。</p>` : '<p class="fine">本局结束后，有空位即可入座参加下一局。</p>'}</section>`;

  if (room.phase === 'choice') return choicePanel(room);
  if (['waiting', 'finished'].includes(room.phase)) return `<section class="panel ready-panel"><div><h2>${room.phase === 'finished' ? room.lastMatch?.winnerId ? `${esc(room.lastMatch.winnerName)} 获胜` : '全员阵亡 · 平局' : '等朋友入席'}</h2><p class="fine">至少两人、全员准备即可开局。每局从 5 生命和零资源重新开始。</p></div><button class="primary-button" data-act="ready">${me.ready ? '取消准备' : room.phase === 'finished' ? '准备下一局' : '准备开局'}</button></section>`;
  if (room.phase === 'reveal') return `<section class="panel waiting"><h2>${room.result?.finished ? room.lastMatch?.winnerName ? `${esc(room.lastMatch.winnerName)} 获胜` : '平局' : '本回合结算完成'}</h2><p>${resultSummary(room)}</p><button class="text-button" data-act="history">查看战况记录 →</button></section>`;
  if (me.hp <= 0) return '<section class="panel waiting">你已阵亡，正在观战。持续攻击仍按规则生效。</section>';
  if (room.ownAction) return `<section class="panel waiting"><h2>已锁定 · ${esc(MOVES[room.ownAction.move].name)}</h2><p>其他玩家的选择在全员锁定后同时揭晓。</p></section>`;
  const allowed = legalMoves(room);
  if (!allowed.some(m => m.id === ui.move)) { ui.move = allowed[0].id; ui.targets = []; }
  const m = MOVES[ui.move], basics = allowed.filter(m => m.type === 'basic');
  const results = ui.search.trim() ? searchMoves(allowed.filter(m => m.type !== 'basic'), ui.search) : [];
  return `<section class="arsenal"><div class="arsenal-heading"><h2>选择招式</h2><button class="text-button" data-act="all-moves">查看所有可出招式</button></div><div class="basic-actions">${Object.values(MOVES).filter(m => m.type === 'basic').map(m => basicMoveButton(m, me, basics, room)).join('')}</div><div class="move-search-wrap"><input id="move-search" type="search" autocomplete="off" placeholder="搜招式：文字 / 拼音 / 首字母" value="${esc(ui.search)}" aria-label="搜索可出招式" aria-controls="move-results" aria-expanded="${!!ui.search.trim()}"><div id="move-results" class="move-results" ${ui.search.trim() ? '' : 'hidden'}>${results.length ? results.map(moveButton).join('') : '<p class="fine">没有匹配的可出招式，试试其他关键词或先积蓄资源。</p>'}</div></div><div class="selected-action"><b>${esc(m.name)}</b><span>${esc(cost(m))}</span><button class="text-button" data-act="move-detail" data-id="${m.id}" aria-label="查看${esc(m.name)}说明">说明</button></div>${m.target === 'path' ? `<div class="direction"><button class="secondary-button small" data-act="direction" data-id="clockwise" aria-pressed="${ui.direction === 'clockwise'}">${ui.direction === 'clockwise' ? '✓ ' : ''}顺时针</button><button class="secondary-button small" data-act="direction" data-id="counterclockwise" aria-pressed="${ui.direction === 'counterclockwise'}">${ui.direction === 'counterclockwise' ? '✓ ' : ''}逆时针</button></div>` : ''}<div class="lock-row"><span class="target-hint">${m.target === 'dual' ? '点头像选 1～2 人' : ['single', 'splash'].includes(m.target) ? '点头像选择目标' : m.target === 'path' ? '按所选方向分配点数' : '无需指定目标'}${ui.targets.length ? ' · ' + ui.targets.map(id => esc(nameOf(id))).join('、') : ''}</span><button class="primary-button" data-act="lock" ${busy ? 'disabled' : ''}>锁定 · ${esc(m.name)} ↗</button></div></section>`;
}
function legalMoves(room) { return availableMoves({ players: room.players, round: room.round }, data.self.id); }
function moveButton(m) { return `<button class="move-result ${ui.move === m.id ? 'selected' : ''}" data-act="move" data-id="${m.id}"><b>${esc(m.name)}</b><small>${esc(cost(m))}</small></button>`; }
function showAllMoves() {
  const room = data?.room;
  if (room?.isSpectator || room?.phase !== 'selecting' || room.ownAction) { modal.close(); return; }
  const moves = legalMoves(room), signature = JSON.stringify([moves.map(m => m.id), ui.move]);
  if (modal.open && modal.dataset.kind === 'available' && modal.dataset.signature === signature) return;
  show(`<h2>所有可出招式</h2><p class="fine">仅列出本回合可用的招式，点击即可选择。</p><div class="available-list">${moves.map(moveButton).join('')}</div>`);
  modal.dataset.kind = 'available';
  modal.dataset.signature = signature;
}
function updateBlessingControls() {
  const c = data?.room?.pending, form = $('#blessing');
  if (!form || c?.kind !== 'blessing') return;
  const total = blessingTotal(c, ui.blessing);
  $('#blessing-left').textContent = c.budget - total;
  let valid = total <= c.budget;
  for (const event of c.events) {
    const row = form.querySelector(`[data-event="${event.id}"]`), max = blessingLimit(c, ui.blessing, event.id);
    const input = row.querySelector('input'), amount = Number(ui.blessing[event.id] ?? 0);
    input.max = max;
    const legal = input.value !== '' && Number.isInteger(amount) && amount >= 0 && amount <= max;
    valid &&= legal;
    for (const button of row.querySelectorAll('.blessing-quick')) {
      button.hidden = Number(button.dataset.value) > max;
      button.setAttribute('aria-pressed', String(Number(button.dataset.value) === amount));
    }
    row.querySelector('.blessing-outcome').textContent = legal ? `承受 ${(event.amount - amount) * (event.multiplier || 1)} 伤害${event.multiplier > 1 ? ' · 诅咒在减伤后翻倍' : ''}${max === 0 ? ' · 当前无法再减伤' : ''}` : `请输入 0～${max} 的整数`;
  }
  $('#blessing-error').textContent = valid ? '' : '减伤不能超过剩余祝福值，也不能将单次伤害减到 0。';
  form.querySelector('[type=submit],button.primary-button').disabled = !valid || busy;
}
function roomFooter(room, me) {
  const watchers = `<span class="watcher-list">观众 ${room.spectators.length} 人${room.spectators.length ? '：' + room.spectators.map(s => esc(s.name)).join('、') : ''}</span>`;
  if (room.isSpectator) return `<div class="mobile-status">观战中 · 点击玩家头像查看状态、资源与库存。${watchers}</div>`;
  return `<div class="mobile-status">你的资源：${Object.entries(BASE_RESOURCE_NAMES).map(([k, name]) => `${name} ${me.resources[k]}`).join(' · ')}<button class="text-button" data-act="stock">招式库存 ${stockEntries(me).reduce((sum, [key]) => sum + me.resources[key], 0)}</button><div class="own-effects">${statusBadges(room, me)}</div>${watchers}</div>`;
}
function roomPage(room) {
  const me = room.players.find(p => p.id === data.self.id), active = room.players.filter(p => !p.left), living = active.filter(p => !(p.defeated ?? p.hp <= 0));
  const title = room.phase === 'selecting' ? room.ownAction ? '已锁定，等待亮招' : '秘密选择，同时亮招' : room.phase === 'choice' ? '完成回合中的选择' : room.phase === 'reveal' ? '同时亮招 · 结算结果' : room.phase === 'finished' ? '本局结束' : '集结，准备开局';
  return `<div class="room-toolbar"><div class="room-title"><small>ROOM / ${room.id}</small><h1>${esc(room.name)}</h1></div><div class="toolbar-actions"><button class="secondary-button small" data-act="invite">邀请朋友 ↗</button><button class="text-button" data-act="leave">退出房间</button></div></div><div class="battle-layout"><section class="arena-wrap"><div class="arena-corner"><button class="text-button" data-act="scores">胜场榜</button><button class="text-button" data-act="history">战况记录</button><button class="text-button" data-act="rules">招式手册</button></div><div class="arena ${active.length > 6 ? 'many-players' : ''}"><div class="arena-circle"></div><div class="arena-center"><span class="eyebrow">${room.round ? 'ROUND ' + String(room.round).padStart(2, '0') : 'BIGARM ARENA'}</span><div class="symbol">✦</div><h2>${title}</h2><p>${room.phase === 'selecting' ? `${room.submitted.length} / ${living.length} 已锁定` : `${active.length} / ${room.capacity} 人 · ${living.length} 人存活`}</p><div class="clock" data-countdown></div></div>${seats(room)}${punchFlights()}</div>${roomFooter(room, me)}</section><aside class="command-panel">${arsenal(room, me)}</aside></div>`;
}
function positionSeats() {
  const arena = $('.arena'); if (!arena) return;
  const w = arena.clientWidth, h = arena.clientHeight, mobile = w < 550;
  for (const el of document.querySelectorAll('.seat')) {
    const angle = Math.PI / 2 + Number(el.dataset.position) * Math.PI * 2 / Number(el.dataset.count);
    el.style.left = `${w / 2 + Math.cos(angle) * (w / 2 - (mobile ? 48 : 85))}px`;
    el.style.top = `${h / 2 + Math.sin(angle) * Math.max(40, h / 2 - (mobile ? 53 : 85))}px`;
    el.style.setProperty('--dir-x', (-Math.cos(angle)).toFixed(3));
    el.style.setProperty('--dir-y', (-Math.sin(angle)).toFixed(3));
  }
}
// 座位坐标在 positionSeats 之后才确定，飞拳、墨迹与扎刀按两端座位实时对齐。
function positionFlights() {
  const arena = $('.arena'); if (!arena) return;
  const center = id => { const seat = arena.querySelector(`.seat[data-id="${id}"]`); return seat ? [parseFloat(seat.style.left) || 0, parseFloat(seat.style.top) || 0] : null; };
  for (const el of arena.querySelectorAll('[data-punch-flight]')) {
    const f = punchFx.find(x => x.id === Number(el.dataset.punchFlight));
    const trail = arena.querySelector(`[data-punch-trail="${el.dataset.punchFlight}"]`);
    const from = f && center(f.fromId), to = f && center(f.targetId);
    if (!from || !to) { el.hidden = true; if (trail) trail.hidden = true; continue; }
    const dx = to[0] - from[0], dy = to[1] - from[1], heading = Math.atan2(dy, dx) * 180 / Math.PI;
    // 飞刀提前停在目标身前，让扎刀动画接续钉入；其余道具飞到目标中心。
    const dist = Math.hypot(dx, dy) || 1, pull = Math.max(0, Math.min(f.projectile?.stopShort || 0, dist - 60));
    const endX = dx - dx / dist * pull, endY = dy - dy / dist * pull;
    el.style.left = `${from[0]}px`; el.style.top = `${from[1]}px`;
    el.style.setProperty('--fx', `${endX.toFixed(1)}px`);
    el.style.setProperty('--fy', `${endY.toFixed(1)}px`);
    el.style.setProperty('--rot', `${(heading + 90).toFixed(2)}deg`);
    if (trail) {
      trail.style.left = `${from[0]}px`; trail.style.top = `${from[1]}px`;
      trail.style.setProperty('--rot', `${heading.toFixed(2)}deg`);
      trail.style.setProperty('--len', `${Math.hypot(dx, dy).toFixed(1)}px`);
    }
  }
  // 扎在目标身上的飞刀：刀尖入射角与飞行航向一致，指向命中者。
  for (const el of arena.querySelectorAll('[data-punch-stuck]')) {
    const f = punchFx.find(x => x.id === Number(el.dataset.punchStuck));
    const from = f && center(f.fromId), to = f && center(f.playerId);
    if (!from || !to) continue;
    el.style.setProperty('--rot', `${(Math.atan2(to[1] - from[1], to[0] - from[0]) * 180 / Math.PI + 90).toFixed(2)}deg`);
  }
}
function render() {
  if (composing) return;
  const stable = JSON.stringify([data?.self, data?.rooms, data?.room, ui, token === accountSession ? 'account' : !!token, accountsEnabled, busy]);
  if (stable === key) return; key = stable;
  const focused = app.contains(document.activeElement) ? document.activeElement : null;
  const controlKey = el => el.id ? `#${el.id}` : el.form?.id && el.name ? `#${el.form.id} [name="${el.name}"]` : null;
  const drafts = [...app.querySelectorAll('input:not(#move-search),select,textarea')].map(el => [controlKey(el), el.value]);
  const focus = focused ? { selector: controlKey(focused), start: focused.selectionStart, end: focused.selectionEnd } : null;
  const scroll = ['.command-panel', '.command-panel > .panel', '.blessing-events', '#move-results']
    .map(selector => [selector, $(selector)?.scrollTop || 0]);
  document.body.classList.toggle('in-game', !!(token && data?.room));
  app.innerHTML = !token || !data ? home() : data.room ? roomPage(data.room) : lobby();
  for (const [selector, value] of drafts) if (selector && $(selector)) $(selector).value = value;
  $('#user-button').classList.toggle('hidden', !data?.self); $('#user-button').textContent = data?.self?.name || '';
  for (const kind of ['login', 'register']) {
    const link = $('#nav-account-' + kind);
    link.classList.toggle('hidden', !accountsEnabled || !data?.self || token === accountSession || !!data.room);
    link.href = accountHref(kind);
  }
  for (const [selector, top] of scroll) if ($(selector)) $(selector).scrollTop = top;
  const restore = focus?.selector ? $(focus.selector) : null;
  if (restore) { restore.focus({ preventScroll: true }); if (focus.start != null) restore.setSelectionRange(focus.start, focus.end); }
  for (const el of document.querySelectorAll('[data-feedback]')) {
    const f = feedback.find(f => f.id === Number(el.dataset.feedback));
    el.style.animationDelay = `${-(Date.now() - f.start)}ms`;
  }
  for (const el of document.querySelectorAll('[data-punch]')) {
    const age = `${Date.now() - punchFx.find(f => f.id === Number(el.dataset.punch))?.start}ms`;
    el.style.setProperty('--fx-age', age);
    const seat = el.closest('.seat');
    if (seat && (el.classList.contains('hit') || el.classList.contains('stuck'))) seat.style.setProperty('--fx-age', age);
  }
  for (const el of document.querySelectorAll('[data-punch-flight], [data-punch-trail]')) {
    const id = Number(el.dataset.punchFlight ?? el.dataset.punchTrail);
    el.style.setProperty('--fx-age', `${Date.now() - (punchFx.find(f => f.id === id)?.start ?? Date.now())}ms`);
  }
  for (const el of document.querySelectorAll('[data-basic-fx]')) {
    const age = `${Date.now() - (basicFx.find(f => f.id === Number(el.dataset.basicFx))?.start ?? Date.now())}ms`;
    el.style.setProperty('--fx-age', age);
    // 头像层面的次级动画（发力顶起、闪避弹出）随印记同步进度。
    const seat = el.closest('.seat');
    if (seat) seat.style.setProperty('--stamp-age', age);
  }
  for (const el of document.querySelectorAll('.taking-damage')) {
    const f = feedback.find(f => f.playerId === el.dataset.id && f.kind === 'damage');
    el.style.setProperty('--impact-age', `${-(Date.now() - f.start)}ms`);
  }
  if (modal.open && modal.dataset.kind === 'available') showAllMoves();
  positionSeats(); positionFlights(); countdown(); updateBlessingControls();
}
function countdown() { const deadline = data?.room?.deadline; for (const el of document.querySelectorAll('[data-countdown]')) el.textContent = deadline ? `${Math.max(0, Math.ceil((deadline - Date.now() - offset) / 1000))}s` : ''; }
function showRules(query = '') {
  const matches = Object.values(MOVES).filter(m => `${m.name}${describe(m)}`.toLowerCase().includes(query.toLowerCase()));
  show(`<span class="eyebrow">FIELD GUIDE / ${Object.keys(MOVES).length} ACTIONS</span><h2>大臂 · 招式手册</h2><p class="fine">开局 5 生命，零资源。基础动作免费获得资源；攻击点数只在互攻时比较，低者失效、等点抵消。</p><input class="rule-search" id="rule-search" placeholder="搜索招式或效果" value="${esc(query)}" aria-label="搜索招式"><div class="rules-note">基础方盾、圆盾是当回合防法，与持有的护盾不同。护盾上限 5 盾位、同名最多 2 件；四种元素盾合计最多 2 件，生产器每种最多 1 件且合计最多 2 件。超限在判死后作必要弃置。祝福值按每次伤害减伤，最终必须大于 0。</div><div class="rules-list">${matches.map(m => `<article class="rule-card">${detail(m)}${m.type === 'equipment' ? `<p>位置 ${EQUIPMENT[m.id].position} · 占 ${EQUIPMENT[m.id].slots} 盾位${EQUIPMENT[m.id].electric ? ' · 可被小电移除' : ''}</p>` : ''}</article>`).join('')}</div>`);
}
function showPlayer(id) {
  const p = data.room.players.find(p => p.id === id);
  show(`<h2>${esc(p.name)}</h2><div class="detail-stats">${Object.entries(BASE_RESOURCE_NAMES).map(([k, name]) => `<span>${esc(name)} ${p.resources[k]}</span>`).join('')}</div><p>生命 ${p.hp} / ${p.maxHp}${p.airborne ? ' · 在空中' : ''}</p><div class="equipment-detail">${p.shields.map(s => `<p>${esc(shieldLabel(s))}</p>`).join('') || '暂无装备'}</div><div class="player-effects">${statusBadges(data.room, p) || '<p class="fine">没有持续状态</p>'}</div><h3>招式库存</h3><div class="detail-stats">${stockEntries(p).map(([key, name]) => `<span>${esc(name)} × ${p.resources[key]}</span>`).join('') || '<p class="fine">暂无招式库存</p>'}</div>`);
}
async function perform(action) {
  if (busy) return; busy = true;
  try { await action(); await refresh(); } catch (e) { toast(e.message); } finally { busy = false; key = ''; render(); }
}
document.addEventListener('submit', event => {
  if (!event.target.matches('#login,#create,#join,#blessing')) return;
  event.preventDefault(); const form = event.target, fields = new FormData(form);
  if (form.id === 'login') return perform(async () => {
    const input = form.elements.name, name = input.value.trim();
    if (!name) { input.value = ''; input.reportValidity(); return; }
    const button = form.querySelector('button');
    button.disabled = true;
    try {
      const result = await api('/api/session', { name });
      token = result.token; sessionStorage.setItem('bigarm-token', token); receive(result);
      if (modal.contains(form)) modal.close();
      const invite = new URL(location.href).searchParams.get('room');
      if (invite) await api('/api/rooms/join', { roomId: invite });
    } finally { button.disabled = false; }
  });
  if (form.id === 'create') return perform(() => api('/api/rooms/create', { name: fields.get('name'), capacity: Number(fields.get('capacity')) }));
  if (form.id === 'join') return perform(() => api('/api/rooms/join', { roomId: fields.get('roomId') }));
  if (form.id === 'blessing') return perform(() => api('/api/game/choice', { round: data.room.round, requestId: data.room.pending.id, answer: Object.fromEntries([...fields].map(([k, v]) => [k, Number(v)])) }));
});
document.addEventListener('click', event => {
  const button = event.target.closest('[data-act]'); if (!button || button.disabled) return;
  const { act, id } = button.dataset, room = data?.room;
  if (act === 'guest-login') return showGuestLogin();
  if (act === 'rules') return showRules();
  if (act === 'stock') return showStock();
  if (act === 'join') return perform(() => api('/api/rooms/join', { roomId: id }));
  if (act === 'participate') return perform(() => api('/api/rooms/participate', {}));
  if (act === 'ready') return perform(() => api('/api/rooms/ready', {}));
  if (act === 'leave') return perform(() => api('/api/rooms/leave', {}));
  if (act === 'all-moves') return showAllMoves();
  if (act === 'move-detail') return show(`<div class="rule-card">${detail(MOVES[id])}</div>`);
  if (act === 'bless') {
    if (room?.pending?.kind !== 'blessing' || room.pending.playerId !== data.self.id) return;
    const amount = Number(button.dataset.value);
    if (amount > blessingLimit(room.pending, ui.blessing, id)) return;
    ui.blessing[id] = amount;
    document.getElementsByName(id)[0].value = amount;
    updateBlessingControls(); return;
  }
  if (act === 'direction') { ui.direction = id; render(); return; }
  if (act === 'move') {
    if (room?.phase !== 'selecting' || room.ownAction || !legalMoves(room).some(m => m.id === id)) return;
    ui.move = id; ui.targets = []; ui.search = '';
    loadMoveImage(id);
    if (modal.open && modal.dataset.kind === 'available') modal.close();
    const others = room.players.filter(p => p.hp > 0 && !p.left && p.id !== data.self.id);
    if (others.length === 1 && ['single', 'dual', 'splash'].includes(MOVES[id].target)) ui.targets = [others[0].id];
    render(); return;
  }
  if (act === 'seat') {
    const m = MOVES[ui.move], p = room.players.find(p => p.id === id);
    if (!room.isSpectator && room.phase === 'selecting' && !room.ownAction && ['single', 'dual', 'splash'].includes(m?.target) && id !== data.self.id && p.hp > 0 && !p.left) {
      if (m.target === 'dual') ui.targets = ui.targets.includes(id) ? ui.targets.filter(x => x !== id) : [...ui.targets, id].slice(-2);
      else ui.targets = [id]; render();
    } else showPlayer(id);
    return;
  }
  if (act === 'lock') {
    const m = MOVES[ui.move]; if (['single', 'dual', 'splash'].includes(m.target) && !ui.targets.length) return toast('请先点击头像选择目标。');
    return perform(() => api('/api/game/action', { round: room.round, move: m.id, target: ui.targets[0], targets: ui.targets, direction: ui.direction }));
  }
  if (act === 'premove' || act === 'premove-clear') {
    for (const control of document.querySelectorAll('.premove-panel button')) control.disabled = true;
    return perform(() => api('/api/game/premove', { gameNumber: room.gameNumber, round: room.round, ...(act === 'premove-clear' ? { clear: true } : { move: id }) }));
  }
  if (act === 'choice') return perform(() => api('/api/game/choice', { round: room.round, requestId: room.pending.id, answer: id }));
  if (act === 'invite') {
    const link = `${location.origin}/?room=${room.id}`;
    show(`<h2>邀请朋友</h2><p class="fine">房间号：${room.id} · 让朋友访问同一台服务器。</p><input class="invite-field" aria-label="邀请链接" readonly value="${esc(link)}"><button class="primary-button" data-act="copy">复制邀请链接</button>`); return;
  }
  if (act === 'copy') { if (!navigator.clipboard) toast('请长按或选中链接复制。'); else navigator.clipboard.writeText($('.invite-field').value).then(() => toast('邀请链接已复制。')).catch(() => toast('请长按或选中链接复制。')); return; }
  if (act === 'history') { show(`<h2>战况记录</h2><div class="log-list">${room.history.length ? room.history.map(h => `<article class="log-entry"><h3>第 ${h.gameNumber} 局 · 回合 ${h.round}</h3>${h.logs.map(l => `<p>${esc(l.text)}</p>`).join('')}${h.damage.length ? `<p class="accent">最终伤害：${h.damage.map(d => `${esc(nameOf(d.target))} −${d.amount - d.blessing}`).join(' · ')}</p>` : ''}</article>`).join('') : '<p class="fine">第一回合后会在这里记录每一次判定。</p>'}</div>`); return; }
  if (act === 'scores') { show(`<h2>本房间胜场榜</h2>${room.leaderboard.map(p => `<div class="score-row"><b>${esc(p.name)}</b><span>${p.wins} 胜 / ${p.games} 局</span></div>`).join('')}`); return; }
  if (act === 'logout') return perform(async () => {
    if (token === accountSession) {
      const result = await api('/auth/logout', {});
      if (!result.revoked) toast('已退出大臂。暂未能通知账号中心，可在主站退出所有设备。');
    } else if (room) await api('/api/rooms/leave', {});
    token = null; data = null; sessionStorage.removeItem('bigarm-token'); modal.close();
  });
});
document.addEventListener('input', event => {
  if (event.target.id === 'move-search') { ui.search = event.target.value; if (!event.isComposing) render(); }
  if (event.target.id === 'rule-search' && !event.isComposing) { const cursor = event.target.selectionStart; showRules(event.target.value); $('#rule-search').focus(); $('#rule-search').setSelectionRange(cursor, cursor); }
  if (event.target.closest('#create')) { ui.roomName = $('#create [name=name]').value; ui.capacity = Number($('#create [name=capacity]').value); }
  if (event.target.closest('#blessing')) { ui.blessing[event.target.name] = event.target.value; updateBlessingControls(); }
});
document.addEventListener('compositionstart', event => { if (app.contains(event.target) || event.target.id === 'rule-search') composing = true; });
document.addEventListener('compositionend', event => {
  composing = false;
  if (event.target.id === 'move-search') ui.search = event.target.value;
  if (event.target.id === 'rule-search') { const value = event.target.value; showRules(value); $('#rule-search').focus(); }
  render();
});
document.addEventListener('keydown', event => {
  if (event.target.id !== 'move-search' || event.isComposing) return;
  if (event.key === 'Escape') { ui.search = ''; render(); }
  if (event.key === 'ArrowDown') { event.preventDefault(); $('#move-results button')?.focus(); }
  if (event.key === 'Enter') { event.preventDefault(); $('#move-results button')?.click(); }
});
$('#rules-button').addEventListener('click', () => showRules());
$('#user-button').addEventListener('click', () => {
  if (token === accountSession) {
    if (data.room) window.open('/profile?from=game', '_blank', 'noopener');
    else location.assign('/profile');
    return;
  }
  show(`<h2>${esc(data.self.name)}</h2><p class="fine">刷新保留同一标签页身份，新标签页可以作为另一个玩家。</p><button class="secondary-button" data-act="logout">${data.room ? '离开房间并' : ''}更换临时昵称</button>`);
});
$('#close-modal').addEventListener('click', () => modal.close());
window.addEventListener('resize', positionSeats); setInterval(countdown, 250);
render(); connected(true);
const params = new URLSearchParams(location.search);
if (params.get('account') === 'failed') {
  params.delete('account'); history.replaceState({}, '', location.pathname + (params.size ? '?' + params : ''));
  toast('玄天账号登录未完成，请重试。');
}
const guest = token;
async function resumeIdentity(body) {
  const result = await api('/api/session', body);
  token = result.account ? accountSession : result.token;
  if (result.account) sessionStorage.removeItem('bigarm-token');
  receive(result);
  const invite = params.get('room');
  if (invite && !result.room) {
    try { await api('/api/rooms/join', { roomId: invite }); await refresh(); } catch (e) { toast(e.message); }
  }
}
try {
  const status = await fetch('/auth/session', { signal: AbortSignal.timeout(3000) }).then(res => res.json());
  accountsEnabled = status.enabled; render();
  if (status.signedIn && !data && !busy) await resumeIdentity({ account: true });
} catch (e) { if (accountsEnabled) toast(e.message); }
if (guest && !data && !busy) {
  token = guest;
  try { await resumeIdentity({ token }); }
  catch { token = null; sessionStorage.removeItem('bigarm-token'); render(); }
}
polling();
