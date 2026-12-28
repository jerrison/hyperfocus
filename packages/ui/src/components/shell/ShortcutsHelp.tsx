import { effectiveShortcuts, formatAccelerator, SHORTCUT_ACTIONS, shortcutActionLabel } from '@superfocus/core';
import { useAppSettings } from '../../data/queries';
import { isMacPlatform, useAppEnvironment } from '../../environment';
import { useUiStore } from '../../state/uiStore';
import { Modal } from '../ui/Modal';

interface ShortcutRow {
  keys: string;
  label: string;
}

function navigationRows(isMac: boolean): ShortcutRow[] {
  return [
    { keys: '← / →', label: 'Previous / next day or week' },
    { keys: 't', label: 'Jump to today' },
    { keys: 'd / w / m', label: 'Day / week / month view' },
    { keys: 'c', label: 'Open Season' },
    { keys: formatAccelerator('CommandOrControl+J', isMac), label: 'Open journal' },
    { keys: formatAccelerator('CommandOrControl+Shift+D', isMac), label: 'Open Brain dump' },
    { keys: '/', label: 'Open coach' },
    { keys: formatAccelerator('CommandOrControl+,', isMac), label: 'Open settings' },
  ];
}

function generalRows(isMac: boolean): ShortcutRow[] {
  return [
    { keys: 'j', label: 'New journal entry' },
    { keys: '?', label: 'Show keyboard shortcuts' },
    { keys: formatAccelerator('CommandOrControl+B', isMac), label: 'Toggle side panel' },
    { keys: 'Esc', label: 'Close / clear selection' },
  ];
}

function calendarRows(isMac: boolean): ShortcutRow[] {
  const mod = (key: string) => formatAccelerator(`CommandOrControl+${key}`, isMac);
  return [
    { keys: mod('C'), label: 'Copy block' },
    { keys: mod('V'), label: 'Paste block at hovered hour' },
    { keys: mod('D'), label: 'Duplicate block to next day' },
    { keys: mod('Z'), label: 'Undo' },
    { keys: formatAccelerator('CommandOrControl+Shift+Z', isMac), label: 'Redo' },
    { keys: 'Enter', label: 'Mark selected block or hovered Stack task done' },
    { keys: 'Backspace', label: 'Unschedule block / remove hovered Stack task' },
    { keys: 'p', label: 'Pin hovered Stack task to calendar' },
    { keys: 'f', label: 'Start focus on hovered Stack task' },
    { keys: 'u', label: 'Unpin hovered block to Stack' },
    { keys: isMac ? '⌥ + drag' : 'Alt + drag', label: 'Duplicate block while dragging' },
    { keys: isMac ? '⌘ + drag' : 'Ctrl + drag', label: 'Add block as subtask while dragging' },
  ];
}

export function ShortcutsHelp() {
  const open = useUiStore((state) => state.shortcutsHelpOpen);
  const closeShortcutsHelp = useUiStore((state) => state.closeShortcutsHelp);
  const startWalkthrough = useUiStore((state) => state.startWalkthrough);
  const appSettings = useAppSettings().data;
  const { platform } = useAppEnvironment();
  const isMac = isMacPlatform(platform);
  const shortcuts = appSettings ? effectiveShortcuts(appSettings, isMac) : null;
  const navigation = navigationRows(isMac);
  const general = generalRows(isMac);
  const calendar = calendarRows(isMac);

  return (
    <Modal open={open} onClose={closeShortcutsHelp} label="Keyboard shortcuts" className="max-w-lg">
      <div className="flex flex-col gap-4">
        <div>
          <h2 className="text-heading font-semibold tracking-tight text-foreground">Keyboard shortcuts</h2>
          <p className="mt-1 text-caption text-muted-foreground">In-app shortcuts work while Superfocus is focused.</p>
        </div>

        <section aria-label="Navigation shortcuts" className="flex flex-col gap-1.5">
          <h3 className="text-caption font-medium text-muted-foreground">Navigation</h3>
          {navigation.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-3 text-body">
              <span className="text-foreground">{row.label}</span>
              <kbd className="rounded-md border border-border bg-surface-1 px-2 py-0.5 font-mono text-caption text-foreground">
                {row.keys}
              </kbd>
            </div>
          ))}
        </section>

        <section aria-label="General shortcuts" className="flex flex-col gap-1.5">
          <h3 className="text-caption font-medium text-muted-foreground">General</h3>
          {general.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-3 text-body">
              <span className="text-foreground">{row.label}</span>
              <kbd className="rounded-md border border-border bg-surface-1 px-2 py-0.5 font-mono text-caption text-foreground">
                {row.keys}
              </kbd>
            </div>
          ))}
        </section>

        <section aria-label="Calendar shortcuts" className="flex flex-col gap-1.5">
          <h3 className="text-caption font-medium text-muted-foreground">Calendar</h3>
          {calendar.map((row) => (
            <div key={row.label} className="flex items-center justify-between gap-3 text-body">
              <span className="text-foreground">{row.label}</span>
              <kbd className="rounded-md border border-border bg-surface-1 px-2 py-0.5 font-mono text-caption text-foreground">
                {row.keys}
              </kbd>
            </div>
          ))}
        </section>

        {shortcuts ? (
          <section aria-label="Global shortcuts" className="flex flex-col gap-1.5">
            <h3 className="text-caption font-medium text-muted-foreground">Global shortcuts (desktop app)</h3>
            {SHORTCUT_ACTIONS.map((action) => (
              <div key={action} className="flex items-center justify-between gap-3 text-body">
                <span className="text-foreground">{shortcutActionLabel(action)}</span>
                <kbd className="rounded-md border border-border bg-surface-1 px-2 py-0.5 font-mono text-caption text-foreground">
                  {formatAccelerator(shortcuts[action], isMac)}
                </kbd>
              </div>
            ))}
          </section>
        ) : null}

        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => {
              closeShortcutsHelp();
              startWalkthrough();
            }}
            className="h-8 rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground transition-colors hover:bg-hover"
          >
            Replay walkthrough
          </button>
          <button
            type="button"
            onClick={closeShortcutsHelp}
            className="h-8 rounded-full bg-primary px-4 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
          >
            Close
          </button>
        </div>
      </div>
    </Modal>
  );
}
