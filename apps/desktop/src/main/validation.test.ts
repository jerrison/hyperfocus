import { describe, expect, it } from 'vitest';
import {
  assertBudgetUsage,
  assertDateKey,
  assertDesktopCommand,
  assertExportFileName,
  assertExternalUrl,
  assertFiniteNumber,
  assertPrivacyBlocklist,
  assertReminderCommand,
  assertRoute,
  assertShieldCommand,
  assertShortcutMap,
  assertSize,
  assertSpotlightMode,
  isAllowedExternalUrl,
  isInternalUrl,
} from './validation';

describe('external URL allowlist', () => {
  it('allows https, http and mailto only', () => {
    expect(isAllowedExternalUrl('https://superfocus.me')).toBe(true);
    expect(isAllowedExternalUrl('http://localhost:5173')).toBe(true);
    expect(isAllowedExternalUrl('mailto:hello@example.com')).toBe(true);
    expect(isAllowedExternalUrl('file:///etc/passwd')).toBe(false);
    expect(isAllowedExternalUrl('javascript:alert(1)')).toBe(false);
    expect(isAllowedExternalUrl('superfocus://unlock')).toBe(false);
    expect(isAllowedExternalUrl('not a url')).toBe(false);
  });

  it('recognises internal renderer URLs', () => {
    expect(isInternalUrl('file:///Applications/Superfocus/index.html')).toBe(true);
    expect(isInternalUrl('about:blank')).toBe(true);
    expect(isInternalUrl('https://evil.example/')).toBe(false);
  });

  it('treats only the dev server origin as internal', () => {
    const previous = process.env['ELECTRON_RENDERER_URL'];
    process.env['ELECTRON_RENDERER_URL'] = 'http://localhost:5173';
    try {
      expect(isInternalUrl('http://localhost:5173/')).toBe(true);
      expect(isInternalUrl('http://localhost:5173.evil.com/')).toBe(false);
      expect(isInternalUrl('http://localhost:5174/')).toBe(false);
    } finally {
      if (previous === undefined) delete process.env['ELECTRON_RENDERER_URL'];
      else process.env['ELECTRON_RENDERER_URL'] = previous;
    }
  });
});

