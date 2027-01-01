// The questions both planners are asked (compare.mjs): the same list every time for the same timetable.
export function cases(network, index, from) {
  let seed = 20261229;
  const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); };
  const pick = list => list[rnd(list.length)];
  const by = f => network.stations.filter(f).map(s => s.id);
  const rapid = by(s => s.modes.some(m => m === 'subway' || m === 'mattapan')), rail = by(s => s.modes.includes('rail'));
  const silver = by(s => s.modes.includes('silver')), ferry = by(s => s.modes.includes('ferry')), bus = by(s => s.modes.every(m => m === 'bus'));
  const platforms = Object.keys(index.stopParent).filter(k => index.stopParent[k] !== k && rapid.includes(index.stopParent[k]));
  const point = () => `ll:${(42.33 + rnd(700) / 10000).toFixed(5)},${(-71.13 + rnd(900) / 10000).toFixed(5)}`;
  const DAY = 86400, out = [];
  // minutes after the first midnight: rush hours, midday, evening, the last trains, before the first ones; today to ten days on
  const time = () => from + rnd(10) * DAY + pick([5 * 60 + 5, 7 * 60 + 40, 8 * 60 + 31, 12 * 60 + 12, 17 * 60 + 23, 18 * 60 + 2, 21 * 60 + 47, 23 * 60 + 55, 24 * 60 + 25, 3 * 60 + 10]) * 60 + rnd(600);
  const add = (kind, a, b, n, extra = {}) => { for (let i = 0; i < n; i++) out.push({ kind, from: a(), to: b(), at: time(), count: 4, ...extra }); };
  add('subway to subway', () => pick(rapid), () => pick(rapid), 70);
  add('subway to bus stop', () => pick(rapid), () => pick(bus), 50);
  add('bus stop to bus stop', () => pick(bus), () => pick(bus), 50);
  add('rail to subway', () => pick(rail), () => pick(rapid), 30);
  add('rail to rail', () => pick(rail), () => pick(rail), 20);
  add('Silver Line and ferry', () => pick(silver), () => pick(ferry.length ? ferry : rapid), 20);
  add('from a platform id', () => pick(platforms), () => pick(rapid), 10);
  add('arrive by', () => pick(rapid), () => pick([...rapid, ...bus]), 40, { mode: 'arrive' });
  add('from a position', point, () => pick(rapid), 20, { count: 3 });
  add('position to position', point, point, 10, { count: 2 });
  add('position, arrive by', point, () => pick(rapid), 6, { mode: 'arrive', count: 1 });
  const dst = Date.parse('2027-03-14T05:00:00Z') / 1000; // clocks change that night
  for (const h of [0, 1, 1.5, 2, 3, 8, 24, 31]) out.push({ kind: 'the night the clocks change', from: 'place-dwnxg', to: 'place-harsq', at: dst + h * 3600, count: 4 });
  for (const [a, b] of [['place-dwnxg', 'place-dwnxg'], ['nowhere', 'place-dwnxg'], ['ll:91,0', 'place-dwnxg'], ['ll:41.0,-60.0', 'place-dwnxg']]) out.push({ kind: 'errors', from: a, to: b, at: from + 43200, count: 3 });
  return out;
}
export const planPath = c => `/plan?${new URLSearchParams({ from: c.from, to: c.to, count: String(c.count), at: String(c.at), ...(c.mode ? { mode: c.mode } : {}) })}`;
export const WORDS = ['park', 'park st', 'harvard', 'dwn', 'downtown crossing', '1', '39', 'red', 'orange line', 'sl4', 'ferry', 'south', 'south station', 'ruggles', 'mass ave', 'washington st @', 'providence', 'worcester', 'jfk/umass', "st mary's", 'zzz', 'a', 'forest hills', 'boston college', 'green', 'cr-', 'logan', 'nubian', 'broadway', 'é'];
