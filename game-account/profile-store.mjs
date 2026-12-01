import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import path from 'node:path';

const require = createRequire(import.meta.url);
const modes = [{ id: 'room', name: '好友房间', available: true }, { id: 'matching', name: '匹配', available: false }];
const shanghaiDay = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Shanghai' });

export function createProfileStore(directory, gameId) {
  const { DatabaseSync } = require('node:sqlite');
  const db = new DatabaseSync(path.join(directory, 'profiles.sqlite'));
  db.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS login_days (
      user_id TEXT NOT NULL, day TEXT NOT NULL, PRIMARY KEY (user_id, day)
    );
    CREATE TABLE IF NOT EXISTS room_visits (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL, room_id TEXT NOT NULL, room_name TEXT NOT NULL,
      entered_at INTEGER NOT NULL, exited_at INTEGER, interrupted INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS visits_by_user ON room_visits (user_id, entered_at DESC);
    CREATE TABLE IF NOT EXISTS match_results (
      user_id TEXT NOT NULL, match_id TEXT NOT NULL, mode TEXT NOT NULL, visit_id TEXT REFERENCES room_visits(id),
      room_name TEXT NOT NULL, game_number INTEGER NOT NULL, rounds INTEGER NOT NULL,
      outcome TEXT NOT NULL, winner_name TEXT, ended_at INTEGER NOT NULL, participants TEXT NOT NULL,
      rating_delta INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_id, match_id)
    );
    CREATE INDEX IF NOT EXISTS results_by_user ON match_results (user_id, mode, ended_at DESC);
    CREATE INDEX IF NOT EXISTS results_by_visit ON match_results (visit_id, ended_at DESC);
    UPDATE room_visits SET interrupted = 1 WHERE exited_at IS NULL AND interrupted = 0;
  `);
  const resultColumns = new Set(db.prepare('PRAGMA table_info(match_results)').all().map(column => column.name));
  if (!resultColumns.has('rating_delta')) db.exec('ALTER TABLE match_results ADD COLUMN rating_delta INTEGER NOT NULL DEFAULT 0');
  const markDay = db.prepare('INSERT OR IGNORE INTO login_days VALUES (?, ?)');
  const countDays = db.prepare('SELECT COUNT(*) AS count FROM login_days WHERE user_id = ?');
  const enter = db.prepare('INSERT INTO room_visits (id,user_id,room_id,room_name,entered_at) VALUES (?,?,?,?,?)');
  const exit = db.prepare('UPDATE room_visits SET exited_at = ? WHERE id = ? AND exited_at IS NULL');
  const insertResult = db.prepare(`INSERT OR IGNORE INTO match_results (user_id,match_id,mode,visit_id,room_name,game_number,rounds,outcome,winner_name,ended_at,participants,rating_delta) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`);
  const totals = db.prepare(`SELECT mode, COUNT(*) AS games, SUM(outcome = 'win') AS wins,
    SUM(outcome = 'loss') AS losses, SUM(outcome = 'draw') AS draws FROM match_results WHERE user_id = ? GROUP BY mode`);
  const fields = `match_id AS id, room_name AS roomName, game_number AS gameNumber, rounds, outcome,
    winner_name AS winnerName, ended_at AS endedAt, participants, rating_delta AS ratingDelta`;
  const readMatch = row => ({ ...row, participants: JSON.parse(row.participants) });
  const recent = db.prepare(`SELECT ${fields} FROM match_results WHERE user_id = ? AND mode = ? ORDER BY ended_at DESC, rowid DESC LIMIT 20`);
  const visits = db.prepare(`SELECT v.id, v.room_id AS roomId, v.room_name AS roomName, v.entered_at AS enteredAt,
    v.exited_at AS exitedAt, v.interrupted, COUNT(r.match_id) AS games, COALESCE(SUM(r.rating_delta),0) AS ratingDelta, COALESCE(SUM(r.outcome = 'win'),0) AS wins,
    COALESCE(SUM(r.outcome = 'loss'),0) AS losses, COALESCE(SUM(r.outcome = 'draw'),0) AS draws
    FROM (SELECT rowid AS seq, * FROM room_visits WHERE user_id = ? ORDER BY entered_at DESC, rowid DESC LIMIT 20) v
    LEFT JOIN match_results r ON r.visit_id = v.id GROUP BY v.id ORDER BY v.entered_at DESC, v.seq DESC`);
  const ownsVisit = db.prepare('SELECT 1 FROM room_visits WHERE id = ? AND user_id = ?');
  const visitMatches = db.prepare(`SELECT ${fields} FROM match_results WHERE visit_id = ? AND user_id = ?
    ORDER BY ended_at DESC, rowid DESC LIMIT 31 OFFSET ?`);

  return {
    markLogin(session, at = Date.now()) {
      const day = shanghaiDay.format(at);
      if (session.account.profileDay === day) return;
      markDay.run(session.account.id, day);
      session.account.profileDay = day;
    },
    enter(session, room, at = Date.now()) {
      if (gameId !== 'zaizai' || !session.account) return;
      const id = randomUUID();
      enter.run(id, session.account.id, room.id, room.name, at);
      session.profileVisitId = id;
    },
    exit(session, at = Date.now()) {
      if (!session.profileVisitId) return;
      exit.run(at, session.profileVisitId);
      session.profileVisitId = null;
    },
    record(matchId, results, rounds, { roomName, gameNumber, winnerName, participants = [], endedAt = Date.now() }) {
      const finalPlayers = JSON.stringify(participants);
      db.exec('BEGIN');
      try {
        for (const p of results) {
          insertResult.run(p.userId, matchId, 'room', p.visitId ?? null, roomName, gameNumber, rounds, p.outcome, winnerName ?? null, endedAt, finalPlayers, p.ratingDelta ?? 0);
        }
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    overview(session) {
      const user = session.account.id;
      const counts = new Map(totals.all(user).map(item => [item.mode, item]));
      return {
        name: session.name, loginDays: countDays.get(user).count, ladder: null, inRoom: !!session.roomId,
        modes: modes.map(mode => ({ ...mode, games: 0, wins: 0, losses: 0, draws: 0, ...counts.get(mode.id) })),
        visits: gameId === 'zaizai' ? visits.all(user) : null,
        matches: gameId === 'bigarm' ? recent.all(user, 'room').map(readMatch) : []
      };
    },
    visit(user, id, page) {
      if (!ownsVisit.get(id, user)) return null;
      const entries = visitMatches.all(id, user, page * 30);
      return { matches: entries.slice(0, 30).map(readMatch), hasMore: entries.length > 30 };
    },
    close() { db.close(); }
  };
}
