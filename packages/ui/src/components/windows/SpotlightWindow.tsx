import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { Command, FileText, ListTodo, Sparkles } from 'lucide-react';
import {
  SPOTLIGHT_MODES,
  SPOTLIGHT_PLACEHOLDER,
  createTask,
  expandBlocks,
  filterGoalsForToken,
  formatQuickTaskWhen,
  goalTokenQuery,
  newBlockId,
  newJournalEntryId,
  parseQuickTask,
  quickTaskDateKey,
  toDateKey,
  type Block,
  type LocalStore,
  type QuickTaskGoal,
  type SpotlightDayBlock,
  type SpotlightGoalData,
  type SpotlightMode,
} from '@superfocus/core';
import { LocalStoreProvider, useLocalStore } from '../../data/LocalStoreContext';
import { useBlocks, useGoals } from '../../data/queries';
import { cn } from '../../lib/cn';
import type { DesktopBridge } from '../../lib/windows';

export interface SpotlightWindowProps {
  bridge?: DesktopBridge;
  store?: LocalStore;
  mode?: SpotlightMode;
  onClose?: () => void;
  onNavigate?: (route: string) => void | Promise<void>;
  onCoachHandoff?: (prompt: string) => void | Promise<void>;
}

const MODE_LABELS: Record<SpotlightMode, string> = {
  task: 'Task',
  journal: 'Journal',
  coach: 'Coach',
};

function SpotlightProviders({ store, children }: { store: LocalStore; children: React.ReactNode }) {
  const [client] = useState(() => new QueryClient({ defaultOptions: { queries: { staleTime: 30_000 } } }));
  return (
    <QueryClientProvider client={client}>
      <LocalStoreProvider store={store}>{children}</LocalStoreProvider>
    </QueryClientProvider>
  );
}

export function SpotlightWindow(props: SpotlightWindowProps) {
  if (props.store) {
    return (
      <SpotlightProviders store={props.store}>
        <SpotlightContent {...props} />
      </SpotlightProviders>
    );
  }
  return <SpotlightContent {...props} />;
}

