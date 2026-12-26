export const desktopWindowKinds = ['main', 'mini', 'reminder', 'shield', 'spotlight'] as const;

export type DesktopWindowKind = (typeof desktopWindowKinds)[number];

export interface DesktopBridge {
  readonly platform: string;
  openWindow(kind: DesktopWindowKind): Promise<void>;
}
