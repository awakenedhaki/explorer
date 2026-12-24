import { beforeEach, describe, expect, it } from 'vitest';

import { baseUrl } from './client';
import { getToken, takeTokenFromUrl } from './token';

describe('takeTokenFromUrl', () => {
  beforeEach(() => window.history.replaceState(null, '', '/'));

  it('keeps the token in memory and removes it from the address bar', () => {
    window.history.replaceState(null, '', '/prefix/?token=s3cret&view=umap#top');
    expect(takeTokenFromUrl()).toBe('s3cret');
    expect(getToken()).toBe('s3cret');
    expect(window.location.pathname + window.location.search + window.location.hash).toBe(
      '/prefix/?view=umap#top',
    );
    expect(window.location.href).not.toContain('s3cret');
  });

  it('keeps the earlier token when the address has none', () => {
    window.history.replaceState(null, '', '/?token=first');
    takeTokenFromUrl();
    window.history.replaceState(null, '', '/');
    expect(takeTokenFromUrl()).toBe('first');
  });
});

describe('baseUrl', () => {
  it('is the page directory, so the app works under a path prefix', () => {
    expect(baseUrl('http://127.0.0.1:8799/')).toBe('http://127.0.0.1:8799');
    expect(baseUrl('http://host/tessellum/')).toBe('http://host/tessellum');
    expect(baseUrl('http://host/tessellum/index.html')).toBe('http://host/tessellum');
  });
});
