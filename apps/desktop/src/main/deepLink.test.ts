import { describe, expect, it } from 'vitest';
import { DEEP_LINK_SCHEME, deepLinkFromArgv, isInAppRoute, parseDeepLink } from './deepLink';

describe('deep links', () => {
  it('parses open links into in-app routes', () => {
    expect(parseDeepLink(`${DEEP_LINK_SCHEME}://open?to=/journal`)).toEqual({ route: '/journal' });
    expect(parseDeepLink(`${DEEP_LINK_SCHEME}://open?to=/tasks?focus=1`)).toEqual({ route: '/tasks?focus=1' });
  });

  it('rejects links that are not in-app routes or not open links', () => {
    expect(parseDeepLink(`${DEEP_LINK_SCHEME}://open?to=//evil.example`)).toBeNull();
    expect(parseDeepLink(`${DEEP_LINK_SCHEME}://open?to=/\\evil.example`)).toBeNull();
    expect(parseDeepLink(`${DEEP_LINK_SCHEME}://open?to=https://evil.example`)).toBeNull();
    expect(parseDeepLink(`${DEEP_LINK_SCHEME}://open`)).toBeNull();
    expect(parseDeepLink(`${DEEP_LINK_SCHEME}://auth?code=abc`)).toBeNull();
    expect(parseDeepLink('https://example.com/open?to=/journal')).toBeNull();
    expect(parseDeepLink('')).toBeNull();
  });

  it('finds a deep link in a process argv', () => {
    expect(deepLinkFromArgv(['electron', '.', `${DEEP_LINK_SCHEME}://open?to=/focus`])).toBe(
      `${DEEP_LINK_SCHEME}://open?to=/focus`,
    );
    expect(deepLinkFromArgv(['electron', '.'])).toBeNull();
  });

  it('accepts only absolute single-slash routes', () => {
    expect(isInAppRoute('/')).toBe(true);
    expect(isInAppRoute('/coach')).toBe(true);
    expect(isInAppRoute('//host')).toBe(false);
    expect(isInAppRoute('/\\host')).toBe(false);
    expect(isInAppRoute('coach')).toBe(false);
  });
});
