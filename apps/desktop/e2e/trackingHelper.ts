export const TRACKING_HELPER_SCRIPT = `#!/usr/bin/env node
const fs = require('node:fs');
const path = require('node:path');

const JPEG_BASE64 = '/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAAqADAAQAAAABAAAAAgAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgAAgACAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAAgICAgICAwICAwUDAwMFBgUFBQUGCAYGBgYGCAoICAgICAgKCgoKCgoKCgwMDAwMDA4ODg4ODw8PDw8PDw8PD//bAEMBAgICBAQEBwQEBxALCQsQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEP/dAAQAAf/aAAwDAQACEQMRAD8A+L6KKK/lM/38P//Z';
const HIDDEN_TITLE = 'hidden by your privacy settings';
const HINTS = ['1password','authy','bitwarden','dashlane','enpass','keeper','keepass','keychainaccess','lastpass','ledger','nordpass','passwords','protonpass','secrets','trezor','yubico'];
const DEFAULT_APPS = [
  { bundleId: 'com.tinyspeck.slackmacgap', name: 'Slack' },
  { bundleId: 'com.apple.Notes', name: 'Notes' },
  { bundleId: 'com.1password.1password', name: '1Password' },
  { bundleId: 'com.apple.Safari', name: 'Safari' },
];

const args = process.argv.slice(2);
const logFile = process.env.FAKE_HELPER_LOG;
const log = (entry) => {
  if (!logFile) return;
  try {
    fs.appendFileSync(logFile, JSON.stringify({ ts: Date.now(), ...entry }) + '\\n');
  } catch {}
};
const flag = (name) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : null;
};
const emit = (value) => {
  process.stdout.write(JSON.stringify(value) + '\\n');
};
const readScenario = () => {
  const file = process.env.FAKE_HELPER_SCENARIO;
  if (!file) return {};
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return {};
  }
};

const command = args[0];
if (command === 'installed-apps') {
  emit([
    { name: 'Slack', bundleId: 'com.tinyspeck.slackmacgap', icon: null },
    { name: 'Notes', bundleId: 'com.apple.Notes', icon: null },
  ]);
  process.exit(0);
}
if (command === 'list-apps') {
  const apps = readScenario().apps;
  emit(Array.isArray(apps) && apps.length > 0 ? apps : DEFAULT_APPS);
  process.exit(0);
}
if (command === 'request-screen') {
  log({ command: 'request-screen' });
  process.exit(0);
}
if (command === 'composite') {
  const dir = flag('--dir');
  const out = flag('--out');
  const frames = fs
    .readdirSync(dir)
    .filter((name) => /^\\d+\\.jpg$/.test(name))
    .map((name) => Number(name.slice(0, -4)))
    .sort((a, b) => a - b);
  fs.writeFileSync(out, Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.from('fake-video-' + frames.length)]));
  log({ command: 'composite', dir, out, frames: frames.length });
  emit({ frames: frames.length, frameTimestampsMs: frames, durationSec: frames.length, out });
  process.exit(0);
}
if (command === 'shield' || command === 'watch') {
  const apps = (flag('--apps') || '').split(',').filter(Boolean);
  const first = apps[0] || '';
  const name = first === 'com.tinyspeck.slackmacgap' ? 'Slack' : first;
  if (command === 'shield' && first) emit({ blocked: first, name });
  if (command === 'watch' && first) emit({ front: first });
  log({ command, apps });
  setInterval(() => {}, 1000);
} else if (args.includes('--screenshots')) {
  const dir = flag('--screenshots');
  const rulesPath = flag('--privacy-rules');
  let rules = { blockedIdentifiers: [], urlPatterns: [], useDefaults: true };
  if (rulesPath && fs.existsSync(rulesPath)) {
    try {
      rules = JSON.parse(fs.readFileSync(rulesPath, 'utf8'));
    } catch {}
  }
  fs.mkdirSync(dir, { recursive: true });
  const norm = (value) => String(value || '').toLowerCase().replace(/\\s+/g, '');
  const blockedIds = [
    ...((rules.blockedIdentifiers || []).map(norm)),
    ...(rules.useDefaults !== false ? HINTS : []),
  ].filter(Boolean);
  const isBlocked = (front, name) => blockedIds.some((id) => norm(front).includes(id) || norm(name).includes(id));
  const scenario = readScenario();
  const phases = Array.isArray(scenario.phases) && scenario.phases.length > 0
    ? scenario.phases
    : [{ durationMs: 60000, front: 'com.microsoft.VSCode', frontName: 'Code', title: 'reality-e2e.ts — hyperfocus' }];
  const beatMs = Number(process.env.FAKE_TRACKING_BEAT_MS || scenario.beatMs || 40);
  const frameMs = Number(process.env.FAKE_TRACKING_FRAME_MS || scenario.frameMs || 40);
  const started = Date.now();
  const jpeg = Buffer.from(JPEG_BASE64, 'base64');
  const phaseAt = (elapsed) => {
    let cursor = 0;
    for (let index = 0; index < phases.length; index += 1) {
      cursor += Number(phases[index].durationMs) || 0;
      if (elapsed < cursor) return phases[index];
    }
    return phases[phases.length - 1];
  };
  log({ command: 'screenshots', dir, privacyRules: rulesPath, rules, phases: phases.length });
  let lastFrame = 0;
  const tickBeat = () => {
    const now = Date.now();
    const phase = phaseAt(now - started);
    const blocked = isBlocked(phase.front, phase.frontName);
    const title = blocked ? HIDDEN_TITLE : phase.title || null;
    const afk = Boolean(phase.afk);
    emit({
      ts: new Date(now).toISOString(),
      afk,
      front: phase.front || null,
      frontName: phase.frontName || null,
      title,
      blocked,
      allowed: !blocked,
      idleSeconds: afk ? 200 : 0,
    });
  };
  const tickFrame = () => {
    const now = Date.now();
    const phase = phaseAt(now - started);
    if (phase.frame === false || phase.stall) return;
    if (now - lastFrame < frameMs) return;
    lastFrame = now;
    try {
      fs.writeFileSync(path.join(dir, now + '.jpg'), jpeg);
    } catch {}
  };
  tickBeat();
  tickFrame();
  const beatTimer = setInterval(tickBeat, beatMs);
  const frameTimer = setInterval(tickFrame, frameMs);
  const stop = () => {
    clearInterval(beatTimer);
    clearInterval(frameTimer);
    log({ command: 'screenshots-stop' });
    process.exit(0);
  };
  process.on('SIGTERM', stop);
  process.on('SIGINT', stop);
} else {
  process.exit(0);
}
`;
