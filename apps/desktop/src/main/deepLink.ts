export const DEEP_LINK_SCHEME = 'superfocus-desktop';

export interface DeepLinkTarget {
  route: string;
}

export function isInAppRoute(route: string): boolean {
  return /^\/(?![/\\])/.test(route);
}

export function parseDeepLink(url: string): DeepLinkTarget | null {
  if (!url || !url.startsWith(`${DEEP_LINK_SCHEME}://`)) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.host !== 'open') return null;
  const to = parsed.searchParams.get('to');
  if (!to || !isInAppRoute(to)) return null;
  return { route: to };
}

export function deepLinkFromArgv(argv: readonly string[]): string | null {
  return argv.find((arg) => arg.startsWith(`${DEEP_LINK_SCHEME}://`)) ?? null;
}
