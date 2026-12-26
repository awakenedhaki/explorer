/**
 * The launch token arrives once, in the address bar. It is kept in memory
 * and removed from the address, so it does not linger in history or get
 * copied with the link.
 */

let token: string | null = null;

/** Read `token` from the URL, remember it, and remove it from the address bar. */
export function takeTokenFromUrl(location: Location = window.location): string | null {
  const url = new URL(location.href);
  const found = url.searchParams.get('token');
  if (found !== null) {
    token = found;
    url.searchParams.delete('token');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }
  return token;
}

/** Start again in this tab, keeping the token, which a plain reload would lose. */
export function restart(): void {
  const url = new URL('.', document.baseURI);
  if (token !== null) url.searchParams.set('token', token);
  window.location.replace(url);
}

export function getToken(): string | null {
  return token;
}
