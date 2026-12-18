// Where the timetable lives. The feed CronJob (tools/refresh-feed.py) builds each new MBTA feed into
// /data/feed/<version>/ and points /data/feed/current at it once it passes its checks. The image's own copy
// (web/dist/data) is the fallback until a refreshed feed exists. Readers register a reload callback and are called
// once when the pointer moves to another version; nothing is reloaded on a request path.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BUILT_IN = process.env.TRANSIT_DATA_DIR || (process.env.TRANSIT_WEB_ROOT && path.join(process.env.TRANSIT_WEB_ROOT, 'data'))
  || path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../web/dist/data');
const CURRENT = process.env.TRANSIT_FEED_CURRENT || '/data/feed/current';
const FILES = ['network.json', 'server.json', 'schedule.json'];

export type FeedInfo = { dir: string; source: 'refreshed' | 'built-in'; version: string; start: string; end: string; builtAt: string };

function pick(): string {
  try {
    const real = realpathSync(CURRENT);
    if (FILES.every(f => existsSync(path.join(real, f)))) return real;
  } catch { /* no refreshed feed yet */ }
  return BUILT_IN;
}

let active = pick();
const reloaders: (() => void)[] = [];

/** The folder the current timetable files are read from. */
export const feedDir = () => active;
/** The image's own data folder (the basemap and anything not part of a feed). */
export const builtInDir = () => BUILT_IN;
/** Called (once) after the feed moves to another version. */
export function onFeedChange(fn: () => void) { reloaders.push(fn); }

export function feedInfo(): FeedInfo {
  let feed: Record<string, string> = {};
  let builtAt = '';
  try {
    const m = JSON.parse(readFileSync(path.join(active, 'server.json'), 'utf8'));
    feed = m.feed ?? {};
    builtAt = m.generatedAt ?? '';
  } catch { /* unreadable: reported as unknown */ }
  return {
    dir: active, source: active === BUILT_IN ? 'built-in' : 'refreshed', version: feed.version ?? '',
    start: feed.start ?? feed.feed_start_date ?? '', end: feed.end ?? feed.feed_end_date ?? '', builtAt,
  };
}

/** Start watching the pointer (every 60 s; the CronJob switches it a few times a day at most). */
export function watchFeed() {
  const t = setInterval(() => {
    const next = pick();
    if (next === active) return;
    console.log(`feed: ${active} -> ${next}`);
    active = next;
    for (const fn of reloaders) {
      try { fn(); } catch (e) { console.error('feed reload failed', e instanceof Error ? e.message : e); }
    }
  }, 60_000);
  t.unref();
}
