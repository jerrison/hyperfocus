import { createMemoryHistory } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  MemoryStorageAdapter,
  addDays,
  createBlock,
  createLocalStore,
  seedSampleData,
  startOfWeek,
  toDateKey,
  type Block,
  type Task,
} from '@superfocus/core';
import { App } from './App';
import { createAppRouter } from './router';
import { useUiStore } from './state/uiStore';
import { seedCompletedOnboarding } from './test/helpers';

function renderApp(options: { storage?: MemoryStorageAdapter } = {}) {
  const storage = options.storage ?? new MemoryStorageAdapter();
  seedCompletedOnboarding(storage);
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/'] }) });
  render(<App router={router} storage={storage} environment={{ platform: 'darwin' }} />);
  return { router, storage };
}

const todayKey = () => toDateKey(new Date());

async function listBlocks(storage: MemoryStorageAdapter): Promise<Block[]> {
  return (await storage.list('blocks')) as unknown as Block[];
}

async function listTasks(storage: MemoryStorageAdapter): Promise<Task[]> {
  return (await storage.list('tasks')) as unknown as Task[];
}

function columnFor(dateKey: string): Element {
  const column = document.querySelector(`[data-date="${dateKey}"]`);
  if (!column) throw new Error(`No column for ${dateKey}`);
  return column;
}

beforeEach(() => {
  useUiStore.setState({
    theme: 'light',
    view: 'day',
    currentDate: toDateKey(new Date()),
    railCollapsed: false,
    railWidth: 224,
    rightPanelVisible: true,
    selectedBlockId: null,
    selectedOccurrenceDate: null,
    selectedGoalId: null,
    allDayCollapsed: false,
    selectedTaskId: null,
    tasksShowCompleted: false,
    showArchivedGoals: false,
    seasonFlow: null,
    hoveredSlot: null,
    hoveredBlock: null,
    hoveredStackTaskId: null,
    blockClipboard: null,
    stackRowCollapsed: false,
  });
  document.documentElement.classList.remove('dark');
  document.documentElement.removeAttribute('data-theme');
});

describe('Calendar context menu', () => {
  it('creates a task with a deadline from a time slot', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const today = todayKey();

    fireEvent.contextMenu(columnFor(today), { clientX: 120, clientY: 10 * 72 });
    const menu = await screen.findByTestId('context-menu');
    expect(within(menu).getByRole('menuitem', { name: 'New block' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'New task with deadline' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'New daily sync' })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: 'New weekly sync' })).toBeInTheDocument();

    fireEvent.click(within(menu).getByRole('menuitem', { name: 'New task with deadline' }));
    await screen.findByRole('region', { name: 'Tasks' });
    await waitFor(async () => {
      const tasks = await listTasks(storage);
      const created = tasks.find((task) => task.title === 'New task');
      expect(created?.deadline).toBe(today);
    });
  });

  it('creates daily and weekly sync ritual blocks from a time slot', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const today = todayKey();

    fireEvent.contextMenu(columnFor(today), { clientX: 120, clientY: 10 * 72 });
    fireEvent.click(within(await screen.findByTestId('context-menu')).getByRole('menuitem', { name: 'New daily sync' }));
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      const ritual = blocks.find((block) => block.ritual === 'dailySync');
      expect(ritual?.type).toBe('ritual');
      expect(ritual?.recurrence).toBe('FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR');
      expect(ritual?.excludedFromFocusScore).toBe(true);
      expect(new Date(ritual!.endTime).getTime() - new Date(ritual!.startTime).getTime()).toBe(30 * 60_000);
    });

    fireEvent.contextMenu(columnFor(today), { clientX: 120, clientY: 10 * 72 });
    fireEvent.click(within(await screen.findByTestId('context-menu')).getByRole('menuitem', { name: 'New weekly sync' }));
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      const ritual = blocks.find((block) => block.ritual === 'weeklySync');
      expect(ritual?.type).toBe('ritual');
      expect(ritual?.recurrence).toBe('FREQ=WEEKLY');
    });
  });

  it('duplicates and deletes a block from its context menu', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const today = todayKey();

    const card = await screen.findByRole('button', { name: /^lunch,/ });
    fireEvent.contextMenu(card, { clientX: 100, clientY: 100 });
    const menu = await screen.findByTestId('context-menu');
    expect(within(menu).getByRole('menuitem', { name: /Copy block/ })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitem', { name: /Duplicate to next day/ })).toBeInTheDocument();
    fireEvent.click(within(menu).getByRole('menuitem', { name: /Duplicate to next day/ }));

    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      const copy = blocks.find((block) => block.title === 'lunch' && block.recurrence === null);
      expect(copy).toBeTruthy();
      expect(toDateKey(new Date(copy!.startTime))).toBe(addDays(today, 1));
    });

    fireEvent.contextMenu(await screen.findByRole('button', { name: /^lunch,/ }), { clientX: 100, clientY: 100 });
    fireEvent.click(
      within(await screen.findByTestId('context-menu')).getByRole('menuitem', { name: /Delete repeating block/ }),
    );
    const dialog = await screen.findByTestId('recurrence-scope-dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /This occurrence/ }));
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      const series = blocks.find((block) => block.title === 'lunch' && block.recurrence === 'FREQ=DAILY');
      expect(series?.recurrenceExceptions).toContain(today);
    });
  });
});

