// Stand-in for api/src/feed.ts: the timetable is whatever the worker has put in `files`.
import { files } from './node';
import type { FeedInfo } from '../../api/src/feed';

const reloaders: (() => void)[] = [];
export const feedDir = () => 'data';
export const onFeedChange = (fn: () => void) => { reloaders.push(fn); };
/** The files changed: everything read from them is read again. */
export const reload = () => { for (const fn of reloaders) fn(); };

let info: FeedInfo | null = null;
export function feedInfo(): FeedInfo {
  if (!info) {
    const m = JSON.parse(files.get('server.json') ?? '{}');
    const f = m.feed ?? {};
    info = { dir: 'data', source: 'built-in', version: f.version ?? '', start: f.start ?? f.feed_start_date ?? '', end: f.end ?? f.feed_end_date ?? '', builtAt: m.generatedAt ?? '' };
  }
  return info;
}
