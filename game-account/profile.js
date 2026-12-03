const $ = id => document.getElementById(id);
const make = (tag, text, cls) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (cls) node.className = cls;
  return node;
};
const time = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', dateStyle: 'medium', timeStyle: 'short' });
const achievementTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: 'long', day: 'numeric',
  hour: '2-digit', minute: '2-digit', hourCycle: 'h23'
});
const legacyAchievementTime = Date.parse('2026-12-02T12:00:00+08:00');
const labels = { win: '胜利', loss: '失败', draw: '平局' };
let profile;

function ladderDelta(delta) {
  const value = Number.isInteger(delta) ? delta : 0;
  return make('span', '天梯 ' + (value > 0 ? '+' + value : value < 0 ? '−' + -value : '±0'),
    'elo-delta' + (value > 0 ? ' win' : value < 0 ? ' loss' : ' muted'));
}

function achievementDate(unlockedAt) {
  let date = new Date(Number.isSafeInteger(unlockedAt) && unlockedAt > 0 ? unlockedAt : legacyAchievementTime);
  if (!Number.isFinite(date.getTime())) date = new Date(legacyAchievementTime);
  const stamp = make('time', achievementTime.format(date), 'achievement-date');
  stamp.dateTime = date.toISOString();
  return stamp;
}

async function request(path, init) {
  const response = await fetch(path, { ...init, signal: AbortSignal.timeout(10000) });
  const body = await response.json();
  if (!response.ok) throw Object.assign(new Error(body.error), { status: response.status });
  return body;
}

function appendMatch(list, match, grouped) {
  const row = make('li', null, 'record match-record');
  const copy = make('div', null, 'record-copy');
  row.append(make('strong', labels[match.outcome], 'result-badge ' + match.outcome), copy);
  copy.append(make('strong', grouped ? '第 ' + match.gameNumber + ' 小局' : match.roomName + ' · 第 ' + match.gameNumber + ' 局', 'record-title'));
  if (grouped) copy.append(ladderDelta(match.ratingDelta));
  copy.append(make('span', time.format(match.endedAt) + ' · ' + match.rounds + ' 回合' +
    (match.winnerName ? ' · 胜者：' + match.winnerName : ''), 'match-meta'));
  if (match.participants?.length) {
    copy.append(make('span', '结算生命：' + match.participants.map(p => p.name + ' ' + p.hp).join('、'), 'match-meta'));
  }
  list.append(row);
}

function appendVisit(list, visit) {
  const row = make('li', null, 'record visit-record');
  const details = make('details'), summary = make('summary');
  const top = make('div', null, 'visit-top'), totals = make('div', null, 'visit-totals');
  totals.append(make('span', visit.games + ' 局'), make('span', visit.wins + ' 胜', 'win'),
    make('span', visit.losses + ' 负', 'loss'), make('span', visit.draws + ' 平'));
  totals.append(ladderDelta(visit.ratingDelta));
  top.append(make('strong', visit.roomName, 'record-title'), totals);
  summary.append(top, make('span', '进入：' + time.format(visit.enteredAt) + ' · 退出：' +
    (visit.exitedAt != null ? time.format(visit.exitedAt) : visit.interrupted ? '未记录' : '仍在房间'), 'visit-times'));
  details.append(summary);
  const inner = make('div', null, 'visit-details');
  if (!visit.games) inner.append(make('p', '此次进房没有已结算的小局。', 'muted'));
  else {
    const matches = make('ul', null, 'records'), feedback = make('p', null, 'muted visit-feedback'), more = make('button', '加载更多小局', 'secondary-button');
    let page = 0, busy = false;
    more.type = 'button';
    more.hidden = true;
    feedback.setAttribute('role', 'status');
    async function load() {
      if (busy) return;
      busy = true;
      more.disabled = true;
      feedback.textContent = '正在读取小局…';
      try {
        const result = await request('/auth/profile/visit?' + new URLSearchParams({ id: visit.id, page }));
        for (const match of result.matches) appendMatch(matches, match, true);
        page++;
        more.hidden = !result.hasMore;
        more.textContent = '加载更多小局';
        feedback.textContent = '';
      } catch (error) {
        feedback.textContent = error.status === 401 ? '登录已失效，请重新打开个人主页。' : '暂时无法读取小局。';
        more.hidden = error.status === 401;
        more.textContent = '重试';
      } finally { busy = false; more.disabled = false; }
    }
    more.addEventListener('click', load);
    details.addEventListener('toggle', () => { if (details.open && page === 0) void load(); });
    inner.append(matches, feedback, more);
  }
  details.append(inner);
  row.append(details);
  list.append(row);
}