describe('Calendar context menu deletion', () => {
  it('deletes a non-recurring block with the delete toast', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const today = todayKey();

    fireEvent.doubleClick(columnFor(today), { clientY: 16 * 72 });
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      expect(blocks.some((block) => block.title === 'New block')).toBe(true);
    });

    fireEvent.contextMenu(await screen.findByRole('button', { name: /^New block,/ }), { clientX: 100, clientY: 100 });
    fireEvent.click(within(await screen.findByTestId('context-menu')).getByRole('menuitem', { name: /Delete block/ }));
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      expect(blocks.some((block) => block.title === 'New block')).toBe(false);
    });
    expect(await screen.findByText('Deleted block.')).toBeInTheDocument();
  });
});

describe('Calendar keyboard editing', () => {
  it('ignores calendar shortcuts while the context menu is open', async () => {
    renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const today = todayKey();
    expect(useUiStore.getState().view).toBe('day');

    fireEvent.contextMenu(columnFor(today), { clientX: 120, clientY: 10 * 72 });
    await screen.findByTestId('context-menu');
    fireEvent.keyDown(document.body, { key: 'w' });
    expect(useUiStore.getState().view).toBe('day');

    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('context-menu')).toBeNull());
    fireEvent.keyDown(document.body, { key: 'w' });
    expect(useUiStore.getState().view).toBe('week');
  });

  it('does not toggle or delete the selected block when Enter or Backspace is pressed on a focused button', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(await screen.findByRole('button', { name: /^lunch,/ }));
    const detail = await screen.findByRole('region', { name: 'Block detail' });
    const startButton = within(detail).getByRole('button', { name: 'Start focus' });
    startButton.focus();
    fireEvent.keyDown(startButton, { key: 'Enter' });
    fireEvent.keyDown(startButton, { key: 'Backspace' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const blocks = await listBlocks(storage);
    const lunch = blocks.find((block) => block.title === 'lunch');
    expect(lunch).toBeTruthy();
    expect(lunch?.isCompleted).toBe(false);
  });

  it('clears the hovered block when the date changes', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });

    const card = (await screen.findByRole('button', { name: /^lunch,/ })).closest('[data-block-id]') as HTMLElement;
    fireEvent.pointerEnter(card);
    expect(useUiStore.getState().hoveredBlock?.blockId).toBeTruthy();
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    await waitFor(() => expect(useUiStore.getState().hoveredBlock).toBeNull());
    fireEvent.keyDown(window, { key: 'u' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const blocks = await listBlocks(storage);
    expect(blocks.some((block) => block.title === 'lunch')).toBe(true);
  });

  it('completes a habit on its planned date from a week-view Stack chip', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    const today = todayKey();
    await seedSampleData(store, today);
    const monday = startOfWeek(today);
    const otherDay = today === monday ? addDays(monday, 1) : monday;
    const run = (await listTasks(storage)).find((task) => task.title === 'Morning run') as Task;
    await store.tasks.save({
      ...run,
      plannedFor: otherDay,
      completedAt: null,
      completionDates: [],
    });

    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    act(() => useUiStore.setState({ view: 'week', currentDate: today }));
    const chip = () => document.querySelector(`[data-stack-task-id="${run.id}"]`) as HTMLElement | null;
    await waitFor(() => expect(chip()).not.toBeNull());
    fireEvent.mouseEnter(chip()!);
    fireEvent.keyDown(window, { key: 'Enter' });
    await waitFor(async () => {
      const tasks = await listTasks(storage);
      expect(tasks.find((task) => task.id === run.id)?.completionDates).toContain(otherDay);
    });
    const tasks = await listTasks(storage);
    expect(tasks.find((task) => task.id === run.id)?.completionDates).not.toContain(today);
  });

  it('selects the focused block instead of toggling the previously selected block on Enter', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const seedMonday = startOfWeek(todayKey());
    act(() => useUiStore.setState({ currentDate: seedMonday }));

    fireEvent.click(await screen.findByRole('button', { name: /^lunch,/ }));
    const backtest = await screen.findByRole('button', { name: /^Backtest PMT strategy v2,/ });
    backtest.focus();
    fireEvent.keyDown(backtest, { key: 'Enter' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const blocks = await listBlocks(storage);
    expect(blocks.find((block) => block.title === 'lunch')?.isCompleted).toBe(false);
  });

  it('does not unpin a non-task block with the u shortcut', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(await screen.findByRole('button', { name: /^lunch,/ }));
    fireEvent.keyDown(window, { key: 'u' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const blocks = await listBlocks(storage);
    expect(blocks.some((block) => block.title === 'lunch')).toBe(true);
    expect(useUiStore.getState().selectedBlockId).not.toBeNull();
  });

  it('clears the hovered Stack task when its chip unmounts after pinning', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    const today = todayKey();
    await seedSampleData(store, today);
    const base = (await listTasks(storage))[0]!;
    const task: Task = {
      ...base,
      id: crypto.randomUUID() as Task['id'],
      title: 'Pin once task',
      goalId: null,
      milestoneId: null,
      plannedFor: today,
      plannedOrder: 50,
      completedAt: null,
      deadline: null,
      isHabit: false,
      recurrence: null,
      completionDates: [],
    };
    await store.tasks.save(task);

    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    const chip = () => document.querySelector(`[data-stack-task-id="${task.id}"]`) as HTMLElement | null;
    await waitFor(() => expect(chip()).not.toBeNull());
    fireEvent.mouseEnter(chip()!);
    expect(useUiStore.getState().hoveredStackTaskId).toBe(task.id);

    fireEvent.keyDown(window, { key: 'p' });
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      expect(blocks.filter((block) => block.taskId === task.id)).toHaveLength(1);
    });
    await waitFor(() => expect(chip()).toBeNull());
    await waitFor(() => expect(useUiStore.getState().hoveredStackTaskId).toBeNull());

    fireEvent.keyDown(window, { key: 'p' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const blocks = await listBlocks(storage);
    expect(blocks.filter((block) => block.taskId === task.id)).toHaveLength(1);
  });

  it('styles completed Stack chips and ignores scheduling and focus shortcuts on them', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    const today = todayKey();
    await seedSampleData(store, today);
    const base = (await listTasks(storage))[0]!;
    const task: Task = {
      ...base,
      id: crypto.randomUUID() as Task['id'],
      title: 'Finished stack task',
      goalId: null,
      milestoneId: null,
      plannedFor: today,
      plannedOrder: 50,
      completedAt: null,
      deadline: null,
      isHabit: false,
      recurrence: null,
      completionDates: [],
    };
    await store.tasks.save(task);

    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    const chip = () => document.querySelector(`[data-stack-task-id="${task.id}"]`) as HTMLElement | null;
    await waitFor(() => expect(chip()).not.toBeNull());
    fireEvent.mouseEnter(chip()!);
    fireEvent.keyDown(window, { key: 'Enter' });
    await waitFor(async () => {
      const tasks = await listTasks(storage);
      expect(tasks.find((item) => item.id === task.id)?.completedAt).not.toBeNull();
    });
    await waitFor(() => expect(chip()?.className).toContain('line-through'));

    fireEvent.mouseEnter(chip()!);
    fireEvent.keyDown(window, { key: 'p' });
    fireEvent.keyDown(window, { key: 'f' });
    await new Promise((resolve) => setTimeout(resolve, 20));
    const blocks = await listBlocks(storage);
    expect(blocks.some((block) => block.taskId === task.id)).toBe(false);
    expect(screen.queryByRole('region', { name: 'Focus timer' })).not.toBeInTheDocument();

    fireEvent.contextMenu(chip()!, { clientX: 100, clientY: 100 });
    const menu = await screen.findByTestId('context-menu');
    expect(within(menu).getByRole('menuitem', { name: /Pin to calendar/ })).toBeDisabled();
    expect(within(menu).getByRole('menuitem', { name: /Start focus/ })).toBeDisabled();
  });

  it('copies a block and pastes it at the hovered hour', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const today = todayKey();

    fireEvent.click(await screen.findByRole('button', { name: /^lunch,/ }));
    fireEvent.keyDown(window, { key: 'c', metaKey: true });
    fireEvent.pointerMove(columnFor(today), { clientY: 16 * 72 });
    fireEvent.keyDown(window, { key: 'v', metaKey: true });

    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      const copies = blocks.filter((block) => block.title === 'lunch' && block.recurrence === null);
      expect(copies).toHaveLength(1);
      const start = new Date(copies[0]!.startTime);
      const end = new Date(copies[0]!.endTime);
      expect(toDateKey(start)).toBe(today);
      expect(start.getHours()).toBe(16);
      expect(start.getMinutes()).toBe(0);
      expect(end.getHours()).toBe(17);
      expect(end.getMinutes()).toBe(15);
    });
  });

  it('duplicates the selected block to the next day with mod+d', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const today = todayKey();

    fireEvent.click(await screen.findByRole('button', { name: /^lunch,/ }));
    fireEvent.keyDown(window, { key: 'd', metaKey: true });

    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      const copy = blocks.find((block) => block.title === 'lunch' && block.recurrence === null);
      expect(copy).toBeTruthy();
      const start = new Date(copy!.startTime);
      expect(toDateKey(start)).toBe(addDays(today, 1));
      expect(start.getHours()).toBe(11);
      expect(start.getMinutes()).toBe(15);
    });
  });

  it('undoes and redoes block creation', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const today = todayKey();

    fireEvent.doubleClick(columnFor(today), { clientY: 16 * 72 });
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      expect(blocks.some((block) => block.title === 'New block')).toBe(true);
    });

    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      expect(blocks.some((block) => block.title === 'New block')).toBe(false);
    });

    fireEvent.keyDown(window, { key: 'z', metaKey: true, shiftKey: true });
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      expect(blocks.some((block) => block.title === 'New block')).toBe(true);
    });
  });

  it('pins, completes, removes, and starts focus on hovered Stack tasks', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    const today = todayKey();
    await seedSampleData(store, today);
    const base = (await listTasks(storage))[0]!;
    const makeTask = (title: string, order: number): Task => ({
      ...base,
      id: crypto.randomUUID() as Task['id'],
      title,
      plannedFor: today,
      plannedOrder: order,
      completedAt: null,
      deadline: null,
      isHabit: false,
      recurrence: null,
      completionDates: [],
    });
    const pinTask = makeTask('Stack pin task', 10);
    const doneTask = makeTask('Stack done task', 11);
    const removeTask = makeTask('Stack remove task', 12);
    const focusTask = makeTask('Stack focus task', 13);
    for (const task of [pinTask, doneTask, removeTask, focusTask]) await store.tasks.save(task);

    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });

    const chipFor = (taskId: string) => document.querySelector(`[data-stack-task-id="${taskId}"]`) as HTMLElement;
    await waitFor(() => expect(chipFor(pinTask.id)).not.toBeNull());

    fireEvent.mouseEnter(chipFor(pinTask.id));
    fireEvent.keyDown(window, { key: 'p' });
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      expect(blocks.some((block) => block.taskId === pinTask.id)).toBe(true);
    });

    act(() => useUiStore.setState({ hoveredStackTaskId: null }));
    fireEvent.mouseEnter(chipFor(doneTask.id));
    fireEvent.keyDown(window, { key: 'Enter' });
    await waitFor(async () => {
      const tasks = await listTasks(storage);
      expect(tasks.find((task) => task.id === doneTask.id)?.completedAt).not.toBeNull();
    });

    act(() => useUiStore.setState({ hoveredStackTaskId: null }));
    fireEvent.mouseEnter(chipFor(removeTask.id));
    fireEvent.keyDown(window, { key: 'Backspace' });
    await waitFor(async () => {
      const tasks = await listTasks(storage);
      expect(tasks.find((task) => task.id === removeTask.id)?.plannedFor).toBeNull();
    });

    act(() => useUiStore.setState({ hoveredStackTaskId: null }));
    fireEvent.mouseEnter(chipFor(focusTask.id));
    fireEvent.keyDown(window, { key: 'f' });
    expect(await screen.findByRole('region', { name: 'Focus timer' })).toBeInTheDocument();
  });
});

