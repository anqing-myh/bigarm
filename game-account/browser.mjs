import assert from 'node:assert/strict';
import { once } from 'node:events';
import { chromium } from '../zaizai/node_modules/playwright/index.mjs';
import { createServer as zaizai } from '../zaizai/server/index.js';
import { createServer as bigarm } from '../bigarm/server/index.js';

// The HTTP integration tests cover the actual PKCE exchange and cookies.
// Here the browser gets a stub session so the UI can run fully offline.
const browser = await chromium.launch({
  headless: true,
  ...(process.env.BROWSER_PATH ? { executablePath: process.env.BROWSER_PATH } : process.platform === 'win32' ? { channel: 'msedge' } : {})
});
try {
  for (const [game, createServer] of Object.entries({ zaizai, bigarm })) {
    const server = createServer({ account: { env: {} } }).listen(0, '127.0.0.1');
    await once(server, 'listening');
    const context = await browser.newContext({ viewport: { width: 360, height: 800 }, timezoneId: 'UTC' });
    let signedIn = false;
    const self = { id: 'account-id', name: '账号玩家' };
    const snapshot = () => ({ self, rooms: [], room: null, serverTime: Date.now(), revision: 0 });
    try {
      const base = 'http://127.0.0.1:' + server.address().port;
      await context.route('**/auth/session', route => route.fulfill({ json: { enabled: true, signedIn } }));
      await context.route('**/auth/login', route => {
        signedIn = true;
        return route.fulfill({ status: 303, headers: { Location: base + '/' } });
      });
      await context.route('**/auth/logout', route => {
        signedIn = false;
        return route.fulfill({ json: { ok: true, revoked: true } });
      });
      const match = { roomName: '测试房', gameNumber: 1, rounds: 2, outcome: 'win', endedAt: Date.now(), ratingDelta: 16 };
      const achievements = [
        { id: 'first-move', title: 'hello world', description: '第一次手动出招', stars: 3 },
        { id: 'eight-players', title: '八仙过海', description: '完成一场八人对局', stars: 5, unlockedAt: Date.parse('2026-12-06T18:07:49Z') },
        { id: 'kills-10', title: '战斗高手（II）', description: '累计击杀 10 名玩家', stars: 4, unlockedAt: null },
        { id: 'move-charge', title: '欢迎来到仔仔！', description: '第一次使用「仔」', stars: 3 },
        { id: 'wins-1', title: '我们是冠军！（I）', description: '第一次赢得对局', stars: 3 }
      ];
      await context.route('**/auth/profile', route => route.fulfill({ json: {
        game, name: self.name, loginDays: 2, ladder: game === 'zaizai' ? 1206 : null, ladderRank: 1, achievements, inRoom: false,
        modes: [{ id: 'room', name: '好友房间', available: true, games: 2, wins: 1, losses: 1, draws: 0 },
          { id: 'matching', name: '匹配', available: false, games: 0, wins: 0, losses: 0, draws: 0 }],
        visits: game === 'zaizai' ? [{ id: 'visit', roomName: '测试房', games: 2, wins: 1, losses: 1, draws: 0, ratingDelta: 6, enteredAt: Date.now(), exitedAt: Date.now() }] : null,
        matches: [match, { ...match, gameNumber: 2, outcome: 'loss' }]
      } }));
      await context.route('**/auth/profile/visit?*', route => route.fulfill({ json: {
        matches: [match, { ...match, gameNumber: 2, outcome: 'loss', ratingDelta: -10 }], hasMore: false
      } }));
      await context.route('**/api/session', route => {
        if (!route.request().postDataJSON().account) return route.continue();
        return route.fulfill({ json: { ...snapshot(), account: true } });
      });
      await context.route('**/api/state', route => signedIn ? route.fulfill({ json: snapshot() }) : route.continue());
      await context.route('**/api/events', route => route.fulfill({
        contentType: 'text/event-stream', body: 'event: state\ndata: ' + JSON.stringify(snapshot()) + '\n\n'
      }));
      const page = await context.newPage();
      page.setDefaultTimeout(8000);
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      await page.goto(base);
      const favicon = await page.locator('link[rel=icon]').getAttribute('href');
      await page.locator('#account-register').waitFor();
      assert.equal(await page.locator('#account-register').getAttribute('href'), '/auth/register');
      assert.equal(await page.locator('#nickname').count(), 0);
      assert.ok(await page.locator('.home-entry #account-login').isVisible());
      assert.ok(await page.locator('.home-entry [data-act=guest-login]').isVisible());
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'account links fit on mobile');
      await page.locator('#account-login').click();
      await page.locator('#user-button').filter({ hasText: self.name }).waitFor();
      assert.equal(await page.evaluate(game => sessionStorage.getItem(game + '-token'), game), null);
      await page.reload();
      await page.locator('#user-button').filter({ hasText: self.name }).waitFor();
      if (game === 'zaizai') {
        let boardFails = true;
        await context.route('**/auth/leaderboard', route => boardFails
          ? route.fulfill({ status: 503, json: { error: 'unavailable' } })
          : route.fulfill({ json: { players: Array.from({ length: 100 }, (_, i) =>
            ({ name: i === 0 ? '<b>' + 'LongName'.repeat(12) + '</b>' : '玩家 ' + i, rating: 1350 - i,
              games: i === 1 ? 0 : i === 2 ? null : 12, gains: i === 1 ? 0 : i === 2 ? null : 4 })) } }));
        await page.getByRole('link', { name: '天梯排行榜' }).click();
        await page.waitForURL('**/leaderboard');
        assert.equal(favicon, '/favicon.svg?v=2');
        assert.equal(await page.locator('link[rel=icon]').getAttribute('href'), favicon);
        const iconResponse = await context.request.get(new URL(favicon, base).href);
        assert.equal(iconResponse.status(), 200);
        assert.match(iconResponse.headers()['content-type'], /^image\/svg\+xml/);
        await page.getByRole('heading', { name: '天梯排行榜', exact: true }).waitFor();
        assert.doesNotMatch(await page.locator('main').innerText(), /终身|好友房间/);
        await page.getByText('排行榜暂时不可用，请稍后重试。').waitFor();
        boardFails = false;
        await page.getByRole('button', { name: '重试' }).click();
        await page.locator('#ladder-rows tr').last().waitFor();
        assert.deepEqual((await page.locator('#ladder-table th').allTextContents()).slice(2), ['天梯分', '天梯场次', '上分场', '上分率']);
        assert.equal(await page.locator('#ladder-rows tr').count(), 100);
        const stats = n => page.locator('#ladder-rows tr').nth(n).locator('td').allTextContents();
        assert.deepEqual((await stats(0)).slice(2), ['1350', '12', '4', '33.3%']);
        assert.deepEqual((await stats(1)).slice(2), ['1349', '0', '0', '—']);
        assert.deepEqual((await stats(2)).slice(2), ['1348', '—', '—', '—']);
        assert.equal(await page.locator('#ladder-rows b').count(), 0);
        for (const width of [320, 360, 1440]) {
          await page.setViewportSize({ width, height: 800 });
          assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'leaderboard fits at ' + width);
        }
        await page.setViewportSize({ width: 360, height: 800 });
        await page.getByRole('link', { name: /返回大厅/ }).click();
        await page.locator('#user-button').filter({ hasText: self.name }).waitFor();
      }
      await page.locator('#user-button').click();
      await page.waitForURL('**/profile');
      await page.getByText('2 天').waitFor();
      assert.equal(await page.locator('link[rel=icon]').getAttribute('href'), favicon);
      assert.equal(await page.locator('.brand-icon').getAttribute('src'), favicon);
      assert.ok(await page.locator('.brand-icon').evaluate(async img => { await img.decode(); return img.naturalWidth > 0; }));
      assert.equal(await page.locator('html').getAttribute('data-game'), game);
      assert.doesNotMatch(await page.locator('main').innerText(), /北京时间去重|上线后开始统计/);
      if (game === 'zaizai') {
        await page.getByRole('link', { name: /天梯排行榜/ }).click();
        await page.waitForURL('**/leaderboard');
        await page.goBack();
        await page.getByText('2 天').waitFor();
        assert.equal(await page.locator('#rating').textContent(), '1206');
        const rank = page.locator('#ladder-rank');
        assert.equal(await rank.textContent(), '#1');
        assert.equal(await rank.evaluate(el => getComputedStyle(el).color), 'rgb(255, 212, 124)');
        const checkProfileLayout = async columns => {
          const geometry = await page.locator('.ladder-stat').evaluate(tile => {
            const bounds = id => tile.querySelector(id).getBoundingClientRect();
            return {
              rankGap: bounds('#ladder-rank').left - bounds('#rating').right,
              linkGap: bounds('.profile-ladder-link').left - bounds('#ladder-rank').right,
              fits: bounds('.profile-ladder-link').right <= tile.getBoundingClientRect().right
            };
          });
          assert.ok(geometry.fits && geometry.rankGap > geometry.linkGap && geometry.linkGap >= 0);
          assert.equal(await page.locator('#achievement-list').evaluate(el => getComputedStyle(el).gridTemplateColumns.split(' ').length), columns);
        };
        await checkProfileLayout(2);
        const titles = page.locator('.achievement-title');
        assert.deepEqual(await titles.allTextContents(), ['八仙过海', '战斗高手（II）', 'hello world', '欢迎来到仔仔！', '我们是冠军！（I）']);
        assert.deepEqual(await titles.evaluateAll(els => els.slice(0, 3).map(el => getComputedStyle(el).color)),
          ['rgb(255, 146, 146)', 'rgb(255, 212, 124)', 'rgb(156, 200, 255)']);
        assert.equal(await page.locator('.achievement-description').first().textContent(), '完成一场八人对局');
        assert.deepEqual((await page.locator('.achievement-date').allTextContents()).slice(0, 3),
          ['2026年12月7日 02:07', '2026年12月2日 12:00', '2026年12月2日 12:00']);
        assert.doesNotMatch(await page.locator('#achievement-list').textContent(), /★/);
        await page.setViewportSize({ width: 1440, height: 900 });
        await checkProfileLayout(4);
        await page.setViewportSize({ width: 320, height: 800 });
        await checkProfileLayout(2);
        await page.setViewportSize({ width: 360, height: 800 });
        assert.equal(await page.getByText('天梯 +6', { exact: true }).evaluate(el => getComputedStyle(el).color), 'rgb(255, 146, 146)');
        await page.getByText(/进入：.*退出：/).click();
        const gain = page.getByText('天梯 +16', { exact: true }), drop = page.getByText('天梯 −10', { exact: true });
        await gain.waitFor();
        assert.equal(await gain.evaluate(el => getComputedStyle(el).color), 'rgb(255, 146, 146)');
        assert.equal(await drop.evaluate(el => getComputedStyle(el).color), 'rgb(156, 200, 255)');
      } else {
        assert.equal(await page.getByRole('link', { name: /天梯排行榜/ }).count(), 0);
        assert.equal(await page.locator('#ladder-rank').isVisible(), false);
      }
      const win = page.getByText('胜利', { exact: true }), loss = page.getByText('失败', { exact: true });
      await win.waitFor();
      assert.equal(await win.evaluate(el => getComputedStyle(el).color), 'rgb(255, 146, 146)');
      assert.equal(await loss.evaluate(el => getComputedStyle(el).color), 'rgb(156, 200, 255)');
      await page.getByLabel('选择模式').selectOption('matching');
      await page.getByText('此模式待开放。').waitFor();
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'profile fits on mobile');
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.getByLabel('选择模式').selectOption('room');
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'profile fits on desktop');
      await page.getByRole('button', { name: /退出(仔仔|大臂)登录/ }).click();
      await page.locator('#account-login').waitFor();
      await page.getByRole('button', { name: '游客登录' }).click();
      assert.ok(await page.locator('dialog[open] #nickname').isVisible());
      await page.locator('#nickname').fill('游客');
      await page.locator(game === 'zaizai' ? '#login-form button[type=submit]' : '#login button').click();
      await page.locator('#user-button').filter({ hasText: '游客' }).waitFor();
      assert.deepEqual(errors, []);
      console.log(game + ': mobile account entry, reload, logout and guest play passed');
    } finally {
      await context.close();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
  }
} finally { await browser.close(); }
