import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { join } from 'node:path';
import { isDesktopWindowKind } from '../shared/windows';
import { createAppWindow } from './windows';

const APP_NAME = 'Superfocus Clone';

app.setName(APP_NAME);
app.setPath('userData', join(app.getPath('appData'), 'superfocus-clone'));

app.on('web-contents-created', (_event, contents) => {
  contents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });
});

app.whenReady().then(() => {
  ipcMain.handle('desktop:open-window', (_event, kind: unknown) => {
    if (isDesktopWindowKind(kind)) createAppWindow(kind);
  });

  createAppWindow('main');

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createAppWindow('main');
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
