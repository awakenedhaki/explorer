import { afterEach, expect, it, vi } from 'vitest';

afterEach(() => vi.unstubAllGlobals());

it('a refused request says how to get back, and drops the kept token', async () => {
  vi.stubGlobal('fetch', () =>
    Promise.resolve(Response.json({ detail: 'missing or wrong token' }, { status: 401 })),
  );
  const { takeTokenFromUrl } = await import('./token');
  takeTokenFromUrl({ href: 'http://localhost/?token=old' } as Location);
  const { ACCESS_LOST, fetchServer } = await import('./client');
  const { useEngine } = await import('../state/engine');

  await expect(fetchServer()).rejects.toThrow(ACCESS_LOST);
  expect(useEngine.getState().refused).toBe(true);
  expect(window.sessionStorage.length).toBe(0);
  expect(ACCESS_LOST).not.toMatch(/token|server|port\b/i);
});
