import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { baseUrl } from './client';

/** The module as a newly loaded page has it: nothing in memory. */
async function load() {
  vi.resetModules();
  return import('./token');
}

const at = (href: string) => ({ href }) as Location;

beforeEach(() => {
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});
afterEach(() => vi.restoreAllMocks());

describe('takeTokenFromUrl', () => {
  it('removes the token from the address bar', async () => {
    window.history.replaceState(null, '', '/prefix/?token=s3cret&view=umap#top');
    const { takeTokenFromUrl, getToken } = await load();
    expect(takeTokenFromUrl()).toBe('s3cret');
    expect(getToken()).toBe('s3cret');
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(
      '/prefix/?view=umap#top',
    );
  });

  it.each(['localhost:8080/', '127.0.0.1:8799/', '[::1]:8799/', '127.0.0.1:1/index.html'])(
    'keeps it over a reload on this computer: %s',
    async (address) => {
      (await load()).takeTokenFromUrl(at(`http://${address}?token=s3cret`));
      expect((await load()).takeTokenFromUrl(at(`http://${address}`))).toBe('s3cret');
    },
  );

  it.each([
    'http://127.0.0.1:8799/prefix/',
    'http://localhost/user/a/proxy/8799/',
    'http://localhost/prefix',
    'https://tessellum.example.org/',
    'http://192.168.1.5:8080/',
    'http://localhost.example.org/',
  ])('writes nothing to the tab, and reads nothing from it, at %s', async (address) => {
    const first = await load();
    expect(first.takeTokenFromUrl(at(`${address}?token=s3cret`))).toBe('s3cret');
    expect(window.sessionStorage.length).toBe(0);
    window.sessionStorage.setItem('tessellum.token', 'other');
    expect((await load()).takeTokenFromUrl(at(address))).toBeNull();
  });

  it('prefers the token in the address to the one the tab keeps', async () => {
    (await load()).takeTokenFromUrl(at('http://localhost/?token=first'));
    expect((await load()).takeTokenFromUrl(at('http://localhost/?token=second'))).toBe('second');
    expect((await load()).takeTokenFromUrl(at('http://localhost/'))).toBe('second');
  });

  it('drops a token that was refused', async () => {
    const first = await load();
    first.takeTokenFromUrl(at('http://localhost/?token=old'));
    first.forgetToken();
    expect((await load()).takeTokenFromUrl(at('http://localhost/'))).toBeNull();
  });

  it('works where the browser blocks the storage', async () => {
    vi.spyOn(window, 'sessionStorage', 'get').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError');
    });
    const { takeTokenFromUrl, forgetToken } = await load();
    expect(takeTokenFromUrl(at('http://localhost/?token=s3cret'))).toBe('s3cret');
    expect(() => forgetToken()).not.toThrow();
  });
});

describe('baseUrl', () => {
  it('is the page directory, so the app works under a path prefix', () => {
    expect(baseUrl('http://127.0.0.1:8799/')).toBe('http://127.0.0.1:8799');
    expect(baseUrl('http://host/tessellum/')).toBe('http://host/tessellum');
    expect(baseUrl('http://host/tessellum/index.html')).toBe('http://host/tessellum');
  });
});