describe('Recurrence edit scopes', () => {
  it('edits this and following occurrences from Block detail', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const wednesday = addDays(startOfWeek(todayKey()), 2);
    act(() => useUiStore.setState({ currentDate: wednesday }));

    fireEvent.click(await screen.findByRole('button', { name: /^lunch,/ }));
    const detail = await screen.findByRole('region', { name: 'Block detail' });
    const titleInput = within(detail).getByLabelText('Block title');
    fireEvent.change(titleInput, { target: { value: 'Lunch break' } });
    fireEvent.blur(titleInput);

    const dialog = await screen.findByTestId('recurrence-scope-dialog');
    expect(within(dialog).getByRole('button', { name: /This occurrence/ })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /All instances/ })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'This & following' }));

    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      const before = blocks.find((block) => block.title === 'lunch');
      const after = blocks.find((block) => block.title === 'Lunch break');
      expect(before?.recurrence).toBe('FREQ=DAILY;COUNT=2');
      expect(after?.recurrence).toBe('FREQ=DAILY');
      expect(toDateKey(new Date(after!.startTime))).toBe(wednesday);
    });
  });

  it('edits all instances of a recurring block', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(await screen.findByRole('button', { name: /^lunch,/ }));
    const detail = await screen.findByRole('region', { name: 'Block detail' });
    const titleInput = within(detail).getByLabelText('Block title');
    fireEvent.change(titleInput, { target: { value: 'Lunch all' } });
    fireEvent.blur(titleInput);

    const dialog = await screen.findByTestId('recurrence-scope-dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'All instances' }));

    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      expect(blocks.some((block) => block.title === 'lunch')).toBe(false);
      const updated = blocks.find((block) => block.title === 'Lunch all');
      expect(updated?.recurrence).toBe('FREQ=DAILY');
    });
  });

  it('keeps Block detail open after converting a recurring occurrence to all-day', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const today = todayKey();

    fireEvent.click(await screen.findByRole('button', { name: /^lunch,/ }));
    const detail = await screen.findByRole('region', { name: 'Block detail' });
    fireEvent.click(within(detail).getByRole('switch', { name: 'All-day' }));
    const dialog = await screen.findByTestId('recurrence-scope-dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /This occurrence/ }));

    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      const single = blocks.find((block) => block.title === 'lunch' && block.recurrence === null);
      expect(single?.isAllDay).toBe(true);
      expect(toDateKey(new Date(single!.startTime))).toBe(today);
    });
    const updatedDetail = await screen.findByRole('region', { name: 'Block detail' });
    expect(within(updatedDetail).getByText(`All-day · ${today}`)).toBeInTheDocument();
  });

  it('deletes this and following occurrences from Block detail', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const wednesday = addDays(startOfWeek(todayKey()), 2);
    act(() => useUiStore.setState({ currentDate: wednesday }));

    fireEvent.click(await screen.findByRole('button', { name: /^lunch,/ }));
    const detail = await screen.findByRole('region', { name: 'Block detail' });
    fireEvent.click(within(detail).getByRole('button', { name: 'Delete this & following' }));

    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      const series = blocks.find((block) => block.title === 'lunch');
      expect(series?.recurrence).toBe('FREQ=DAILY;COUNT=2');
    });
  });
});

