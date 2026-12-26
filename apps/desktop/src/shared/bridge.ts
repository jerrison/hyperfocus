import type { DesktopWindowKind } from './windows';

export interface SuperfocusBridge {
  readonly platform: string;
  readonly versions: {
    readonly electron: string;
    readonly chrome: string;
    readonly node: string;
  };
  openWindow(kind: DesktopWindowKind): Promise<void>;
}
