import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import {
  COACH_LANGUAGES,
  COACH_MEMORY_QUESTIONS,
  addCoachMemory,
  coachUnderstanding,
  createCoachSync,
  deleteCoachMemory,
  deleteCoachSync,
  ensureCoachSyncs,
  openAiCompatibleProvider,
  saveCoachProviderSettings,
  saveCoachSettings,
  saveCoachSync,
  updateCoachMemory,
  type CoachMemoryEntry,
  type CoachSync,
} from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import {
  useAppSettings,
  useCoachMemory,
  useCoachSyncs,
  useSaveAppSettings,
} from '../../data/queries';
import { cn } from '../../lib/cn';
import { ProgressBar } from '../ui/ProgressBar';

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

interface SyncDraft {
  id: string | null;
  kind: 'daily' | 'weekly';
  name: string;
  time: string;
  weekdays: number[];
  instructions: string;
  enabled: boolean;
  builtIn: boolean;
}

function SyncEditor({
  draft,
  onChange,
  onSave,
  onDelete,
  onClose,
}: {
  draft: SyncDraft;
  onChange: (draft: SyncDraft) => void;
  onSave: () => void;
  onDelete: () => void;
  onClose: () => void;
}) {
  const toggleDay = (day: number) => {
    const next = draft.weekdays.includes(day)
      ? draft.weekdays.filter((item) => item !== day)
      : [...draft.weekdays, day].sort((a, b) => a - b);
    onChange({ ...draft, weekdays: next });
  };
  return (
    <div className="flex flex-col gap-2.5 rounded-lg border border-border bg-surface-1 p-3">
      <div className="grid grid-cols-2 gap-2">
        {!draft.id ? (
          <label className="flex flex-col gap-1 text-caption text-muted-foreground">
            Type
            <select
              aria-label="Sync type"
              value={draft.kind}
              onChange={(event) => onChange({ ...draft, kind: event.target.value as 'daily' | 'weekly' })}
              className="h-8 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
            </select>
          </label>
        ) : null}
        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Name
          <input
            aria-label="Sync name"
            value={draft.name}
            disabled={draft.builtIn}
            onChange={(event) => onChange({ ...draft, name: event.target.value })}
            className="h-8 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus disabled:opacity-60"
          />
        </label>
        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Time
          <input
            type="time"
            aria-label="Sync time"
            value={draft.time}
            onChange={(event) => onChange({ ...draft, time: event.target.value })}
            className="h-8 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
          />
        </label>
      </div>
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Sync days">
        {WEEKDAY_LABELS.map((label, day) => (
          <button
            key={label}
            type="button"
            aria-pressed={draft.weekdays.includes(day)}
            onClick={() => toggleDay(day)}
            className={cn(
              'h-7 rounded-full border px-2.5 text-caption font-medium transition-colors',
              draft.weekdays.includes(day)
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-border bg-card text-foreground hover:bg-hover',
            )}
          >
            {label}
          </button>
        ))}
      </div>
      <label className="flex flex-col gap-1 text-caption text-muted-foreground">
        Instructions
        <textarea
          aria-label="Sync instructions"
          value={draft.instructions}
          rows={2}
          onChange={(event) => onChange({ ...draft, instructions: event.target.value })}
          className="rounded-lg border border-border bg-card px-2 py-1.5 text-body text-foreground outline-none focus-visible:border-focus"
        />
      </label>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex items-center gap-1.5 text-caption text-foreground">
          <input
            type="checkbox"
            aria-label="Sync enabled"
            checked={draft.enabled}
            onChange={(event) => onChange({ ...draft, enabled: event.target.checked })}
            className="size-4 accent-primary"
          />
          Active
        </label>
        <div className="flex items-center gap-1.5">
          {!draft.builtIn && draft.id ? (
            <button
              type="button"
              onClick={onDelete}
              className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-caption font-medium text-destructive-text transition-colors hover:bg-hover"
            >
              <Trash2 className="size-3" aria-hidden="true" />
              Delete
            </button>
          ) : null}
          <button
            type="button"
            onClick={onClose}
            className="h-7 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!draft.name.trim()}
            onClick={onSave}
            className="h-7 rounded-full bg-primary px-3 text-caption font-medium text-primary-foreground disabled:pointer-events-none disabled:opacity-40"
          >
            Save sync
          </button>
        </div>
      </div>
    </div>
  );
}

