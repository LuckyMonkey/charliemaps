// Makes web/static/public/base.css: the part of the shared fridge.run style sheets that Charlie Maps uses, so the static
// build needs no other site. Run it again when the shared look changes:
//   node tools/make-base-css.mjs <fridge.css> <fridge-search.css> <fridge-ui2.css>
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web');
const postcss = createRequire(path.join(web, 'package.json'))('postcss');
let source = readFileSync(path.join(web, 'static/index.html'), 'utf8');
const scan = dir => { for (const e of readdirSync(dir, { withFileTypes: true })) {
  if (e.isDirectory()) scan(path.join(dir, e.name)); else if (/\.tsx?$/.test(e.name)) source += readFileSync(path.join(dir, e.name), 'utf8');
} };
scan(path.join(web, 'src')); scan(path.join(web, 'static'));
const words = new Set(source.match(/[A-Za-z][\w-]*/g));
const used = selector => {
  // what a :not() or :has() mentions does not have to exist
  const plain = selector.replace(/:(not|has|is|where)\((?:[^()]|\([^()]*\))*\)/g, '');
  if (/\.(dark|page-|freon|whale)/.test(plain) || /\[data-(?!wall)/.test(plain)) return false;
  return (plain.match(/[.#][A-Za-z_][\w-]*/g) ?? []).every(x => words.has(x.slice(1)));
};
const out = postcss.root();
for (const file of process.argv.slice(2)) {
  const css = postcss.parse(readFileSync(file, 'utf8'));
  css.walkComments(c => c.remove());
  css.walkAtRules('import', a => a.remove());
  css.walkRules(r => {
    if (r.parent.type === 'atrule' && /keyframes/.test(r.parent.name)) return;
    const keep = r.selectors.filter(used);
    if (keep.length) r.selectors = keep; else r.remove();
  });
  css.walkDecls(d => { if (/url\(\s*["']?(?!data:|#)/.test(d.value)) d.remove(); });
  out.append(css.nodes);
}
const animations = new Set();
out.walkDecls(/^animation/, d => { for (const w of d.value.match(/[\w-]+/g) ?? []) animations.add(w); });
out.walkAtRules(/keyframes/, a => { if (!animations.has(a.params)) a.remove(); });
let empty = true;
while (empty) { empty = false; out.walk(n => { if ((n.type === 'rule' || (n.type === 'atrule' && n.nodes)) && !n.nodes.length) { n.remove(); empty = true; } }); }
const vars = new Set(); // unused custom properties go too
const all = out.toString() + readFileSync(path.join(web, 'src/styles.css'), 'utf8') + readFileSync(path.join(web, 'static/public/page.css'), 'utf8') + source;
for (const m of all.matchAll(/var\((--[\w-]+)/g)) vars.add(m[1]);
out.walkDecls(/^--/, d => { if (!vars.has(d.prop)) d.remove(); });
const text = out.toString().replace(/\n\s*\n+/g, '\n');
writeFileSync(path.join(web, 'static/public/base.css'), `/* Made by tools/make-base-css.mjs from the shared fridge.run style sheets: only the rules Charlie Maps uses. */\n${text.trim()}\n`);
console.log(`${text.length} bytes`);
