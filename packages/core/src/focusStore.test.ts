import { beforeEach, describe, expect, it } from 'vitest';
import { executeFocusCommand } from './commands';
import { dateKeyOfTimestamp } from './date';
import {
  blockSchema,
  defaultDesktopSettings,
  defaultFocusSettings,
  defaultMusicSettings,
  defaultReminderSettings,
  taskSchema,
  type Block,
  type Task,
} from './domain';
import {
  addNoticeInStore,
  addSubtaskInStore,
  deleteSubtaskInStore,
  dismissBlockEndInStore,
  dismissReminderInStore,
  dismissSessionSummaryInStore,
  finishFocusInStore,
  getDesktopSettings,
  getFocusSettings,
  getMusicSettings,
  getOpenFocusSession,
  getReminderSettings,
  markNoticeReadInStore,
  markNotificationPermissionPrimedInStore,
  pauseFocusInStore,
  recordBudgetHeadsUpInStore,
  reorderSubtasksInStore,
  resumeFocusInStore,
  setAutoShowWidgetInStore,
  setBlockRemindersEnabledInStore,
  setChimeStyleInStore,
  setFocusPomodoroInStore,
  setMusicStationInStore,
  setMusicVolumeInStore,
  setReminderLeadInStore,
  setTaskFinishedInStore,
  setUpdateBlockTimesInStore,
  setWidgetMiniInStore,
  startFocusInStore,
  submitSessionAssessmentInStore,
  submitSessionReflectionInStore,
  tickFocusInStore,
  toggleMusicInStore,
  toggleSubtaskInStore,
  updateSessionNotesInStore,
  updateSubtaskTitleInStore,
} from './focusStore';
import { newBlockId, newGoalId, newTaskId } from './ids';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore, type LocalStore } from './store';

const T0 = new Date('2026-12-26T10:00:00.000Z');
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);

let store: LocalStore;

function makeBlock(overrides: Partial<Block> = {}): Block {
  return blockSchema.parse({
    id: newBlockId(),
    title: 'Deep work',
    notes: '',
    type: 'task',
    startTime: '2026-12-26T10:00:00.000Z',
    endTime: '2026-12-26T11:00:00.000Z',
    goalId: null,
    taskId: null,
    isCompleted: false,
    isAllDay: false,
    ritual: null,
    recurrence: null,
    ...overrides,
  });
}

function makeTask(overrides: Partial<Task> = {}): Task {
  return taskSchema.parse({
    id: newTaskId(),
    title: 'Task',
    notes: '',
    goalId: null,
    estimatedMinutes: null,
    deadline: null,
    plannedFor: null,
    plannedOrder: null,
    isHabit: false,
    recurrence: null,
    completedAt: null,
    order: 0,
    createdAt: T0.toISOString(),
    ...overrides,
  });
}

beforeEach(() => {
  store = createLocalStore(new MemoryStorageAdapter());
});

describe('settings defaults', () => {
  it('returns defaults when nothing is saved', async () => {
    expect(await getFocusSettings(store)).toEqual(defaultFocusSettings);
    expect(await getReminderSettings(store)).toEqual(defaultReminderSettings);
    expect(await getMusicSettings(store)).toEqual(defaultMusicSettings);
    expect(await getDesktopSettings(store)).toEqual(defaultDesktopSettings);
    expect(defaultFocusSettings).toMatchObject({
      pomodoro: { enabled: false, workMinutes: 25, breakMinutes: 5 },
      updateBlockTimes: true,
      autoShowWidget: true,
      widgetMini: true,
      chimeStyle: 'chime',
    });
    expect(defaultReminderSettings).toMatchObject({ enabled: true, leadSeconds: 120 });
    expect(defaultMusicSettings).toMatchObject({ volume: 30, station: null, playing: false });
  });

  it('saves focus toggles and chime style', async () => {
    await setUpdateBlockTimesInStore(store, false);
    await setAutoShowWidgetInStore(store, false);
    await setWidgetMiniInStore(store, false);
    await setChimeStyleInStore(store, 'bowl');
    expect(await getFocusSettings(store)).toMatchObject({
      updateBlockTimes: false,
      autoShowWidget: false,
      widgetMini: false,
      chimeStyle: 'bowl',
    });
  });
});

