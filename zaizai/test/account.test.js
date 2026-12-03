import assert from 'node:assert/strict';
import { test } from 'node:test';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { DatabaseSync } from 'node:sqlite';
import { calculateMultiplayerElo, placementsByElimination } from '../../game-account/elo.mjs';
import { readPlayerRating, readLeaderboard } from '../../game-account/zaizai-ladder.mjs';
import { createProfileStore } from '../../game-account/profile-store.mjs';
import { createServer } from '../server/index.js';
import { accountTests } from '../../game-account/test-suite.mjs';

accountTests('zaizai', createServer);

test('multiplayer Elo without protection rounds to zero-sum for 2–8 players', () => {
  for (let count = 2; count <= 8; count++) {
    const players = Array.from({ length: count }, (_, id) => ({ id: 'p' + id }));
    const ratings = Object.fromEntries(players.map(p => [p.id, 1500]));
    const placements = Object.fromEntries(players.map((p, index) => [p.id, index]));
    const changes = calculateMultiplayerElo(players, ratings, placements);
    assert.equal(changes.p0, -16);
    assert.equal(changes['p' + (count - 1)], 16);
    assert.ok(Object.values(changes).every(Number.isInteger));
    assert.equal(Object.values(changes).reduce((a, b) => a + b), 0);
  }
});

test('same-rating duel protection fades from 1200 to 1500', () => {
  const players = [{ id: 'a' }, { id: 'b' }];
  for (const [rating, win, loss] of [[1199, 20, -12], [1200, 20, -12],
    [1350, 18, -14], [1500, 16, -16], [1600, 16, -16]]) {
    assert.deepEqual(calculateMultiplayerElo(players, { a: rating, b: rating }, { a: 2, b: 1 }),
      { a: win, b: loss });
  }
});

test('eliminations tie by round; unequal Elo, simultaneous wipe, and zero floor', () => {
  const players = [{ id: 'a', hp: 0 }, { id: 'b', hp: 0 }, { id: 'guest', hp: 1 }];
  const placements = placementsByElimination(players, { a: 2, b: 2 });
  assert.deepEqual(placements, { a: 2, b: 2, guest: 3 });
  const registered = players.slice(0, 2);
  const changes = (ratings, ranks = placements, options) => calculateMultiplayerElo(registered, ratings, ranks, options);
  assert.deepEqual(changes({ a: 1600, b: 1200 }), { a: -13, b: 16 });
  assert.deepEqual(changes({ a: 1600, b: 1200 }, placements, { allEliminatedTogether: true }), { a: 0, b: 0 });
  assert.deepEqual(changes({ a: 0, b: 0 }, { a: 0, b: 1 }), { a: 0, b: 20 });
  assert.deepEqual(changes({ a: 2, b: 0 }, { a: 0, b: 1 }), { a: -2, b: 20 });
  assert.deepEqual(calculateMultiplayerElo(registered.slice(0, 1), { a: 1200 }, placements), { a: 0 });
});

test('account adapter rejects legacy or malformed responses and bounds the sorted leaderboard', () => {
  const data = { initialRating: 1200, user: { id: 'a' }, seasons: [{ season: 'alltime', rating: 0 }] };
  assert.equal(readPlayerRating(data, 'a'), 0);
  assert.equal(readPlayerRating({ ...data, seasons: [{ season: 'old', rating: 900 }] }, 'a'), 1200);
  assert.throws(() => readPlayerRating({ ...data, initialRating: 1000 }, 'a'));
  assert.throws(() => readPlayerRating(data, 'b'));
  assert.throws(() => readPlayerRating({ ...data, seasons: [{ season: 'alltime', rating: '1200' }] }, 'a'));
  const players = Array.from({ length: 102 }, (_, i) => ({
    userId: 'p' + i, username: 'Player ' + i, rating: 1200 + i, games: 102 - i, wins: 1
  }));
  const board = readLeaderboard({ initialRating: 1200, season: 'alltime', players });
  assert.equal(board.length, 100);
  assert.deepEqual(board[0], { userId: 'p101', name: 'Player 101', rating: 1301 });
  assert.equal(board.at(-1).rating, 1202);
  assert.deepEqual(readLeaderboard({ initialRating: 1200, season: 'alltime', players: [{ ...players[0], games: null }] }),
    [{ userId: 'p0', name: 'Player 0', rating: 1200 }]);
  assert.throws(() => readLeaderboard({ initialRating: 1200, season: 'alltime', players: [players[0], players[0]] }));
  assert.throws(() => readLeaderboard({ initialRating: 1200, season: 'alltime', entries: players }));
});

