import { describe, expect, it } from 'vitest';
import {
  HOSTS_BLOCK_END,
  HOSTS_BLOCK_START,
  buildExtensionFiles,
  buildExtensionRules,
  buildShieldPageHtml,
  hostsBlockLines,
  hostsHasBlock,
  mergeHostsFile,
  normalizeWebsite,
  stripHostsBlock,
  uniqueWebsites,
  websiteMatches,
} from './websites';

describe('website normalisation', () => {
  it('extracts bare hostnames from URLs and input', () => {
    expect(normalizeWebsite('x.com')).toBe('x.com');
    expect(normalizeWebsite('  https://www.X.com/home?ref=1 ')).toBe('x.com');
    expect(normalizeWebsite('http://mobile.x.com')).toBe('mobile.x.com');
    expect(normalizeWebsite('x.com.')).toBe('x.com');
    expect(normalizeWebsite('')).toBeNull();
    expect(normalizeWebsite('localhost')).toBeNull();
    expect(normalizeWebsite('not a site')).toBeNull();
    expect(normalizeWebsite('ftp://x.com')).toBeNull();
    expect(normalizeWebsite('javascript:alert(1)')).toBeNull();
  });

  it('matches subdomains but not lookalike domains', () => {
    expect(websiteMatches('x.com', 'x.com')).toBe(true);
    expect(websiteMatches('www.x.com', 'x.com')).toBe(true);
    expect(websiteMatches('mobile.x.com', 'x.com')).toBe(true);
    expect(websiteMatches('notx.com', 'x.com')).toBe(false);
    expect(websiteMatches('x.com', 'mobile.x.com')).toBe(false);
  });

  it('deduplicates and sorts websites', () => {
    expect(uniqueWebsites(['www.x.com', 'x.com', 'https://youtube.com/watch', 'bad'])).toEqual(['x.com', 'youtube.com']);
  });
});

describe('hosts file management', () => {
  it('builds hosts lines for each site and www variant', () => {
    expect(hostsBlockLines(['x.com', 'youtube.com'])).toEqual([
      '0.0.0.0 x.com',
      '0.0.0.0 www.x.com',
      '0.0.0.0 youtube.com',
      '0.0.0.0 www.youtube.com',
    ]);
    expect(hostsBlockLines([])).toEqual([]);
  });

  it('merges a managed block, preserves existing entries and is idempotent', () => {
    const existing = '127.0.0.1 localhost\n255.255.255.255 broadcasthost\n';
    const merged = mergeHostsFile(existing, ['x.com']);
    expect(merged).toContain('127.0.0.1 localhost');
    expect(merged).toContain(HOSTS_BLOCK_START);
    expect(merged).toContain('0.0.0.0 x.com');
    expect(merged).toContain(HOSTS_BLOCK_END);
    expect(hostsHasBlock(merged)).toBe(true);
    expect(mergeHostsFile(merged, ['x.com'])).toBe(merged);
    expect(mergeHostsFile(merged, ['youtube.com'])).not.toContain('0.0.0.0 x.com');
    expect(mergeHostsFile(merged, ['youtube.com'])).toContain('0.0.0.0 youtube.com');
  });

  it('strips the managed block and restores the original file', () => {
    const existing = '127.0.0.1 localhost\n';
    const merged = mergeHostsFile(existing, ['x.com']);
    expect(stripHostsBlock(merged)).toBe(existing);
    expect(stripHostsBlock('127.0.0.1 localhost\n')).toBe('127.0.0.1 localhost\n');
    expect(mergeHostsFile(merged, [])).toBe(existing);
    expect(mergeHostsFile('', ['x.com'])).toBe(
      `${HOSTS_BLOCK_START}\n0.0.0.0 x.com\n0.0.0.0 www.x.com\n${HOSTS_BLOCK_END}\n`,
    );
  });

  it('reports a block only when the end marker follows the start marker', () => {
    expect(hostsHasBlock(`${HOSTS_BLOCK_END}\n${HOSTS_BLOCK_START}\n`)).toBe(false);
    expect(hostsHasBlock(`${HOSTS_BLOCK_START}\n0.0.0.0 x.com\n${HOSTS_BLOCK_END}\n`)).toBe(true);
  });

  it('drops a partial managed block without deleting entries before it', () => {
    const partial = `127.0.0.1 localhost\n${HOSTS_BLOCK_START}\n0.0.0.0 x.com\n`;
    expect(stripHostsBlock(partial)).toBe('127.0.0.1 localhost\n');
    expect(mergeHostsFile(partial, ['youtube.com'])).toBe(
      `127.0.0.1 localhost\n\n${HOSTS_BLOCK_START}\n0.0.0.0 youtube.com\n0.0.0.0 www.youtube.com\n${HOSTS_BLOCK_END}\n`,
    );
  });
});

describe('browser extension files', () => {
  it('builds redirect rules pointing at the local shield page', () => {
    const rules = buildExtensionRules(['x.com', 'youtube.com'], 'http://127.0.0.1:4567/shield');
    expect(rules).toEqual([
      {
        id: 1,
        priority: 1,
        action: { type: 'redirect', redirect: { url: 'http://127.0.0.1:4567/shield?site=x.com' } },
        condition: { requestDomains: ['x.com'], resourceTypes: ['main_frame'] },
      },
      {
        id: 2,
        priority: 1,
        action: { type: 'redirect', redirect: { url: 'http://127.0.0.1:4567/shield?site=youtube.com' } },
        condition: { requestDomains: ['youtube.com'], resourceTypes: ['main_frame'] },
      },
    ]);
  });

  it('generates a manifest v3 extension that polls the local config', () => {
    const files = buildExtensionFiles(['x.com'], 'http://127.0.0.1:4567/blocked-sites.json', 'http://127.0.0.1:4567/shield');
    const manifest = JSON.parse(files['manifest.json']) as {
      manifest_version: number;
      permissions: string[];
      background: { service_worker: string };
    };
    expect(manifest.manifest_version).toBe(3);
    expect(manifest.permissions).toContain('declarativeNetRequest');
    expect(manifest.permissions).toContain('alarms');
    expect(manifest.background.service_worker).toBe('background.js');
    expect(files['background.js']).toContain('http://127.0.0.1:4567/blocked-sites.json');
    expect(files['background.js']).toContain('updateDynamicRules');
    expect(files['background.js']).toContain('http://127.0.0.1:4567/shield?site=x.com');
    expect(files['background.js']).toContain('chrome.alarms.create');
    expect(files['background.js']).not.toContain('setInterval');
    expect(files['background.js']).toContain('await applyRules([]);');
  });

  it('renders a shield page and strips markup from the site name', () => {
    const html = buildShieldPageHtml('<script>alert(1)</script>x.com');
    expect(html).toContain('scriptalert(1)/scriptx.com is blocked');
    expect(html).not.toContain('<script>alert(1)</script>');
    expect(buildShieldPageHtml(null)).toContain('Distractions blocked');
  });
});
