export const ZAIZAI_INITIAL_RATING = 1200;
export const ZAIZAI_ELO_K = 32;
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
    return { id: player.id, value: Math.max(-ratings[player.id], delta) };
  });
  // Reduce gains proportionally when the rating floor prevents an equal loss.
  const gains = raw.reduce((sum, p) => sum + Math.max(0, p.value), 0);
  const losses = raw.reduce((sum, p) => sum + Math.max(0, -p.value), 0);
  for (const p of raw) {
    if (p.value > 0) p.value *= Math.min(1, losses / gains);
    p.floor = Math.floor(p.value);
    p.fraction = p.value - p.floor;
  }
  let remaining = -raw.reduce((sum, player) => sum + player.floor, 0);
  raw.sort((a, b) => b.fraction - a.fraction || a.id.localeCompare(b.id));
  for (let i = 0; i < raw.length && remaining > 0; i++, remaining--) raw[i].floor++;
  return Object.fromEntries(raw.map(player => [player.id, player.floor || 0]));
}

export function placementsByElimination(players, eliminationRounds) {
  const rounds = players.map(player => eliminationRounds[player.id] ?? 0);
  const latest = Math.max(0, ...rounds);
  return Object.fromEntries(players.map(player => [
    player.id,
    player.hp > 0 ? latest + 1 : eliminationRounds[player.id] ?? 0
  ]));
}