test('ladder stats migrate old rows without changing win totals or counting unknown zero-delta games', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'zaizai-ladder-history-'));
  let store;
  try {
    const db = new DatabaseSync(path.join(dir, 'profiles.sqlite'));
    try {
      db.exec(`CREATE TABLE match_results (
        user_id TEXT, match_id TEXT, mode TEXT, visit_id TEXT, room_name TEXT, game_number INTEGER,
        rounds INTEGER, outcome TEXT, winner_name TEXT, ended_at INTEGER, participants TEXT, rating_delta INTEGER,
        PRIMARY KEY(user_id, match_id)
      )`);
      const add = db.prepare("INSERT INTO match_results VALUES (?, ?, 'room', NULL, 'test', 1, 1, ?, NULL, 1, '[]', ?)");
      add.run('a', 'old-solo', 'win', 0);
      add.run('a', 'old-unknown', 'draw', 0);
      add.run('b', 'old-unknown', 'draw', 0);
      add.run('a', 'old-scored', 'loss', 0);
      add.run('b', 'old-scored', 'loss', 6);
      add.run('c', 'old-scored', 'win', -5);
    } finally { db.close(); }
    store = createProfileStore(dir, 'zaizai');
    assert.deepEqual({ ...store.ladderStats('a') }, { games: 1, gains: 0 });
    assert.deepEqual({ ...store.ladderStats('b') }, { games: 1, gains: 1 });
    assert.deepEqual({ ...store.roomStats('a') }, { games: 3, wins: 1 });
    const players = ['a', 'b'].map(userId => ({ userId, outcome: 'draw', ratingDelta: 0 }));
    store.record('new-draw', players, 1, { roomName: 'test', gameNumber: 2, ladderScored: true });
    store.record('new-unscored', players, 1, { roomName: 'test', gameNumber: 3, ladderScored: false });
    assert.deepEqual({ ...store.ladderStats('a') }, { games: 2, gains: 0 });
    assert.deepEqual({ ...store.roomStats('a') }, { games: 5, wins: 1 });
  } finally { store?.close(); await rm(dir, { recursive: true, force: true }); }
});

test('achievement timestamps survive repeat unlocks, reopening, and migration from an undated table', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'zaizai-achievement-dates-'));
  let store;
  try {
    const legacy = new DatabaseSync(path.join(dir, 'profiles.sqlite'));
    try {
      legacy.exec("CREATE TABLE achievements (user_id TEXT, achievement_id TEXT, PRIMARY KEY (user_id, achievement_id)); " +
        "INSERT INTO achievements VALUES ('a', 'first-move')");
    } finally { legacy.close(); }
    const firstAt = Date.parse('2026-12-03T10:15:42+08:00');
    store = createProfileStore(dir, 'zaizai');
    assert.deepEqual(store.recordAchievementRound('a', 'match', 1, 'charge', 0, firstAt), ['move-charge']);
    assert.deepEqual(store.recordAchievementRound('a', 'match', 2, 'charge', 0, firstAt + 60_000), []);
    store.close();
    store = null;
    store = createProfileStore(dir, 'zaizai');
    assert.deepEqual(store.earned('a').map(({ id, unlockedAt }) => [id, unlockedAt]),
      [['first-move', null], ['move-charge', firstAt]]);
  } finally { store?.close(); await rm(dir, { recursive: true, force: true }); }
});

