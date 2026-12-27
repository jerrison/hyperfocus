import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Maximize2,
  Minimize2,
  Music,
  Pause,
  Play,
  Plus,
  Square,
  Trash2,
} from 'lucide-react';
import {
  COMPACT_HEIGHT,
  MUSIC_STATIONS,
  defaultTrackForStation,
  resumeLabel,
  type FocusSessionId,
  type LocalStore,
} from '@superfocus/core';
import { FocusProvider, useFocus, useFocusClock } from '../../focus/FocusContext';
import { cn } from '../../lib/cn';
import { resolveGoalColors } from '../../lib/goalColors';
import type { DesktopBridge } from '../../lib/windows';
import { FocusRing } from '../focus/FocusRing';
import { FocusSummary } from '../focus/FocusSummary';
import { IconButton } from '../ui/IconButton';

export interface MiniWindowProps {
  bridge?: DesktopBridge;
  store?: LocalStore;
}

export function MiniWindow({ bridge, store }: MiniWindowProps) {
  return (
    <FocusProvider bridge={bridge} store={store}>
      <MiniWindowContent bridge={bridge} />
    </FocusProvider>
  );
}

function MiniWindowContent({ bridge }: { bridge?: DesktopBridge }) {
  const { snapshot, command } = useFocus();
  const clock = useFocusClock();
  const [miniPref, setMiniPref] = useState(false);
  const [hoverExpanded, setHoverExpanded] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [stationMenuOpen, setStationMenuOpen] = useState(false);
  const [notes, setNotes] = useState(snapshot.currentTask?.notes ?? '');
  const [subtaskDraft, setSubtaskDraft] = useState('');
  const contentRef = useRef<HTMLDivElement>(null);
  const notesRef = useRef(notes);
  notesRef.current = notes;
  const pendingNotesRef = useRef<{ sessionId: FocusSessionId } | null>(null);
  const notesTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    x: number;
    y: number;
    moved: boolean;
    ready: boolean;
  } | null>(null);
  const resizeRef = useRef<{ pointerId: number; startX: number; width: number; ready: boolean } | null>(null);
  const dragMovedRef = useRef(false);
  const lastPointerRef = useRef<{ x: number; y: number } | null>(null);

  const running = snapshot.status !== 'idle';
  const summary = snapshot.summary;
  const blockEnded = snapshot.blockEnded;
  const bubble = miniPref && running && !hoverExpanded && !blockEnded && !summary;

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle('dark', snapshot.theme === 'dark');
    root.setAttribute('data-theme', snapshot.theme);
    root.style.colorScheme = snapshot.theme;
  }, [snapshot.theme]);

  useEffect(() => {
    let cancelled = false;
    void bridge?.widget?.getMini?.().then((value) => {
      if (!cancelled) setMiniPref(value);
    });
    const unsubscribe = bridge?.widget?.onMiniChanged?.((value) => setMiniPref(value));
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, [bridge]);

  useEffect(() => {
    const unsubscribe = bridge?.widget?.onHover?.((inside) => {
      if (inside) {
        setHoverExpanded(true);
        return;
      }
      if (!dragRef.current && !resizeRef.current) setHoverExpanded(false);
    });
    return () => unsubscribe?.();
  }, [bridge]);

  useEffect(() => {
    if (!bridge?.widget) return;
    if (miniPref && running && !blockEnded) {
      void bridge.widget.setMiniMode(true);
      return () => {
        void bridge.widget?.setMiniMode(false);
      };
    }
    void bridge.widget.setMiniMode(false);
    return undefined;
  }, [blockEnded, bridge, miniPref, running]);

  useEffect(() => {
    void bridge?.widget?.setMinWidth?.(320);
  }, [bridge]);

  useEffect(() => {
    if (!bridge?.widget) return;
    if (bubble) {
      void bridge.widget.resize(COMPACT_HEIGHT, 16);
      return;
    }
    const node = contentRef.current;
    if (!node) return;
    const report = () => {
      void bridge.widget?.resize(Math.ceil(node.scrollHeight), 16);
    };
    report();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(report);
    observer.observe(node);
    return () => observer.disconnect();
  }, [bridge, bubble]);

  const flushNotes = useCallback(() => {
    if (notesTimerRef.current) {
      clearTimeout(notesTimerRef.current);
      notesTimerRef.current = null;
    }
    const pending = pendingNotesRef.current;
    if (!pending) return;
    pendingNotesRef.current = null;
    void command({ type: 'updateNotes', sessionId: pending.sessionId, text: notesRef.current });
  }, [command]);

  const taskKey = `${snapshot.currentTask?.id ?? ''}:${snapshot.currentTask?.blockId ?? ''}`;
  useEffect(() => {
    flushNotes();
    setNotes(snapshot.currentTask?.notes ?? '');
  }, [flushNotes, taskKey, snapshot.currentTask?.notes]);

  useEffect(() => {
    const sessionId = snapshot.sessionId;
    if (!sessionId) return;
    if (notes === (snapshot.currentTask?.notes ?? '')) return;
    pendingNotesRef.current = { sessionId };
    if (notesTimerRef.current) clearTimeout(notesTimerRef.current);
    notesTimerRef.current = setTimeout(() => {
      notesTimerRef.current = null;
      pendingNotesRef.current = null;
      void command({ type: 'updateNotes', sessionId, text: notesRef.current });
    }, 600);
    return () => {
      if (notesTimerRef.current) {
        clearTimeout(notesTimerRef.current);
        notesTimerRef.current = null;
      }
    };
  }, [command, notes, snapshot.currentTask?.notes, snapshot.sessionId]);

  useEffect(() => {
    return () => {
      flushNotes();
    };
  }, [flushNotes]);

  useEffect(() => {
    if (!stationMenuOpen) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-station-menu]') || target?.closest('[data-station-toggle]')) return;
      setStationMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setStationMenuOpen(false);
    };
    window.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [stationMenuOpen]);

  const isDark = snapshot.theme === 'dark';
  const colors = resolveGoalColors(snapshot.currentTask?.goalColor, isDark);
  const title = clock.isOvertime ? 'Break over' : (snapshot.currentTask?.title ?? 'Focus');
  const paused = snapshot.status === 'paused';
  const resume = resumeLabel(snapshot);
  const clockText = clock.isBreak ? `Break · ${clock.clock}` : clock.clock;

  const toggleMini = () => {
    const next = !miniPref;
    setMiniPref(next);
    setHoverExpanded(false);
    void bridge?.widget?.setMini(next);
  };

  const addSubtask = () => {
    const titleText = subtaskDraft.trim();
    const taskId = snapshot.currentTask?.id;
    if (!titleText || !taskId) return;
    setSubtaskDraft('');
    void command({ type: 'addSubtask', taskId, title: titleText });
  };

  const startDrag = async (event: ReactPointerEvent<HTMLElement>, allowButton = false) => {
    if (!bridge?.widget?.getBounds || event.button !== 0) return;
    const target = event.target as HTMLElement;
    if (target.closest('input, textarea, [data-no-drag]')) return;
    const button = target.closest('button');
    if (!allowButton && button && !button.hasAttribute('data-drag-allow')) return;
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.screenX;
    const startY = event.screenY;
    dragMovedRef.current = false;
    lastPointerRef.current = null;
    const drag = { pointerId, startX, startY, x: 0, y: 0, moved: false, ready: false };
    dragRef.current = drag;
    try {
      handle.setPointerCapture(pointerId);
    } catch {
      // jsdom has no active pointer to capture
    }
    const bounds = await bridge.widget.getBounds();
    if (dragRef.current !== drag) return;
    if (!bounds) {
      dragRef.current = null;
      return;
    }
    drag.x = bounds.x;
    drag.y = bounds.y;
    drag.ready = true;
  };

  const moveDrag = (event: ReactPointerEvent<HTMLElement>) => {
    const drag = dragRef.current;
    if (!drag || !drag.ready || event.pointerId !== drag.pointerId) return;
    lastPointerRef.current = { x: event.clientX, y: event.clientY };
    const dx = event.screenX - drag.startX;
    const dy = event.screenY - drag.startY;
    if (Math.abs(dx) + Math.abs(dy) > 2) drag.moved = true;
    void bridge?.widget?.move(drag.x + dx, drag.y + dy);
  };

  const finishGesture = () => {
    const pointer = lastPointerRef.current;
    lastPointerRef.current = null;
    if (!pointer) return;
    const inside =
      pointer.x >= 0 && pointer.x <= window.innerWidth && pointer.y >= 0 && pointer.y <= window.innerHeight;
    if (!inside) setHoverExpanded(false);
  };

  const endDrag = () => {
    dragRef.current = null;
    if (!resizeRef.current) finishGesture();
  };

  const startResize = async (event: ReactPointerEvent<HTMLElement>) => {
    if (!bridge?.widget?.getBounds || event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.screenX;
    lastPointerRef.current = null;
    const resize = { pointerId, startX, width: 0, ready: false };
    resizeRef.current = resize;
    try {
      handle.setPointerCapture(pointerId);
    } catch {
      // jsdom has no active pointer to capture
    }
    const bounds = await bridge.widget.getBounds();
    if (resizeRef.current !== resize) return;
    if (!bounds) {
      resizeRef.current = null;
      return;
    }
    resize.width = bounds.width;
    resize.ready = true;
  };

  const moveResize = (event: ReactPointerEvent<HTMLElement>) => {
    const resize = resizeRef.current;
    if (!resize || !resize.ready || event.pointerId !== resize.pointerId) return;
    lastPointerRef.current = { x: event.clientX, y: event.clientY };
    void bridge?.widget?.setWidth(resize.width + (event.screenX - resize.startX));
  };

  const endResize = () => {
    resizeRef.current = null;
    if (!dragRef.current) finishGesture();
  };

  if (bubble) {
    return (
      <div
        data-testid="mini-window"
        data-mini="true"
        data-status={snapshot.status}
        className="relative h-24 w-full select-none"
        style={{ background: 'transparent' }}
      >
        <button
          type="button"
          aria-label="Expand floating timer"
          onPointerEnter={() => setHoverExpanded(true)}
          onPointerDown={(event) => void startDrag(event, true)}
          onPointerMove={moveDrag}
          onPointerUp={(event) => {
            lastPointerRef.current = { x: event.clientX, y: event.clientY };
            dragMovedRef.current = dragRef.current?.moved ?? false;
            endDrag();
          }}
          onPointerCancel={endDrag}
          onClick={() => {
            if (dragMovedRef.current) {
              dragMovedRef.current = false;
              return;
            }
            setHoverExpanded(true);
          }}
          className="absolute top-4 left-4 flex size-[68px] items-center justify-center rounded-full border border-border bg-card shadow-lg"
        >
          <FocusRing progress={clock.progress} size={68} stroke={4} color={colors.lineColor}>
            <span className="font-mono text-caption font-semibold tabular-nums text-foreground">{clock.clock}</span>
          </FocusRing>
        </button>
      </div>
    );
  }

  return (
    <div
      ref={contentRef}
      data-testid="mini-window"
      data-mini="false"
      data-status={snapshot.status}
      className="group/shell relative w-full select-none rounded-2xl border border-border bg-card px-4 pt-3 pb-3 text-foreground shadow-lg"
    >
      {summary ? (
        <FocusSummary
          key={summary.sessionId}
          compact
          summary={summary}
          remainingBlocks={snapshot.remainingBlocks}
          plannedTasks={snapshot.plannedTasks}
          onCommand={command}
          onClose={() => void command({ type: 'dismissSummary', sessionId: summary.sessionId })}
        />
      ) : snapshot.status === 'idle' ? (
        <div className="flex flex-col gap-2">
          <p className="text-body font-semibold text-foreground">Nothing in focus</p>
          {snapshot.remainingBlocks.length === 0 && snapshot.plannedTasks.length === 0 ? (
            <p className="text-caption text-muted-foreground">Nothing left scheduled today.</p>
          ) : (
            <div className="flex flex-col gap-0.5">
              {snapshot.remainingBlocks.map((block) => (
                <button
                  key={block.blockId}
                  type="button"
                  onClick={() =>
                    void command({ type: 'startBlock', blockId: block.blockId, occurrenceDate: block.occurrenceDate })
                  }
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-body text-foreground hover:bg-hover"
                >
                  <span className="truncate">{block.taskTitle}</span>
                  <span className="shrink-0 text-caption text-muted-foreground">
                    {new Date(block.startMs).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}
                  </span>
                </button>
              ))}
              {snapshot.plannedTasks.map((task) => (
                <button
                  key={task.taskId}
                  type="button"
                  onClick={() => void command({ type: 'startTask', taskId: task.taskId })}
                  className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-body text-foreground hover:bg-hover"
                >
                  <span className="truncate">{task.taskTitle}</span>
                  <span className="shrink-0 text-caption text-muted-foreground">Planned</span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <div
            data-testid="widget-drag-handle"
            className="flex items-start gap-2.5"
            onPointerDown={(event) => void startDrag(event)}
            onPointerMove={moveDrag}
            onPointerUp={(event) => {
              lastPointerRef.current = { x: event.clientX, y: event.clientY };
              dragMovedRef.current = dragRef.current?.moved ?? false;
              endDrag();
            }}
            onPointerCancel={endDrag}
          >
            <span
              className="mt-1.5 size-2 shrink-0 rounded-full"
              style={{ backgroundColor: colors.lineColor }}
              aria-hidden="true"
            />
            <div className="min-w-0 flex-1">
              <button
                type="button"
                aria-label="Open Superfocus"
                data-drag-allow
                onClick={() => {
                  if (dragMovedRef.current) {
                    dragMovedRef.current = false;
                    return;
                  }
                  void command({ type: 'openMain' });
                }}
                className="block w-full truncate text-left text-body font-semibold text-foreground hover:underline"
              >
                {title}
              </button>
              <p className="font-mono text-heading font-semibold tabular-nums text-foreground" aria-label="Focus clock">
                {clockText}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <IconButton
                label={snapshot.music.isPlaying ? 'Mute music' : 'Play music'}
                size="sm"
                data-station-toggle
                onClick={() => void command({ type: 'toggleMusic' })}
                onContextMenu={(event) => {
                  event.preventDefault();
                  setStationMenuOpen((open) => !open);
                }}
              >
                <Music className="size-3.5" aria-hidden="true" />
              </IconButton>
              <IconButton
                label="Finish"
                size="sm"
                onClick={() => {
                  flushNotes();
                  void command({ type: 'finish', origin: 'widget' });
                }}
              >
                <Square className="size-3.5" aria-hidden="true" />
              </IconButton>
              <IconButton
                label={expanded ? 'Collapse' : 'Expand'}
                size="sm"
                onClick={() => setExpanded((value) => !value)}
              >
                {expanded ? (
                  <ChevronUp className="size-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="size-3.5" aria-hidden="true" />
                )}
              </IconButton>
              {paused ? (
                <IconButton label={resume} size="sm" onClick={() => void command({ type: 'resume' })}>
                  <Play className="size-3.5" aria-hidden="true" />
                </IconButton>
              ) : (
                <IconButton label="Pause" size="sm" onClick={() => void command({ type: 'pause' })}>
                  <Pause className="size-3.5" aria-hidden="true" />
                </IconButton>
              )}
              <IconButton
                label={miniPref ? 'Keep expanded' : 'Minimise to bubble'}
                size="sm"
                onClick={toggleMini}
              >
                {miniPref ? (
                  <Maximize2 className="size-3.5" aria-hidden="true" />
                ) : (
                  <Minimize2 className="size-3.5" aria-hidden="true" />
                )}
              </IconButton>
            </div>
          </div>

          <div className="h-1 w-full overflow-hidden rounded-full bg-track" aria-hidden="true">
            <span
              className="block h-full rounded-full transition-[width] duration-500 ease-linear"
              style={{ width: `${Math.round(clock.progress * 100)}%`, backgroundColor: colors.lineColor }}
            />
          </div>

          {blockEnded ? (
            <div className="flex items-center gap-1.5 border-t border-border-subtle pt-2">
              <span className="mr-auto text-caption text-muted-foreground">Block ended</span>
              <button
                type="button"
                onClick={() => {
                  flushNotes();
                  void command({ type: 'finish', origin: 'widget' });
                }}
                className="rounded-lg bg-foreground px-3 py-1.5 text-caption font-medium text-background"
              >
                Stop focus
              </button>
              <button
                type="button"
                onClick={() => {
                  if (snapshot.sessionId) void command({ type: 'dismissBlockEnd', sessionId: snapshot.sessionId });
                }}
                className="rounded-lg border border-border px-3 py-1.5 text-caption font-medium text-muted-foreground hover:text-foreground"
              >
                Keep going
              </button>
            </div>
          ) : null}

          {stationMenuOpen ? (
            <div data-station-menu className="border-t border-border-subtle pt-1.5">
              {MUSIC_STATIONS.map((station) => (
                <button
                  key={station.id}
                  type="button"
                  onClick={() => {
                    void command({
                      type: 'selectStation',
                      station: station.id,
                      track: defaultTrackForStation(station.id).id,
                    });
                    setStationMenuOpen(false);
                  }}
                  className={cn(
                    'flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-left text-body transition-colors hover:bg-hover',
                    snapshot.music.station === station.id ? 'text-foreground' : 'text-muted-foreground',
                  )}
                >
                  {station.label}
                  {snapshot.music.station === station.id ? <Check className="size-3.5" aria-hidden="true" /> : null}
                </button>
              ))}
              {snapshot.music.station ? (
                <button
                  type="button"
                  onClick={() => {
                    void command({ type: 'selectStation', station: null, track: null });
                    setStationMenuOpen(false);
                  }}
                  className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-body text-muted-foreground hover:bg-hover"
                >
                  Turn off
                </button>
              ) : null}
            </div>
          ) : null}

          {expanded ? (
            <div className="flex flex-col gap-2 border-t border-border-subtle pt-2">
              {snapshot.currentTask?.id ? (
                <div className="flex flex-col gap-0.5">
                  {snapshot.currentTask.subtasks.map((subtask) => (
                    <div key={subtask.id} className="group/subtask flex items-center gap-2 rounded-md px-1 py-1">
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={subtask.done}
                        aria-label={`Toggle subtask ${subtask.title}`}
                        onClick={() => void command({ type: 'toggleSubtask', subtaskId: subtask.id })}
                        className={cn(
                          'flex size-[18px] shrink-0 items-center justify-center rounded-[6px] border transition-colors',
                          subtask.done
                            ? 'border-success-strong bg-success-strong text-white'
                            : 'border-border-strong bg-card text-transparent hover:border-foreground',
                        )}
                      >
                        <Check className="size-3" aria-hidden="true" />
                      </button>
                      <span
                        className={cn(
                          'min-w-0 flex-1 truncate text-body',
                          subtask.done ? 'text-muted-foreground line-through' : 'text-foreground',
                        )}
                      >
                        {subtask.title}
                      </span>
                      <IconButton
                        label={`Delete subtask ${subtask.title}`}
                        size="sm"
                        onClick={() => void command({ type: 'deleteSubtask', subtaskId: subtask.id })}
                      >
                        <Trash2 className="size-3" aria-hidden="true" />
                      </IconButton>
                    </div>
                  ))}
                  <div className="flex items-center gap-2 px-1 py-1">
                    <Plus className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                    <input
                      aria-label="Add subtask"
                      value={subtaskDraft}
                      onChange={(event) => setSubtaskDraft(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          addSubtask();
                        }
                      }}
                      onBlur={addSubtask}
                      placeholder="Add subtask"
                      className="min-w-0 flex-1 bg-transparent text-body text-foreground outline-none placeholder:text-muted-foreground"
                    />
                  </div>
                </div>
              ) : null}
              <textarea
                aria-label="Notes"
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                onBlur={flushNotes}
                placeholder="Notes…"
                className="min-h-[72px] w-full resize-none rounded-lg bg-transparent text-body text-foreground outline-none placeholder:text-muted-foreground"
              />
            </div>
          ) : null}
        </div>
      )}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize floating timer"
        data-testid="widget-resize-handle"
        onPointerDown={(event) => void startResize(event)}
        onPointerMove={moveResize}
        onPointerUp={(event) => {
          lastPointerRef.current = { x: event.clientX, y: event.clientY };
          endResize();
        }}
        onPointerCancel={endResize}
        className="absolute top-3 right-0 bottom-3 w-2 cursor-ew-resize"
      />
    </div>
  );
}
