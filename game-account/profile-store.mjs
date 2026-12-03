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
      ladder_scored INTEGER,
      PRIMARY KEY (user_id, match_id)
    );
    CREATE INDEX IF NOT EXISTS results_by_user ON match_results (user_id, mode, ended_at DESC);
    CREATE INDEX IF NOT EXISTS results_by_visit ON match_results (visit_id, ended_at DESC);
    CREATE INDEX IF NOT EXISTS results_by_mode_match ON match_results (mode, match_id, user_id);
    CREATE TABLE IF NOT EXISTS achievements (
      user_id TEXT NOT NULL, achievement_id TEXT NOT NULL, unlocked_at INTEGER NOT NULL,
      PRIMARY KEY (user_id, achievement_id)
    );
    CREATE TABLE IF NOT EXISTS achievement_rounds (
      user_id TEXT NOT NULL, match_id TEXT NOT NULL, round INTEGER NOT NULL,
      kills INTEGER NOT NULL, PRIMARY KEY (user_id, match_id, round)
    );
    UPDATE room_visits SET interrupted = 1 WHERE exited_at IS NULL AND interrupted = 0;
  `);
  const resultColumns = new Set(db.prepare('PRAGMA table_info(match_results)').all().map(column => column.name));
  if (!resultColumns.has('rating_delta')) db.exec('ALTER TABLE match_results ADD COLUMN rating_delta INTEGER NOT NULL DEFAULT 0');
  if (!resultColumns.has('ladder_scored')) db.exec('ALTER TABLE match_results ADD COLUMN ladder_scored INTEGER');
  const achievementColumns = db.prepare('PRAGMA table_info(achievements)').all();
  if (!achievementColumns.some(column => column.name === 'unlocked_at')) {
    db.exec('ALTER TABLE achievements ADD COLUMN unlocked_at INTEGER');
  }
  const markDay = db.prepare('INSERT OR IGNORE INTO login_days VALUES (?, ?)');
  const countDays = db.prepare('SELECT COUNT(*) AS count FROM login_days WHERE user_id = ?');
  const enter = db.prepare('INSERT INTO room_visits (id,user_id,room_id,room_name,entered_at) VALUES (?,?,?,?,?)');
  const exit = db.prepare('UPDATE room_visits SET exited_at = ? WHERE id = ? AND exited_at IS NULL');
  const insertResult = db.prepare(`INSERT OR IGNORE INTO match_results (user_id,match_id,mode,visit_id,room_name,game_number,rounds,outcome,winner_name,ended_at,participants,rating_delta,ladder_scored) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const totals = db.prepare(`SELECT mode, COUNT(*) AS games, SUM(outcome = 'win') AS wins,
    SUM(outcome = 'loss') AS losses, SUM(outcome = 'draw') AS draws FROM match_results WHERE user_id = ? GROUP BY mode`);
  const roomTotals = db.prepare(`SELECT COUNT(*) AS games, COALESCE(SUM(outcome = 'win'),0) AS wins
    FROM match_results WHERE user_id = ? AND mode = 'room'`);
  // Historical rows lack eligibility: a nonzero change for anyone in that
  // match proves it was scored, even if this particular player's change was zero.
  const ladderTotals = db.prepare(`SELECT COUNT(*) AS games, COALESCE(SUM(r.rating_delta > 0),0) AS gains
    FROM match_results r WHERE r.user_id = ? AND r.mode = 'room' AND EXISTS (
      SELECT 1 FROM match_results other WHERE other.mode = r.mode AND other.match_id = r.match_id
        AND other.user_id <> r.user_id
    ) AND (r.ladder_scored = 1 OR (r.ladder_scored IS NULL AND EXISTS (
      SELECT 1 FROM match_results scored WHERE scored.mode = r.mode AND scored.match_id = r.match_id
        AND scored.rating_delta <> 0
    )))`);
  const earn = db.prepare('INSERT OR IGNORE INTO achievements (user_id, achievement_id, unlocked_at) VALUES (?, ?, ?)');
  const earned = db.prepare('SELECT achievement_id AS id, unlocked_at AS unlockedAt FROM achievements WHERE user_id = ? ORDER BY unlocked_at, rowid');
  const insertRound = db.prepare('INSERT OR IGNORE INTO achievement_rounds VALUES (?, ?, ?, ?)');
  const killCount = db.prepare('SELECT COALESCE(SUM(kills),0) AS count FROM achievement_rounds WHERE user_id = ?');
  const unlock = (userId, ids, at) => ids.filter(id => earn.run(userId, id, at).changes);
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
    roomStats(userId) { return roomTotals.get(userId); },
    ladderStats(userId) { return ladderTotals.get(userId); },
    earned(userId) { return earned.all(userId); },
    recordAchievementRound(userId, matchId, round, move, kills, at = Date.now()) {
      db.exec('BEGIN');
      try {
        let unlocked = [];
        if (insertRound.run(userId, matchId, round, kills).changes) {
          const count = kills ? killCount.get(userId).count : 0;
          unlocked = unlock(userId, [
            ...(move ? ['first-move', 'move-' + move] : []),
            ...[1, 10, 100].filter(n => count >= n).map(n => 'kills-' + n)
          ], at);
        }
        db.exec('COMMIT');
        return unlocked;
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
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
    record(matchId, results, rounds, { roomName, gameNumber, winnerName, participants = [], endedAt = Date.now(), ladderScored }) {
      const finalPlayers = JSON.stringify(participants);
      db.exec('BEGIN');
      try {
        const unlocked = [];
        for (const p of results) {
          const { changes } = insertResult.run(p.userId, matchId, 'room', p.visitId ?? null, roomName, gameNumber, rounds,
            p.outcome, winnerName ?? null, endedAt, finalPlayers, p.ratingDelta ?? 0,
            typeof ladderScored === 'boolean' ? Number(ladderScored) : null);
          if (gameId === 'zaizai' && changes) {
            const ids = [
              ...[1, 10, 100].filter(n => p.outcome === 'win' && roomTotals.get(p.userId).wins >= n).map(n => 'wins-' + n),
              ...(participants.length === 8 ? ['eight-players'] : [])
            ];
            for (const id of unlock(p.userId, ids, endedAt)) unlocked.push({ playerId: p.id, id });
          }
        }
        db.exec('COMMIT');
        return unlocked;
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
