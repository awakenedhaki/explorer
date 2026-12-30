/**
 * The launch token arrives once, in the address bar. It is removed from the
 * address, so it does not linger in history or get copied with the link.
 *
 * On this computer, and not under a path prefix, the tab keeps it in
 * `sessionStorage`, so that a reload works. Anywhere else it is kept in memory
 * only, because other pages of the same origin could read the storage.
 */

const KEY = 'tessellum.token';
const THIS_COMPUTER = ['localhost', '127.0.0.1', '[::1]'];

let token: string | null = null;

/** Use the tab's storage; null where the browser blocks it. */
function storage<T>(read: (kept: Storage) => T): T | null {
  try {
    return read(window.sessionStorage);
  } catch {
    return null;
  }
}

/** Whether the tab may keep the token of the app at this address. */
function mayKeep(url: URL): boolean {
  return THIS_COMPUTER.includes(url.hostname) && ['/', '/index.html'].includes(url.pathname);
}

/** Read `token` from the URL, or else from the tab, and remove it from the address bar. */
export function takeTokenFromUrl(location: Location = window.location): string | null {
  const url = new URL(location.href);
  const found = url.searchParams.get('token');
  if (found !== null) {
    token = found;
    url.searchParams.delete('token');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    if (mayKeep(url)) storage((kept) => kept.setItem(KEY, found));
  } else if (token === null && mayKeep(url)) {
    token = storage((kept) => kept.getItem(KEY));
  }
  return token;
}

/** Drop the token the tab keeps, once the backend has refused it. */
export function forgetToken(): void {
  storage((kept) => kept.removeItem(KEY));
}

/** Start again in this tab, keeping the token, which a reload may lose. */
export function restart(): void {
  const url = new URL('.', document.baseURI);
  if (token !== null) url.searchParams.set('token', token);
  window.location.replace(url);
}

export function getToken(): string | null {
  return token;
}