describe('focus session store actions', () => {
  it('starts from a block with the block duration and configured pomodoro', async () => {
    const block = makeBlock();
    await store.blocks.save(block);
    await setFocusPomodoroInStore(store, { enabled: true, workMinutes: 50, breakMinutes: 10 });
    const session = await startFocusInStore(store, { blockId: block.id, now: T0 });
    expect(session.blockId).toBe(block.id);
    expect(session.taskId).toBeNull();
    expect(session.plannedDurationMs).toBe(60 * 60_000);
    expect(session.pomodoro).toEqual({ workMinutes: 50, breakMinutes: 10 });
    expect(await getOpenFocusSession(store)).toEqual(session);
  });

  it('starts from a task with its estimate and links the block task', async () => {
    const task = makeTask({ title: 'Write', estimatedMinutes: 45 });
    const block = makeBlock({ taskId: task.id });
    await store.tasks.save(task);
    await store.blocks.save(block);
    const fromTask = await startFocusInStore(store, { taskId: task.id, now: T0 });
    expect(fromTask.taskId).toBe(task.id);
    expect(fromTask.plannedDurationMs).toBe(45 * 60_000);
    expect(fromTask.pomodoro).toBeNull();

    const fromBlock = await startFocusInStore(store, { blockId: block.id, now: T0 });
    expect(fromBlock.taskId).toBe(task.id);
    expect(fromBlock.plannedDurationMs).toBe(60 * 60_000);
  });

  it('finishes an existing open session before starting a new one', async () => {
    const first = makeBlock({ title: 'First' });
    const second = makeBlock({ title: 'Second' });
    await store.blocks.save(first);
    await store.blocks.save(second);
    const started = await startFocusInStore(store, { blockId: first.id, now: T0 });
    const next = await startFocusInStore(store, { blockId: second.id, now: at(10) });
    expect(next.id).not.toBe(started.id);
    const sessions = await store.focusSessions.list();
    const ended = sessions.find((session) => session.id === started.id);
    expect(ended?.status).toBe('ended');
    expect(ended?.actualFocusDurationMs).toBe(10 * 60_000);
    expect((await store.blocks.get(first.id))?.isCompleted).toBe(true);
  });

  it('pauses and resumes', async () => {
    const block = makeBlock();
    await store.blocks.save(block);
    await startFocusInStore(store, { blockId: block.id, now: T0 });
    const paused = await pauseFocusInStore(store, at(5));
    expect(paused?.status).toBe('paused');
    const resumed = await resumeFocusInStore(store, at(8));
    expect(resumed?.status).toBe('active');
    expect(resumed?.pauses[0]?.resumedAt).toBe(at(8).toISOString());
  });

  it('auto-starts a break on tick when the work stretch ends', async () => {
    const block = makeBlock();
    await store.blocks.save(block);
    await setFocusPomodoroInStore(store, { enabled: true, workMinutes: 25, breakMinutes: 5 });
    await startFocusInStore(store, { blockId: block.id, now: T0 });
    const before = await tickFocusInStore(store, at(24));
    expect(before.transition).toBeNull();
    const after = await tickFocusInStore(store, at(25));
    expect(after.transition).toBe('break-started');
    expect(after.session?.status).toBe('paused');
    expect(after.session?.pauses[0]).toMatchObject({ reason: 'break', breakEndsAt: at(30).toISOString() });
    const again = await tickFocusInStore(store, at(26));
    expect(again.transition).toBeNull();
  });

  it('finishes a session, marks the block done and moves it to the actual focus time', async () => {
    const block = makeBlock({ startTime: '2026-12-26T13:00:00.000Z', endTime: '2026-12-26T14:30:00.000Z' });
    await store.blocks.save(block);
    await startFocusInStore(store, { blockId: block.id, now: T0 });
    await pauseFocusInStore(store, at(20));
    await resumeFocusInStore(store, at(25));
    const result = await finishFocusInStore(store, { now: at(50) });
    expect(result?.session.status).toBe('ended');
    expect(result?.session.actualFocusDurationMs).toBe(45 * 60_000);
    expect(result?.session.focusQuality).toBe(47);
    expect(result?.session.label).toBe('Deep work');
    expect(result?.block?.isCompleted).toBe(true);
    expect(result?.block?.startTime).toBe(T0.toISOString());
    expect(result?.block?.endTime).toBe(at(45).toISOString());
    expect(await getOpenFocusSession(store)).toBeNull();
    expect(await finishFocusInStore(store, { now: at(60) })).toBeNull();
  });

  it('keeps block times when updateBlockTimes is off', async () => {
    const block = makeBlock();
    await store.blocks.save(block);
    await setUpdateBlockTimesInStore(store, false);
    await startFocusInStore(store, { blockId: block.id, now: T0 });
    const result = await finishFocusInStore(store, { now: at(30) });
    expect(result?.block?.isCompleted).toBe(true);
    expect(result?.block?.startTime).toBe(block.startTime);
    expect(result?.block?.endTime).toBe(block.endTime);
  });

  it('updates the open session when the pomodoro preference changes', async () => {
    const block = makeBlock();
    await store.blocks.save(block);
    await startFocusInStore(store, { blockId: block.id, now: T0 });
    await setFocusPomodoroInStore(store, { enabled: true, workMinutes: 25, breakMinutes: 5 });
    expect((await getOpenFocusSession(store))?.pomodoro).toEqual({ workMinutes: 25, breakMinutes: 5 });
    await setFocusPomodoroInStore(store, { enabled: false, workMinutes: 25, breakMinutes: 5 });
    expect((await getOpenFocusSession(store))?.pomodoro).toBeNull();
  });

  it('records task finished, assessment, reflection and summary dismissal', async () => {
    const task = makeTask({ title: 'Write report' });
    const block = makeBlock({ taskId: task.id });
    await store.tasks.save(task);
    await store.blocks.save(block);
    const started = await startFocusInStore(store, { blockId: block.id, now: T0 });
    const finished = await finishFocusInStore(store, { now: at(30) });
    const sessionId = finished!.session.id;

    await setTaskFinishedInStore(store, sessionId, true, at(31));
    expect((await store.tasks.get(task.id))?.completedAt).toBe(at(31).toISOString());
    expect((await store.focusSessions.get(sessionId))?.taskFinished).toBe(true);
    await setTaskFinishedInStore(store, sessionId, false, at(32));
    expect((await store.tasks.get(task.id))?.completedAt).toBeNull();

    await submitSessionAssessmentInStore(store, sessionId, { rating: 'down', feedback: 'Missed a break' });
    expect((await store.focusSessions.get(sessionId))?.assessment).toEqual({ rating: 'down', feedback: 'Missed a break' });

    await submitSessionReflectionInStore(store, sessionId, { energyRating: 'energizing', reflection: 'Good flow' });
    expect((await store.focusSessions.get(sessionId))?.energyRating).toBe('energizing');
    expect((await store.focusSessions.get(sessionId))?.reflection).toBe('Good flow');
    expect((await store.blocks.get(block.id))?.energyRating).toBe('energizing');
    expect((await store.blocks.get(block.id))?.reflection).toBe('Good flow');

    await dismissSessionSummaryInStore(store, sessionId, at(33));
    expect((await store.focusSessions.get(sessionId))?.summaryDismissedAt).toBe(at(33).toISOString());
    expect(started.id).toBe(sessionId);
  });

  it('does not complete a recurring non-habit task from the summary', async () => {
    const task = makeTask({ title: 'Recurring', recurrence: 'FREQ=DAILY' });
    await store.tasks.save(task);
    const started = await startFocusInStore(store, { taskId: task.id, now: T0 });
    await finishFocusInStore(store, { now: at(10) });
    await setTaskFinishedInStore(store, started.id, true, at(11));
    expect((await store.tasks.get(task.id))?.completedAt).toBeNull();
    expect((await store.focusSessions.get(started.id))?.taskFinished).toBe(true);
  });

  it('dismisses the block-ended prompt and updates notes on the task or block', async () => {
    const task = makeTask({ title: 'Write' });
    const block = makeBlock({ taskId: task.id });
    await store.tasks.save(task);
    await store.blocks.save(block);
    const started = await startFocusInStore(store, { blockId: block.id, now: T0 });
    await dismissBlockEndInStore(store, started.id);
    expect((await store.focusSessions.get(started.id))?.blockEndDismissed).toBe(true);
    await updateSessionNotesInStore(store, started.id, 'Task notes');
    expect((await store.tasks.get(task.id))?.notes).toBe('Task notes');

    const blockOnly = makeBlock({ title: 'Event', type: 'event' });
    await store.blocks.save(blockOnly);
    const second = await startFocusInStore(store, { blockId: blockOnly.id, now: T0 });
    await updateSessionNotesInStore(store, second.id, 'Block notes');
    expect((await store.blocks.get(blockOnly.id))?.notes).toBe('Block notes');
  });

  it('manages subtasks from the widget', async () => {
    const task = makeTask({ title: 'Write' });
    await store.tasks.save(task);
    const first = await addSubtaskInStore(store, task.id, 'One');
    const second = await addSubtaskInStore(store, task.id, 'Two');
    expect([first.order, second.order]).toEqual([0, 1]);
    await toggleSubtaskInStore(store, first.id, at(1));
    expect((await store.subtasks.get(first.id))?.completedAt).toBe(at(1).toISOString());
    await updateSubtaskTitleInStore(store, second.id, 'Two edited');
    expect((await store.subtasks.get(second.id))?.title).toBe('Two edited');
    await reorderSubtasksInStore(store, task.id, [second.id, first.id]);
    expect((await store.subtasks.get(second.id))?.order).toBe(0);
    expect((await store.subtasks.get(first.id))?.order).toBe(1);
    await deleteSubtaskInStore(store, first.id);
    expect(await store.subtasks.get(first.id)).toBeNull();
  });
});