export function CoachSettingsTab() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const appSettings = useAppSettings().data;
  const saveAppSettingsMutation = useSaveAppSettings();
  const syncs = useCoachSyncs().data ?? [];
  const memory = useCoachMemory().data ?? [];

  const [syncDraft, setSyncDraft] = useState<SyncDraft | null>(null);
  const [memoryPanel, setMemoryPanel] = useState<'manage' | 'questions' | null>(null);
  const [newMemory, setNewMemory] = useState('');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [testing, setTesting] = useState(false);

  const savedBaseUrl = appSettings?.coach.provider.baseUrl;
  const savedModel = appSettings?.coach.provider.model;
  const savedApiKey = appSettings?.coach.provider.apiKey;

  useEffect(() => {
    if (savedBaseUrl === undefined) return;
    setBaseUrl(savedBaseUrl);
    setModel(savedModel ?? '');
    setApiKey(savedApiKey ?? '');
  }, [savedBaseUrl, savedModel, savedApiKey]);

  useEffect(() => {
    if (syncs.length > 0) return;
    let cancelled = false;
    void ensureCoachSyncs(store).then(() => {
      if (!cancelled) void queryClient.invalidateQueries({ queryKey: ['coachSyncs'] });
    });
    return () => {
      cancelled = true;
    };
  }, [syncs.length, store, queryClient]);

  if (!appSettings) return null;
  const understanding = coachUnderstanding(memory);
  const provider = appSettings.coach.provider;

  const refresh = async () => {
    await queryClient.invalidateQueries();
  };

  const setLanguage = async (language: string) => {
    const next = await saveCoachSettings(store, { language });
    saveAppSettingsMutation.mutate(next);
    toast('Coach language saved');
  };

  const openEditor = (sync: CoachSync) => {
    setSyncDraft({
      id: sync.id,
      kind: sync.kind,
      name: sync.name,
      time: sync.time,
      weekdays: sync.weekdays,
      instructions: sync.instructions,
      enabled: sync.enabled,
      builtIn: sync.builtIn,
    });
  };

  const saveSyncDraft = async () => {
    if (!syncDraft || !syncDraft.name.trim()) return;
    if (!/^\d{2}:\d{2}$/.test(syncDraft.time)) {
      toast('Pick a time for this sync.');
      return;
    }
    try {
      if (syncDraft.id) {
        const existing = syncs.find((sync) => sync.id === syncDraft.id);
        if (existing) {
          await saveCoachSync(store, {
            ...existing,
            name: syncDraft.builtIn ? existing.name : syncDraft.name.trim(),
            time: syncDraft.time,
            weekdays: syncDraft.weekdays,
            instructions: syncDraft.instructions,
            enabled: syncDraft.enabled,
          });
          toast(`${existing.name} saved`);
        }
      } else {
        const created = await createCoachSync(store, {
          kind: syncDraft.kind,
          name: syncDraft.name,
          time: syncDraft.time,
          weekdays: syncDraft.weekdays,
          instructions: syncDraft.instructions,
          enabled: syncDraft.enabled,
        });
        toast(`Added ${created.name}`);
      }
      setSyncDraft(null);
      await refresh();
    } catch {
      toast("Couldn't save that sync.");
    }
  };

  const removeSync = async () => {
    if (!syncDraft?.id) return;
    await deleteCoachSync(store, syncDraft.id);
    setSyncDraft(null);
    await refresh();
    toast('Sync deleted');
  };

  const toggleSyncEnabled = async (sync: CoachSync) => {
    await saveCoachSync(store, { ...sync, enabled: !sync.enabled });
    await refresh();
  };

  const addMemory = async () => {
    const text = newMemory.trim();
    if (!text) return;
    await addCoachMemory(store, { text, source: 'manual' });
    setNewMemory('');
    await refresh();
    toast('Added to coach memory');
  };

  const removeMemory = async (entry: CoachMemoryEntry) => {
    await deleteCoachMemory(store, entry.id);
    await refresh();
    toast('Removed from coach memory');
  };

  const saveAnswer = async (questionKey: string) => {
    const text = (answers[questionKey] ?? '').trim();
    if (!text) return;
    await addCoachMemory(store, { text, questionKey, source: 'answer', kind: 'preference' });
    setAnswers((current) => ({ ...current, [questionKey]: '' }));
    await refresh();
    toast('Answer saved');
  };

  const editMemory = async (entry: CoachMemoryEntry, text: string) => {
    await updateCoachMemory(store, entry.id, text);
    await refresh();
  };

  const setProviderMode = async (mode: 'local' | 'openai-compatible') => {
    const next = await saveCoachProviderSettings(store, { mode });
    saveAppSettingsMutation.mutate(next);
    toast(mode === 'local' ? 'Using local rules — works offline' : 'OpenAI-compatible endpoint selected');
  };

  const saveProvider = async () => {
    const next = await saveCoachProviderSettings(store, {
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      apiKey: apiKey.trim(),
    });
    saveAppSettingsMutation.mutate(next);
    toast('Provider settings saved');
  };

  const testConnection = async () => {
    if (testing) return;
    setTesting(true);
    try {
      const answer = await openAiCompatibleProvider.complete({
        system: 'Reply with OK.',
        messages: [{ role: 'user', content: 'ping' }],
        settings: { mode: 'openai-compatible', baseUrl: baseUrl.trim(), model: model.trim(), apiKey: apiKey.trim() },
      });
      toast(`Provider answered: ${answer.slice(0, 40)}`);
    } catch (error) {
      toast(error instanceof Error ? error.message : "Couldn't reach your provider.");
    } finally {
      setTesting(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-heading-lg font-semibold text-foreground">Coach</h2>
        <p className="mt-1 text-body text-muted-foreground">How your coach talks and what it knows about you</p>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Language</h3>
        <div className="rounded-xl border border-border bg-card">
          <div className="flex items-center justify-between gap-4 px-4 py-3">
            <div>
              <p className="text-body text-foreground">Coach language</p>
              <p className="text-caption text-muted-foreground">
                Pick one to lock it. Otherwise the coach answers in the language you write in.
              </p>
            </div>
            <select
              aria-label="Coach language"
              value={appSettings.coach.language}
              onChange={(event) => void setLanguage(event.target.value)}
              className="h-8 rounded-full border border-border bg-card px-3 text-body text-foreground outline-none focus-visible:border-focus"
            >
              {COACH_LANGUAGES.map((language) => (
                <option key={language.id} value={language.id}>
                  {language.label}
                </option>
              ))}
            </select>
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Coach syncs</h3>
        <div className="rounded-xl border border-border bg-card">
          <div className="divide-y divide-border-subtle">
            {syncs.map((sync) => (
              <div key={sync.id} className="flex items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-body text-foreground">{sync.name}</p>
                  <p className="text-caption text-muted-foreground">
                    {sync.enabled ? 'Active' : 'Paused'} · Instructions saved
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-label={`Enable ${sync.name}`}
                    aria-checked={sync.enabled}
                    onClick={() => void toggleSyncEnabled(sync)}
                    className={cn('relative h-5 w-9 rounded-full transition-colors', sync.enabled ? 'bg-primary' : 'bg-muted')}
                  >
                    <span
                      className={cn(
                        'block size-4 rounded-full bg-card shadow-sm transition-transform',
                        sync.enabled ? 'translate-x-[18px]' : 'translate-x-0.5',
                      )}
                    />
                  </button>
                  <button
                    type="button"
                    onClick={() => openEditor(sync)}
                    className="h-8 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
                  >
                    Edit {sync.name}
                  </button>
                </div>
              </div>
            ))}
          </div>
          {syncDraft ? (
            <div className="border-t border-border-subtle p-3">
              <SyncEditor
                draft={syncDraft}
                onChange={setSyncDraft}
                onSave={() => void saveSyncDraft()}
                onDelete={() => void removeSync()}
                onClose={() => setSyncDraft(null)}
              />
            </div>
          ) : (
            <button
              type="button"
              onClick={() =>
                setSyncDraft({
                  id: null,
                  kind: 'daily',
                  name: '',
                  time: '09:00',
                  weekdays: [1, 2, 3, 4, 5],
                  instructions: '',
                  enabled: true,
                  builtIn: false,
                })
              }
              className="flex w-full items-center gap-1.5 border-t border-border-subtle px-4 py-3 text-body font-medium text-foreground transition-colors hover:bg-hover"
            >
              <Plus className="size-4" aria-hidden="true" />
              New sync
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Memory</h3>
        <div className="rounded-xl border border-border bg-card p-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-body text-foreground">
                <span className="text-heading font-semibold tabular-nums">{understanding.percent}%</span> Coach understanding
              </p>
              <p className="text-caption text-muted-foreground">What your coach has learned about you.</p>
            </div>
            <button
              type="button"
              onClick={() => setMemoryPanel(memoryPanel === 'manage' ? null : 'manage')}
              className="h-8 shrink-0 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
            >
              Manage memory
            </button>
          </div>
          <ProgressBar fraction={understanding.percent / 100} className="mt-3" />
          <button
            type="button"
            onClick={() => setMemoryPanel(memoryPanel === 'questions' ? null : 'questions')}
            className="mt-3 text-body font-medium text-foreground underline-offset-2 hover:underline"
          >
            Answer more questions
          </button>

          {memoryPanel === 'manage' ? (
            <div className="mt-3 flex flex-col gap-2 border-t border-border-subtle pt-3">
              {memory.length === 0 ? (
                <p className="text-caption text-muted-foreground">Nothing in memory yet.</p>
              ) : (
                <ul className="flex flex-col gap-2" aria-label="Coach memory entries">
                  {memory.map((entry) => (
                    <li key={entry.id} className="flex items-center gap-2">
                      <input
                        aria-label="Memory entry"
                        defaultValue={entry.text}
                        onBlur={(event) => {
                          if (event.target.value.trim() && event.target.value.trim() !== entry.text) {
                            void editMemory(entry, event.target.value);
                          }
                        }}
                        className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
                      />
                      <button
                        type="button"
                        aria-label={`Delete memory ${entry.text}`}
                        onClick={() => void removeMemory(entry)}
                        className="flex size-7 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
              <div className="flex items-center gap-2">
                <input
                  aria-label="New memory"
                  value={newMemory}
                  onChange={(event) => setNewMemory(event.target.value)}
                  placeholder="Add something your coach should know…"
                  className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
                />
                <button
                  type="button"
                  disabled={!newMemory.trim()}
                  onClick={() => void addMemory()}
                  className="h-8 shrink-0 rounded-full bg-primary px-3 text-caption font-medium text-primary-foreground disabled:pointer-events-none disabled:opacity-40"
                >
                  Add memory
                </button>
              </div>
            </div>
          ) : null}

          {memoryPanel === 'questions' ? (
            <div className="mt-3 flex flex-col gap-3 border-t border-border-subtle pt-3">
              {COACH_MEMORY_QUESTIONS.map((question) => {
                const existing = memory.find((entry) => entry.questionKey === question.key);
                return (
                  <div key={question.key} className="flex flex-col gap-1">
                    <p className="text-body font-medium text-foreground">{question.question}</p>
                    {existing ? (
                      <p className="text-caption text-muted-foreground">Your answer: {existing.text}</p>
                    ) : null}
                    <div className="flex items-center gap-2">
                      <input
                        aria-label={question.question}
                        value={answers[question.key] ?? ''}
                        onChange={(event) => setAnswers((current) => ({ ...current, [question.key]: event.target.value }))}
                        placeholder={question.placeholder}
                        className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
                      />
                      <button
                        type="button"
                        disabled={!(answers[question.key] ?? '').trim()}
                        onClick={() => void saveAnswer(question.key)}
                        className="h-8 shrink-0 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-40"
                      >
                        Save answer
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : null}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">AI provider</h3>
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-caption text-muted-foreground">
            Local rules work offline with no key. Add your own OpenAI-compatible endpoint to use an LLM instead.
          </p>
          <div role="group" aria-label="Coach provider" className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={provider.mode === 'local'}
              onClick={() => void setProviderMode('local')}
              className={cn(
                'rounded-lg border px-3 py-2 text-left transition-colors',
                provider.mode === 'local' ? 'border-primary bg-selected' : 'border-border bg-card hover:bg-hover',
              )}
            >
              <p className="text-body font-medium text-foreground">Local rules</p>
              <p className="text-caption text-muted-foreground">Default · works offline</p>
            </button>
            <button
              type="button"
              aria-pressed={provider.mode === 'openai-compatible'}
              onClick={() => void setProviderMode('openai-compatible')}
              className={cn(
                'rounded-lg border px-3 py-2 text-left transition-colors',
                provider.mode === 'openai-compatible' ? 'border-primary bg-selected' : 'border-border bg-card hover:bg-hover',
              )}
            >
              <p className="flex items-center gap-1.5 text-body font-medium text-foreground">
                OpenAI-compatible
                <span className="rounded-full bg-warning/15 px-1.5 py-0.5 text-caption font-medium text-warning-text">Uses network</span>
              </p>
              <p className="text-caption text-muted-foreground">Your endpoint and key</p>
            </button>
          </div>
          {provider.mode === 'openai-compatible' ? (
            <div className="mt-3 flex flex-col gap-2 border-t border-border-subtle pt-3">
              <label className="flex flex-col gap-1 text-caption text-muted-foreground">
                Base URL
                <input
                  aria-label="Provider base URL"
                  value={baseUrl}
                  onChange={(event) => setBaseUrl(event.target.value)}
                  placeholder="https://your-provider.example/v1"
                  className="h-9 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
                />
              </label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-caption text-muted-foreground">
                  Model
                  <input
                    aria-label="Provider model"
                    value={model}
                    onChange={(event) => setModel(event.target.value)}
                    placeholder="Model name"
                    className="h-9 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
                  />
                </label>
                <label className="flex flex-col gap-1 text-caption text-muted-foreground">
                  API key
                  <input
                    type="password"
                    aria-label="Provider API key"
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                    placeholder="Stored only on this device"
                    className="h-9 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
                  />
                </label>
              </div>
              <p className="text-caption text-muted-foreground">
                Your key stays on this device and is only sent to the endpoint you configure. If the provider can&apos;t be reached,
                the local coach answers instead.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void saveProvider()}
                  className="h-8 rounded-full bg-primary px-3.5 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
                >
                  Save provider
                </button>
                <button
                  type="button"
                  disabled={testing || !baseUrl.trim() || !model.trim()}
                  onClick={() => void testConnection()}
                  className="h-8 rounded-full border border-border bg-card px-3.5 text-caption font-medium text-foreground transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-40"
                >
                  {testing ? 'Testing…' : 'Test connection'}
                </button>
              </div>
            </div>
          ) : (
            <p className="mt-3 text-caption text-muted-foreground">
              The local coach answers from your calendar, tasks and season with no network and no key.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
