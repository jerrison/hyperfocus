import { globalShortcut } from 'electron';
import {
  defaultShortcuts,
  registerShortcuts,
  type ShortcutAction,
  type ShortcutMap,
} from '@superfocus/core';

export function registerDesktopShortcuts(
  handlers: Record<ShortcutAction, () => void>,
  shortcuts: ShortcutMap = defaultShortcuts(process.platform === 'darwin'),
): Record<ShortcutAction, boolean> {
  return registerShortcuts(
    {
      register: (accelerator, callback) => globalShortcut.register(accelerator, callback),
    },
    shortcuts,
    handlers,
  );
}

export function unregisterDesktopShortcuts(): void {
  globalShortcut.unregisterAll();
}