function renderMode() {
  const mode = profile.modes.find(item => item.id === $('mode').value);
  const records = $('records');
  records.replaceChildren();
  $('mode-summary').replaceChildren(...[
    ['总场次', mode.games, ''], ['胜场', mode.wins, 'win'], ['负场', mode.losses, 'loss'], ['平局', mode.draws, '']
  ].map(([label, count, cls]) => {
    const stat = make('div');
    stat.append(make('dt', label), make('dd', count, cls));
    return stat;
  }));
  $('mode-summary').hidden = !mode.available;
  if (!mode.available) {
    records.append(make('p', '此模式待开放。', 'record-empty'));
    return;
  }
  const entries = profile.visits ?? profile.matches;
  if (!entries.length) {
    records.append(make('p', '还没有对局记录', 'record-empty'));
    return;
  }
  const list = make('ul', null, 'records');
  for (const item of entries) {
    if (profile.visits) appendVisit(list, item);
    else appendMatch(list, item, false);
  }
  records.append(list);
}

async function loadProfile() {
  $('status').textContent = '正在读取个人记录…';
  $('retry').hidden = true;
  $('login-note').hidden = true;
  try {
    profile = await request('/auth/profile');
    $('name').textContent = profile.name;
    $('identity').hidden = false;
    $('days').textContent = profile.loginDays + ' 天';
    $('rating').textContent = profile.ladder ?? (profile.game === 'zaizai' ? '暂不可用' : '待开放');
    const rank = profile.game === 'zaizai' && Number.isInteger(profile.ladderRank) && profile.ladderRank >= 1 && profile.ladderRank <= 100
      ? profile.ladderRank : null;
    $('ladder-rank').hidden = rank === null;
    $('ladder-rank').textContent = rank === null ? '' : '#' + rank;
    $('mode').replaceChildren(...profile.modes.map(mode => Object.assign(make('option', mode.name), { value: mode.id })));
    renderMode();
    if (profile.game === 'zaizai') {
      const earned = [...(profile.achievements ?? [])].sort((a, b) => b.stars - a.stars);
      $('achievement-count').textContent = '已完成 ' + earned.length + ' 项';
      $('achievement-list').replaceChildren(...earned.map(item => {
        const row = make('li', null, 'record earned-achievement stars-' + item.stars);
        row.append(make('strong', item.title, 'achievement-title'), make('p', item.description, 'achievement-description'),
          achievementDate(item.unlockedAt));
        return row;
      }));
      $('achievement-list').hidden = !earned.length;
    }
    $('status').textContent = '';
    $('profile').hidden = false;
  } catch (error) {
    $('status').textContent = error.status === 401 ? '当前未登录。' : '暂时无法读取个人主页，请稍后重试。';
    $('login-note').hidden = error.status !== 401;
    $('retry').hidden = error.status === 401;
  }
}

$('mode').addEventListener('change', renderMode);
$('retry').addEventListener('click', loadProfile);
$('logout').addEventListener('click', async () => {
  if (profile.inRoom && !window.confirm('你还在房间内。退出登录也会离开房间，确定退出吗？')) return;
  $('logout').disabled = true;
  try {
    const result = await request('/auth/logout', { method: 'POST' });
    if (!result.revoked) alert('已退出当前游戏。暂未能通知账号中心，可在主站退出所有设备。');
    location.replace('/');
  } catch {
    $('status').textContent = '退出失败，请重试。';
    $('logout').disabled = false;
  }
});
if (new URLSearchParams(location.search).get('from') === 'game') {
  $('back').textContent = '← 返回原游戏标签页';
  $('back').addEventListener('click', event => { window.close(); if (window.closed) event.preventDefault(); });
}
void loadProfile();
