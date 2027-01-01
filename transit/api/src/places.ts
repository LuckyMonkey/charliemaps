// Landmarks for fridge.run's own search box. The app itself finds them in the browser (web/src/landmarks.ts); this is
// the same list, read from the same file, so the two cannot disagree.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

type Place = { id: string; name: string; rank: number; words: string };
const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[̀-ͯ'’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
let list: (Place & { plain: string; all: string[] })[] | null = null;

function places() {
  if (list) return list;
  // the repository, then the container
  const file = ['../../web/src/landmarks.json', '../web/src/landmarks.json'].map(f => fileURLToPath(new URL(f, import.meta.url))).find(existsSync);
  const found: Place[] = file ? JSON.parse(readFileSync(file, 'utf8')).places : [];
  list = [{ id: 'logan', name: 'Logan Airport', rank: 1, words: 'boston international airport bos flights terminal' }, ...found]
    .map(p => ({ ...p, plain: plain(p.name), all: plain(`${p.name} ${p.words}`).split(' ') }));
  return list;
}

/** Places whose name or other words hold every word asked for; the best first. */
export function findPlaces(q: string, limit = 2): { id: string; name: string; link: string }[] {
  const n = plain(q);
  if (n.length < 3) return [];
  const words = n.split(' ');
  return places().map(p => ({ p, score: p.plain === n ? 4 : p.plain.startsWith(n) ? 3 : words.every(w => p.all.some(x => x.startsWith(w))) ? 1 : 0 }))
    .filter(x => x.score).sort((a, b) => b.score - a.score || a.p.rank - b.p.rank).slice(0, limit)
    .map(({ p }) => ({ id: p.id, name: p.name, link: `/transit/?place=${encodeURIComponent(p.id)}` }));
}
