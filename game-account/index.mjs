import { randomBytes, createHash, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, renameSync } from 'node:fs';
import { readdir, readFile, unlink, rename } from 'node:fs/promises';
import path from 'node:path';

const random = () => randomBytes(32).toString('base64url');
const FIVE_MINUTES = 300_000;
const DAY = 86_400_000;
const authText = /^[\w-]{43}$/;
const accountPaths = new Set(['/auth/login', '/auth/register', '/auth/callback', '/auth/session', '/auth/logout']);

function json(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
}

export function rosterFor(members, sessions) {
  const ids = new Set(members.map(m => m.id));
  return [...sessions.values()].filter(s => ids.has(s.id) && s.account?.id && !s.account.revoked)
    .map(s => ({ id: s.id, userId: s.account.id }));
}

export function duplicateAccountSeat(session, members, sessions) {
  return !!session.account && rosterFor(members, sessions).some(p => p.userId === session.account.id);
}

function createOutbox(dir, request, gameId, log, retryMs) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  let working = false, closed = false;
  const pending = new Set();
  const postponed = new Map();
  const endpoint = '/api/game/' + gameId + '/matches';

  async function drain() {
    if (working || closed) return;
    working = true;
    try {
      for (const name of await readdir(dir)) if (/^[a-f0-9-]{36}\.json$/.test(name)) pending.add(name);
      for (const name of [...pending]) {
        if (closed) break;
        if ((postponed.get(name) || 0) > Date.now()) continue;
        const file = path.join(dir, name);
        try {
          const body = await readFile(file, 'utf8');
          const response = await request(endpoint, { body });
          if (response.status === 200 || response.status === 201) {
            await unlink(file);
          } else if ([400, 404, 409, 413, 415, 422].includes(response.status)) {
            await rename(file, file + '.rejected');
            log('战绩被账号中心拒绝（HTTP ' + response.status + '）：' + name);
          } else {
            throw new Error('HTTP ' + response.status);
          }
          pending.delete(name);
          postponed.delete(name);
        } catch (error) {
          if (error.code === 'ENOENT') { pending.delete(name); postponed.delete(name); continue; }
          if (!postponed.has(name)) log('战绩暂未上报，将重试：' + name);
          postponed.set(name, Date.now() + retryMs);
        }
      }
    } catch {
      log('无法读取待上报战绩目录。');
    } finally { working = false; }
  }
  const timer = setInterval(drain, retryMs);
  timer.unref();
  void drain();
  return {
    close() { closed = true; clearInterval(timer); },
    report(matchId, roster, winnerId, rounds) {
      if (!roster?.length || closed) return;
      const players = roster.map(p => ({
        userId: p.userId, outcome: winnerId === null ? 'draw' : p.id === winnerId ? 'win' : 'loss',
        ratingDelta: 0, details: { rounds }
      }));
      const body = JSON.stringify({ matchId, players });
      const file = path.join(dir, matchId + '.json');
      const temp = file + '.' + randomUUID() + '.tmp';
      try {
        writeFileSync(temp, body, { encoding: 'utf8', mode: 0o600, flag: 'wx', flush: true });
        renameSync(temp, file);
      } catch {
        log('无法保存待上报战绩：' + matchId);
        return;
      }
      pending.add(path.basename(file));
      void drain();
    }
  };
}