describe('Calendar display toggles and protected time scope', () => {
  it('shows and hides scheduled tasks and finished tasks', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    const today = todayKey();
    await seedSampleData(store, today);
    const monday = startOfWeek(today);
    const otherDay = today === monday ? addDays(monday, 1) : monday;
    await store.blocks.save(
      createBlock({
        title: 'Finished report',
        dateKey: otherDay,
        startMinutes: 10 * 60,
        endMinutes: 11 * 60,
        isCompleted: true,
      }),
    );
    await store.blocks.save(
      createBlock({
        title: 'Finished today',
        dateKey: today,
        startMinutes: 8 * 60,
        endMinutes: 9 * 60,
        isCompleted: true,
      }),
    );

    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    act(() => useUiStore.setState({ view: 'week', currentDate: today }));

    const blockCards = () => Array.from(document.querySelectorAll('[data-block-id]'));
    const hasTitle = (title: string) => blockCards().some((card) => card.textContent?.includes(title));

    await waitFor(() => expect(hasTitle('Backtest PMT strategy v2')).toBe(true));
    expect(hasTitle('Finished report')).toBe(false);
    expect(hasTitle('Finished today')).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: 'Display settings' }));
    fireEvent.click(await screen.findByRole('switch', { name: 'Show scheduled tasks' }));
    await waitFor(() => expect(hasTitle('Backtest PMT strategy v2')).toBe(false));
    expect(hasTitle('lunch')).toBe(true);

    fireEvent.click(screen.getByRole('switch', { name: 'Show scheduled tasks' }));
    await waitFor(() => expect(hasTitle('Backtest PMT strategy v2')).toBe(true));

    fireEvent.click(screen.getByRole('switch', { name: 'Show tasks finished today' }));
    await waitFor(() => expect(hasTitle('Finished today')).toBe(false));

    fireEvent.click(screen.getByRole('switch', { name: 'Show all finished tasks' }));
    await waitFor(() => {
      expect(hasTitle('Finished report')).toBe(true);
      expect(hasTitle('Finished today')).toBe(true);
    });
  });

  it('keeps a deadline finished today visible until tasks finished today are hidden', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    const today = todayKey();
    await seedSampleData(store, today);
    const base = (await listTasks(storage))[0]!;
    const deadlineTask: Task = {
      ...base,
      id: crypto.randomUUID() as Task['id'],
      title: 'Deadline today',
      goalId: null,
      milestoneId: null,
      plannedFor: null,
      plannedOrder: null,
      completedAt: null,
      deadline: today,
      isHabit: false,
      recurrence: null,
      completionDates: [],
    };
    await store.tasks.save(deadlineTask);

    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    const allDayRow = await screen.findByTestId('all-day-row');
    const chip = () => within(allDayRow).queryByRole('button', { name: /Deadline today/ });
    await waitFor(() => expect(chip()).not.toBeNull());

    fireEvent.click(chip()!);
    await waitFor(async () => {
      const tasks = await listTasks(storage);
      expect(tasks.find((task) => task.id === deadlineTask.id)?.completedAt).not.toBeNull();
    });
    await waitFor(() => expect(chip()).not.toBeNull());
    expect(chip()!.className).toContain('line-through');

    fireEvent.click(screen.getByRole('button', { name: 'Display settings' }));
    fireEvent.click(await screen.findByRole('switch', { name: 'Show tasks finished today' }));
    await waitFor(() => expect(chip()).toBeNull());
    fireEvent.click(screen.getByRole('switch', { name: 'Show all finished tasks' }));
    await waitFor(() => expect(chip()).not.toBeNull());
  });

  it('shows a habit completed on its planned date as done in week view and deadline menus', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    const today = todayKey();
    await seedSampleData(store, today);
    const monday = startOfWeek(today);
    const otherDay = today === monday ? addDays(monday, 1) : monday;
    const run = (await listTasks(storage)).find((task) => task.title === 'Morning run') as Task;
    await store.tasks.save({
      ...run,
      plannedFor: otherDay,
      deadline: otherDay,
      completedAt: null,
      completionDates: [otherDay],
    });

    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    act(() => useUiStore.setState({ view: 'day', currentDate: otherDay }));
    expect(await screen.findByRole('button', { name: 'Reopen Morning run' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Display settings' }));
    fireEvent.click(await screen.findByRole('switch', { name: 'Show all finished tasks' }));
    const allDayRow = await screen.findByTestId('all-day-row');
    const deadlineChip = await within(allDayRow).findByRole('button', { name: /Morning run/ });
    expect(deadlineChip.className).toContain('line-through');
    fireEvent.contextMenu(deadlineChip, { clientX: 100, clientY: 100 });
    const menu = await screen.findByTestId('context-menu');
    expect(within(menu).getByRole('menuitem', { name: /Reopen task/ })).toBeInTheDocument();
    fireEvent.keyDown(document.body, { key: 'Escape' });
  });

  it('hides a habit completed on a past day when viewing that day later', async () => {
    const storage = new MemoryStorageAdapter();
    const store = createLocalStore(storage);
    const today = todayKey();
    await seedSampleData(store, today);
    const completedDay = addDays(today, -1);
    const run = (await listTasks(storage)).find((task) => task.title === 'Morning run') as Task;
    await store.tasks.save({
      ...run,
      plannedFor: completedDay,
      deadline: completedDay,
      completedAt: null,
      completionDates: [completedDay],
    });

    renderApp({ storage });
    await screen.findByRole('region', { name: 'Calendar' });
    act(() => useUiStore.setState({ view: 'day', currentDate: completedDay }));
    const allDayRow = await screen.findByTestId('all-day-row');
    await waitFor(() => {
      expect(within(allDayRow).queryByRole('button', { name: /Morning run/ })).not.toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: 'Display settings' }));
    fireEvent.click(await screen.findByRole('switch', { name: 'Show all finished tasks' }));
    const chip = await within(allDayRow).findByRole('button', { name: /Morning run/ });
    expect(chip.className).toContain('line-through');
  });

  it('filters protected time by full week, remaining week, and today', async () => {
    renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const today = todayKey();
    act(() => useUiStore.setState({ view: 'week', currentDate: today }));

    const protectedCards = () => document.querySelectorAll('[data-block-id][data-block-type="protected"]');
    await waitFor(() => expect(protectedCards()).toHaveLength(5));

    const dow = new Date(`${today}T12:00:00`).getDay();
    const todayExpected = dow >= 1 && dow <= 5 ? 1 : 0;
    const daysUntilSunday = (7 - dow) % 7;
    let remainingExpected = 0;
    for (let offset = 0; offset <= daysUntilSunday; offset += 1) {
      const date = addDays(today, offset);
      const day = new Date(`${date}T12:00:00`).getDay();
      if (day >= 1 && day <= 5) remainingExpected += 1;
    }

    fireEvent.click(screen.getByRole('button', { name: 'Protected time' }));
    const scopeGroup = await screen.findByRole('group', { name: 'Protected time scope' });
    fireEvent.click(within(scopeGroup).getByRole('button', { name: 'Today' }));
    await waitFor(() => expect(protectedCards()).toHaveLength(todayExpected));

    fireEvent.click(within(scopeGroup).getByRole('button', { name: 'Remaining week' }));
    await waitFor(() => expect(protectedCards()).toHaveLength(remainingExpected));

    fireEvent.click(within(scopeGroup).getByRole('button', { name: 'Full week' }));
    await waitFor(() => expect(protectedCards()).toHaveLength(5));
  });
});

