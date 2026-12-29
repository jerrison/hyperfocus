import { describe, expect, it } from 'vitest';
import { createBlockingPreset } from './blocking';
import { createBudgetLimit } from './budget';
import { generateCompassAssessment } from './compass';
import { dataExportSummary, exportAllData, importAllData, parseDataExport, serializeDataExport } from './dataTransfer';
import { createJournalEntry } from './journal';
import { saveCoachKickoff } from './kickoff';
import { createCoachTarget, ingestReport } from './reports';
import { seedSampleData } from './seed';
import {
  completeOnboarding,
  getAppSettings,
  saveCoachProviderSettings,
  saveJournalTranscriptionSettings,
} from './settings';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const NOW = new Date('2026-12-26T15:00:00.000Z');

describe('data export and import', () => {
  it('exports every collection and restores it into a fresh store', async () => {
    const source = createLocalStore(new MemoryStorageAdapter());
    await seedSampleData(source, '2026-12-26', NOW);
    await source.journalEntries.save(createJournalEntry({ body: 'Exported note', date: '2026-12-20', now: NOW }));
    await completeOnboarding(source, 'sample', NOW);
    const data = await exportAllData(source, NOW);
    expect(data.format).toBe('superfocus-clone-export');
    expect(data.collections.tasks).toHaveLength(9);
    expect(data.collections.journalEntries).toHaveLength(2);
    expect(data.collections.appSettings).toHaveLength(1);
    const json = serializeDataExport(data);
    expect(dataExportSummary(data).some((row) => row.label === 'Tasks' && row.count === 9)).toBe(true);

    const target = createLocalStore(new MemoryStorageAdapter());
    const result = await importAllData(target, json);
    expect(result.counts.tasks).toBe(9);
    expect(result.counts.journalEntries).toBe(2);
    expect(result.total).toBeGreaterThan(20);
    expect(await target.tasks.list()).toHaveLength(9);
    expect((await target.journalEntries.list()).some((entry) => entry.body === 'Exported note')).toBe(true);
    expect((await target.appSettings.get('app'))?.onboarding.sampleDataChoice).toBe('sample');
  });

  it('summarises coach depth collections in the export summary', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    await ingestReport(store, {
      kind: 'writing',
      text: 'Can you review the launch plan by Friday?',
      now: NOW,
    });
    await createCoachTarget(store, { label: 'Lead with the ask', source: 'writing_report', now: NOW });
    await generateCompassAssessment(store, NOW);
    await saveCoachKickoff(store, { status: 'later' });
    const summary = dataExportSummary(await exportAllData(store, NOW));
    expect(summary).toEqual(
      expect.arrayContaining([
        { label: 'Coach reports', count: 1 },
        { label: 'Coaching loops', count: 1 },
        { label: 'Compass assessments', count: 1 },
        { label: 'Coach kickoff', count: 1 },
      ]),
    );
  });

  it('summarises blocking, budget and Top Thing collections', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    await createBlockingPreset(store, { name: 'Deep work' }, NOW);
    await createBudgetLimit(store, { limitMinutes: 30 }, NOW);
    const summary = dataExportSummary(await exportAllData(store, NOW));
    expect(summary).toContainEqual({ label: 'Blocking presets', count: 1 });
    expect(summary).toContainEqual({ label: 'Attention budget settings', count: 1 });
  });

  it('summarises tracking collections in the export summary', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const start = NOW.getTime() - 60_000;
    await store.trackingChunks.save({
      id: 'chunk-1',
      startedAtMs: start,
      endedAtMs: NOW.getTime(),
      frameTimestampsMs: [],
      heartbeats: [],
      videoFile: null,
      videoBytes: 0,
      timezone: 'local',
      platform: 'darwin',
      createdAt: NOW.toISOString(),
    });
    await store.trackingIdleSpans.save({
      id: 'idle-1',
      startedAtMs: start,
      endedAtMs: NOW.getTime(),
      timezone: 'local',
      createdAt: NOW.toISOString(),
    });
    await store.trackingCards.save({
      id: 'card-1',
      startedAtMs: start,
      endedAtMs: NOW.getTime(),
      label: 'Deep work',
      kind: 'idle-fill',
      taskId: null,
      blockId: null,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    });
    const summary = dataExportSummary(await exportAllData(store, NOW));
    expect(summary).toEqual(
      expect.arrayContaining([
        { label: 'Tracking chunks', count: 1 },
        { label: 'Tracking idle spans', count: 1 },
        { label: 'Tracking cards', count: 1 },
      ]),
    );
  });

  it('scrubs blocked titles in imported tracking chunks using the imported blocklist', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const start = NOW.getTime() - 60_000;
    const json = JSON.stringify({
      version: 1,
      collections: {
        desktopSettings: [
          {
            id: 'desktop',
            tracking: {
              privacyBlocklist: {
                blockedIdentifiers: ['com.tinyspeck.slackmacgap'],
                urlPatterns: ['project secret'],
                useDefaults: false,
              },
            },
          },
        ],
        trackingChunks: [
          {
            id: 'chunk-1',
            startedAtMs: start,
            endedAtMs: NOW.getTime(),
            frameTimestampsMs: [],
            heartbeats: [
              {
                ts: new Date(start).toISOString(),
                afk: false,
                front: 'com.tinyspeck.slackmacgap',
                frontName: 'Slack',
                title: '#general — Slack',
                blocked: false,
                allowed: true,
                idleSeconds: 0,
              },
              {
                ts: new Date(start + 1_000).toISOString(),
                afk: false,
                front: 'com.google.Chrome',
                frontName: 'Chrome',
                title: 'Project Secret plan',
                blocked: false,
                allowed: true,
                idleSeconds: 0,
              },
              {
                ts: new Date(start + 2_000).toISOString(),
                afk: false,
                front: 'com.microsoft.VSCode',
                frontName: 'Code',
                title: 'tracking.ts — hyperfocus',
                blocked: false,
                allowed: true,
                idleSeconds: 0,
              },
            ],
            videoFile: 'videos/123.mp4',
            videoBytes: 12,
            timezone: 'local',
            platform: 'darwin',
            createdAt: NOW.toISOString(),
          },
        ],
      },
    });
    await importAllData(store, json);
    const [chunk] = await store.trackingChunks.list();
    expect(chunk?.videoFile).toBe('videos/123.mp4');
    expect(chunk?.heartbeats).toMatchObject([
      { front: 'com.tinyspeck.slackmacgap', blocked: true, allowed: false, title: 'hidden by your privacy settings' },
      { front: 'com.google.Chrome', blocked: true, allowed: false, title: 'hidden by your privacy settings' },
      { front: 'com.microsoft.VSCode', blocked: false, allowed: true, title: 'tracking.ts — hyperfocus' },
    ]);
  });

  it('rejects tracking chunks whose video file points outside the tracking videos folder', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const json = JSON.stringify({
      version: 1,
      collections: {
        trackingChunks: [
          {
            id: 'chunk-1',
            startedAtMs: NOW.getTime() - 60_000,
            endedAtMs: NOW.getTime(),
            frameTimestampsMs: [],
            heartbeats: [],
            videoFile: '../../outside.mp4',
            videoBytes: 12,
            timezone: 'local',
            platform: 'darwin',
            createdAt: NOW.toISOString(),
          },
        ],
      },
    });
    await expect(importAllData(store, json)).rejects.toThrow('invalid item');
    expect(await store.trackingChunks.list()).toEqual([]);
  });

  it('accepts a persisted store.json shape and rejects invalid files', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const persisted = JSON.stringify({
      version: 1,
      collections: {
        goals: {
          a: {
            id: '11111111-1111-4111-8111-111111111111',
            name: 'Inbox',
            kind: 'inbox',
            color: 'gray',
            icon: 'inbox',
            archived: false,
            completedAt: null,
            order: 0,
            createdAt: NOW.toISOString(),
          },
        },
      },
    });
    const parsed = parseDataExport(persisted);
    expect(parsed.collections.goals).toHaveLength(1);
    const result = await importAllData(store, persisted);
    expect(result.counts.goals).toBe(1);
    expect(await store.goals.list()).toHaveLength(1);

    await expect(importAllData(store, 'not json')).rejects.toThrow('not valid JSON');
    await expect(importAllData(store, '{"collections":{"tasks":[{"id":"bad"}]}}')).rejects.toThrow('invalid item');
    expect(await store.goals.list()).toHaveLength(1);
    await expect(importAllData(store, '{"collections":{}}')).resolves.toMatchObject({ total: 0 });
    expect(await store.goals.list()).toEqual([]);
  });

  it('redacts the coach provider API key on export and preserves the local key on import', async () => {
    const source = createLocalStore(new MemoryStorageAdapter());
    await saveCoachProviderSettings(source, {
      mode: 'openai-compatible',
      baseUrl: 'https://provider.example/v1',
      model: 'demo-model',
      apiKey: 'local-demo-token',
    });
    const data = await exportAllData(source, NOW);
    const json = serializeDataExport(data);
    expect(json).not.toContain('local-demo-token');
    const exportedSettings = data.collections.appSettings[0] as { coach: { provider: { apiKey: string } } };
    expect(exportedSettings.coach.provider.apiKey).toBe('');

    const target = createLocalStore(new MemoryStorageAdapter());
    await saveCoachProviderSettings(target, {
      mode: 'openai-compatible',
      baseUrl: 'https://provider.example/v1',
      model: 'demo-model',
      apiKey: 'existing-token',
    });
    await importAllData(target, json);
    expect((await getAppSettings(target)).coach.provider.apiKey).toBe('existing-token');

    const fresh = createLocalStore(new MemoryStorageAdapter());
    await importAllData(fresh, json);
    expect((await getAppSettings(fresh)).coach.provider.apiKey).toBe('');

    const other = createLocalStore(new MemoryStorageAdapter());
    await saveCoachProviderSettings(other, {
      mode: 'openai-compatible',
      baseUrl: 'https://other-provider.example/v1',
      model: 'other-model',
      apiKey: 'other-token',
    });
    await importAllData(other, json);
    expect((await getAppSettings(other)).coach.provider.apiKey).toBe('');
  });

  it('redacts the journal transcription API key on export and preserves it on import', async () => {
    const source = createLocalStore(new MemoryStorageAdapter());
    await saveJournalTranscriptionSettings(source, {
      mode: 'openai-compatible',
      baseUrl: 'https://speech.example/v1',
      model: 'whisper-1',
      apiKey: 'speech-secret-token',
    });
    const data = await exportAllData(source, NOW);
    const json = serializeDataExport(data);
    expect(json).not.toContain('speech-secret-token');
    const exportedSettings = data.collections.appSettings[0] as { journal: { transcription: { apiKey: string } } };
    expect(exportedSettings.journal.transcription.apiKey).toBe('');

    const target = createLocalStore(new MemoryStorageAdapter());
    await saveJournalTranscriptionSettings(target, {
      mode: 'openai-compatible',
      baseUrl: 'https://speech.example/v1',
      model: 'whisper-1',
      apiKey: 'existing-speech-token',
    });
    await importAllData(target, json);
    expect((await getAppSettings(target)).journal.transcription.apiKey).toBe('existing-speech-token');

    const fresh = createLocalStore(new MemoryStorageAdapter());
    await importAllData(fresh, json);
    expect((await getAppSettings(fresh)).journal.transcription.apiKey).toBe('');

    const legacyExport = JSON.parse(json) as { collections: { appSettings: Record<string, unknown>[] } };
    const legacySettings = legacyExport.collections.appSettings[0] as Record<string, unknown>;
    delete legacySettings.journal;
    await importAllData(target, JSON.stringify(legacyExport));
    expect((await getAppSettings(target)).journal.transcription.apiKey).toBe('existing-speech-token');
  });
});
