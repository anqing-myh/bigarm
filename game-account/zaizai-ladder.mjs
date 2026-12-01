import { ZAIZAI_INITIAL_RATING } from './elo.mjs';

const isRating = value => Number.isSafeInteger(value) && value >= 0;
const isObject = value => !!value && typeof value === 'object' && !Array.isArray(value);

function requireInitialRating(data) {
  if (!isObject(data) || data.initialRating !== ZAIZAI_INITIAL_RATING) {
    throw new Error('账号中心未确认仔仔终身天梯初始分为 1200。');
  }
}

// These are the deliberately narrow ZAIZAI API contracts in DEPLOY.md.
export function readPlayerRating(data, userId) {
  requireInitialRating(data);
  if (data.user?.id !== userId || !Array.isArray(data.seasons) ||
      data.seasons.some(row => !isObject(row) || typeof row.season !== 'string')) {
    throw new Error('无效的账号中心玩家资料。');
  }
  const rows = data.seasons.filter(row => row.season === 'alltime');
  if (!rows.length) return data.initialRating;
  if (rows.length === 1 && isRating(rows[0].rating)) return rows[0].rating;
  throw new Error('无效的账号中心天梯分。');
}

export function readLeaderboard(data, { includeIdentity = false } = {}) {
  requireInitialRating(data);
  if (data.season !== 'alltime' || !Array.isArray(data.players)) throw new Error('无效的排行榜。');
  const ids = new Set();
  return data.players.map(row => {
    if (!isObject(row) || typeof row.userId !== 'string' || !row.userId || ids.has(row.userId) ||
        typeof row.username !== 'string' || !row.username.trim() || !isRating(row.rating)) {
      throw new Error('无效的排行榜条目。');
    }
    ids.add(row.userId);
    const hasStats = Object.hasOwn(row, 'games') || Object.hasOwn(row, 'wins');
    if (hasStats && (!isRating(row.games) || !isRating(row.wins) || row.wins > row.games)) {
      throw new Error('无效的排行榜战绩。');
    }
    return { ...(includeIdentity ? { userId: row.userId } : {}), name: row.username,
      rating: row.rating, games: row.games ?? null, wins: row.wins ?? null };
  }).sort((a, b) => b.rating - a.rating).slice(0, 100);
}
