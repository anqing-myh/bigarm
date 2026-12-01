const firstMoves = {
  charge: '欢迎来到仔仔！', hammer: '40还是80？', guard: '这很坚硬', gun: '西部牛仔',
  fireball: 'fireball！！', angel: '天使的祝福', quake: '地动山摇', darkAngel: '米迦勒还是路西法？',
  holy: '绝对防御', shieldHammer: '二合一', gold: '金光闪闪！', meteor: '80！80！',
  wave: '海的回音', avalanche: '寒霜侵袭'
};
const catalog = new Map([
  ['first-move', ['hello world', 3]],
  ...Object.entries(firstMoves).map(([move, title]) => ['move-' + move, [title, 3]]),
  ...[1, 10, 100].flatMap((count, i) => [
    ['kills-' + count, ['战斗高手（' + ['I', 'II', 'III'][i] + '）', i + 3]],
    ['wins-' + count, ['我们是冠军！（' + ['I', 'II', 'III'][i] + '）', i + 3]]
  ]),
  ['eight-players', ['八仙过海', 5]]
]);

export function achievementView(id) {
  const definition = catalog.get(id);
  if (!definition) return null;
  const [title, stars] = definition;
  return { id, title, stars };
}