function SpotlightContent({ bridge, mode: initialMode = 'task', onClose, onNavigate, onCoachHandoff }: SpotlightWindowProps) {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const goalsQuery = useGoals();
  const blocksQuery = useBlocks();
  const blocks = useMemo(() => blocksQuery.data ?? [], [blocksQuery.data]);
  const [pushedGoals, setPushedGoals] = useState<SpotlightGoalData[] | null>(null);
  const [pushedDayBlocks, setPushedDayBlocks] = useState<SpotlightDayBlock[] | null>(null);
  const goalRecords = useMemo(
    () => pushedGoals ?? goalsQuery.data ?? [],
    [goalsQuery.data, pushedGoals],
  );
  const activeGoals = useMemo(() => goalRecords.filter((goal) => !goal.archived), [goalRecords]);
  const [mode, setMode] = useState<SpotlightMode>(initialMode);
  const [input, setInput] = useState('');
  const [journalText, setJournalText] = useState('');
  const [coachText, setCoachText] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [openId, setOpenId] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const spotlight = bridge?.spotlight;
    if (!spotlight) return;
    const unsubscribeOpened = spotlight.onOpened((request) => {
      setMode(request.mode);
      setInput('');
      setJournalText('');
      setCoachText('');
      setError(null);
      setSelectedIndex(0);
      setOpenId(request.openId);
      void spotlight.requestDayBlocks(toDateKey(new Date()));
    });
    const unsubscribeHidden = spotlight.onHidden(() => {
      setInput('');
      setJournalText('');
      setCoachText('');
      setError(null);
    });
    const unsubscribeData = spotlight.onData((data) => setPushedGoals(data.goals));
    const unsubscribeDayBlocks = spotlight.onDayBlocks((data) => setPushedDayBlocks(data.blocks));
    return () => {
      unsubscribeOpened?.();
      unsubscribeHidden?.();
      unsubscribeData?.();
      unsubscribeDayBlocks?.();
    };
  }, [bridge]);

  useEffect(() => {
    return bridge?.onStoreChanged?.((collection) => {
      void queryClient.invalidateQueries({ queryKey: [collection] });
      if (collection === 'blocks' || collection === 'tasks' || collection === 'goals') {
        void bridge.spotlight?.requestDayBlocks(toDateKey(new Date()));
      }
    });
  }, [bridge, queryClient]);

  const hasDraft = input.trim().length > 0 || journalText.trim().length > 0 || coachText.trim().length > 0;
  useEffect(() => {
    void bridge?.spotlight?.setPinned(hasDraft);
  }, [bridge, hasDraft]);

  useEffect(() => {
    if (openId === null) return;
    const timer = setTimeout(() => {
      void bridge?.spotlight?.ready(openId);
    }, 0);
    return () => clearTimeout(timer);
  }, [bridge, openId]);

  useEffect(() => {
    if (mode === 'task') inputRef.current?.focus();
    else textareaRef.current?.focus();
  }, [mode]);

  useEffect(() => {
    const node = contentRef.current;
    if (!node || !bridge?.spotlight) return;
    const report = () => {
      const height = Math.ceil(node.scrollHeight);
      const width = mode === 'coach' ? 720 : 480;
      void bridge.spotlight?.resize(height, width);
    };
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(report);
    observer.observe(node);
    return () => observer.disconnect();
  }, [bridge, mode]);

  const parsed = useMemo(() => parseQuickTask(input, { now: new Date(), goals: activeGoals }), [input, activeGoals]);
  const goalQuery = goalTokenQuery(input);
  const goalSuggestions = goalQuery !== null ? filterGoalsForToken(activeGoals, goalQuery) : [];
  const exactGoalMatch =
    goalQuery !== null &&
    activeGoals.some(
      (goal) => goal.name.toLowerCase().replace(/-/g, ' ') === goalQuery.toLowerCase().replace(/-/g, ' '),
    );
  const showSuggestions = mode === 'task' && goalQuery !== null && !exactGoalMatch && goalSuggestions.length > 0;
  const whenLabel = formatQuickTaskWhen(parsed);

  const close = () => {
    if (bridge?.spotlight) void bridge.spotlight.hide();
    onClose?.();
  };

  const pickGoal = (goal: QuickTaskGoal) => {
    const token = `#${goal.name.toLowerCase().replace(/\s+/g, '-')}`;
    setInput((current) => current.replace(/#\S*$/, token));
    setSelectedIndex(0);
    inputRef.current?.focus();
  };

  const submitTask = async (openInMain: boolean) => {
    const raw = input.trim();
    if (!raw) return;
    const now = new Date();
    const todayKey = toDateKey(now);
    const parsedTask = parseQuickTask(raw, { now, goals: activeGoals });
    const dateKey = quickTaskDateKey(parsedTask);
    const task = createTask({
      title: parsedTask.title,
      goalId: parsedTask.goalId,
      estimatedMinutes: parsedTask.durationMinutes,
      plannedFor: parsedTask.isAllDay
        ? parsedTask.dateKind === 'deadline'
          ? null
          : dateKey
        : (dateKey ?? todayKey),
      deadline: parsedTask.isAllDay && parsedTask.dateKind === 'deadline' ? dateKey : null,
      now,
    });
    await store.tasks.save(task);
    let blockId: string | null = null;
    if (parsedTask.startTime && parsedTask.endTime && !parsedTask.isAllDay) {
      const block: Block = {
        id: newBlockId(),
        title: parsedTask.title,
        notes: '',
        type: 'task',
        startTime: parsedTask.startTime.toISOString(),
        endTime: parsedTask.endTime.toISOString(),
        goalId: parsedTask.goalId,
        taskId: task.id,
        isCompleted: false,
        isAllDay: false,
        ritual: null,
        recurrence: null,
        recurrenceExceptions: [],
        excludedFromFocusScore: false,
        energyRating: null,
        reflection: null,
      };
      await store.blocks.save(block);
      blockId = block.id;
    }
    await queryClient.invalidateQueries();
    if (openInMain) {
      const route = blockId ? `/?sync=${encodeURIComponent(blockId)}` : '/tasks';
      if (bridge?.spotlight) await bridge.spotlight.navigate(route);
      else await onNavigate?.(route);
    }
    setInput('');
    close();
  };

  const submitJournal = async () => {
    const body = journalText.trim();
    if (!body) return;
    const now = new Date();
    await store.journalEntries.save({
      id: newJournalEntryId(),
      body,
      date: toDateKey(now),
      kind: 'note',
      createdAt: now.toISOString(),
    });
    await queryClient.invalidateQueries();
    setJournalText('');
    close();
  };

  const submitCoach = async () => {
    const prompt = coachText.trim();
    if (!prompt) return;
    try {
      if (bridge?.spotlight) await bridge.spotlight.handOffCoach({ prompt });
      else await onCoachHandoff?.(prompt);
      setCoachText('');
      close();
    } catch {
      setError("Couldn't open that in Superfocus. Try again.");
    }
  };

  const cycleMode = () => {
    const index = SPOTLIGHT_MODES.indexOf(mode);
    setMode(SPOTLIGHT_MODES[(index + 1) % SPOTLIGHT_MODES.length] ?? 'task');
    setError(null);
  };

  const onRootKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Tab') {
      event.preventDefault();
      cycleMode();
    }
  };

  const onTaskKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' && showSuggestions) {
      event.preventDefault();
      setSelectedIndex((index) => Math.min(goalSuggestions.length - 1, index + 1));
    } else if (event.key === 'ArrowUp' && showSuggestions) {
      event.preventDefault();
      setSelectedIndex((index) => Math.max(0, index - 1));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (showSuggestions) {
        const goal = goalSuggestions[selectedIndex] ?? goalSuggestions[0];
        if (goal) pickGoal(goal);
        return;
      }
      void submitTask(false);
    }
  };

  const todayKey = toDateKey(new Date());
  const localDayBlocks = useMemo<SpotlightDayBlock[]>(() => {
    const goalColorById = new Map(goalRecords.map((goal) => [goal.id, goal.color]));
    const archivedGoalIds = new Set(goalRecords.filter((goal) => goal.archived).map((goal) => goal.id));
    return expandBlocks([...blocks], todayKey, todayKey)
      .filter(
        (occurrence) =>
          !occurrence.block.isCompleted &&
          !occurrence.block.isAllDay &&
          occurrence.block.type !== 'protected' &&
          !(occurrence.block.goalId && archivedGoalIds.has(occurrence.block.goalId)),
      )
      .map((occurrence) => ({
        id: occurrence.block.id,
        title: occurrence.block.title,
        startTime: occurrence.startTime,
        endTime: occurrence.endTime,
        goalColor: occurrence.block.goalId ? (goalColorById.get(occurrence.block.goalId) ?? null) : null,
      }));
  }, [blocks, goalRecords, todayKey]);
  const dayBlocks = pushedDayBlocks ?? localDayBlocks;

  return (
    <div
      ref={contentRef}
      data-testid="spotlight-window"
      data-mode={mode}
      onKeyDown={onRootKeyDown}
      className="flex w-full flex-col gap-2 rounded-2xl border border-border bg-card p-3 text-foreground shadow-lg"
    >
      <div className="flex items-center gap-1.5" role="tablist" aria-label="Spotlight mode">
        {SPOTLIGHT_MODES.map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={mode === item}
            onClick={() => {
              setMode(item);
              setError(null);
            }}
            className={cn(
              'inline-flex h-7 items-center gap-1.5 rounded-lg px-2.5 text-caption font-medium transition-colors',
              mode === item ? 'bg-secondary text-foreground' : 'text-muted-foreground hover:bg-hover hover:text-foreground',
            )}
          >
            {item === 'task' ? (
              <ListTodo className="size-3.5" aria-hidden="true" />
            ) : item === 'journal' ? (
              <FileText className="size-3.5" aria-hidden="true" />
            ) : (
              <Sparkles className="size-3.5" aria-hidden="true" />
            )}
            {MODE_LABELS[item]}
          </button>
        ))}
        <span className="ml-auto text-[11px] text-muted-foreground">Esc to close · Tab to switch</span>
      </div>

      {mode === 'task' ? (
        <>
          <div className="flex items-center gap-2.5 rounded-xl border border-border bg-surface-2 px-3 py-2.5">
            <Command className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              ref={inputRef}
              aria-label="Quick schedule"
              value={input}
              onChange={(event) => {
                setInput(event.target.value);
                setSelectedIndex(0);
                setError(null);
              }}
              onKeyDown={onTaskKeyDown}
              placeholder={SPOTLIGHT_PLACEHOLDER}
              className="min-w-0 flex-1 bg-transparent text-body text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>

          {showSuggestions ? (
            <div className="flex max-h-40 flex-col gap-0.5 overflow-y-auto rounded-lg border border-border bg-card p-1" role="listbox" aria-label="Goals">
              {goalSuggestions.map((goal, index) => (
                <button
                  key={goal.id}
                  type="button"
                  role="option"
                  aria-selected={index === selectedIndex}
                  onMouseEnter={() => setSelectedIndex(index)}
                  onClick={() => pickGoal(goal)}
                  className={cn(
                    'flex items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-body transition-colors',
                    index === selectedIndex ? 'bg-hover text-foreground' : 'text-muted-foreground hover:bg-hover',
                  )}
                >
                  <span className="truncate">{goal.name}</span>
                  <span className="text-caption text-muted-foreground">#{goal.name.toLowerCase().replace(/\s+/g, '-')}</span>
                </button>
              ))}
            </div>
          ) : null}

          {input.trim() ? (
            <div className="flex flex-col gap-1.5 rounded-lg border border-border-subtle bg-surface-1 p-2.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-body font-medium text-foreground">{parsed.title}</span>
                {whenLabel ? (
                  <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] text-foreground">{whenLabel}</span>
                ) : null}
                {parsed.goalTitle ? (
                  <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">
                    {parsed.goalTitle}
                  </span>
                ) : null}
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => void submitTask(false)}
                  className="inline-flex h-7 items-center rounded-lg bg-primary px-2.5 text-caption font-medium text-primary-foreground hover:bg-primary-hover"
                >
                  Add task
                </button>
                <button
                  type="button"
                  onClick={() => void submitTask(true)}
                  className="inline-flex h-7 items-center rounded-lg border border-border bg-card px-2.5 text-caption font-medium text-foreground hover:bg-hover"
                >
                  Open in Superfocus
                </button>
              </div>
            </div>
          ) : dayBlocks.length > 0 ? (
            <div className="flex flex-col gap-0.5" aria-label="Today's schedule">
              {dayBlocks.slice(0, 4).map((block) => (
                <div key={block.id} className="flex items-center justify-between gap-2 px-1 text-caption text-muted-foreground">
                  <span className="truncate">{block.title}</span>
                  <span className="shrink-0 tabular-nums">
                    {new Date(block.startTime).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                  </span>
                </div>
              ))}
            </div>
          ) : null}
        </>
      ) : null}

      {mode === 'journal' ? (
        <div className="flex flex-col gap-2">
          <textarea
            ref={textareaRef}
            aria-label="Journal note"
            value={journalText}
            onChange={(event) => setJournalText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void submitJournal();
              }
            }}
            placeholder="What's on your mind?"
            className="min-h-20 w-full resize-none rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
          />
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!journalText.trim()}
              onClick={() => void submitJournal()}
              className="inline-flex h-7 items-center rounded-lg bg-primary px-2.5 text-caption font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
            >
              Add note
            </button>
          </div>
        </div>
      ) : null}

      {mode === 'coach' ? (
        <div className="flex flex-col gap-2">
          <textarea
            ref={textareaRef}
            aria-label="Ask Coach"
            value={coachText}
            onChange={(event) => setCoachText(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                void submitCoach();
              }
            }}
            placeholder="Ask Coach…"
            className="min-h-20 w-full resize-none rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
          />
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={!coachText.trim()}
              onClick={() => void submitCoach()}
              className="inline-flex h-7 items-center rounded-lg bg-primary px-2.5 text-caption font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50"
            >
              Ask Coach
            </button>
          </div>
        </div>
      ) : null}

      {error ? <p className="text-caption text-destructive-text">{error}</p> : null}
    </div>
  );
}