describe('music settings store actions', () => {
  it('selects a station, toggles playback, clamps volume and turns off', async () => {
    expect(await setMusicStationInStore(store, 'lofi', 'jazzhop')).toMatchObject({
      station: 'lofi',
      track: 'jazzhop',
      playing: true,
      volume: 30,
    });
    expect((await toggleMusicInStore(store)).playing).toBe(false);
    expect((await toggleMusicInStore(store)).playing).toBe(true);
    expect((await setMusicVolumeInStore(store, 150)).volume).toBe(100);
    expect((await setMusicVolumeInStore(store, -5)).volume).toBe(0);
    expect(await setMusicStationInStore(store, null)).toMatchObject({ station: null, track: null, playing: false });
    expect((await toggleMusicInStore(store)).playing).toBe(false);
  });
});

describe('reminder, notice and desktop settings store actions', () => {
  it('dismisses reminders per day and rolls over', async () => {
    await dismissReminderInStore(store, 'block:1', T0);
    expect((await getReminderSettings(store)).dismissed).toEqual({ day: '2026-12-26', keys: ['block:1'] });
    await dismissReminderInStore(store, 'block:2', T0);
    expect((await getReminderSettings(store)).dismissed.keys).toEqual(['block:1', 'block:2']);
    await dismissReminderInStore(store, 'block:3', new Date('2026-12-27T10:00:00.000Z'));
    expect((await getReminderSettings(store)).dismissed).toEqual({ day: '2026-12-27', keys: ['block:3'] });
    expect((await setBlockRemindersEnabledInStore(store, false)).enabled).toBe(false);
    expect((await setReminderLeadInStore(store, 9999)).leadSeconds).toBe(3600);
  });

  it('adds notices and marks them read', async () => {
    const notice = await addNoticeInStore(store, {
      type: 'writing_report',
      title: 'Your weekly report is ready',
      body: 'See how your week went.',
      route: '/journal',
      now: T0,
    });
    expect(notice.readAt).toBeNull();
    const read = await markNoticeReadInStore(store, notice.id, at(5));
    expect(read?.readAt).toBe(at(5).toISOString());
  });

  it('primes notifications once and records budget heads-ups once per day', async () => {
    expect((await markNotificationPermissionPrimedInStore(store)).notificationPermissionPrimed).toBe(true);
    await recordBudgetHeadsUpInStore(store, 'budget:reddit', T0);
    await recordBudgetHeadsUpInStore(store, 'budget:reddit', T0);
    expect((await getDesktopSettings(store)).budgetHeadsUp).toEqual({ day: '2026-12-26', keys: ['budget:reddit'] });
    await recordBudgetHeadsUpInStore(store, 'budget:reddit', new Date('2026-12-27T10:00:00.000Z'));
    expect((await getDesktopSettings(store)).budgetHeadsUp).toEqual({ day: '2026-12-27', keys: ['budget:reddit'] });
  });
});

