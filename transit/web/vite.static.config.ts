// `npm run build:static`: Charlie Maps as plain files for GitHub Pages (docs/STATIC-PAGES.md). The normal build does not
// read this file. Four of the app's modules are swapped, and the API's own source runs in a worker.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

const web = path.dirname(fileURLToPath(import.meta.url));
const at = (p: string) => path.join(web, p);
const SWAP: Record<string, string> = {
  [at('src/backend.ts')]: at('static/backend.ts'),
  [at('src/AppBar.tsx')]: at('static/AppBar.tsx'),
  [at('src/plugins/playtest.ts')]: at('static/playtest.ts'),
  [path.resolve(web, '../api/src/feed.ts')]: at('static/feed.ts'),
};

function swap(): Plugin {
  return {
    name: 'charlie-static', enforce: 'pre',
    async resolveId(source, importer, options) {
      if (importer?.includes('/api/src/') && /^node:(fs|path|events)$/.test(source)) return at('static/node.ts');
      if (!source.startsWith('.')) return null;
      const found = await this.resolve(source, importer, { ...options, skipSelf: true });
      return found && SWAP[found.id] ? SWAP[found.id] : null;
    },
  };
}

/** The test version (npm run build:test, docs/STATIC-PAGES.md): the same page, marked, with its own storage. */
function testVersion(): Plugin {
  return {
    name: 'charlie-test-version',
    transformIndexHtml: html => html.replace('<title>Charlie Maps</title>', '<title>Charlie Maps Test</title>\n<meta name="robots" content="noindex">\n<script src="./testing.js"></script>\n<style>.appbar .brand::after { content: "Test"; margin-left: 6px; padding: 2px 7px; border-radius: 7px; background: #b3261e; color: #fff; font-size: 13px; font-weight: 700; }</style>')
      .replace('name="apple-mobile-web-app-title" content="Charlie Maps"', 'name="apple-mobile-web-app-title" content="Charlie Test"'),
  };
}

export default defineConfig({
  root: at('static'),
  base: './',
  publicDir: at('static/public'),
  define: { 'process.env': '{}' },
  plugins: [swap(), react(), ...(process.env.CM_TEST ? [testVersion()] : [])],
  worker: { format: 'es', plugins: () => [swap()] },
  build: { outDir: at('dist-static'), emptyOutDir: true },
});
