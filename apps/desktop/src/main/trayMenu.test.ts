import { describe, expect, it } from 'vitest';
import { buildTrayMenuTemplate, emptyDesktopSnapshot, type DesktopCommand, type TrayMenuState } from '@superfocus/core';
import { findTrayMenuItem, toElectronMenuTemplate } from './trayMenu';

const state: TrayMenuState = {
  pomodoro: { enabled: false, workMinutes: 25, breakMinutes: 5 },
  blockReminders: true,
  autoShowWidget: true,
  widgetMini: true,
  widgetVisible: false,
  appName: 'Superfocus Clone',
  version: '0.0.0',
  isMac: true,
};

describe('tray menu conversion', () => {
  it('maps labels, separators, checkboxes, radios and submenus', () => {
    const items = buildTrayMenuTemplate(emptyDesktopSnapshot('light'), state);
    const template = toElectronMenuTemplate(items, { onCommand: () => undefined });

    expect(template.some((item) => item.type === 'separator')).toBe(true);
    const addTask = template.find((item) => item.label === 'Add task');
    expect(addTask).toMatchObject({ accelerator: 'CommandOrControl+Shift+A' });
    const reminders = template.find((item) => item.label === 'Block reminders');
    expect(reminders).toMatchObject({ type: 'checkbox', checked: true });
    const pomodoro = template.find((item) => item.label === 'Pomodoro');
    expect(Array.isArray(pomodoro?.submenu)).toBe(true);
    const quit = template.find((item) => item.label === 'Quit Superfocus');
    expect(quit).toBeTruthy();
  });

  it('invokes the command of the clicked item', () => {
    const commands: DesktopCommand[] = [];
    const items = buildTrayMenuTemplate(emptyDesktopSnapshot('light'), state);
    const template = toElectronMenuTemplate(items, {
      onCommand: (command) => {
        commands.push(command);
      },
    });
    const addTask = template.find((item) => item.label === 'Add task');
    (addTask?.click as () => void)();
    expect(commands).toEqual([{ type: 'openSpotlight', mode: 'task' }]);

    const pomodoro = template.find((item) => item.label === 'Pomodoro');
    const submenu = pomodoro?.submenu as { label?: string; click?: () => void }[];
    const preset = submenu.find((item) => item.label === '25 / 5');
    preset?.click?.();
    expect(commands.at(-1)).toEqual({
      type: 'setPomodoro',
      pref: { enabled: true, workMinutes: 25, breakMinutes: 5 },
    });
  });

  it('finds nested tray items by id', () => {
    const items = buildTrayMenuTemplate(emptyDesktopSnapshot('light'), state);
    expect(findTrayMenuItem(items, 'pomodoro-50-10')).toMatchObject({ type: 'radio', label: '50 / 10' });
    expect(findTrayMenuItem(items, 'missing')).toBeNull();
  });
});