describe('executeFocusCommand', () => {
  it('starts, pauses, resumes and finishes with events', async () => {
    const block = makeBlock();
    await store.blocks.save(block);
    const started = await executeFocusCommand(store, { type: 'startBlock', blockId: block.id }, { now: T0 });
    expect(started.changed).toBe(true);
    expect(started.events[0]).toEqual({ type: 'session-started', sessionId: started.session!.id });

    const paused = await executeFocusCommand(store, { type: 'pause' }, { now: at(5) });
    expect(paused.session?.status).toBe('paused');
    const resumed = await executeFocusCommand(store, { type: 'resume' }, { now: at(6) });
    expect(resumed.session?.status).toBe('active');
    const finished = await executeFocusCommand(store, { type: 'finish', origin: 'tray' }, { now: at(10) });
    expect(finished.summarySessionId).toBe(started.session!.id);
    expect(finished.events).toEqual([{ type: 'session-ended', sessionId: started.session!.id }]);

    const dismissed = await executeFocusCommand(
      store,
      { type: 'dismissSummary', sessionId: started.session!.id },
      { now: at(11) },
    );
    expect(dismissed.events).toEqual([{ type: 'summary-dismissed', sessionId: started.session!.id }]);
  });

  it('handles settings, music, reminders and notices', async () => {
    await executeFocusCommand(store, { type: 'setPomodoro', pref: { enabled: true, workMinutes: 90, breakMinutes: 15 } });
    expect((await getFocusSettings(store)).pomodoro).toEqual({ enabled: true, workMinutes: 90, breakMinutes: 15 });
    await executeFocusCommand(store, { type: 'toggleBlockReminders' });
    expect((await getReminderSettings(store)).enabled).toBe(false);
    await executeFocusCommand(store, { type: 'toggleAutoShow' });
    await executeFocusCommand(store, { type: 'toggleWidgetMini' });
    expect(await getFocusSettings(store)).toMatchObject({ autoShowWidget: false, widgetMini: false });
    await executeFocusCommand(store, { type: 'setChimeStyle', style: 'glass' });
    expect((await getFocusSettings(store)).chimeStyle).toBe('glass');
    await executeFocusCommand(store, { type: 'selectStation', station: 'ambient' });
    expect(await getMusicSettings(store)).toMatchObject({ station: 'ambient', playing: true });
    await executeFocusCommand(store, { type: 'toggleMusic' });
    expect((await getMusicSettings(store)).playing).toBe(false);
    await executeFocusCommand(store, { type: 'setMusicVolume', volume: 55 });
    expect((await getMusicSettings(store)).volume).toBe(55);
    await executeFocusCommand(store, { type: 'dismissReminder', key: 'block:9' }, { now: T0 });
    expect((await getReminderSettings(store)).dismissed.keys).toEqual(['block:9']);
    const notice = await addNoticeInStore(store, { type: 'coach_reminder', title: 'Check in', body: 'Ready?', now: T0 });
    await executeFocusCommand(store, { type: 'markNoticeRead', noticeId: notice.id }, { now: at(1) });
    expect((await store.notices.get(notice.id))?.readAt).toBe(at(1).toISOString());
    await executeFocusCommand(store, { type: 'setReminderLead', leadSeconds: 300 });
    expect((await getReminderSettings(store)).leadSeconds).toBe(300);
  });

  it('ignores window-only commands', async () => {
    const result = await executeFocusCommand(store, { type: 'openMain' });
    expect(result).toEqual({ changed: false, events: [] });
    const unknownGoal = newGoalId();
    expect(unknownGoal).toBeTruthy();
  });
});

