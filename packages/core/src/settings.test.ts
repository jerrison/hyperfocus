import { describe, expect, it } from 'vitest';
import {
  acceleratorFromKeyEvent,
  bootstrapStore,
  chooseFreshStart,
  chooseSampleData,
  completeOnboarding,
  completeWalkthrough,
  effectiveShortcuts,
  findShortcutConflict,
  formatAccelerator,
  getAppSettings,
  importTasksFromCsv,
  importTasksFromText,
  mergeShortcuts,
  recordTaskImport,
  resetOnboarding,
  restartWalkthrough,
  saveAppSettings,
  saveProfileSettings,
  saveTimeSettings,
  shortcutActionLabel,
  startFresh,
} from './settings';
import { defaultShortcuts } from './desktop';
import { createGoal } from './tasks';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const NOW = new Date('2026-12-26T15:00:00.000Z');

describe('app settings', () => {
  it('returns defaults and saves nested settings', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const defaults = await getAppSettings(store);
    expect(defaults.profile.displayName).toBe('Friend');
    expect(defaults.time.weekStartsOn).toBe('monday');
    expect(defaults.coach.provider.mode).toBe('local');
    expect(defaults.privacy.productAnalytics).toBe(false);
    expect(defaults.onboarding.completedAt).toBeNull();

    await saveProfileSettings(store, { displayName: 'Jerrison', email: 'local@example.test' });
    await saveTimeSettings(store, { weekStartsOn: 'sunday', treatAllImportsAsEvents: true });
    const saved = await saveAppSettings(store, { sidebarTasksShortcut: false });
    expect(saved.profile.displayName).toBe('Jerrison');
    expect(saved.time.weekStartsOn).toBe('sunday');
    expect(saved.time.treatAllImportsAsEvents).toBe(true);
    expect(saved.sidebarTasksShortcut).toBe(false);
    expect((await getAppSettings(store)).profile.email).toBe('local@example.test');
  });

  it('tracks onboarding, walkthrough and sample data choices', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const boot = await bootstrapStore(store, '2026-12-26', NOW);
    expect(boot.seeded).toBe(true);
    expect((await store.seasons.list())).toHaveLength(1);

    const completed = await completeOnboarding(store, 'sample', NOW);
    expect(completed.onboarding.completedAt).toBe(NOW.toISOString());
    expect(completed.onboarding.sampleDataChoice).toBe('sample');

    const walked = await completeWalkthrough(store, NOW);
    expect(walked.onboarding.walkthroughCompletedAt).toBe(NOW.toISOString());
    const restarted = await restartWalkthrough(store);
    expect(restarted.onboarding.walkthroughCompletedAt).toBeNull();

    const reset = await resetOnboarding(store);
    expect(reset.onboarding.completedAt).toBeNull();
    expect(reset.onboarding.walkthroughCompletedAt).toBeNull();
  });

  it('does not reseed after a fresh start', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    await bootstrapStore(store, '2026-12-26', NOW);
    const fresh = await chooseFreshStart(store, NOW);
    expect(fresh.onboarding.sampleDataChoice).toBe('fresh');
    expect(fresh.onboarding.completedAt).toBe(NOW.toISOString());
    expect(await store.seasons.list()).toEqual([]);
    expect(await store.tasks.list()).toEqual([]);
    const boot = await bootstrapStore(store, '2026-12-26', NOW);
    expect(boot.seeded).toBe(false);
    expect(await store.seasons.list()).toEqual([]);
  });

  it('seeds sample data when chosen from onboarding', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const settings = await chooseSampleData(store, '2026-12-26', NOW);
    expect(settings.onboarding.sampleDataChoice).toBe('sample');
    expect(await store.tasks.list()).toHaveLength(9);
    expect(await store.journalEntries.list()).toHaveLength(1);
  });

  it('starts fresh from settings while keeping the profile and preferences', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    await bootstrapStore(store, '2026-12-26', NOW);
    await saveProfileSettings(store, { displayName: 'Jerrison' });
    await completeOnboarding(store, 'sample', NOW);
    await store.journalEntries.save({
      id: crypto.randomUUID() as never,
      body: 'Keep?',
      date: '2026-12-26',
      kind: 'note',
      createdAt: NOW.toISOString(),
      updatedAt: null,
      title: null,
      format: 'plain',
      showOnCalendar: false,
      tags: [],
      attachments: [],
      source: 'local',
      externalId: null,
    });
    const next = await startFresh(store);
    expect(next.onboarding.completedAt).toBeNull();
    expect(next.onboarding.sampleDataChoice).toBe('fresh');
    expect(next.profile.displayName).toBe('Jerrison');
    expect(await store.tasks.list()).toEqual([]);
    expect(await store.journalEntries.list()).toEqual([]);
    expect(await store.seasons.list()).toEqual([]);
  });
});

