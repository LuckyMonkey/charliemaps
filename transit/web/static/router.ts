// The smallest part of Express that the API's route files (api/src/plugins/*.ts) use, answering inside the browser.
export type Reply = { status: number; body: string };
type Handler = (req: any, res: any) => unknown;
const routes: { re: RegExp; keys: string[]; handler: Handler }[] = [];

export const router: any = {
  get(path: string, handler: Handler) {
    const keys: string[] = [];
    const re = new RegExp(`^${path.replace(/\./g, '\\.').replace(/:(\w+)/g, (_m, k: string) => { keys.push(k); return '([^/]+)'; })}$`);
    routes.push({ re, keys, handler });
  },
  post() {}, put() {}, patch() {}, delete() {},
};

/** `extra` is put on the request: what this copy knows and a browser cannot ask for. */
export async function answer(path: string, query: URLSearchParams, extra?: object): Promise<Reply> {
  for (const { re, keys, handler } of routes) {
    const m = re.exec(path);
    if (!m) continue;
    const req = {
      ...extra, path, query: Object.fromEntries(query), headers: {}, get: () => undefined,
      params: Object.fromEntries(keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])),
    };
    return new Promise<Reply>((done, fail) => {
      let status = 200;
      const res = {
        setHeader() {}, type() { return res; },
        status(code: number) { status = code; return res; },
        json(value: unknown) { done({ status, body: JSON.stringify(value) }); },
        end() { done({ status, body: '' }); },
      };
      Promise.resolve().then(() => handler(req, res)).catch(fail);
    });
  }
  return { status: 404, body: '{"error":"not_found"}' };
}
