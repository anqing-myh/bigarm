const status = document.getElementById('ladder-status');
const retry = document.getElementById('ladder-retry');
const table = document.getElementById('ladder-table');
const rows = document.getElementById('ladder-rows');
const gainRate = new Intl.NumberFormat('zh-CN', { style: 'percent', maximumFractionDigits: 1 });

async function load() {
  retry.hidden = true;
  table.hidden = true;
  status.hidden = false;
  status.textContent = '正在读取排行榜…';
  try {
    const response = await fetch('/auth/leaderboard', { signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error('leaderboard unavailable');
    const { players } = await response.json();
    if (!players.length) { status.textContent = '暂时还没有玩家上榜。'; return; }
    rows.replaceChildren(...players.map(({ name, rating, games, gains }, index) => {
      const tr = document.createElement('tr');
      for (const value of [index + 1, name, rating, games ?? '—', gains ?? '—',
        games > 0 && gains != null ? gainRate.format(gains / games) : '—']) {
        tr.insertCell().textContent = value;
      }
      return tr;
    }));
    status.hidden = true;
    table.hidden = false;
  } catch {
    status.textContent = '排行榜暂时不可用，请稍后重试。';
    retry.hidden = false;
  }
}
retry.addEventListener('click', load);
void load();
