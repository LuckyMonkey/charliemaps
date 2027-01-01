import { BASE } from '../data';
import { request } from '../backend';

export const apiPath = (path: string) => `${BASE}${path.replace(/^\//, '')}`;

export async function getJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await request(apiPath(path), { ...init, headers: { Accept: 'application/json', ...(init?.headers ?? {}) } });
  if (!response.ok) throw new Error(String(response.status));
  return response.json() as Promise<T>;
}

export async function writeJson<T>(path: string, method: 'POST' | 'PATCH' | 'PUT' | 'DELETE', body?: unknown): Promise<T | null> {
  const response = await request(apiPath(path), {
    method, credentials: 'same-origin',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Requested-With': 'charliemaps' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) throw new Error(String(response.status));
  return response.status === 204 ? null : response.json() as Promise<T>;
}

