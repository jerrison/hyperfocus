import { describe, expect, it, vi } from 'vitest';
import {
  LOOP_TEMPLATES,
  buildLoopSummary,
  createCustomLoop,
  createLoopFromTemplate,
  deleteLoop,
  isLoopDue,
  listLoopRuns,
  listLoops,
  loopScheduleLabel,
  runDueLoops,
  runLoopInStore,
  saveLoop,
} from './loops';
import { loadCoachContext } from './coach';
import { seedSampleData } from './seed';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const NOW = new Date(2026, 11, 26, 9, 30, 0);

async function seeded() {
  const store = createLocalStore(new MemoryStorageAdapter());
  await seedSampleData(store, '2026-12-26', NOW);
  return store;
}

describe('loops', () => {
  it('exposes templates and creates loops from them', () => {
    expect(LOOP_TEMPLATES.map((template) => template.name)).toEqual(
      expect.arrayContaining(['Morning brief', 'Never miss a task', 'Focus trend']),
    );
    const loop = createLoopFromTemplate('morning-brief', NOW);
    expect(loop.name).toBe('Morning brief');
    expect(loop.templateId).toBe('morning-brief');
    expect(loop.time).toBe('07:45');
    expect(loopScheduleLabel(loop)).toBe('Every weekday at 07:45');
    expect(() => createLoopFromTemplate('missing', NOW)).toThrow();
  });

  it('creates custom loops and labels schedules', () => {
    const loop = createCustomLoop({ name: 'Evening wrap', schedule: 'weekly', time: '18:00', weekdays: [1, 3, 5] }, NOW);
    expect(loop.templateId).toBeNull();
    expect(loopScheduleLabel(loop)).toBe('Every Monday, Wednesday, Friday at 18:00');
    expect(loopScheduleLabel({ schedule: 'once', time: '10:00', weekdays: [] })).toBe('Once at 10:00');
    expect(() => createCustomLoop({ name: '  ' }, NOW)).toThrow();
  });

  it('computes when a loop is due', () => {
    const loop = createLoopFromTemplate('morning-brief', NOW);
    expect(isLoopDue(loop, new Date(2026, 11, 28, 7, 44))).toBe(false);
    expect(isLoopDue(loop, new Date(2026, 11, 28, 7, 45))).toBe(true);
    expect(isLoopDue(loop, new Date(2026, 11, 27, 8, 0))).toBe(false);
    expect(isLoopDue({ ...loop, enabled: false }, new Date(2026, 11, 28, 8, 0))).toBe(false);
    expect(isLoopDue({ ...loop, lastRunAt: new Date(2026, 11, 28, 7, 50).toISOString() }, new Date(2026, 11, 28, 9, 0))).toBe(false);
    expect(isLoopDue({ ...loop, lastRunAt: new Date(2026, 11, 25, 7, 50).toISOString() }, new Date(2026, 11, 28, 9, 0))).toBe(true);
  });

  it('runs a loop, writes a run and a coach thread, and updates lastRunAt', async () => {
    const store = await seeded();
    const loop = createLoopFromTemplate('morning-brief', NOW);
    await store.loops.save(loop);
    const result = await runLoopInStore(store, loop.id, { now: NOW });
    expect(result.run.status).toBe('ok');
    expect(result.run.summary).toContain('Today:');
    expect(result.thread?.kind).toBe('loop');
    expect(result.message?.body).toBe(result.run.summary);
    expect(result.loop.lastRunAt).toBe(NOW.toISOString());
    const runs = await listLoopRuns(store, loop.id);
    expect(runs).toHaveLength(1);
    expect(runs[0]?.status).toBe('ok');
  });

  it('marks loops skipped when there is nothing to report', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const loop = createLoopFromTemplate('never-miss-a-task', NOW);
    await store.loops.save(loop);
    const result = await runLoopInStore(store, loop.id, { now: NOW });
    expect(result.run.status).toBe('skipped_empty');
    expect(result.run.summary).toContain('No open tasks');
  });

  it('builds summaries for each template', async () => {
    const store = await seeded();
    const ctx = await loadCoachContext(store, NOW);
    const trend = buildLoopSummary(createLoopFromTemplate('focus-trend', NOW), ctx);
    expect(trend.status).toBe('ok');
    expect(trend.summary).toContain('Focus trend');
    const review = buildLoopSummary(createLoopFromTemplate('weekly-review', NOW), ctx);
    expect(review.summary).toContain('blocks this week');
    const wrap = buildLoopSummary(createLoopFromTemplate('daily-wrap', NOW), ctx);
    expect(wrap.status).toBe('ok');
    const custom = buildLoopSummary(createCustomLoop({ name: 'Custom', instructions: 'Check in' }, NOW), ctx);
    expect(custom.summary).toContain('Check in');
  });

  it('runs only due loops and deletes loops with their runs', async () => {
    const store = await seeded();
    const due = { ...createLoopFromTemplate('morning-brief', NOW), time: '09:00', weekdays: [6] };
    const later = createCustomLoop({ name: 'Later', time: '23:00', weekdays: [6] }, NOW);
    await store.loops.save(due);
    await store.loops.save(later);
    const results = await runDueLoops(store, NOW);
    expect(results.map((result) => result.loop.id)).toEqual([due.id]);
    expect(await listLoops(store)).toHaveLength(2);
    await saveLoop(store, { ...later, enabled: false }, NOW);
    await deleteLoop(store, due.id);
    expect((await listLoops(store)).map((loop) => loop.id)).toEqual([later.id]);
    expect(await listLoopRuns(store, due.id)).toEqual([]);
  });

  it('runs once loops at their scheduled time and only once', async () => {
    const loop = createCustomLoop({ name: 'One-off', schedule: 'once', time: '09:00' }, NOW);
    expect(loop.weekdays).toEqual([]);
    expect(isLoopDue(loop, new Date(2026, 11, 26, 8, 59))).toBe(false);
    expect(isLoopDue(loop, new Date(2026, 11, 26, 9, 0))).toBe(true);
    const store = await seeded();
    await store.loops.save(loop);
    const results = await runDueLoops(store, new Date(2026, 11, 26, 9, 30));
    expect(results.map((result) => result.loop.id)).toEqual([loop.id]);
    expect(isLoopDue(results[0]!.loop, new Date(2026, 11, 26, 10, 0))).toBe(false);
  });

  it('keeps custom loop instructions out of template branches', async () => {
    const store = await seeded();
    const ctx = await loadCoachContext(store, NOW);
    const custom = buildLoopSummary(createCustomLoop({ name: 'Custom', instructions: 'Plan tomorrow' }, NOW), ctx);
    expect(custom.summary).toContain('Custom loop: Plan tomorrow');
  });

  it('records lastRunAt when a loop fails so it is not retried every minute', async () => {
    const store = await seeded();
    const loop = createLoopFromTemplate('morning-brief', NOW);
    await store.loops.save(loop);
    const spy = vi.spyOn(store.coachThreads, 'save').mockRejectedValueOnce(new Error('boom'));
    const result = await runLoopInStore(store, loop.id, { now: NOW });
    expect(result.run.status).toBe('failed');
    expect(result.loop.lastRunAt).toBe(NOW.toISOString());
    expect(isLoopDue(result.loop, new Date(NOW.getTime() + 60_000))).toBe(false);
    spy.mockRestore();
  });

  it('deletes loop coach threads and messages with the loop', async () => {
    const store = await seeded();
    const loop = createLoopFromTemplate('morning-brief', NOW);
    await store.loops.save(loop);
    const result = await runLoopInStore(store, loop.id, { now: NOW });
    expect(result.thread).not.toBeNull();
    await deleteLoop(store, loop.id);
    expect(await store.coachThreads.list()).toEqual([]);
    expect(await store.coachMessages.list()).toEqual([]);
  });

  it('does not resurrect a deleted loop or overwrite edits made during a run', async () => {
    const store = await seeded();
    const loop = createLoopFromTemplate('morning-brief', NOW);
    await store.loops.save(loop);
    const originalSave = store.coachThreads.save.bind(store.coachThreads);
    const spy = vi.spyOn(store.coachThreads, 'save').mockImplementation(async (thread) => {
      await store.loops.delete(loop.id);
      await originalSave(thread);
    });
    const deleted = await runLoopInStore(store, loop.id, { now: NOW });
    expect(deleted.run.status).toBe('failed');
    expect(deleted.run.summary).toBe('Loop deleted');
    expect(deleted.thread).toBeNull();
    expect(deleted.message).toBeNull();
    expect(await store.loops.get(loop.id)).toBeNull();
    expect(await store.coachThreads.list()).toEqual([]);
    expect(await store.coachMessages.list()).toEqual([]);
    expect(await store.loopRuns.list()).toEqual([]);
    spy.mockRestore();

    const duringLoad = createLoopFromTemplate('morning-brief', NOW);
    await store.loops.save(duringLoad);
    const originalTasksList = store.tasks.list.bind(store.tasks);
    const loadSpy = vi.spyOn(store.tasks, 'list').mockImplementation(async () => {
      await store.loops.delete(duringLoad.id);
      return originalTasksList();
    });
    const gone = await runLoopInStore(store, duringLoad.id, { now: NOW });
    expect(gone.run.status).toBe('failed');
    expect(gone.run.summary).toBe('Loop deleted');
    expect(gone.thread).toBeNull();
    expect(gone.message).toBeNull();
    expect(await store.loops.get(duringLoad.id)).toBeNull();
    expect(await store.coachThreads.list()).toEqual([]);
    expect(await store.coachMessages.list()).toEqual([]);
    expect(await store.loopRuns.list()).toEqual([]);
    loadSpy.mockRestore();

    const duringFinalSave = createLoopFromTemplate('morning-brief', NOW);
    await store.loops.save(duringFinalSave);
    const originalRunSave = store.loopRuns.save.bind(store.loopRuns);
    const finalEditSpy = vi.spyOn(store.loopRuns, 'save').mockImplementation(async (run) => {
      if (run.status === 'ok') await store.loops.save({ ...duringFinalSave, name: 'Renamed during final save' });
      await originalRunSave(run);
    });
    const finalEdit = await runLoopInStore(store, duringFinalSave.id, { now: NOW });
    expect(finalEdit.loop.name).toBe('Renamed during final save');
    expect((await store.loops.get(duringFinalSave.id))?.name).toBe('Renamed during final save');
    expect((await store.loops.get(duringFinalSave.id))?.lastRunAt).toBe(NOW.toISOString());
    finalEditSpy.mockRestore();
    await deleteLoop(store, duringFinalSave.id);

    const deletedFinalSave = createLoopFromTemplate('morning-brief', NOW);
    await store.loops.save(deletedFinalSave);
    const finalDeleteSpy = vi.spyOn(store.loopRuns, 'save').mockImplementation(async (run) => {
      if (run.status === 'ok') await store.loops.delete(deletedFinalSave.id);
      await originalRunSave(run);
    });
    const finalDeleted = await runLoopInStore(store, deletedFinalSave.id, { now: NOW });
    expect(finalDeleted.run.status).toBe('failed');
    expect(finalDeleted.run.summary).toBe('Loop deleted');
    expect(await store.loops.get(deletedFinalSave.id)).toBeNull();
    expect(await store.coachThreads.list()).toEqual([]);
    expect(await store.coachMessages.list()).toEqual([]);
    expect(await store.loopRuns.list()).toEqual([]);
    finalDeleteSpy.mockRestore();

    const edited = createLoopFromTemplate('morning-brief', NOW);
    await store.loops.save(edited);
    const editSpy = vi.spyOn(store.coachThreads, 'save').mockImplementation(async (thread) => {
      await store.loops.save({ ...edited, name: 'Renamed during run' });
      await originalSave(thread);
    });
    const result = await runLoopInStore(store, edited.id, { now: NOW });
    expect(result.loop.name).toBe('Renamed during run');
    expect((await store.loops.get(edited.id))?.name).toBe('Renamed during run');
    expect((await store.loops.get(edited.id))?.lastRunAt).toBe(NOW.toISOString());
    editSpy.mockRestore();
  });
});
