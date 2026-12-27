import {
  breakChimeKey,
  buildDesktopSnapshot,
  dismissSessionSummaryInStore,
  emptyDesktopSnapshot,
  executeFocusCommand,
  getDesktopSettings,
  getFocusSettings,
  getLatestEndedSession,
  getOpenFocusSession,
  saveDesktopSettings,
  tickFocusInStore,
  type ChimePhase,
  type ChimeStyle,
  type CollectionName,
  type DesktopCommand,
  type DesktopSnapshot,
  type DesktopTheme,
  type FocusCommandResult,
  type FocusSessionId,
  type LocalStore,
  type SpotlightMode,
} from '@superfocus/core';

export interface FocusEngineDeps {
  store: LocalStore;
  theme: () => DesktopTheme;
  widgetVisible: () => boolean;
  onSnapshot: (snapshot: DesktopSnapshot) => void;
  onChime: (chime: { style: ChimeStyle; phase: ChimePhase }) => void;
  onStoreChanged: (collections: CollectionName[]) => void;
  onWidgetCommand?: (command: DesktopCommand) => void | Promise<void>;
  onOpenSpotlight?: (mode: SpotlightMode) => void;
  onOpenMain?: () => void;
  onQuit?: () => void;
  resolveSummaryOwner?: (command: DesktopCommand) => 'main' | 'widget';
  now?: () => Date;
}

const COMMAND_COLLECTIONS: Partial<Record<DesktopCommand['type'], CollectionName[]>> = {
  startBlock: ['focusSessions'],
  startTask: ['focusSessions'],
  pause: ['focusSessions'],
  resume: ['focusSessions'],
  finish: ['focusSessions', 'blocks'],
  setPomodoro: ['focusSettings', 'focusSessions'],
  toggleBlockReminders: ['reminderSettings'],
  toggleAutoShow: ['focusSettings'],
  toggleWidgetMini: ['focusSettings'],
  setUpdateBlockTimes: ['focusSettings'],
  setChimeStyle: ['focusSettings'],
  setTaskFinished: ['focusSessions', 'tasks'],
  submitAssessment: ['focusSessions'],
  submitReflection: ['focusSessions', 'blocks'],
  updateNotes: ['tasks', 'blocks'],
  toggleSubtask: ['subtasks'],
  addSubtask: ['subtasks'],
  updateSubtask: ['subtasks'],
  deleteSubtask: ['subtasks'],
  reorderSubtasks: ['subtasks'],
  selectStation: ['musicSettings'],
  selectTrack: ['musicSettings'],
  toggleMusic: ['musicSettings'],
  setMusicVolume: ['musicSettings'],
  dismissBlockEnd: ['focusSessions'],
  dismissSummary: ['focusSessions'],
  dismissReminder: ['reminderSettings'],
  markNoticeRead: ['notices'],
  setReminderLead: ['reminderSettings'],
};

export class FocusEngine {
  readonly #deps: FocusEngineDeps;
  #snapshot: DesktopSnapshot;
  #summarySessionId: FocusSessionId | null = null;
  #summaryOwner: 'main' | 'widget' | null = null;
  #lastBreakChimeKey: string | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;
  #ticking = false;

  constructor(deps: FocusEngineDeps) {
    this.#deps = deps;
    this.#snapshot = emptyDesktopSnapshot(deps.theme());
  }

  get snapshot(): DesktopSnapshot {
    return this.#snapshot;
  }

  get summarySessionId(): FocusSessionId | null {
    return this.#summarySessionId;
  }

