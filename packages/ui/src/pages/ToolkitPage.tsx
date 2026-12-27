import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  Calendar,
  ChevronRight,
  Clock,
  Code,
  MessageSquare,
  Play,
  Plug,
  Plus,
  RefreshCw,
  Trash2,
  Users,
  Wrench,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  EXTENSION_CARDS,
  INTEGRATION_CARDS,
  LOOP_TEMPLATES,
  clearSystemCalendar,
  defaultFocusSettings,
  defaultToolkitSettings,
  createCustomLoop,
  createLoopFromTemplate,
  deleteLoop as deleteLoopFromStore,
  importSystemCalendar,
  loopScheduleLabel,
  runLoopInStore,
  saveLoop,
  systemCalendarBlocks,
  type Block,
  type ExtensionId,
  type IntegrationId,
  type Loop,
  type LoopRun,
  type LoopSchedule,
} from '@superfocus/core';
import { useLocalStore } from '../data/LocalStoreContext';
import {
  queryKeys,
  useBlocks,
  useFocusSettings,
  useLoopRuns,
  useLoops,
  useSaveFocusSettings,
  useSaveToolkitSettings,
  useToolkitSettings,
} from '../data/queries';
import { useAppEnvironment } from '../environment';
import { cn } from '../lib/cn';
import { readFileText } from '../lib/exportFile';
import { formatSignedDate } from '../lib/format';
import { useUiStore, type SettingsTab } from '../state/uiStore';
import { Modal } from '../components/ui/Modal';

const EXTENSION_SETTINGS_TAB: Partial<Record<ExtensionId, SettingsTab>> = {
  distractionBlocking: 'blocking',
  attentionBudget: 'budget',
  topThing: 'top-thing',
};

const INTEGRATION_ICONS: Record<IntegrationId, typeof Calendar> = {
  calendar: Calendar,
  slack: MessageSquare,
  meetings: Users,
  mcp: Plug,
  api: Code,
  connectors: Wrench,
};

const WEEKDAY_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;

const EMPTY_BLOCKS: Block[] = [];
const EMPTY_LOOPS: Loop[] = [];
const EMPTY_LOOP_RUNS: LoopRun[] = [];

interface LoopDraft {
  id: string | null;
  name: string;
  description: string;
  schedule: LoopSchedule;
  time: string;
  weekdays: number[];
  instructions: string;
  enabled: boolean;
}

const EMPTY_LOOP_DRAFT: LoopDraft = {
  id: null,
  name: '',
  description: '',
  schedule: 'daily',
  time: '09:00',
  weekdays: [1, 2, 3, 4, 5],
  instructions: '',
  enabled: true,
};