describe('focus session edge cases', () => {
  it('finishes only the focused occurrence of a recurring block', async () => {
    const series = makeBlock({ title: 'Daily standup', recurrence: 'FREQ=DAILY' });
    await store.blocks.save(series);
    const occurrenceDate = dateKeyOfTimestamp(series.startTime);
    const started = await startFocusInStore(store, {
      blockId: series.id,
      occurrenceDate,
      now: T0,
    });
    expect(started.occurrenceDate).toBe(occurrenceDate);
    const result = await finishFocusInStore(store, { now: at(30) });
    expect(result?.block?.id).not.toBe(series.id);
    expect(result?.block).toMatchObject({
      isCompleted: true,
      recurrence: null,
      startTime: T0.toISOString(),
      endTime: at(30).toISOString(),
    });
    expect(result?.session.blockId).toBe(result?.block?.id);
    const storedSeries = await store.blocks.get(series.id);
    expect(storedSeries?.isCompleted).toBe(false);
    expect(storedSeries?.recurrenceExceptions).toEqual([occurrenceDate]);
    expect(storedSeries?.startTime).toBe(series.startTime);
    const blocks = await store.blocks.list();
    expect(blocks).toHaveLength(2);
  });

  it('keeps the series untouched when updateBlockTimes is off', async () => {
    const series = makeBlock({ title: 'Daily standup', recurrence: 'FREQ=DAILY' });
    await store.blocks.save(series);
    const occurrenceDate = dateKeyOfTimestamp(series.startTime);
    await setUpdateBlockTimesInStore(store, false);
    await startFocusInStore(store, { blockId: series.id, occurrenceDate, now: T0 });
    const result = await finishFocusInStore(store, { now: at(30) });
    expect(result?.block).toMatchObject({
      isCompleted: true,
      startTime: series.startTime,
      endTime: series.endTime,
    });
    expect((await store.blocks.get(series.id))?.recurrenceExceptions).toEqual([occurrenceDate]);
  });

  it('leaves the series untouched when the focused occurrence was already split', async () => {
    const series = makeBlock({ title: 'Daily standup', recurrence: 'FREQ=DAILY' });
    await store.blocks.save(series);
    const occurrenceDate = dateKeyOfTimestamp(series.startTime);
    await startFocusInStore(store, { blockId: series.id, occurrenceDate, now: T0 });
    const single = makeBlock({
      title: series.title,
      startTime: T0.toISOString(),
      endTime: at(60).toISOString(),
    });
    await store.blocks.save(single);
    await store.blocks.save({ ...series, recurrenceExceptions: [occurrenceDate] });
    const result = await finishFocusInStore(store, { now: at(30) });
    expect(result?.block?.id).toBe(single.id);
    expect(result?.block?.isCompleted).toBe(true);
    expect(result?.session.blockId).toBe(single.id);
    const storedSeries = await store.blocks.get(series.id);
    expect(storedSeries?.isCompleted).toBe(false);
    expect(storedSeries?.startTime).toBe(series.startTime);
    expect(storedSeries?.endTime).toBe(series.endTime);
    expect(storedSeries?.recurrenceExceptions).toEqual([occurrenceDate]);
  });

  it('splits the occurrence when a recurring session has no occurrenceDate', async () => {
    const series = makeBlock({ title: 'Daily standup', recurrence: 'FREQ=DAILY' });
    await store.blocks.save(series);
    const occurrenceDate = dateKeyOfTimestamp(series.startTime);
    const started = await startFocusInStore(store, { blockId: series.id, now: T0 });
    expect(started.occurrenceDate).toBeNull();
    const result = await finishFocusInStore(store, { now: at(30) });
    expect(result?.block?.recurrence).toBeNull();
    expect(result?.block?.isCompleted).toBe(true);
    const storedSeries = await store.blocks.get(series.id);
    expect(storedSeries?.isCompleted).toBe(false);
    expect(storedSeries?.recurrenceExceptions).toEqual([occurrenceDate]);
  });

  it('writes reflection and block notes to the split occurrence, not the series', async () => {
    const series = makeBlock({ title: 'Daily standup', recurrence: 'FREQ=DAILY' });
    await store.blocks.save(series);
    const occurrenceDate = dateKeyOfTimestamp(series.startTime);
    await startFocusInStore(store, { blockId: series.id, occurrenceDate, now: T0 });
    const finished = await finishFocusInStore(store, { now: at(30) });
    const singleId = finished?.block?.id;
    expect(singleId).toBeTruthy();
    await submitSessionReflectionInStore(store, finished!.session.id, {
      energyRating: 'energizing',
      reflection: 'Focused',
    });
    const single = await store.blocks.get(singleId!);
    expect(single?.reflection).toBe('Focused');
    expect(single?.energyRating).toBe('energizing');
    const storedSeries = await store.blocks.get(series.id);
    expect(storedSeries?.reflection).toBeNull();
    expect(storedSeries?.energyRating).toBeNull();
    await updateSessionNotesInStore(store, finished!.session.id, 'Occurrence notes');
    expect((await store.blocks.get(singleId!))?.notes).toBe('Occurrence notes');
    expect((await store.blocks.get(series.id))?.notes).toBe(series.notes);
  });

  it('rejects unknown, all-day and protected blocks without touching the open session', async () => {
    const block = makeBlock();
    await store.blocks.save(block);
    const open = await startFocusInStore(store, { blockId: block.id, now: T0 });
    await expect(startFocusInStore(store, { blockId: newBlockId(), now: at(5) })).rejects.toThrow('Unknown block');
    await expect(startFocusInStore(store, { taskId: newTaskId(), now: at(5) })).rejects.toThrow('Unknown task');
    const allDay = makeBlock({ isAllDay: true, startTime: '2026-12-26T00:00:00.000Z', endTime: '2026-12-27T00:00:00.000Z' });
    const protectedBlock = makeBlock({ type: 'protected' });
    await store.blocks.save(allDay);
    await store.blocks.save(protectedBlock);
    await expect(startFocusInStore(store, { blockId: allDay.id, now: at(5) })).rejects.toThrow('Block cannot be focused');
    await expect(startFocusInStore(store, { blockId: protectedBlock.id, now: at(5) })).rejects.toThrow(
      'Block cannot be focused',
    );
    expect((await getOpenFocusSession(store))?.id).toBe(open.id);
    const command = await executeFocusCommand(store, { type: 'startBlock', blockId: newBlockId() }, { now: at(5) });
    expect(command).toEqual({ changed: false, events: [] });
    expect((await getOpenFocusSession(store))?.id).toBe(open.id);
  });

  it('falls back to the task estimate when a block has no positive duration', async () => {
    const task = makeTask({ title: 'Write', estimatedMinutes: 45 });
    const block = makeBlock({ taskId: task.id, startTime: '2026-12-26T10:00:00.000Z', endTime: '2026-12-26T10:00:00.000Z' });
    await store.tasks.save(task);
    await store.blocks.save(block);
    const session = await startFocusInStore(store, { blockId: block.id, now: T0 });
    expect(session.plannedDurationMs).toBe(45 * 60_000);
  });

  it('does not complete a habit through the focus summary command', async () => {
    const task = makeTask({ title: 'Meditate', isHabit: true, recurrence: 'FREQ=DAILY' });
    await store.tasks.save(task);
    const started = await startFocusInStore(store, { taskId: task.id, now: T0 });
    await finishFocusInStore(store, { now: at(10) });
    await setTaskFinishedInStore(store, started.id, true, at(11));
    expect((await store.tasks.get(task.id))?.completedAt).toBeNull();
    expect((await store.focusSessions.get(started.id))?.taskFinished).toBe(true);
  });
});