  async start(): Promise<void> {
    await this.#migrateSummaries();
    const [latest, open] = await Promise.all([
      getLatestEndedSession(this.#deps.store),
      getOpenFocusSession(this.#deps.store),
    ]);
    const settings = await getDesktopSettings(this.#deps.store);
    this.#summarySessionId = !open && latest && latest.summaryDismissedAt === null ? latest.id : null;
    this.#summaryOwner = this.#summarySessionId ? (settings.summaryOwner ?? 'main') : null;
    this.#lastBreakChimeKey = breakChimeKey(open, (this.#deps.now?.() ?? new Date()).getTime());
    await this.refresh();
    if (!this.#timer) {
      this.#timer = setInterval(() => void this.tick(), 1000);
    }
  }

  async #migrateSummaries(): Promise<void> {
    const settings = await getDesktopSettings(this.#deps.store);
    if (settings.summaryMigrationDone) return;
    const sessions = await this.#deps.store.focusSessions.list();
    for (const session of sessions) {
      if (session.status === 'ended' && session.summaryDismissedAt === null) {
        await this.#deps.store.focusSessions.save({
          ...session,
          summaryDismissedAt: session.endedAt ?? new Date().toISOString(),
        });
      }
    }
    await saveDesktopSettings(this.#deps.store, { summaryMigrationDone: true });
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
  }

  async tick(): Promise<void> {
    if (this.#ticking) return;
    this.#ticking = true;
    try {
      const now = this.#deps.now?.() ?? new Date();
      const result = await tickFocusInStore(this.#deps.store, now);
      const key = breakChimeKey(result.session, now.getTime());
      if (result.transition === 'break-started') {
        const settings = await getFocusSettings(this.#deps.store);
        this.#deps.onChime({ style: settings.chimeStyle, phase: 'focus-end' });
        this.#deps.onStoreChanged(['focusSessions']);
        if (key) this.#lastBreakChimeKey = key;
      } else if (key && key !== this.#lastBreakChimeKey) {
        this.#lastBreakChimeKey = key;
        const settings = await getFocusSettings(this.#deps.store);
        this.#deps.onChime({ style: settings.chimeStyle, phase: 'break-end' });
      }
      await this.refresh();
    } finally {
      this.#ticking = false;
    }
  }

  async refresh(): Promise<DesktopSnapshot> {
    const store = this.#deps.store;
    const [blocks, tasks, subtasks, goals, session, musicSettings] = await Promise.all([
      store.blocks.list(),
      store.tasks.list(),
      store.subtasks.list(),
      store.goals.list(),
      getOpenFocusSession(store),
      store.musicSettings.get('music'),
    ]);
    let summarySession = this.#summarySessionId ? await store.focusSessions.get(this.#summarySessionId) : null;
    if (summarySession && summarySession.summaryDismissedAt !== null) {
      this.#summarySessionId = null;
      this.#summaryOwner = null;
      summarySession = null;
    }
    if (!summarySession) this.#summaryOwner = null;
    const snapshot = buildDesktopSnapshot({
      session,
      summarySession,
      blocks,
      tasks,
      subtasks,
      goals,
      theme: this.#deps.theme(),
      music: {
        isPlaying: musicSettings?.playing ?? false,
        station: musicSettings?.station ?? null,
        track: musicSettings?.track ?? null,
        volume: musicSettings?.volume ?? 30,
      },
      nowMs: (this.#deps.now?.() ?? new Date()).getTime(),
      widgetVisible: this.#deps.widgetVisible(),
      summaryOwner: this.#summaryOwner,
    });
    this.#snapshot = snapshot;
    this.#deps.onSnapshot(snapshot);
    return snapshot;
  }

  async handleCommand(command: DesktopCommand): Promise<FocusCommandResult> {
    switch (command.type) {
      case 'hideWidget':
      case 'showWidget':
      case 'toggleWidget':
        await this.#deps.onWidgetCommand?.(command);
        await this.refresh();
        return { changed: true, events: [] };
      case 'openSpotlight':
        this.#deps.onOpenSpotlight?.(command.mode);
        return { changed: false, events: [] };
      case 'openMain':
        this.#deps.onOpenMain?.();
        return { changed: false, events: [] };
      case 'quit':
        this.#deps.onQuit?.();
        return { changed: false, events: [] };
      default:
        break;
    }

    const now = this.#deps.now?.() ?? new Date();
    const previousSummaryId = this.#summarySessionId;
    if (command.type === 'finish') {
      this.#summaryOwner = this.#deps.resolveSummaryOwner?.(command) ?? 'main';
    }
    const result = await executeFocusCommand(this.#deps.store, command, { now });
    if (result.summarySessionId) {
      this.#summarySessionId = result.summarySessionId;
      await saveDesktopSettings(this.#deps.store, { summaryOwner: this.#summaryOwner });
    }
    const dismissed = result.events.find((event) => event.type === 'summary-dismissed');
    if (dismissed && dismissed.type === 'summary-dismissed' && dismissed.sessionId === previousSummaryId) {
      this.#summarySessionId = null;
      this.#summaryOwner = null;
      await saveDesktopSettings(this.#deps.store, { summaryOwner: null });
    }
    if (result.events.some((event) => event.type === 'session-started')) {
      if (previousSummaryId) await dismissSessionSummaryInStore(this.#deps.store, previousSummaryId, now);
      this.#summarySessionId = null;
      this.#summaryOwner = null;
      await saveDesktopSettings(this.#deps.store, { summaryOwner: null });
    }
    if (command.type === 'dismissSummary' && command.sessionId === previousSummaryId) {
      this.#summarySessionId = null;
      this.#summaryOwner = null;
      await saveDesktopSettings(this.#deps.store, { summaryOwner: null });
    }
    const collections = COMMAND_COLLECTIONS[command.type];
    if (result.changed && collections) this.#deps.onStoreChanged(collections);
    await this.refresh();
    return result;
  }
}
