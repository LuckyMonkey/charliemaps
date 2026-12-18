import type { Router, Request } from 'express';
import type { EventEmitter } from 'node:events';

export type Identity = { signedIn: boolean; handle?: string; name?: string; id?: string; groups: string[] };
export type Context = {
  identity(req: Request): Identity;
  bus: EventEmitter;
  feedDir: () => string;
  onFeedChange(fn: () => void): void;
};
export type Plugin = {
  name: string;
  mount(router: Router, ctx: Context): void;
  start?(ctx: Context): void;
  stop?(): void;
  health?(): unknown;
};
