import type { DesktopWindowKind as UiDesktopWindowKind } from '@superfocus/ui';

export const desktopWindowKinds = [
  'main',
  'mini',
  'reminder',
  'shield',
  'spotlight',
] as const satisfies readonly UiDesktopWindowKind[];

export type DesktopWindowKind = (typeof desktopWindowKinds)[number];

export function isDesktopWindowKind(value: unknown): value is DesktopWindowKind {
  if (typeof value !== 'string') return false;
  return desktopWindowKinds.some((kind) => kind === value);
}