describe('IPC payload validation', () => {
  it('validates budget usage payloads', () => {
    expect(assertBudgetUsage({ title: ' Meetings ', limitMinutes: 60, usedMinutes: 56 })).toEqual({
      title: 'Meetings',
      limitMinutes: 60,
      usedMinutes: 56,
    });
    expect(() => assertBudgetUsage(null)).toThrow('Invalid budget usage');
    expect(() => assertBudgetUsage({ title: '', limitMinutes: 60, usedMinutes: 56 })).toThrow('Invalid budget title');
    expect(() => assertBudgetUsage({ title: 'Meetings', limitMinutes: Number.NaN, usedMinutes: 56 })).toThrow(
      'Invalid limitMinutes',
    );
    expect(() => assertBudgetUsage({ title: 'Meetings', limitMinutes: 60, usedMinutes: '56' })).toThrow(
      'Invalid usedMinutes',
    );
  });

  it('validates numbers, sizes, dates, routes and modes', () => {
    expect(assertFiniteNumber(12, 'x')).toBe(12);
    expect(() => assertFiniteNumber(Number.POSITIVE_INFINITY, 'x')).toThrow('Invalid x');
    expect(assertSize({ width: 380, height: 96 })).toEqual({ width: 380, height: 96 });
    expect(() => assertSize({ width: 380 })).toThrow('Invalid size.height');
    expect(assertDateKey('2026-12-26')).toBe('2026-12-26');
    expect(() => assertDateKey('2026-02-31')).toThrow('Invalid date key');
    expect(() => assertDateKey('26-12-2026')).toThrow('Invalid date key');
    expect(assertRoute('/?sync=abc')).toBe('/?sync=abc');
    expect(() => assertRoute('https://evil.example')).toThrow('Invalid route');
    expect(assertSpotlightMode('journal')).toBe('journal');
    expect(() => assertSpotlightMode('brain-dump')).toThrow('Invalid spotlight mode');
  });

  it('validates shortcut maps, export file names and external URLs', () => {
    expect(assertShortcutMap({ newTask: ' Command+Shift+K ', showMain: 'Command+Shift+S' })).toEqual({
      newTask: 'Command+Shift+K',
      showMain: 'Command+Shift+S',
    });
    expect(assertShortcutMap({})).toEqual({});
    expect(() => assertShortcutMap(null)).toThrow('Invalid shortcuts');
    expect(() => assertShortcutMap([])).toThrow('Invalid shortcuts');
    expect(() => assertShortcutMap({ nope: 'Command+A' })).toThrow('Invalid shortcut action');
    expect(() => assertShortcutMap({ newTask: '' })).toThrow('Invalid shortcut accelerator');
    expect(() => assertShortcutMap({ newTask: 5 })).toThrow('Invalid shortcut accelerator');
    expect(() => assertShortcutMap({ newTask: 'x'.repeat(65) })).toThrow('Invalid shortcut accelerator');

    expect(assertExportFileName('superfocus-data-2026-12-26.json')).toBe('superfocus-data-2026-12-26.json');
    expect(() => assertExportFileName('')).toThrow('Invalid export file name');
    expect(() => assertExportFileName('../escape.json')).toThrow('Invalid export file name');
    expect(() => assertExportFileName('nested/file.json')).toThrow('Invalid export file name');
    expect(() => assertExportFileName('nested\\file.json')).toThrow('Invalid export file name');
    expect(() => assertExportFileName('.hidden.json')).toThrow('Invalid export file name');
    expect(() => assertExportFileName('bad name.json')).toThrow('Invalid export file name');
    expect(() => assertExportFileName('x'.repeat(121))).toThrow('Invalid export file name');

    expect(assertExternalUrl('https://www.superfocus.me/privacy')).toBe('https://www.superfocus.me/privacy');
    expect(() => assertExternalUrl('file:///etc/passwd')).toThrow('Invalid external URL');
    expect(() => assertExternalUrl('javascript:alert(1)')).toThrow('Invalid external URL');
    expect(() => assertExternalUrl(42)).toThrow('Invalid external URL');
  });

  it('validates reminder commands', () => {
    expect(assertReminderCommand({ type: 'start', blockId: 'b1' })).toEqual({ type: 'start', blockId: 'b1' });
    expect(assertReminderCommand({ type: 'openNotice', noticeId: 'n1' })).toEqual({
      type: 'openNotice',
      noticeId: 'n1',
    });
    expect(() => assertReminderCommand({ type: 'start' })).toThrow('Invalid blockId');
    expect(() => assertReminderCommand({ type: 'openNotice', noticeId: 5 })).toThrow('Invalid noticeId');
    expect(() => assertReminderCommand({ type: 'explode', blockId: 'b1' })).toThrow('Invalid reminder command');
    expect(() => assertReminderCommand(null)).toThrow('Invalid reminder command');
  });

  it('validates desktop commands and their fields', () => {
    expect(assertDesktopCommand({ type: 'pause' })).toEqual({ type: 'pause' });
    expect(assertDesktopCommand({ type: 'startBlock', blockId: 'b1', occurrenceDate: '2026-12-26' })).toEqual({
      type: 'startBlock',
      blockId: 'b1',
      occurrenceDate: '2026-12-26',
    });
    expect(() => assertDesktopCommand(null)).toThrow('Invalid command');
    expect(() => assertDesktopCommand({ type: 'nope' })).toThrow('Invalid command');
    expect(() => assertDesktopCommand({ type: 'startBlock', blockId: 5 })).toThrow('Invalid blockId');
    expect(() => assertDesktopCommand({ type: 'startBlock', blockId: 'b1', occurrenceDate: 'bad' })).toThrow(
      'Invalid date key',
    );
    expect(() => assertDesktopCommand({ type: 'setPomodoro', pref: { enabled: 'yes', workMinutes: 25, breakMinutes: 5 } })).toThrow(
      'Invalid pomodoro.enabled',
    );
    expect(() => assertDesktopCommand({ type: 'setMusicVolume', volume: Number.NaN })).toThrow('Invalid volume');
    expect(() => assertDesktopCommand({ type: 'selectStation', station: 'polka' })).toThrow('Invalid station');
    expect(() => assertDesktopCommand({ type: 'openSpotlight', mode: 'brain-dump' })).toThrow(
      'Invalid spotlight mode',
    );
    expect(() => assertDesktopCommand({ type: 'finish', origin: 'somewhere' })).toThrow('Invalid finish origin');
  });

  it('validates privacy blocklists', () => {
    expect(assertPrivacyBlocklist({ blockedIdentifiers: [' com.a ', ''], useDefaults: false })).toEqual({
      blockedIdentifiers: ['com.a'],
      urlPatterns: [],
      useDefaults: false,
    });
    expect(assertPrivacyBlocklist({})).toEqual({ blockedIdentifiers: [], urlPatterns: [], useDefaults: true });
    expect(() => assertPrivacyBlocklist(null)).toThrow('Invalid privacy blocklist');
    expect(() => assertPrivacyBlocklist([])).toThrow('Invalid privacy blocklist');
    expect(() => assertPrivacyBlocklist({ blockedIdentifiers: 'com.a' })).toThrow('Invalid blockedIdentifiers');
    expect(() => assertPrivacyBlocklist({ blockedIdentifiers: [5] })).toThrow('Invalid blockedIdentifiers');
    expect(() => assertPrivacyBlocklist({ useDefaults: 'yes' })).toThrow('Invalid useDefaults');
  });

  it('validates shield commands', () => {
    expect(assertShieldCommand({ type: 'dismiss' })).toEqual({ type: 'dismiss' });
    expect(assertShieldCommand({ type: 'unlockTimed' })).toEqual({ type: 'unlockTimed' });
    expect(assertShieldCommand({ type: 'pauseSession' })).toEqual({ type: 'pauseSession' });
    expect(assertShieldCommand({ type: 'extendBudget' })).toEqual({ type: 'extendBudget' });
    expect(assertShieldCommand({ type: 'unlock', reason: 'Waiting on a deploy' })).toEqual({
      type: 'unlock',
      reason: 'Waiting on a deploy',
    });
    expect(assertShieldCommand({ type: 'unlockLocal' })).toEqual({ type: 'unlockLocal' });
    expect(assertShieldCommand({ type: 'unlockLocal', timed: true })).toEqual({ type: 'unlockLocal', timed: true });
    expect(() => assertShieldCommand({ type: 'unlock', reason: 'x'.repeat(501) })).toThrow('Reason is too long');
    expect(assertShieldCommand({ type: 'unlockBudgetToday', reason: 'Client call' })).toEqual({
      type: 'unlockBudgetToday',
      reason: 'Client call',
    });
    expect(() => assertShieldCommand({ type: 'unlock', reason: '' })).toThrow('Invalid reason');
    expect(() => assertShieldCommand({ type: 'unlockBudgetToday', reason: 5 })).toThrow('Invalid reason');
    expect(() => assertShieldCommand({ type: 'unlockLocal', timed: 'yes' })).toThrow('Invalid timed');
    expect(() => assertShieldCommand({ type: 'explode' })).toThrow('Invalid shield command');
    expect(() => assertShieldCommand(null)).toThrow('Invalid shield command');
  });
});
