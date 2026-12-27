/** The backend the window shows. */
export interface Backend {
  /** Where it is, without the token. */
  url: URL;
  token: string;
}

/**
 * Read which backend to show from the environment, where other users of the
 * computer cannot see the token, as they could on a command line.
 *
 * The app starts its own backend from P3-03 on.
 *
 * @throws If the address is missing, or is not that of a web server.
 */
export function backendFromEnvironment(env: NodeJS.ProcessEnv): Backend {
  const address = env.TESSELLUM_BACKEND_URL;
  if (!address) {
    throw new Error('Start a backend, and give its address in TESSELLUM_BACKEND_URL.');
  }
  const url = URL.canParse(address) ? new URL(address) : null;
  if (url === null || !['http:', 'https:'].includes(url.protocol)) {
    throw new Error(`TESSELLUM_BACKEND_URL is not a web address: ${address}`);
  }
  return { url, token: env.TESSELLUM_TOKEN ?? '' };
}

/** The address that opens the interface; it takes the token out of it at once. */
export function interfaceUrl({ url, token }: Backend): string {
  const address = new URL(url);
  address.searchParams.set('token', token);
  return address.href;
}
