export const ZAIZAI_INITIAL_RATING = 1200;
export const ZAIZAI_ELO_K = 32;
const PROTECTION_END_RATING = 1500;
const MAX_PROTECTION = 0.25;

export function calculateMultiplayerElo(players, ratings, placements, { allEliminatedTogether = false } = {}) {
  if (players.length < 2 || allEliminatedTogether) return Object.fromEntries(players.map(player => [player.id, 0]));
  const raw = players.map((player, index) => {
    let delta = 0;
    for (let other = 0; other < players.length; other++) {
      if (other === index) continue;
      const opponent = players[other];
      const score = placements[player.id] === placements[opponent.id] ? 0.5
        : placements[player.id] > placements[opponent.id] ? 1 : 0;
      const difference = ratings[opponent.id] - ratings[player.id];
      const expected = 1 / (1 + 10 ** (difference / 400));
      delta += ZAIZAI_ELO_K * (score - expected) / (players.length - 1);
    }
    const floor = Math.floor(delta);
    return { id: player.id, floor, fraction: delta - floor };
  });
  // Round the base Elo to zero sum before applying each player's protection.
  let remaining = -raw.reduce((sum, player) => sum + player.floor, 0);
  raw.sort((a, b) => b.fraction - a.fraction || a.id.localeCompare(b.id));
  for (let i = 0; i < raw.length && remaining > 0; i++, remaining--) raw[i].floor++;
  return Object.fromEntries(raw.map(({ id, floor: base }) => {
    const progress = (PROTECTION_END_RATING - ratings[id]) / (PROTECTION_END_RATING - ZAIZAI_INITIAL_RATING);
    const protection = MAX_PROTECTION * Math.max(0, Math.min(1, progress));
    const sign = Math.sign(base);
    const delta = sign * Math.round(Math.abs(base) * (1 + sign * protection));
    return [id, Math.max(-ratings[id], delta) || 0];
  }));
}

export function placementsByElimination(players, eliminationRounds) {
  const rounds = players.map(player => eliminationRounds[player.id] ?? 0);
  const latest = Math.max(0, ...rounds);
  return Object.fromEntries(players.map(player => [
    player.id,
    player.hp > 0 ? latest + 1 : eliminationRounds[player.id] ?? 0
  ]));
}
