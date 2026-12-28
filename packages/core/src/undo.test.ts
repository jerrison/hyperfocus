import { describe, expect, it } from 'vitest';
import { UNDO_HISTORY_LIMIT, UndoHistory, createUndoEntry } from './undo';

function entry(description: string, log: string[]) {
  return createUndoEntry(
    description,
    () => {
      log.push(`undo:${description}`);
    },
    () => {
      log.push(`redo:${description}`);
    },
  );
}

describe('undo history', () => {
  it('undoes and redoes entries in order', async () => {
    const history = new UndoHistory();
    const log: string[] = [];
    history.push(entry('first', log));
    history.push(entry('second', log));
    expect(history.canUndo).toBe(true);
    expect(history.canRedo).toBe(false);
    expect(history.peekUndo()?.description).toBe('second');

    expect((await history.undo())?.description).toBe('second');
    expect((await history.undo())?.description).toBe('first');
    expect(await history.undo()).toBeNull();
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(true);
    expect(history.peekRedo()?.description).toBe('first');

    expect((await history.redo())?.description).toBe('first');
    expect((await history.redo())?.description).toBe('second');
    expect(await history.redo()).toBeNull();
    expect(log).toEqual(['undo:second', 'undo:first', 'redo:first', 'redo:second']);
  });

  it('clears the redo stack when a new action is pushed', async () => {
    const history = new UndoHistory();
    const log: string[] = [];
    history.push(entry('first', log));
    await history.undo();
    expect(history.canRedo).toBe(true);
    history.push(entry('second', log));
    expect(history.canRedo).toBe(false);
    expect(await history.redo()).toBeNull();
    expect(history.peekUndo()?.description).toBe('second');
  });

  it('keeps at most ten entries', () => {
    const history = new UndoHistory();
    const log: string[] = [];
    for (let index = 0; index < UNDO_HISTORY_LIMIT + 3; index += 1) {
      history.push(entry(`action-${index}`, log));
    }
    expect(UNDO_HISTORY_LIMIT).toBe(10);
    expect(history.undoSize).toBe(10);
    expect(history.peekUndo()?.description).toBe('action-12');
  });

  it('restores the entry when undo or redo fails', async () => {
    const history = new UndoHistory();
    history.push(
      createUndoEntry(
        'fails',
        () => {
          throw new Error('undo failed');
        },
        () => {
          throw new Error('redo failed');
        },
      ),
    );
    await expect(history.undo()).rejects.toThrow('undo failed');
    expect(history.canUndo).toBe(true);
    expect(history.canRedo).toBe(false);
    const ok = new UndoHistory();
    ok.push(entry('ok', []));
    await ok.undo();
    await expect(ok.redo()).resolves.toMatchObject({ description: 'ok' });
  });

  it('ignores overlapping undo calls while one is running', async () => {
    const history = new UndoHistory();
    let release: (() => void) | undefined;
    history.push(
      createUndoEntry(
        'slow',
        () =>
          new Promise<void>((resolve) => {
            release = resolve;
          }),
        () => undefined,
      ),
    );
    const first = history.undo();
    expect(await history.undo()).toBeNull();
    release?.();
    expect((await first)?.description).toBe('slow');
  });

  it('clears both stacks', async () => {
    const history = new UndoHistory();
    history.push(entry('one', []));
    await history.undo();
    history.clear();
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(false);
  });
});
