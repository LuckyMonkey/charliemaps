import type { Request, Response } from 'express';
import type { Context, Identity } from './types.js';
export function identity(req: Request): Identity {
  const handle = req.get('x-fridge-user') || undefined;
  return {
    signedIn: Boolean(handle),
    handle,
    name: req.get('x-fridge-name') || handle,
    id: req.get('x-fridge-id') || undefined,
    groups: (req.get('x-fridge-groups') || '').split(/[\s,]+/).filter(Boolean),
  };
}
export function requireUser(ctx: Context, req: Request, res: Response) {
  const i = ctx.identity(req);
  if (!i.signedIn) {
    res.status(401).json({ error: 'signed_in_required' });
    return null;
  }
  return i;
}
export function writable(req: Request) {
  const origin = req.get('origin');
  const host = req.get('x-forwarded-host') || req.get('host');
  if (req.get('x-requested-with') !== 'charliemaps') return false;
  if (origin) {
    try {
      return new URL(origin).host === host;
    } catch {
      return false;
    }
  }
  return true;
}
