import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { createProfileStore } from './profile-store.mjs';

const proof = result => result.headers.getSetCookie()[0].split(';')[0];
const ok = body => Response.json(body);
const forbidden = () => new Response(null, { status: 401 });

export function accountTests(game, createServer) {
  if (game === 'zaizai') test('zaizai groups small games by visit and separates accounts and Beijing login days', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'game-profile-'));
    let store;
    try {
      store = createProfileStore(dir, game);
      const session = { name: 'A', account: { id: 'a' } };
      const other = { name: 'B', account: { id: 'b' } };
      const room = { id: 'ROOM01', name: 'Room' };
      const midnight = Date.parse('2026-12-01T16:00:00Z');
      store.markLogin(session, midnight - 1000);
      store.markLogin({ ...session, account: { id: 'a' } }, midnight - 1);
      store.markLogin(session, midnight);
      assert.equal(store.overview(session).loginDays, 2);
      store.enter(session, room, midnight);
      const first = session.profileVisitId;
      const roster = [{ id: 'p1', userId: 'a', visitId: first }];
      const result = { roomName: room.name, gameNumber: 1, endedAt: midnight + 100, participants: [{ name: 'A', hp: 1 }] };
      const wins = roster.map(p => ({ ...p, outcome: 'win', ratingDelta: 16 }));
      store.record('match1', wins, 3, result);
      store.record('match1', wins, 3, result);
      store.record('match2', roster.map(p => ({ ...p, outcome: 'loss', ratingDelta: -10 })), 4,
        { ...result, gameNumber: 2, endedAt: midnight + 200 });
      store.exit(session, midnight + 300);
      store.enter(session, room, midnight + 400);
      const second = session.profileVisitId;
      assert.notEqual(first, second);
      assert.equal(store.visit(other.account.id, first, 0), null);
      store.close();
      store = null;
      store = createProfileStore(dir, game);
      const summary = store.overview(session);
      assert.deepEqual(summary.visits.map(v => [v.id, v.games, v.wins, v.exitedAt, v.interrupted, v.ratingDelta]), [
        [second, 0, 0, null, 1, 0], [first, 2, 1, midnight + 300, 0, 6]
      ]);
      const { matches } = store.visit('a', first, 0);
      assert.deepEqual(matches.map(m => [m.gameNumber, m.outcome, m.ratingDelta]), [[2, 'loss', -10], [1, 'win', 16]]);
      assert.deepEqual(matches[0].participants, [{ name: 'A', hp: 1 }]);
    } finally { store?.close(); await rm(dir, { recursive: true, force: true }); }
  });

  test(game + ' verifies browser-bound PKCE, refreshes once and reports only registered match participants', async t => {
    const outbox = await mkdtemp(path.join(tmpdir(), 'game-account-'));
    const authOrigin = 'https://identity.example.test';
    const gameOrigin = 'https://' + game + '.example.test';
    const redirect = gameOrigin + '/auth/callback';
    const user = { id: '9d3bb0e6-32c1-46af-9358-03f449de3eff', username: '测试玩家' };
    const secret = 'fake-test-secret';
    const basic = 'Basic ' + Buffer.from(game + ':' + secret).toString('base64');
    let exchanges = 0, refreshes = 0, revocations = 0, expired = false, rejectRefresh = false;
    let authorize, online = false;
    const attempts = [];
    const account = {
      env: {
        XUANTIAN_AUTH_ORIGIN: authOrigin, XUANTIAN_CLIENT_ID: game, XUANTIAN_CLIENT_SECRET: secret,
        XUANTIAN_REDIRECT_URI: redirect, XUANTIAN_MATCH_OUTBOX: outbox
      },
      retryMs: 20, log() {},
      async fetcher(url, req) {
        assert.equal(url.origin, authOrigin);
        assert.equal(req.redirect, 'error');
        if (url.pathname === '/api/sso/user') {
          assert.match(req.headers.Authorization, /^Bearer access[12]$/);
          return expired && req.headers.Authorization === 'Bearer access1' || rejectRefresh ? forbidden() : ok({ user, client_id: game });
        }
        assert.equal(req.headers.Authorization, basic);
        if (game === 'zaizai' && url.pathname === '/api/game/zaizai/players/' + user.id) {
          assert.equal(req.method, 'GET');
          return ok({ initialRating: 1200, user, seasons: [] });
        }
        assert.equal(req.method, 'POST');
        assert.equal(req.headers['Content-Type'], 'application/json');
        const body = JSON.parse(req.body);
        const tokens = n => ok({ token_type: 'Bearer', access_token: 'access' + n,
          refresh_token: 'refresh' + n, expires_in: 900, refresh_expires_in: 3600 });
        if (url.pathname === '/api/sso/token') {
          exchanges++;
          assert.equal(body.code, 'single-use-code');
          assert.equal(body.redirect_uri, redirect);
          assert.equal(createHash('sha256').update(body.code_verifier).digest('base64url'), authorize.searchParams.get('code_challenge'));
          return tokens(1);
        }
        if (url.pathname === '/api/sso/refresh') {
          refreshes++;
          if (rejectRefresh) return forbidden();
          assert.equal(body.refresh_token, 'refresh1');
          await delay(40);
          return tokens(2);
        }
        if (url.pathname === '/api/sso/revoke') {
          revocations++;
          assert.equal(body.refresh_token, 'refresh2');
          return ok({ ok: true });
        }
        assert.equal(url.pathname, '/api/game/' + game + '/matches');
        attempts.push(body);
        return new Response(null, { status: online ? 200 : 503 });
      }
    };
    async function start() {
      const server = createServer({ account }).listen(0, '127.0.0.1');
      await once(server, 'listening');
      return server;
    }
    const server = await start();
    let restarted;
    async function stop(service) {
      if (service?.listening) await new Promise(resolve => service.close(resolve));
    }
    t.after(async () => { await stop(restarted); await stop(server); await rm(outbox, { recursive: true, force: true }); });
    const request = (route, options = {}) => fetch('http://127.0.0.1:' + server.address().port + route, { redirect: 'manual', ...options });
    const post = (route, body, identity = {}) => request(route, { method: 'POST',
      headers: { 'Content-Type': 'application/json', ...identity }, body: JSON.stringify(body) });
    const waitFor = async predicate => {
      for (let i = 0; i < 150; i++) {
        if (await predicate()) return;
        await delay(20);
      }
      assert.fail('operation timed out');
    };
    assert.deepEqual(await (await request('/auth/session')).json(), { enabled: true, signedIn: false });
    const startLogin = await request('/auth/login?room=a1b2c3');
    assert.equal(startLogin.status, 303);
    assert.match(startLogin.headers.getSetCookie()[0], /^__Host-.*; Path=\/; Secure; HttpOnly; SameSite=Lax$/);
    authorize = new URL(startLogin.headers.get('location'));
    assert.equal(authorize.origin + authorize.pathname, authOrigin + '/authorize');
    assert.equal(authorize.searchParams.get('code_challenge_method'), 'S256');
    const browser = { Cookie: proof(startLogin) };
    const register = await request('/auth/register', { headers: browser });
    const registerUrl = new URL(register.headers.get('location'));
    assert.equal(registerUrl.pathname, '/register');
    assert.match(registerUrl.searchParams.get('continue'), /^\/authorize\?/);
    assert.notEqual(new URL(registerUrl.searchParams.get('continue'), authOrigin).searchParams.get('state'), authorize.searchParams.get('state'));
    const callback = '/auth/callback?' + new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'single-use-code' });
    assert.equal((await request(callback)).headers.get('location'), '/?account=failed');
    assert.equal(exchanges, 0);
    const loggedIn = await request(callback, { headers: browser });
    assert.equal(loggedIn.headers.get('location'), '/?room=A1B2C3');
    assert.equal(loggedIn.headers.get('cache-control'), 'no-store');
    assert.equal(loggedIn.headers.get('referrer-policy'), 'no-referrer');
    assert.match(loggedIn.headers.getSetCookie()[0], /^__Host-.*-session=/);
    assert.equal((await request(callback, { headers: browser })).headers.get('location'), '/?account=failed');
    assert.equal(exchanges, 1);
    const member = { Cookie: proof(loggedIn) };
    const profile = async () => {
      const response = await request('/auth/profile', { headers: member });
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      return response.json();
    };
    assert.equal((await request('/auth/profile?userId=' + user.id)).status, 401);
    assert.equal((await request('/auth/login?next=profile', { headers: member })).headers.get('location'), '/profile');
    expired = true;
    const identities = await Promise.all(Array.from({ length: 4 }, () => post('/api/session', { account: true }, member).then(r => r.json())));
    assert.equal(refreshes, 1);
    assert.equal(identities[0].self.name, user.username);
    for (const session of identities) {
      assert.deepEqual(session.self, identities[0].self);
      assert.equal(session.token, undefined);
      assert.equal(session.account, true);
    }
    assert.equal((await post('/auth/logout', {}, { ...member, Origin: authOrigin })).status, 403);
    const visitor = await (await post('/api/session', { name: 'Guest', userId: 'forged' }, member)).json();
    assert.ok(visitor.token);
    assert.equal(visitor.account, undefined);
    assert.equal((await profile()).loginDays, 1);
    const guest = { Authorization: 'Bearer ' + visitor.token, ...member };
    assert.equal((await post('/api/rooms/create', { name: 'test', capacity: 2 }, member)).status, 200);
    const state = identity => request('/api/state' + (game === 'zaizai' ? '?poll=1' : ''), { headers: identity }).then(r => r.json());
    const roomId = (await state(member)).room.id;
    assert.equal((await post('/api/rooms/join', { roomId }, guest)).status, 200);
    await state(guest);
    assert.equal((await post('/api/rooms/ready', {}, member)).status, 200);
    assert.equal((await post('/api/rooms/ready', {}, guest)).status, 200);
    assert.equal((await state(member)).room.phase, 'selecting');
    assert.equal((await post('/api/rooms/leave', {}, guest)).status, 200);
    await waitFor(() => attempts.length > 0);
    assert.deepEqual(attempts[0].players, [{ userId: user.id, outcome: 'win', ratingDelta: 0, details: { rounds: 1 } }]);
    assert.match(attempts[0].matchId, /^[\w-]{36}$/);
    const overview = await profile();
    assert.equal(overview.game, game);
    assert.equal(overview.loginDays, 1);
    assert.equal(overview.ladder, game === 'zaizai' ? 1200 : null);
    assert.deepEqual(overview.modes.map(m => [m.id, m.games, m.wins]), [['room', 1, 1], ['matching', 0, 0]]);
    if (game === 'zaizai') {
      const visit = overview.visits[0];
      assert.equal(visit.roomId, roomId);
      assert.equal(visit.exitedAt, null);
      assert.equal(visit.games, 1);
      const details = '/auth/profile/visit?id=' + visit.id;
      assert.equal((await request(details)).status, 401);
      assert.equal((await (await request(details, { headers: member })).json()).matches[0].outcome, 'win');
      await post('/api/rooms/leave', {}, member);
      assert.ok((await profile()).visits[0].exitedAt >= visit.enteredAt);
    } else assert.equal(overview.matches[0].outcome, 'win');
    assert.equal((await post('/api/game/' + game + '/matches', { players: [{ outcome: 'win' }] }, member)).status, 404);

    const logout = await post('/auth/logout', {}, { ...member, Origin: gameOrigin });
    assert.deepEqual(await logout.json(), { ok: true, revoked: true });
    assert.equal(revocations, 1);
    assert.equal((await request('/api/state', { headers: member })).status, 401);
    assert.equal((await request('/api/state', { headers: guest })).status, 200);

    // A restart resumes the same match ID and payload even after the browser has signed out.
    await stop(server);
    assert.ok((await readdir(outbox)).some(name => name === attempts[0].matchId + '.json'));
    const count = attempts.length;
    online = true;
    restarted = await start();
    await waitFor(async () => attempts.length > count && !(await readdir(outbox)).includes(attempts[0].matchId + '.json'));
    for (const payload of attempts) assert.deepEqual(payload, attempts[0]);

    // Global revocation is detected before using the account for a new room.
    const base = 'http://127.0.0.1:' + restarted.address().port;
    const login2 = await fetch(base + '/auth/login', { redirect: 'manual' });
    authorize = new URL(login2.headers.get('location'));
    expired = false;
    const signIn2 = await fetch(base + '/auth/callback?' + new URLSearchParams({ state: authorize.searchParams.get('state'), code: 'single-use-code' }),
      { redirect: 'manual', headers: { Cookie: proof(login2) } });
    const persisted = await (await fetch(base + '/auth/profile', { headers: { Cookie: proof(signIn2) } })).json();
    assert.equal(persisted.loginDays, 1);
    assert.equal(persisted.modes[0].games, 1);
    rejectRefresh = true;
    const denied = await fetch(base + '/api/rooms/create', { method: 'POST', headers: { Cookie: proof(signIn2), 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(denied.status, 401);
    assert.match(denied.headers.getSetCookie()[0], /Max-Age=0/);
  });
}