describe('shortcuts', () => {
  it('merges overrides over defaults and formats accelerators per platform', () => {
    const defaults = defaultShortcuts(true);
    const merged = mergeShortcuts(defaults, { newTask: 'CommandOrControl+Shift+K', bogus: 'X' });
    expect(merged.newTask).toBe('CommandOrControl+Shift+K');
    expect(merged.newJournalEntry).toBe(defaults.newJournalEntry);
    expect(formatAccelerator('CommandOrControl+Shift+A', true)).toBe('⇧⌘A');
    expect(formatAccelerator('CommandOrControl+Control+C', true)).toBe('⌃⌘C');
    expect(formatAccelerator('CommandOrControl+Shift+A', false)).toBe('Ctrl+Shift+A');
    expect(formatAccelerator('Alt+Shift+C', false)).toBe('Alt+Shift+C');
    expect(formatAccelerator('Super+K', false)).toBe('Win+K');
  });

  it('builds accelerators from key events and detects conflicts', () => {
    expect(acceleratorFromKeyEvent({ key: 'k', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true }, true)).toBe('Command+Shift+K');
    expect(acceleratorFromKeyEvent({ key: 'k', metaKey: false, ctrlKey: true, altKey: false, shiftKey: true }, false)).toBe('CommandOrControl+Shift+K');
    expect(acceleratorFromKeyEvent({ key: 'Shift', metaKey: true, ctrlKey: false, altKey: false, shiftKey: true }, true)).toBeNull();
    expect(acceleratorFromKeyEvent({ key: 'Escape', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }, true)).toBeNull();
    expect(acceleratorFromKeyEvent({ key: 'a', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }, true)).toBeNull();
    expect(acceleratorFromKeyEvent({ key: 'F5', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false }, true)).toBe('F5');
    const shortcuts = defaultShortcuts(true);
    expect(findShortcutConflict(shortcuts, 'newTask', shortcuts.newJournalEntry)).toBe('newJournalEntry');
    expect(findShortcutConflict(shortcuts, 'newTask', 'CommandOrControl+Shift+K')).toBeNull();
    expect(shortcutActionLabel('askCoach')).toBe('Ask your coach');
  });

  it('computes effective shortcuts from app settings', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    await saveAppSettings(store, { desktop: { openAtLogin: true, shortcuts: { showMain: 'CommandOrControl+Shift+M' } } });
    const settings = await getAppSettings(store);
    const effective = effectiveShortcuts(settings, true);
    expect(effective.showMain).toBe('CommandOrControl+Shift+M');
    expect(effective.newTask).toBe('CommandOrControl+Shift+A');
  });
});