export function createGameAccount(gameId, { env = process.env, sessions, createSession, closeSession,
  fetcher = fetch, log = message => console.warn('[' + gameId + ' account] ' + message), retryMs = 30_000 } = {}) {
  const { XUANTIAN_AUTH_ORIGIN: origin, XUANTIAN_CLIENT_ID: id, XUANTIAN_CLIENT_SECRET: secret,
    XUANTIAN_REDIRECT_URI: redirectUri, XUANTIAN_MATCH_OUTBOX: outboxDir } = env;
  const enabled = [origin, id, secret, redirectUri, outboxDir].some(Boolean);
  if (enabled && (!origin || id !== gameId || !secret || !redirectUri || !outboxDir || !path.isAbsolute(outboxDir))) {
    throw new Error('玄天账号配置不完整，或游戏 ID／战绩目录无效。');
  }
  const originUrl = enabled ? new URL(origin) : null;
  const redirectUrl = enabled ? new URL(redirectUri) : null;
  if (enabled && (originUrl.origin !== origin.replace(/\/$/, '') || originUrl.protocol !== 'https:' ||
    redirectUrl.protocol !== 'https:' || redirectUrl.href !== redirectUrl.origin + '/auth/callback')) {
    throw new Error('玄天账号地址须使用 HTTPS，回调路径须为 /auth/callback。');
  }

  const proofName = '__Host-' + gameId + '-login';
  const sessionName = '__Host-' + gameId + '-session';
  const attempts = new Map();
  const authenticated = new Map();
  const authorization = enabled ? 'Basic ' + Buffer.from(id + ':' + secret).toString('base64') : '';
  const cookie = (name, value, ttl) => name + '=' + value + '; Max-Age=' + ttl + '; Path=/; Secure; HttpOnly; SameSite=Lax';
  const readCookie = (req, name) => {
    const value = req.headers.cookie?.split(/;\s*/).find(part => part.startsWith(name + '='))?.slice(name.length + 1);
    return authText.test(value || '') ? value : null;
  };
  const request = (endpoint, { body, bearer } = {}) => fetcher(new URL(endpoint, originUrl), {
    method: body === undefined ? 'GET' : 'POST',
    headers: { Authorization: bearer ? 'Bearer ' + bearer : authorization, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body, signal: AbortSignal.timeout(4500), redirect: 'error'
  });
  const outbox = enabled ? createOutbox(outboxDir, request, id, log, retryMs) : null;
  const go = (res, url) => { res.writeHead(303, { Location: url }); res.end(); };
  const reference = room => /^[a-z0-9]{6}$/i.test(room || '') ? room.toUpperCase() : '';
  const home = (room, failed) => {
    const params = new URLSearchParams();
    if (room) params.set('room', room);
    if (failed) params.set('account', 'failed');
    return '/' + (params.size ? '?' + params : '');
  };
  function remove(session) {
    if (!session || session.account.revoked) return;
    session.account.revoked = true;
    authenticated.delete(session.account.cookie);
    sessions.delete(session.token);
    closeSession(session);
  }
  function getSession(req) {
    const session = authenticated.get(readCookie(req, sessionName));
    if (session && session.account.expiresAt <= Date.now()) { remove(session); return null; }
    return session || null;
  }
  function clean() {
    const now = Date.now();
    for (const [state, attempt] of attempts) if (attempt.expiresAt <= now) attempts.delete(state);
    for (const session of authenticated.values()) if (session.account.expiresAt <= now) remove(session);
  }
  const cleanup = enabled ? setInterval(clean, 60_000) : null;
  cleanup?.unref();
  async function getUser(accessToken) {
    const response = await request('/api/sso/user', { bearer: accessToken });
    if (response.status === 401) return null;
    if (!response.ok) throw new Error('user unavailable');
    const { user, client_id } = await response.json();
    if (client_id !== id || typeof user?.id !== 'string' || !user.id ||
      typeof user.username !== 'string' || !user.username) throw new Error('invalid user');
    return user;
  }
  function credentials(tokens) {
    if (tokens.token_type !== 'Bearer' || typeof tokens.access_token !== 'string' || !tokens.access_token ||
        typeof tokens.refresh_token !== 'string' || !tokens.refresh_token ||
        !Number.isFinite(tokens.refresh_expires_in) || tokens.refresh_expires_in <= 0) throw new Error('invalid token response');
    return { accessToken: tokens.access_token, refreshToken: tokens.refresh_token,
      expiresAt: Date.now() + Math.min(30 * DAY, tokens.refresh_expires_in * 1000) };
  }
  async function revoke(account) {
    try {
      const response = await request('/api/sso/revoke', { body: JSON.stringify({ refresh_token: account.refreshToken }) });
      return response.ok;
    } catch { return false; }
  }
  async function verify(session) {
    const account = session.account;
    if (account.revoked) return 401;
    if (account.check) return account.check;
    account.check = (async () => {
      let user;
      try { user = await getUser(account.accessToken); } catch { return account.revoked ? 401 : 503; }
      if (account.revoked) return 401;
      if (!user) {
        try {
          const response = await request('/api/sso/refresh', { body: JSON.stringify({ refresh_token: account.refreshToken }) });
          if (!response.ok) throw new Error('refresh failed');
          const next = credentials(await response.json());
          if (account.revoked) { void revoke(next); return 401; }
          Object.assign(account, next);
          user = await getUser(account.accessToken);
        } catch {
          remove(session);
          return 401;
        }
      }
      if (account.revoked) return 401;
      if (user?.id !== account.id) { remove(session); return 401; }
      return 200;
    })().finally(() => { account.check = null; });
    return account.check;
  }

  return {
    enabled,
    getSession,
    async requireCurrent(session, res) {
      if (!session?.account) return true;
      const status = await verify(session);
      if (status === 200) return true;
      if (status === 401) res.setHeader('Set-Cookie', cookie(sessionName, '', 0));
      json(res, status, { error: status === 401 ? '账号登录已失效，请重新登录。' : '账号中心暂不可用，可用游客身份继续游玩。' });
      return false;
    },
    async handle(req, res, url) {
      if (!accountPaths.has(url.pathname)) return false;
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Referrer-Policy', 'no-referrer');
      const method = url.pathname === '/auth/logout' ? 'POST' : 'GET';
      if (req.method !== method) { json(res, 405, { error: '不支持的方法。' }); return true; }
      if (url.pathname === '/auth/session') {
        json(res, 200, { enabled, signedIn: !!getSession(req) });
        return true;
      }
      if (!enabled) { json(res, 404, { error: '当前未启用玄天账号。' }); return true; }
      if (url.pathname === '/auth/logout') {
        if (req.headers.origin !== redirectUrl.origin) { json(res, 403, { error: '不允许跨站操作。' }); return true; }
        const session = getSession(req);
        remove(session);
        res.setHeader('Set-Cookie', [cookie(sessionName, '', 0), cookie(proofName, '', 0)]);
        const pending = readCookie(req, proofName);
        if (pending) for (const [state, attempt] of attempts) if (attempt.browser === pending) attempts.delete(state);
        const revoked = session ? await revoke(session.account) : true;
        json(res, 200, { ok: true, revoked });
        return true;
      }
      if (url.pathname === '/auth/login' || url.pathname === '/auth/register') {
        if (getSession(req)) { go(res, home(reference(url.searchParams.get('room')))); return true; }
        clean();
        const browser = readCookie(req, proofName) || random();
        if (attempts.size >= 10_000 || [...attempts.values()].filter(a => a.browser === browser).length >= 12) {
          json(res, 429, { error: '登录请求过多，请稍后重试。' });
          return true;
        }
        const state = random(), verifier = random();
        attempts.set(state, { browser, verifier, expiresAt: Date.now() + FIVE_MINUTES, room: reference(url.searchParams.get('room')) });
        const authorize = new URL('/authorize', originUrl);
        authorize.search = new URLSearchParams({ response_type: 'code', client_id: id, redirect_uri: redirectUri,
          state, code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256' });
        res.setHeader('Set-Cookie', cookie(proofName, browser, FIVE_MINUTES / 1000));
        if (url.pathname === '/auth/register') {
          const register = new URL('/register', originUrl);
          register.searchParams.set('continue', authorize.pathname + authorize.search);
          go(res, register.href);
        } else go(res, authorize.href);
        return true;
      }
      const state = url.searchParams.get('state'), code = url.searchParams.get('code');
      const attempt = attempts.get(state);
      if (!attempt || attempt.browser !== readCookie(req, proofName) || attempt.expiresAt <= Date.now()) {
        go(res, home('', true)); return true;
      }
      attempts.delete(state);
      let tokens;
      try {
        if (!code || code.length > 512) throw new Error('missing code');
        const response = await request('/api/sso/token', { body: JSON.stringify({ code, code_verifier: attempt.verifier, redirect_uri: redirectUri }) });
        if (!response.ok) throw new Error('exchange failed');
        tokens = credentials(await response.json());
        const user = await getUser(tokens.accessToken);
        if (!user) throw new Error('user invalid');
        const previous = getSession(req);
        if (authenticated.size >= 10_000 && !previous) throw new Error('session capacity');
        // Do not let a login in another tab replace an identity already seated in a room.
        if (previous?.roomId) throw new Error('already seated');
        if (previous) { remove(previous); void revoke(previous.account); }
        const session = createSession(user.username);
        session.account = { id: user.id, cookie: random(), ...tokens };
        authenticated.set(session.account.cookie, session);
        res.setHeader('Set-Cookie', cookie(sessionName, session.account.cookie, 30 * DAY / 1000));
        go(res, home(attempt.room));
      } catch {
        if (tokens) void revoke(tokens);
        go(res, home(attempt.room, true));
      }
      return true;
    },
    report: (...args) => outbox?.report(...args),
    close() { clearInterval(cleanup); outbox?.close(); }
  };
}
