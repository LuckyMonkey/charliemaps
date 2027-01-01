// The worker's entry only passes messages on. Nothing may import from it: WebKit loads a worker's entry file a second time
// when another file imports it, which would give the "server" two sets of data.
import type { Ask } from './server';

self.onmessage = async (e: MessageEvent<Ask>) => (await import('./server')).handle(e.data);