describe('Block detail editing', () => {
  it('keeps the new start time when End changes before the first save resolves', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const today = todayKey();

    fireEvent.doubleClick(columnFor(today), { clientY: 16 * 72 });
    const detail = await screen.findByRole('region', { name: 'Block detail' });
    const startInput = within(detail).getByLabelText('Start time');
    const endInput = within(detail).getByLabelText('End time');

    fireEvent.change(startInput, { target: { value: '15:00' } });
    fireEvent.change(endInput, { target: { value: '16:30' } });

    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      const block = blocks.find((item) => item.title === 'New block');
      expect(block).toBeTruthy();
      const start = new Date(block!.startTime);
      const end = new Date(block!.endTime);
      expect(start.getHours()).toBe(15);
      expect(start.getMinutes()).toBe(0);
      expect(end.getHours()).toBe(16);
      expect(end.getMinutes()).toBe(30);
    });
  });

  it('syncs time inputs after toggling all-day off', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const today = todayKey();

    fireEvent.doubleClick(columnFor(today), { clientY: 16 * 72 });
    const detail = await screen.findByRole('region', { name: 'Block detail' });
    fireEvent.change(within(detail).getByLabelText('Start time'), { target: { value: '15:00' } });
    fireEvent.change(within(detail).getByLabelText('End time'), { target: { value: '16:30' } });
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      const block = blocks.find((item) => item.title === 'New block');
      expect(new Date(block!.startTime).getHours()).toBe(15);
      expect(new Date(block!.endTime).getHours()).toBe(16);
    });

    fireEvent.click(within(detail).getByRole('switch', { name: 'All-day' }));
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      expect(blocks.find((item) => item.title === 'New block')?.isAllDay).toBe(true);
    });
    const allDayDetail = await screen.findByRole('region', { name: 'Block detail' });
    fireEvent.click(within(allDayDetail).getByRole('switch', { name: 'All-day' }));
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      const block = blocks.find((item) => item.title === 'New block');
      expect(block?.isAllDay).toBe(false);
      expect(new Date(block!.startTime).getHours()).toBe(9);
    });
    const timedDetail = await screen.findByRole('region', { name: 'Block detail' });
    await waitFor(() => {
      expect(within(timedDetail).getByLabelText('Start time')).toHaveValue('09:00');
      expect(within(timedDetail).getByLabelText('End time')).toHaveValue('10:00');
    });
  });

  it('keeps a completion and a delete queued behind a time edit', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const today = todayKey();

    fireEvent.doubleClick(columnFor(today), { clientY: 16 * 72 });
    let detail = await screen.findByRole('region', { name: 'Block detail' });
    fireEvent.change(within(detail).getByLabelText('Start time'), { target: { value: '15:00' } });
    fireEvent.click(within(detail).getByRole('switch', { name: 'Completed' }));
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      const block = blocks.find((item) => item.title === 'New block');
      expect(block?.isCompleted).toBe(true);
      expect(new Date(block!.startTime).getHours()).toBe(15);
    });

    fireEvent.doubleClick(columnFor(today), { clientY: 18 * 72 });
    detail = await screen.findByRole('region', { name: 'Block detail' });
    fireEvent.change(within(detail).getByLabelText('Start time'), { target: { value: '17:00' } });
    fireEvent.click(within(detail).getByRole('button', { name: 'Delete block' }));
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      expect(blocks.filter((item) => item.title === 'New block')).toHaveLength(1);
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    const blocks = await listBlocks(storage);
    expect(blocks.filter((item) => item.title === 'New block')).toHaveLength(1);
  });

  it('deletes the series and split occurrence when Delete series is queued behind a split edit', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });

    fireEvent.click(await screen.findByRole('button', { name: /^lunch,/ }));
    const detail = await screen.findByRole('region', { name: 'Block detail' });
    fireEvent.change(within(detail).getByLabelText('Start time'), { target: { value: '15:00' } });
    const dialog = await screen.findByTestId('recurrence-scope-dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: /This occurrence/ }));
    fireEvent.click(within(detail).getByRole('button', { name: 'Delete series' }));
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      expect(blocks.some((block) => block.title === 'lunch')).toBe(false);
    });
  });

  it('syncs time inputs after undoing a time edit', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const today = todayKey();

    fireEvent.doubleClick(columnFor(today), { clientY: 16 * 72 });
    const detail = await screen.findByRole('region', { name: 'Block detail' });
    fireEvent.change(within(detail).getByLabelText('Start time'), { target: { value: '15:00' } });
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      expect(new Date(blocks.find((item) => item.title === 'New block')!.startTime).getHours()).toBe(15);
    });

    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    await waitFor(async () => {
      const blocks = await listBlocks(storage);
      expect(new Date(blocks.find((item) => item.title === 'New block')!.startTime).getHours()).toBe(16);
    });
    const updatedDetail = await screen.findByRole('region', { name: 'Block detail' });
    await waitFor(() => {
      expect(within(updatedDetail).getByLabelText('Start time')).toHaveValue('16:00');
      expect(within(updatedDetail).getByLabelText('End time')).toHaveValue('17:00');
    });
  });

  it('starts a coach sync from a ritual block', async () => {
    const { storage } = renderApp();
    await screen.findByRole('region', { name: 'Calendar' });
    const seedMonday = startOfWeek(todayKey());
    act(() => useUiStore.setState({ currentDate: seedMonday }));

    fireEvent.contextMenu(columnFor(seedMonday), { clientX: 120, clientY: 10 * 72 });
    fireEvent.click(within(await screen.findByTestId('context-menu')).getByRole('menuitem', { name: 'New daily sync' }));
    const ritualCard = await screen.findByRole('button', { name: /^Daily sync,/ });
    fireEvent.click(ritualCard);

    const detail = await screen.findByRole('region', { name: 'Block detail' });
    fireEvent.click(within(detail).getByRole('button', { name: 'Start daily sync' }));
    await screen.findByRole('region', { name: 'Coach' });
    await waitFor(async () => {
      const sessions = (await storage.list('syncSessions')) as unknown as { status: string }[];
      expect(sessions.some((session) => session.status === 'in_progress')).toBe(true);
    });
  });
});
