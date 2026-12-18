import type { Plugin } from './types.js';
export const me: Plugin = {
  name: 'me',
  mount(router, ctx) {
    router.get('/me', (req, res) => {
      const i = ctx.identity(req);
      res.json({ signedIn: i.signedIn, ...(i.signedIn ? { handle: i.handle, name: i.name } : {}) });
    });
  },
};
export default me;