test('ZAIZAI room ladder: cross-session seats, guest winner, profile agreement and unavailable snapshots', async t => {
  const outbox = await mkdtemp(path.join(tmpdir(), 'zaizai-elo-'));
  const origin = 'https://identity.example.test';
  const aUser = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
  const bUser = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
  const summaryToken = 'test-only-account-summary-token-1234567';
  const ratings = { [aUser]: 1200, [bUser]: 1200 };
  const matches = [];
  let ladderOnline = false, leaderboardReads = 0;
  let confirmMatch;
  const confirmation = new Promise(resolve => { confirmMatch = resolve; });
  const server = createServer({ account: {
    env: { XUANTIAN_AUTH_ORIGIN: origin, XUANTIAN_CLIENT_ID: 'zaizai', XUANTIAN_CLIENT_SECRET: 'test',
      XUANTIAN_REDIRECT_URI: 'https://zaizai.example.test/auth/callback', XUANTIAN_MATCH_OUTBOX: outbox,
      ZAIZAI_ACCOUNT_SUMMARY_TOKEN: summaryToken },
    retryMs: 20, log() {},
    async fetcher(url, req) {
      if (url.pathname === '/api/sso/user') {
        const code = req.headers.Authorization.split(' ')[1];
        return Response.json({ user: { id: code === 'a' ? aUser : bUser, username: code.toUpperCase() }, client_id: 'zaizai' });
      }
      assert.equal(req.headers.Authorization, 'Basic ' + Buffer.from('zaizai:test').toString('base64'));
      if (url.pathname === '/api/sso/token') {
        const { code } = JSON.parse(req.body);
        return Response.json({ access_token: code, refresh_token: code, token_type: 'Bearer', expires_in: 900, refresh_expires_in: 3600 });
      }
      if (url.pathname.startsWith('/api/game/zaizai/players/')) {
        assert.equal(req.method, 'GET');
        if (!ladderOnline) return new Response(null, { status: 503 });
        const id = url.pathname.split('/').pop();
        return Response.json({ initialRating: 1200, user: { id }, seasons: [{ season: 'alltime', rating: ratings[id] }] });
      }
      if (url.pathname === '/api/game/zaizai/leaderboard') {
        assert.equal(req.method, 'GET');
        assert.equal(url.searchParams.get('season'), 'alltime');
        leaderboardReads++;
        if (!ladderOnline) return new Response(null, { status: 503 });
        return Response.json({ initialRating: 1200, season: 'alltime',
          players: Object.entries(ratings).map(([userId, rating]) => {
            return { userId, username: userId[0].toUpperCase(), rating, games: 99, wins: 9 };
          }) });
      }
      assert.equal(url.pathname, '/api/game/zaizai/matches');
      const { players, matchId } = JSON.parse(req.body);
      matches.push({ players, matchId });
      if (players.some(p => p.ratingDelta !== 0)) await confirmation;
      for (const p of players) ratings[p.userId] = Math.max(0, ratings[p.userId] + p.ratingDelta);
      return Response.json({ matchId, players: players.map(p => ({ ...p, ratingAfter: ratings[p.userId] })) }, { status: 201 });
    }
  } }).listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { await new Promise(resolve => server.close(resolve)); await rm(outbox, { recursive: true, force: true }); });
  const base = 'http://127.0.0.1:' + server.address().port;
  const req = (route, headers, body) => fetch(base + route, {
    redirect: 'manual', headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
    ...(body ? { method: 'POST', body: JSON.stringify(body) } : {})
  });
  const cookie = response => ({ Cookie: response.headers.getSetCookie()[0].split(';')[0] });
  async function login(code) {
    const start = await req('/auth/login');
    const state = new URL(start.headers.get('location')).searchParams.get('state');
    const signedIn = await req('/auth/callback?' + new URLSearchParams({ state, code }), cookie(start));
    assert.equal(signedIn.headers.get('location'), '/');
    return cookie(signedIn);
  }
  const command = (who, action, body = {}) => req('/api/rooms/' + action, who, body);
  const state = async who => (await req('/api/state?poll=1', who)).json();
  const profile = async who => (await req('/auth/profile', who)).json();
  const waitFor = async predicate => {
    for (let i = 0; i < 250; i++) {
      if (await predicate()) return;
      await delay(20);
    }
    assert.fail('timed out waiting for room or outbox');
  };
  const a = await login('a'), a2 = await login('a'), b = await login('b');
  const { token } = await (await req('/api/session', {}, { name: 'Guest' })).json();
  const guest = { Authorization: 'Bearer ' + token };
  assert.equal((await req('/leaderboard')).status, 200);
  assert.equal((await req('/auth/leaderboard')).status, 503);
  const unavailable = await profile(a);
  assert.equal(unavailable.ladder, null);
  assert.equal(unavailable.ladderRank, null);
  assert.equal((await command(a, 'create', { capacity: 3 })).status, 200);
  const { room: { id: roomId } } = await state(a);
  assert.equal((await state(a)).room.players[0].rating, null);
  assert.equal((await command(a2, 'create', { capacity: 3 })).status, 400);
  assert.equal((await command(guest, 'create', { capacity: 3 })).status, 200);
  const otherRoom = (await state(guest)).room.id;
  assert.equal((await command(a2, 'join', { roomId: otherRoom })).status, 400);
  assert.equal((await command(guest, 'leave')).status, 200);
  for (const who of [b, guest]) {
    assert.equal((await command(who, 'join', { roomId })).status, 200);
    await state(who);
  }
  async function play() {
    for (const who of [a, b, guest]) assert.equal((await command(who, 'ready')).status, 200);
    await waitFor(async () => (await state(a)).room.phase === 'selecting');
    const selection = await state(guest);
    const bId = (await state(b)).self.id;
    for (const who of [a, b, guest]) {
      assert.equal((await req('/api/game/action', who, { round: selection.room.round, move: 'charge' })).status, 200);
    }
    await waitFor(async () => (await state(a)).room.round === 2);
    // B is eliminated in round 2. A forfeits in round 3, making the guest the winner.
    for (const [who, action] of [[a, { move: 'charge' }], [b, { move: 'charge' }], [guest, { move: 'gun', target: bId }]]) {
      assert.equal((await req('/api/game/action', who, { ...action, round: 2 })).status, 200);
    }
    await waitFor(async () => (await state(b)).room.phase === 'selecting');
    assert.equal((await command(a, 'leave')).status, 200);
  }
  await play();
  const firstGuestUnlocks = (await state(guest)).achievements;
  assert.deepEqual(firstGuestUnlocks.map(item => item.id).sort(),
    ['first-move', 'kills-1', 'move-charge', 'move-gun', 'wins-1']);
  assert.ok(!(await state(b)).achievements.some(item => item.id === 'kills-1' || item.id === 'wins-1'));
  assert.equal((await req('/auth/profile', guest)).status, 401);
  await waitFor(() => matches.length === 1);
  assert.deepEqual(Object.fromEntries(matches[0].players.map(p => [p.userId, p.ratingDelta])), { [aUser]: 0, [bUser]: 0 });
  ladderOnline = true;
  assert.equal((await command(a2, 'join', { roomId })).status, 200);
  assert.equal((await command(a2, 'leave')).status, 200);
  assert.equal((await command(a, 'join', { roomId })).status, 200);
  await state(a);
  await waitFor(async () => (await state(b)).room.players.some(p => p.name === 'A' && p.rating === 1200));
  assert.ok((await state(b)).room.players.some(p => p.name === 'Guest' && !p.registered && p.rating === null));
  await play();
  const firstGuestTimes = new Map(firstGuestUnlocks.map(item => [item.id, item.at]));
  assert.ok((await state(guest)).achievements.every(item => firstGuestTimes.get(item.id) === item.at),
    'repeat play must not emit fresh unlocks for this guest');
  await waitFor(() => matches.length === 2);
  assert.deepEqual(Object.fromEntries(matches[1].players.map(p => [p.userId, [p.outcome, p.ratingDelta]])),
    { [aUser]: ['loss', 20], [bUser]: ['loss', -12] });
  const oldSeat = (await state(b)).room.players.find(p => p.name === 'B');
  assert.equal(oldSeat.rating, 1200);
  assert.equal(oldSeat.ratingPending, true);
  confirmMatch();
  await waitFor(async () => (await state(guest)).room.players.some(p => p.name === 'B' && p.rating === 1188 && !p.ratingPending));
  const summary = await profile(a);
  assert.equal(summary.ladder, 1220);
  assert.equal(summary.ladderRank, 1);
  assert.equal(summary.visits[0].ratingDelta, 20);
  assert.deepEqual(summary.achievements.map(a => a.id).sort(), ['first-move', 'move-charge']);
  assert.equal(summary.achievements.find(a => a.id === 'move-charge').description, '第一次使用「仔」');
  const summaryRoute = '/auth/account-summary?userId=' + aUser;
  assert.equal((await req(summaryRoute, a)).status, 401);
  assert.deepEqual(await (await req(summaryRoute, { Authorization: 'Bearer ' + summaryToken })).json(),
    { games: 2, wins: 0, achievementCount: 2 });
  const detail = await (await req('/auth/profile/visit?id=' + summary.visits[0].id, a)).json();
  assert.deepEqual(detail.matches.map(m => m.ratingDelta), [20]);
  assert.equal((await profile(b)).visits[0].ratingDelta, -12);
  const board = { players: [
    { name: 'A', rating: 1220, games: 1, gains: 1 }, { name: 'B', rating: 1188, games: 1, gains: 0 }
  ] };
  for (let i = 0; i < 2; i++) assert.deepEqual(await (await req('/auth/leaderboard')).json(), board);
  assert.equal(leaderboardReads, 3); // two failed lookups, then one cached success
  // A guest-only opponent adds a personal win even while the rank list is cached.
  await command(b, 'ready');
  await command(guest, 'ready');
  assert.equal((await state(b)).room.phase, 'selecting');
  await command(guest, 'leave');
  await waitFor(() => matches.length === 3);
  assert.deepEqual(matches[2].players.map(p => [p.userId, p.outcome, p.ratingDelta]), [[bUser, 'win', 0]]);
  const soloOverview = await profile(b);
  assert.equal(soloOverview.ladderRank, 2);
  assert.deepEqual([soloOverview.modes[0].games, soloOverview.modes[0].wins], [3, 1]);
  assert.deepEqual(await (await req('/auth/leaderboard')).json(), board);
  assert.equal((await state(b)).room.players.find(p => p.name === 'B').rating, 1188);
  await command(b, 'leave');
  assert.equal(matches.length, 3);
});
