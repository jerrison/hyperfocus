export const HOSTS_BLOCK_START = '# superfocus-clone website blocking start';
export const HOSTS_BLOCK_END = '# superfocus-clone website blocking end';

export function normalizeWebsite(input: string): string | null {
  const trimmed = input.trim().toLowerCase();
  if (!trimmed) return null;
  let candidate = trimmed;
  if (!/^[a-z][a-z0-9+.-]*:\/\//.test(candidate)) candidate = `https://${candidate}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    const host = url.hostname.replace(/^www\./, '').replace(/\.$/, '');
    if (!host || !host.includes('.') || !/^[a-z0-9.-]+$/.test(host)) return null;
    if (host.startsWith('.') || host.endsWith('.') || host.includes('..')) return null;
    return host;
  } catch {
    return null;
  }
}

export function websiteMatches(host: string, pattern: string): boolean {
  const normalizedHost = host.trim().toLowerCase().replace(/^www\./, '');
  const normalizedPattern = pattern.trim().toLowerCase().replace(/^www\./, '');
  if (!normalizedHost || !normalizedPattern) return false;
  return normalizedHost === normalizedPattern || normalizedHost.endsWith(`.${normalizedPattern}`);
}

export function uniqueWebsites(websites: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const website of websites) {
    const normalized = normalizeWebsite(website);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    result.push(normalized);
  }
  return result.sort();
}

export function hostsBlockLines(websites: readonly string[]): string[] {
  const lines: string[] = [];
  for (const host of uniqueWebsites(websites)) {
    lines.push(`0.0.0.0 ${host}`);
    lines.push(`0.0.0.0 www.${host}`);
  }
  return lines;
}

export function hostsHasBlock(contents: string): boolean {
  const start = contents.indexOf(HOSTS_BLOCK_START);
  if (start < 0) return false;
  return contents.indexOf(HOSTS_BLOCK_END, start + HOSTS_BLOCK_START.length) > start;
}

export function stripHostsBlock(contents: string): string {
  const start = contents.indexOf(HOSTS_BLOCK_START);
  if (start < 0) return contents;
  const end = contents.indexOf(HOSTS_BLOCK_END, start);
  const before = contents.slice(0, start).replace(/\n+$/, '');
  if (end < 0) return before ? `${before}\n` : '';
  const after = contents.slice(end + HOSTS_BLOCK_END.length).replace(/^\n+/, '');
  if (!before) return after;
  if (!after) return `${before}\n`;
  return `${before}\n${after}`;
}

export function mergeHostsFile(existing: string, websites: readonly string[]): string {
  const base = stripHostsBlock(existing).replace(/\n+$/, '');
  const lines = hostsBlockLines(websites);
  if (lines.length === 0) return base ? `${base}\n` : '';
  const block = [HOSTS_BLOCK_START, ...lines, HOSTS_BLOCK_END].join('\n');
  return base ? `${base}\n\n${block}\n` : `${block}\n`;
}

export interface ExtensionRule {
  id: number;
  priority: number;
  action: { type: 'redirect'; redirect: { url: string } };
  condition: { requestDomains: string[]; resourceTypes: string[] };
}

export function buildExtensionRules(websites: readonly string[], shieldUrl: string): ExtensionRule[] {
  return uniqueWebsites(websites).map((host, index) => ({
    id: index + 1,
    priority: 1,
    action: { type: 'redirect', redirect: { url: `${shieldUrl}?site=${encodeURIComponent(host)}` } },
    condition: { requestDomains: [host], resourceTypes: ['main_frame'] },
  }));
}

export interface ExtensionFiles {
  'manifest.json': string;
  'background.js': string;
}

export function buildExtensionFiles(websites: readonly string[], configUrl: string, shieldUrl: string): ExtensionFiles {
  const rules = buildExtensionRules(websites, shieldUrl);
  const manifest = {
    manifest_version: 3,
    name: 'Superfocus Clone Website Blocking',
    version: '1.0.0',
    description: 'Redirects blocked sites to the Superfocus Clone shield while a lock or budget is active.',
    permissions: ['declarativeNetRequest', 'alarms'],
    host_permissions: ['<all_urls>'],
    background: { service_worker: 'background.js' },
  };
  const background = `const CONFIG_URL = ${JSON.stringify(configUrl)};
const INITIAL_RULES = ${JSON.stringify(rules)};
const REFRESH_ALARM = 'superfocus-refresh';

async function applyRules(rules) {
  const existing = await chrome.declarativeNetRequest.getDynamicRules();
  await chrome.declarativeNetRequest.updateDynamicRules({
    removeRuleIds: existing.map((rule) => rule.id),
    addRules: rules,
  });
}

async function refresh() {
  try {
    const response = await fetch(CONFIG_URL, { cache: 'no-store' });
    if (!response.ok) throw new Error('Bad response');
    const data = await response.json();
    if (Array.isArray(data.rules)) await applyRules(data.rules);
  } catch {
    // The desktop app may be closed; stop redirecting until it is back.
    try {
      await applyRules([]);
    } catch {
      // Ignore rule updates while the extension is shutting down.
    }
  }
}

function scheduleRefresh() {
  chrome.alarms.create(REFRESH_ALARM, { periodInMinutes: 0.5 });
}

chrome.runtime.onInstalled.addListener(() => {
  scheduleRefresh();
  void applyRules(INITIAL_RULES).then(refresh).catch(() => undefined);
});
chrome.runtime.onStartup.addListener(() => {
  scheduleRefresh();
  void refresh();
});
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === REFRESH_ALARM) void refresh();
});
scheduleRefresh();
void refresh();
`;
  return {
    'manifest.json': `${JSON.stringify(manifest, null, 2)}\n`,
    'background.js': background,
  };
}

export function buildShieldPageHtml(site: string | null): string {
  const safeSite = site ? site.replace(/[<>&"']/g, '') : '';
  const heading = safeSite ? `${safeSite} is blocked` : 'Distractions blocked';
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${heading}</title>
    <style>
      :root { color-scheme: light dark; }
      body { margin: 0; min-height: 100vh; display: grid; place-items: center; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f5f5f5; color: #171717; }
      main { max-width: 420px; padding: 32px; border-radius: 16px; border: 1px solid #e5e5e5; background: #fff; text-align: center; box-shadow: 0 8px 24px rgba(0,0,0,.08); }
      h1 { font-size: 20px; margin: 0 0 8px; }
      p { margin: 0; color: #737373; font-size: 14px; line-height: 1.5; }
      @media (prefers-color-scheme: dark) { body { background: #0a0a0a; color: #fafafa; } main { background: #171717; border-color: #262626; } p { color: #a3a3a3; } }
    </style>
  </head>
  <body>
    <main>
      <h1>${heading}</h1>
      <p>This site is closed right now by Superfocus Clone. Open the app to unlock it for 5 minutes or tell your coach why.</p>
    </main>
  </body>
</html>
`;
}