function LoopEditor({
  draft,
  onChange,
  onSave,
  onClose,
}: {
  draft: LoopDraft;
  onChange: (draft: LoopDraft) => void;
  onSave: () => void;
  onClose: () => void;
}) {
  const toggleWeekday = (day: number) => {
    const next = draft.weekdays.includes(day)
      ? draft.weekdays.filter((item) => item !== day)
      : [...draft.weekdays, day].sort((a, b) => a - b);
    onChange({ ...draft, weekdays: next });
  };
  return (
    <Modal open onClose={onClose} label={draft.id ? 'Edit loop' : 'New loop'} className="max-w-lg">
      <div className="flex flex-col gap-3">
        <h2 className="text-heading font-semibold text-foreground">{draft.id ? 'Edit loop' : 'New loop'}</h2>
        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Name
          <input
            autoFocus
            aria-label="Loop name"
            value={draft.name}
            onChange={(event) => onChange({ ...draft, name: event.target.value })}
            placeholder="e.g. Evening wrap"
            className="h-9 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none focus-visible:border-focus"
          />
        </label>
        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Description
          <input
            aria-label="Loop description"
            value={draft.description}
            onChange={(event) => onChange({ ...draft, description: event.target.value })}
            placeholder="What this loop does for you"
            className="h-9 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none focus-visible:border-focus"
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-caption text-muted-foreground">
            Schedule
            <select
              aria-label="Loop schedule"
              value={draft.schedule}
              onChange={(event) => {
                const schedule = event.target.value as LoopSchedule;
                onChange({ ...draft, schedule, weekdays: schedule === 'once' ? [] : draft.weekdays.length > 0 ? draft.weekdays : [1, 2, 3, 4, 5] });
              }}
              className="h-9 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none focus-visible:border-focus"
            >
              <option value="daily">Daily</option>
              <option value="weekly">Weekly</option>
              <option value="once">Once</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-caption text-muted-foreground">
            Time
            <input
              type="time"
              aria-label="Loop time"
              value={draft.time}
              onChange={(event) => onChange({ ...draft, time: event.target.value })}
              className="h-9 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none focus-visible:border-focus"
            />
          </label>
        </div>
        {draft.schedule !== 'once' ? (
          <div className="flex flex-col gap-1.5">
            <span className="text-caption text-muted-foreground">Days</span>
            <div role="group" aria-label="Loop days" className="flex flex-wrap gap-1.5">
              {WEEKDAY_LABELS.map((label, day) => (
                <button
                  key={label}
                  type="button"
                  aria-pressed={draft.weekdays.includes(day)}
                  onClick={() => toggleWeekday(day)}
                  className={cn(
                    'h-8 rounded-full border px-3 text-caption font-medium transition-colors',
                    draft.weekdays.includes(day)
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border bg-card text-foreground hover:bg-hover',
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Instructions
          <textarea
            aria-label="Loop instructions"
            value={draft.instructions}
            rows={3}
            onChange={(event) => onChange({ ...draft, instructions: event.target.value })}
            placeholder="What should your coach do when this loop runs?"
            className="rounded-lg border border-border bg-card px-2.5 py-2 text-body text-foreground outline-none focus-visible:border-focus"
          />
        </label>
        <label className="flex items-center gap-2 text-body text-foreground">
          <input
            type="checkbox"
            aria-label="Loop enabled"
            checked={draft.enabled}
            onChange={(event) => onChange({ ...draft, enabled: event.target.checked })}
            className="size-4 accent-primary"
          />
          Enabled
        </label>
        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-full border border-border bg-card px-3.5 text-body font-medium text-foreground transition-colors hover:bg-hover"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!draft.name.trim()}
            onClick={onSave}
            className="h-8 rounded-full bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-40"
          >
            {draft.id ? 'Save loop' : 'Create loop'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function ToolkitPage() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const { bridge } = useAppEnvironment();
  const toolkit = useToolkitSettings().data ?? defaultToolkitSettings;
  const saveToolkit = useSaveToolkitSettings();
  const focusSettings = useFocusSettings().data ?? defaultFocusSettings;
  const saveFocusSettings = useSaveFocusSettings();
  const loops = useLoops().data ?? EMPTY_LOOPS;
  const loopRuns = useLoopRuns().data ?? EMPTY_LOOP_RUNS;
  const blocks = useBlocks().data ?? EMPTY_BLOCKS;

  const toolkitSection = useUiStore((state) => state.toolkitSection);
  const clearToolkitSection = useUiStore((state) => state.clearToolkitSection);
  const setSelectedCoachThreadId = useUiStore((state) => state.setSelectedCoachThreadId);
  const openSettings = useUiStore((state) => state.openSettings);

  const [detailId, setDetailId] = useState<IntegrationId | null>(null);
  const [showExtensionDetails, setShowExtensionDetails] = useState(false);
  const [showAllTemplates, setShowAllTemplates] = useState(false);
  const [loopDraft, setLoopDraft] = useState<LoopDraft | null>(null);
  const [runningLoopId, setRunningLoopId] = useState<string | null>(null);
  const [pendingDeleteLoopId, setPendingDeleteLoopId] = useState<string | null>(null);
  const [importingCalendar, setImportingCalendar] = useState(false);
  const integrationsRef = useRef<HTMLElement>(null);
  const extensionsRef = useRef<HTMLElement>(null);
  const loopsRef = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!toolkitSection) return;
    const target =
      toolkitSection === 'integrations' ? integrationsRef.current : toolkitSection === 'extensions' ? extensionsRef.current : loopsRef.current;
    target?.scrollIntoView({ block: 'start' });
    clearToolkitSection();
  }, [toolkitSection, clearToolkitSection]);

  const refresh = async () => {
    await queryClient.invalidateQueries();
  };

  const extensionEnabled = (id: ExtensionId): boolean => {
    if (id === 'pomodoro') return focusSettings.pomodoro.enabled;
    return toolkit.extensions[id];
  };

  const toggleExtension = async (id: ExtensionId, enabled: boolean) => {
    if (id === 'pomodoro') {
      const current = queryClient.getQueryData<typeof focusSettings>(queryKeys.focusSettings) ?? focusSettings;
      await saveFocusSettings.mutateAsync({
        ...current,
        pomodoro: { ...current.pomodoro, enabled },
      });
      toast(enabled ? 'Pomodoro turned on' : 'Pomodoro turned off');
      return;
    }
    const current = queryClient.getQueryData<typeof toolkit>(queryKeys.toolkitSettings) ?? toolkit;
    await saveToolkit.mutateAsync({ ...current, extensions: { ...current.extensions, [id]: enabled } });
    toast(`${EXTENSION_CARDS.find((card) => card.id === id)?.name ?? 'Extension'} ${enabled ? 'turned on' : 'turned off'}`);
  };

  const importIcs = async (file: File | null) => {
    if (!file) return;
    setImportingCalendar(true);
    try {
      const contents = await readFileText(file);
      const result = await importSystemCalendar(store, file.name, contents, new Date());
      await refresh();
      toast(
        result.events === 0
          ? 'No events found in that file'
          : `Read ${result.events} ${result.events === 1 ? 'event' : 'events'} from your system calendar`,
      );
    } catch {
      toast("Couldn't read that calendar file.");
    } finally {
      setImportingCalendar(false);
    }
  };

  const clearImported = async () => {
    const removed = await clearSystemCalendar(store);
    await refresh();
    toast(`Removed ${removed} imported ${removed === 1 ? 'event' : 'events'}`);
  };

  const addTemplate = async (templateId: string) => {
    const loop = createLoopFromTemplate(templateId, new Date());
    await saveLoop(store, loop);
    await refresh();
    toast(`Added loop “${loop.name}”`);
  };

  const saveLoopDraft = async () => {
    if (!loopDraft || !loopDraft.name.trim()) return;
    if (!/^\d{2}:\d{2}$/.test(loopDraft.time)) {
      toast('Pick a time for this loop.');
      return;
    }
    try {
      if (loopDraft.id) {
        const existing = loops.find((loop) => loop.id === loopDraft.id);
        if (existing) {
          await saveLoop(store, {
            ...existing,
            name: loopDraft.name.trim(),
            description: loopDraft.description.trim(),
            schedule: loopDraft.schedule,
            time: loopDraft.time,
            weekdays: loopDraft.weekdays,
            instructions: loopDraft.instructions.trim(),
            enabled: loopDraft.enabled,
          });
          toast(`Updated loop “${loopDraft.name.trim()}”`);
        }
      } else {
        const loop = createCustomLoop(
          {
            name: loopDraft.name,
            description: loopDraft.description,
            schedule: loopDraft.schedule,
            time: loopDraft.time,
            weekdays: loopDraft.weekdays,
            instructions: loopDraft.instructions,
            enabled: loopDraft.enabled,
          },
          new Date(),
        );
        await saveLoop(store, loop);
        toast(`Created loop “${loop.name}”`);
      }
      setLoopDraft(null);
      await refresh();
    } catch {
      toast("Couldn't save that loop.");
    }
  };

  const toggleLoop = async (loop: Loop, enabled: boolean) => {
    await saveLoop(store, { ...loop, enabled });
    await refresh();
  };

  const deleteLoop = async (loop: Loop) => {
    await deleteLoopFromStore(store, loop.id);
    setPendingDeleteLoopId(null);
    await refresh();
    toast(`Deleted loop “${loop.name}”`);
  };

  const runNow = async (loop: Loop) => {
    if (runningLoopId) return;
    setRunningLoopId(loop.id);
    try {
      const result = await runLoopInStore(store, loop.id, { now: new Date() });
      await refresh();
      const firstLine = result.run.summary.split('\n')[0] ?? result.run.summary;
      toast(result.run.status === 'skipped_empty' ? firstLine : `${loop.name}: ${firstLine}`);
    } catch {
      toast("Couldn't run that loop.");
    } finally {
      setRunningLoopId(null);
    }
  };

  const openLoopThread = (threadId: string) => {
    setSelectedCoachThreadId(threadId as never);
    void navigate({ to: '/coach' });
  };

  const detail = detailId ? INTEGRATION_CARDS.find((card) => card.id === detailId) ?? null : null;
  const systemBlocks = useMemo(() => systemCalendarBlocks(blocks), [blocks]);
  const visibleTemplates = showAllTemplates ? LOOP_TEMPLATES : LOOP_TEMPLATES.slice(0, 3);
  const localBlockCount = blocks.filter((block) => block.source === 'local').length;

  return (
    <section aria-label="Toolkit" data-tour="toolkit-page" className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-6">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
          <header className="space-y-1">
            <span className="inline-flex size-10 items-center justify-center rounded-xl bg-muted text-foreground">
              <Wrench className="size-5" aria-hidden="true" />
            </span>
            <h1 className="text-display font-semibold tracking-tight">Toolkit</h1>
            <p className="text-sm text-muted-foreground">
              Set Superfocus up around how you work and let your coach fill in the gaps.
            </p>
          </header>

          <section ref={integrationsRef} aria-label="Integrations" data-tour="toolkit-integrations" className="flex flex-col gap-3">
            <h2 className="text-heading font-semibold text-foreground">Integrations</h2>
            <ul className="overflow-hidden rounded-xl border border-border bg-card">
              {INTEGRATION_CARDS.map((card, index) => {
                const IconComponent = INTEGRATION_ICONS[card.id];
                return (
                  <li key={card.id} className={cn(index > 0 && 'border-t border-border-subtle')}>
                    <button
                      type="button"
                      onClick={() => setDetailId(card.id)}
                      className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-hover"
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                        <IconComponent className="size-4" aria-hidden="true" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-body font-medium text-foreground">
                          {card.name}
                          {card.badge ? (
                            <span className="rounded-full bg-selected px-1.5 py-0.5 text-caption font-medium text-foreground">
                              {card.badge}
                            </span>
                          ) : null}
                        </span>
                        <span className="block truncate text-caption text-muted-foreground">{card.description}</span>
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>

          <section ref={extensionsRef} aria-label="Extensions" data-tour="toolkit-extensions" className="flex flex-col gap-3">
            <div className="flex items-end justify-between gap-2">
              <div>
                <h2 className="text-heading font-semibold text-foreground">Extensions</h2>
                <p className="text-caption text-muted-foreground">Optional features that keep you focused and accountable.</p>
              </div>
              <button
                type="button"
                onClick={() => setShowExtensionDetails((value) => !value)}
                className="h-8 shrink-0 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
              >
                {showExtensionDetails ? 'See less' : 'See more'}
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {EXTENSION_CARDS.map((card) => {
                const enabled = extensionEnabled(card.id);
                return (
                  <div
                    key={card.id}
                    data-extension={card.id}
                    className={cn(
                      'flex flex-col gap-2 rounded-xl border bg-card p-4 transition-colors',
                      enabled ? 'border-primary/50' : 'border-border',
                    )}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 text-body font-medium text-foreground">
                          {card.name}
                          {card.localOnly ? (
                            <span className="rounded-full bg-muted px-1.5 py-0.5 text-caption text-muted-foreground">Local</span>
                          ) : null}
                        </p>
                        <p className="mt-0.5 text-caption text-muted-foreground">{card.description}</p>
                      </div>
                      <button
                        type="button"
                        role="switch"
                        aria-label={`Enable ${card.name}`}
                        aria-checked={enabled}
                        onClick={() => void toggleExtension(card.id, !enabled)}
                        className={cn(
                          'relative h-5 w-9 shrink-0 rounded-full transition-colors',
                          enabled ? 'bg-primary' : 'bg-muted',
                        )}
                      >
                        <span
                          className={cn(
                            'block size-4 rounded-full bg-card shadow-sm transition-transform',
                            enabled ? 'translate-x-[18px]' : 'translate-x-0.5',
                          )}
                        />
                      </button>
                    </div>
                    {showExtensionDetails ? <p className="text-caption text-muted-foreground">{card.detail}</p> : null}
                    {EXTENSION_SETTINGS_TAB[card.id] ? (
                      <button
                        type="button"
                        aria-label={`Open ${card.name} settings`}
                        onClick={() => openSettings(EXTENSION_SETTINGS_TAB[card.id])}
                        className="mt-auto inline-flex h-7 w-fit items-center gap-1 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-hover"
                      >
                        Open settings
                        <ChevronRight className="size-3" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>

          <section ref={loopsRef} aria-label="Loops" data-tour="toolkit-loops" className="flex flex-col gap-3">
            <div className="flex items-end justify-between gap-2">
              <div>
                <h2 className="text-heading font-semibold text-foreground">Loops</h2>
                <p className="text-caption text-muted-foreground">
                  Things your coach does for you or with you, once or on a schedule.
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowAllTemplates((value) => !value)}
                  className="h-8 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
                >
                  {showAllTemplates ? 'See less' : 'See more'}
                </button>
                <button
                  type="button"
                  onClick={() => setLoopDraft({ ...EMPTY_LOOP_DRAFT })}
                  className="inline-flex h-8 items-center gap-1.5 rounded-full bg-primary px-3 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
                >
                  <Plus className="size-3.5" aria-hidden="true" />
                  New loop
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              {visibleTemplates.map((template) => {
                const added = loops.some((loop) => loop.templateId === template.id);
                return (
                  <div key={template.id} className="flex flex-col gap-2 rounded-xl border border-border bg-card p-4">
                    <p className="text-body font-medium text-foreground">{template.name}</p>
                    <p className="line-clamp-3 flex-1 text-caption text-muted-foreground">{template.description}</p>
                    <p className="text-caption text-muted-foreground">
                      {loopScheduleLabel({ schedule: template.schedule, time: template.time, weekdays: template.weekdays })}
                    </p>
                    <button
                      type="button"
                      disabled={added}
                      onClick={() => void addTemplate(template.id)}
                      className="h-7 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-50"
                    >
                      {added ? 'Added' : 'Add loop'}
                    </button>
                  </div>
                );
              })}
            </div>

            <div className="flex flex-col gap-2">
              <h3 className="text-caption font-medium text-muted-foreground">Yours</h3>
              {loops.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-body text-muted-foreground">
                  No loops yet. Add a template or create your own.
                </p>
              ) : (
                <ul className="flex flex-col gap-2" aria-label="Your loops">
                  {loops.map((loop) => {
                    const runs = loopRuns.filter((run) => run.loopId === loop.id);
                    const lastRun = runs[0] ?? null;
                    return (
                      <li key={loop.id} className="rounded-xl border border-border bg-card p-4">
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0">
                            <p className="text-body font-medium text-foreground">{loop.name}</p>
                            <p className="text-caption text-muted-foreground">{loopScheduleLabel(loop)}</p>
                            {loop.description ? (
                              <p className="mt-0.5 text-caption text-muted-foreground">{loop.description}</p>
                            ) : null}
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              role="switch"
                              aria-label={`Enable ${loop.name}`}
                              aria-checked={loop.enabled}
                              onClick={() => void toggleLoop(loop, !loop.enabled)}
                              className={cn(
                                'relative h-5 w-9 shrink-0 rounded-full transition-colors',
                                loop.enabled ? 'bg-primary' : 'bg-muted',
                              )}
                            >
                              <span
                                className={cn(
                                  'block size-4 rounded-full bg-card shadow-sm transition-transform',
                                  loop.enabled ? 'translate-x-[18px]' : 'translate-x-0.5',
                                )}
                              />
                            </button>
                            <button
                              type="button"
                              disabled={runningLoopId === loop.id}
                              onClick={() => void runNow(loop)}
                              className="inline-flex h-7 items-center gap-1 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-hover disabled:pointer-events-none disabled:opacity-50"
                            >
                              <Play className="size-3" aria-hidden="true" />
                              {runningLoopId === loop.id ? 'Running…' : 'Run now'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setLoopDraft({
                                  id: loop.id,
                                  name: loop.name,
                                  description: loop.description,
                                  schedule: loop.schedule,
                                  time: loop.time,
                                  weekdays: loop.weekdays,
                                  instructions: loop.instructions,
                                  enabled: loop.enabled,
                                })
                              }
                              className="h-7 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground transition-colors hover:bg-hover"
                            >
                              Edit
                            </button>
                            {pendingDeleteLoopId === loop.id ? (
                              <span className="flex items-center gap-1">
                                <button
                                  type="button"
                                  onClick={() => void deleteLoop(loop)}
                                  className="h-7 rounded-full bg-destructive px-2.5 text-caption font-medium text-destructive-foreground"
                                >
                                  Delete
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPendingDeleteLoopId(null)}
                                  className="h-7 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground"
                                >
                                  Cancel
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                aria-label={`Delete loop ${loop.name}`}
                                onClick={() => setPendingDeleteLoopId(loop.id)}
                                className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
                              >
                                <Trash2 className="size-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </div>
                        {lastRun ? (
                          <div className="mt-2 rounded-lg border border-border-subtle bg-surface-1 p-2.5">
                            <p className="flex items-center gap-1.5 text-caption text-muted-foreground">
                              <Clock className="size-3" aria-hidden="true" />
                              Last run {formatSignedDate(lastRun.startedAt)} · {lastRun.status === 'ok' ? 'Done' : lastRun.status === 'skipped_empty' ? 'Nothing to report' : lastRun.status}
                            </p>
                            <p className="mt-1 whitespace-pre-wrap text-caption text-foreground">{lastRun.summary}</p>
                            {lastRun.threadId ? (
                              <button
                                type="button"
                                onClick={() => openLoopThread(lastRun.threadId as string)}
                                className="mt-1.5 text-caption font-medium text-foreground underline underline-offset-2"
                              >
                                Open in Coach
                              </button>
                            ) : null}
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </section>
        </div>
      </div>

      {detail ? (
        <Modal open onClose={() => setDetailId(null)} label={`${detail.name} integration`} className="max-w-lg">
          <div className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-heading font-semibold text-foreground">{detail.name}</h2>
              <span className="rounded-full bg-muted px-2 py-0.5 text-caption font-medium text-muted-foreground">
                {detail.local ? 'Local' : 'Local only'}
              </span>
            </div>
            <p className="text-body text-muted-foreground">{detail.detail}</p>
            {detail.id === 'calendar' ? (
              <div className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface-1 p-3">
                <div>
                  <p className="text-body font-medium text-foreground">Local calendar</p>
                  <p className="text-caption text-muted-foreground">
                    {localBlockCount} {localBlockCount === 1 ? 'block' : 'blocks'} in this app. Your local calendar is always on.
                  </p>
                </div>
                <div className="border-t border-border-subtle pt-3">
                  <p className="text-body font-medium text-foreground">System calendar (read-only)</p>
                  <p className="mt-0.5 text-caption text-muted-foreground">
                    Import an .ics export from Apple Calendar or Outlook. Events land as read-only events and stay one-way.
                  </p>
                  {toolkit.systemCalendar.lastImportedAt ? (
                    <p className="mt-1 text-caption text-muted-foreground">
                      Last read {formatSignedDate(toolkit.systemCalendar.lastImportedAt)} from {toolkit.systemCalendar.lastFileName} ·{' '}
                      {systemBlocks.length} {systemBlocks.length === 1 ? 'event' : 'events'} in your calendar
                    </p>
                  ) : null}
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover">
                      <RefreshCw className="size-3.5" aria-hidden="true" />
                      {importingCalendar ? 'Reading…' : 'Read .ics file'}
                      <input
                        type="file"
                        aria-label="System calendar .ics file"
                        accept=".ics,text/calendar"
                        className="sr-only"
                        onChange={(event) => {
                          void importIcs(event.target.files?.[0] ?? null);
                          event.target.value = '';
                        }}
                      />
                    </label>
                    {systemBlocks.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => void clearImported()}
                        className="h-8 rounded-full px-3 text-caption font-medium text-destructive-text transition-colors hover:bg-hover"
                      >
                        Clear imported events
                      </button>
                    ) : null}
                  </div>
                </div>
              </div>
            ) : null}
            {detail.id === 'api' ? (
              <p className="text-caption text-muted-foreground">
                {bridge ? 'Desktop app' : 'Web app'} · export and import JSON from Settings → General.
              </p>
            ) : null}
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setDetailId(null)}
                className="h-8 rounded-full border border-border bg-card px-3.5 text-body font-medium text-foreground transition-colors hover:bg-hover"
              >
                Close
              </button>
            </div>
          </div>
        </Modal>
      ) : null}

      {loopDraft ? (
        <LoopEditor draft={loopDraft} onChange={setLoopDraft} onSave={() => void saveLoopDraft()} onClose={() => setLoopDraft(null)} />
      ) : null}
    </section>
  );
}
