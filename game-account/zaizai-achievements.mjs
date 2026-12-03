const firstMoves = {
  charge: ['欢迎来到仔仔！', '仔'], hammer: ['40还是80？', '锤'], guard: ['这很坚硬', '防'], gun: ['西部牛仔', '枪'],
  fireball: ['fireball！！', '火球'], angel: ['天使的祝福', '天使'], quake: ['地动山摇', '地震'], darkAngel: ['米迦勒还是路西法？', '黑天使'],
  holy: ['绝对防御', '圣盾'], shieldHammer: ['二合一', '锤带盾'], gold: ['金光闪闪！', '金盾'], meteor: ['80！80！', '流星锤'],
  wave: ['海的回音', '海浪'], avalanche: ['寒霜侵袭', '雪崩']
};
const catalog = new Map([
  ['first-move', ['hello world', 3, '第一次手动出招']],
  ...Object.entries(firstMoves).map(([move, [title, name]]) => ['move-' + move, [title, 3, '第一次使用「' + name + '」']]),
  ...[1, 10, 100].flatMap((count, i) => [
    ['kills-' + count, ['战斗高手（' + ['I', 'II', 'III'][i] + '）', i + 3, count === 1 ? '第一次造成击杀' : '累计击杀 ' + count + ' 名玩家']],
    ['wins-' + count, ['我们是冠军！（' + ['I', 'II', 'III'][i] + '）', i + 3, count === 1 ? '第一次赢得对局' : '累计赢得 ' + count + ' 场对局']]
  ]),
  ['eight-players', ['八仙过海', 5, '完成一场八人对局']]
]);

export function achievementView(id) {
  const definition = catalog.get(id);
  if (!definition) return null;
  const [title, stars, description] = definition;
  return { id, title, stars, description };
}
