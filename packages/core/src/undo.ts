export const UNDO_HISTORY_LIMIT = 10;

export interface UndoEntry {
  id: string;
  description: string;
  undo: () => void | Promise<void>;
  redo: () => void | Promise<void>;
}

export function createUndoEntry(
  description: string,
  undo: UndoEntry['undo'],
  redo: UndoEntry['redo'],
): UndoEntry {
  return { id: crypto.randomUUID(), description, undo, redo };
}

export class UndoHistory {
  private undoStack: UndoEntry[] = [];
  private redoStack: UndoEntry[] = [];
  private busy = false;

  push(entry: UndoEntry): void {
    this.undoStack.push(entry);
    if (this.undoStack.length > UNDO_HISTORY_LIMIT) this.undoStack.shift();
    this.redoStack = [];
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  get undoSize(): number {
    return this.undoStack.length;
  }

  get redoSize(): number {
    return this.redoStack.length;
  }

  peekUndo(): UndoEntry | null {
    return this.undoStack[this.undoStack.length - 1] ?? null;
  }

  peekRedo(): UndoEntry | null {
    return this.redoStack[this.redoStack.length - 1] ?? null;
  }

  async undo(): Promise<UndoEntry | null> {
    if (this.busy) return null;
    const entry = this.undoStack.pop();
    if (!entry) return null;
    this.busy = true;
    try {
      await entry.undo();
      this.redoStack.push(entry);
      return entry;
    } catch (error) {
      this.undoStack.push(entry);
      throw error;
    } finally {
      this.busy = false;
    }
  }

  async redo(): Promise<UndoEntry | null> {
    if (this.busy) return null;
    const entry = this.redoStack.pop();
    if (!entry) return null;
    this.busy = true;
    try {
      await entry.redo();
      this.undoStack.push(entry);
      return entry;
    } catch (error) {
      this.redoStack.push(entry);
      throw error;
    } finally {
      this.busy = false;
    }
  }

  clear(): void {
    this.undoStack = [];
    this.redoStack = [];
  }
}
