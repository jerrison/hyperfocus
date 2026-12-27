import type { MenuItemConstructorOptions } from 'electron';
import type { DesktopCommand, TrayMenuItem } from '@superfocus/core';

export interface TrayMenuHandlers {
  onCommand: (command: DesktopCommand) => void | Promise<void>;
  onItem?: (id: string) => void;
}

export function toElectronMenuTemplate(
  items: readonly TrayMenuItem[],
  handlers: TrayMenuHandlers,
): MenuItemConstructorOptions[] {
  return items.map((item) => {
    switch (item.type) {
      case 'separator':
        return { type: 'separator' };
      case 'label':
        return { label: item.label, enabled: false };
      case 'item':
        return {
          label: item.label,
          accelerator: item.accelerator,
          enabled: item.enabled ?? true,
          click: () => {
            handlers.onItem?.(item.id);
            if (item.command) void handlers.onCommand(item.command);
          },
        };
      case 'checkbox':
        return {
          label: item.label,
          type: 'checkbox',
          checked: item.checked,
          accelerator: item.accelerator,
          click: () => {
            handlers.onItem?.(item.id);
            if (item.command) void handlers.onCommand(item.command);
          },
        };
      case 'radio':
        return {
          label: item.label,
          type: 'radio',
          checked: item.checked,
          click: () => {
            handlers.onItem?.(item.id);
            if (item.command) void handlers.onCommand(item.command);
          },
        };
      case 'submenu':
        return {
          label: item.label,
          submenu: toElectronMenuTemplate(item.items, handlers),
        };
    }
  });
}

export function findTrayMenuItem(items: readonly TrayMenuItem[], id: string): TrayMenuItem | null {
  for (const item of items) {
    if (item.type === 'separator' || item.type === 'label') continue;
    if (item.id === id) return item;
    if (item.type === 'submenu') {
      const found = findTrayMenuItem(item.items, id);
      if (found) return found;
    }
  }
  return null;
}
