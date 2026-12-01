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
    const context = await browser.newContext({ viewport: { width: 360, height: 800 } });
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
      const match = { roomName: '测试房', gameNumber: 1, rounds: 2, outcome: 'win', endedAt: Date.now() };
      await context.route('**/auth/profile', route => route.fulfill({ json: {
        game, name: self.name, loginDays: 2, ladder: null, inRoom: false,
        modes: [{ id: 'room', name: '好友房间', available: true, games: 2, wins: 1, losses: 1, draws: 0 },
          { id: 'matching', name: '匹配', available: false, games: 0, wins: 0, losses: 0, draws: 0 }],
        visits: game === 'zaizai' ? [{ id: 'visit', roomName: '测试房', games: 2, wins: 1, losses: 1, draws: 0, enteredAt: Date.now(), exitedAt: Date.now() }] : null,
        matches: [match, { ...match, gameNumber: 2, outcome: 'loss' }]
      } }));
      await context.route('**/auth/profile/visit?*', route => route.fulfill({ json: {
        matches: [match, { ...match, gameNumber: 2, outcome: 'loss' }], hasMore: false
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
      await page.locator('#user-button').click();
      await page.waitForURL('**/profile');
      await page.getByText('2 天').waitFor();
      assert.equal(await page.locator('link[rel=icon]').getAttribute('href'), favicon);
      assert.equal(await page.locator('.brand-icon').getAttribute('src'), favicon);
      assert.ok(await page.locator('.brand-icon').evaluate(async img => { await img.decode(); return img.naturalWidth > 0; }));
      assert.equal(await page.locator('html').getAttribute('data-game'), game);
      assert.doesNotMatch(await page.locator('main').innerText(), /北京时间去重|上线后开始统计/);
      if (game === 'zaizai') {
        await page.getByText(/进入：.*退出：/).click();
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
