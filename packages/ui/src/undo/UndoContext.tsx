import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { UndoHistory, type UndoEntry } from '@superfocus/core';
import { toast } from 'sonner';

interface UndoContextValue {
  record: (entry: UndoEntry, options?: { toast?: boolean }) => void;
  undo: () => Promise<UndoEntry | null>;
  redo: () => Promise<UndoEntry | null>;
  canUndo: boolean;
  canRedo: boolean;
  lastEntry: UndoEntry | null;
}

const UndoContext = createContext<UndoContextValue | null>(null);

export function UndoProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const historyRef = useRef(new UndoHistory());
  const [canUndo, setCanUndo] = useState(false);
  const [canRedo, setCanRedo] = useState(false);
  const [lastEntry, setLastEntry] = useState<UndoEntry | null>(null);

  const sync = useCallback(() => {
    setCanUndo(historyRef.current.canUndo);
    setCanRedo(historyRef.current.canRedo);
  }, []);

  const undo = useCallback(async () => {
    try {
      const entry = await historyRef.current.undo();
      sync();
      if (entry) {
        await queryClient.invalidateQueries();
        toast(`Undid: ${entry.description}`);
      }
      return entry;
    } catch {
      sync();
      toast("Couldn't undo that.");
      return null;
    }
  }, [queryClient, sync]);

  const redo = useCallback(async () => {
    try {
      const entry = await historyRef.current.redo();
      sync();
      if (entry) {
        await queryClient.invalidateQueries();
        toast(`Redid: ${entry.description}`);
      }
      return entry;
    } catch {
      sync();
      toast("Couldn't redo that.");
      return null;
    }
  }, [queryClient, sync]);

  const record = useCallback(
    (entry: UndoEntry, options?: { toast?: boolean }) => {
      historyRef.current.push(entry);
      setLastEntry(entry);
      sync();
      if (options?.toast !== false) {
        toast(entry.description, {
          action: {
            label: 'Undo',
            onClick: () => {
              void undo();
            },
          },
        });
      }
    },
    [sync, undo],
  );

  const value = useMemo(
    () => ({ record, undo, redo, canUndo, canRedo, lastEntry }),
    [record, undo, redo, canUndo, canRedo, lastEntry],
  );

  return <UndoContext.Provider value={value}>{children}</UndoContext.Provider>;
}

export function useUndo(): UndoContextValue {
  const context = useContext(UndoContext);
  if (!context) throw new Error('useUndo must be used within UndoProvider');
  return context;
}
