import { Menu, Tray, app, nativeImage } from 'electron';
import {
  buildTrayMenuTemplate,
  trayTitle,
  trayTooltip,
  type DesktopCommand,
  type DesktopSnapshot,
  type TrayMenuItem,
  type TrayMenuState,
} from '@superfocus/core';
import { findTrayMenuItem, toElectronMenuTemplate } from './trayMenu';
import { resolveTrayIconPath } from './trayIcon';

const TRAY_ICON_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAABAAAAAQCAYAAAAf8/9hAAAAS0lEQVR4nGNgoCH4j4bJ1kiSQeiKCPHxaiZFDC5BjKFY1eJTSJQ4IYXogUi0AdgMIdkAfIZiCJJiAHGmkqqOkCEkpUaykjI+g2gDAFqQTLTi4M78AAAAAElFTkSuQmCC';

export interface TrayControllerDeps {
  getSnapshot: () => DesktopSnapshot;
  getReceivedAt: () => number;
  getMenuState: () => TrayMenuState;
  onCommand: (command: DesktopCommand) => void | Promise<void>;
  onOpenMain: () => void;
  now?: () => number;
}

export interface TrayStateSnapshot {
  title: string;
  tooltip: string;
  menu: TrayMenuItem[];
}

export class TrayController {
  readonly #deps: TrayControllerDeps;
  #tray: Tray | null = null;
  #timer: ReturnType<typeof setInterval> | null = null;
  #title = '';
  #tooltip = 'Superfocus';
  #menu: TrayMenuItem[] = [];

  constructor(deps: TrayControllerDeps) {
    this.#deps = deps;
  }

  start(): void {
    const iconPath = resolveTrayIconPath({
      resourcesPath: process.resourcesPath,
      appPath: app.getAppPath(),
      dirname: __dirname,
    });
    const fromFile = iconPath ? nativeImage.createFromPath(iconPath) : null;
    const image = fromFile && !fromFile.isEmpty() ? fromFile : nativeImage.createFromDataURL(TRAY_ICON_DATA_URL);
    if (process.platform === 'darwin') image.setTemplateImage(true);
    this.#tray = new Tray(image);
    this.#tray.setToolTip('Superfocus');
    if (process.platform === 'win32') {
      this.#tray.on('click', () => this.#deps.onOpenMain());
    }
    this.update();
    if (!this.#timer) {
      this.#timer = setInterval(() => this.#tick(), 1000);
    }
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    this.#tray?.destroy();
    this.#tray = null;
  }

  update(): void {
    const snapshot = this.#deps.getSnapshot();
    const nowMs = this.#deps.now?.() ?? Date.now();
    const receivedAt = this.#deps.getReceivedAt();
    this.#title = trayTitle(snapshot, nowMs, receivedAt);
    this.#tooltip = trayTooltip(snapshot, nowMs, receivedAt);
    this.#menu = buildTrayMenuTemplate(snapshot, this.#deps.getMenuState());
    if (!this.#tray) return;
    if (process.platform === 'darwin') {
      this.#tray.setTitle(this.#title, { fontType: 'monospacedDigit' });
    }
    this.#tray.setToolTip(this.#tooltip);
    this.#tray.setContextMenu(
      Menu.buildFromTemplate(
        toElectronMenuTemplate(this.#menu, {
          onCommand: (command) => this.#deps.onCommand(command),
        }),
      ),
    );
  }

  #tick(): void {
    const snapshot = this.#deps.getSnapshot();
    if (snapshot.status !== 'active' && !snapshot.pomodoro?.counting) return;
    const nowMs = this.#deps.now?.() ?? Date.now();
    const receivedAt = this.#deps.getReceivedAt();
    this.#title = trayTitle(snapshot, nowMs, receivedAt);
    this.#tooltip = trayTooltip(snapshot, nowMs, receivedAt);
    if (!this.#tray) return;
    if (process.platform === 'darwin') {
      this.#tray.setTitle(this.#title, { fontType: 'monospacedDigit' });
    }
    this.#tray.setToolTip(this.#tooltip);
  }

  getState(): TrayStateSnapshot {
    return { title: this.#title, tooltip: this.#tooltip, menu: this.#menu };
  }

  async invokeItem(id: string): Promise<boolean> {
    const item = findTrayMenuItem(this.#menu, id);
    if (!item || item.type === 'separator' || item.type === 'label' || item.type === 'submenu') return false;
    if (item.command) await this.#deps.onCommand(item.command);
    return true;
  }
}