describe('task imports', () => {
  it('imports tasks from CSV with column matching and goal matching', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const inbox = createGoal({ name: 'Inbox', kind: 'inbox', color: 'gray', icon: 'inbox', now: NOW });
    const backtest = createGoal({ name: 'Fully backtest 5 PMT strategies', kind: 'season', color: 'teal', icon: 'chart', order: 0, now: NOW });
    await store.goals.save(inbox);
    await store.goals.save(backtest);
    const csv = [
      'Title,Notes,Estimate,Deadline,Goal',
      'Backtest PMT strategy v5,Use the new data,90,2027-01-05,Fully backtest 5 PMT strategies',
      'Email Sam,,30 min,,',
      ',missing title,,,',
      'Backtest PMT strategy v6,,1h,,',
    ].join('\n');
    const result = await importTasksFromCsv(store, csv, { now: NOW });
    expect(result.tasks).toHaveLength(3);
    expect(result.skipped).toBe(1);
    const tasks = await store.tasks.list();
    const v5 = tasks.find((task) => task.title === 'Backtest PMT strategy v5');
    expect(v5).toMatchObject({ notes: 'Use the new data', estimatedMinutes: 90, deadline: '2027-01-05', goalId: backtest.id });
    const email = tasks.find((task) => task.title === 'Email Sam');
    expect(email?.estimatedMinutes).toBe(30);
    expect(email?.goalId).toBe(inbox.id);
    const v6 = tasks.find((task) => task.title === 'Backtest PMT strategy v6');
    expect(v6?.estimatedMinutes).toBe(60);
    expect(v6?.goalId).toBe(backtest.id);
  });

  it('imports tasks from pasted text and records the last import', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const inbox = createGoal({ name: 'Inbox', kind: 'inbox', color: 'gray', icon: 'inbox', now: NOW });
    await store.goals.save(inbox);
    const result = await importTasksFromText(store, '- Call the bank tomorrow\n- Buy milk for 15 min', { now: NOW });
    expect(result.tasks).toHaveLength(2);
    expect(result.tasks[0]?.deadline).toBe('2026-12-27');
    expect(result.tasks[1]?.estimatedMinutes).toBe(15);
    const settings = await recordTaskImport(store, 'Pasted list', 2, NOW);
    expect(settings.lastTaskImport).toEqual({ source: 'Pasted list', count: 2, at: NOW.toISOString() });
  });

  it('parses decimal estimates as hours and ignores invalid deadlines', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const inbox = createGoal({ name: 'Inbox', kind: 'inbox', color: 'gray', icon: 'inbox', now: NOW });
    await store.goals.save(inbox);
    const csv = 'Title,Estimate,Deadline\nDeep work,1.5,2026-13-45\nQuick task,90,\n';
    const result = await importTasksFromCsv(store, csv, { now: NOW });
    expect(result.tasks).toHaveLength(2);
    expect(result.tasks[0]?.estimatedMinutes).toBe(90);
    expect(result.tasks[0]?.deadline).toBeNull();
    expect(result.tasks[1]?.estimatedMinutes).toBe(90);
  });

  it('skips tasks that were already imported', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const inbox = createGoal({ name: 'Inbox', kind: 'inbox', color: 'gray', icon: 'inbox', now: NOW });
    await store.goals.save(inbox);
    const csv = 'Title,Deadline\nEmail Sam,\nCall the bank,2026-12-30\n';
    const first = await importTasksFromCsv(store, csv, { now: NOW });
    expect(first.tasks).toHaveLength(2);
    const second = await importTasksFromCsv(store, csv, { now: NOW });
    expect(second.tasks).toHaveLength(0);
    expect(second.skipped).toBe(2);
    const textFirst = await importTasksFromText(store, '- Buy milk\n- Water plants', { now: NOW });
    expect(textFirst.tasks).toHaveLength(2);
    const textSecond = await importTasksFromText(store, '- Buy milk\n- Water plants', { now: NOW });
    expect(textSecond.tasks).toHaveLength(0);
    expect(textSecond.skipped).toBe(2);
  });

  it('rejects zero estimates and loose deadline strings', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const inbox = createGoal({ name: 'Inbox', kind: 'inbox', color: 'gray', icon: 'inbox', now: NOW });
    await store.goals.save(inbox);
    const csv = 'Title,Estimate,Deadline\nZero,0,2026\nZero hours,0h,Feb 31\nSpreadsheet,90.0,2026-12-30\n';
    const result = await importTasksFromCsv(store, csv, { now: NOW });
    expect(result.tasks).toHaveLength(3);
    expect(result.tasks[0]).toMatchObject({ title: 'Zero', estimatedMinutes: null, deadline: null });
    expect(result.tasks[1]).toMatchObject({ title: 'Zero hours', estimatedMinutes: null, deadline: null });
    expect(result.tasks[2]).toMatchObject({ title: 'Spreadsheet', estimatedMinutes: 90, deadline: '2026-12-30' });
  });
});
