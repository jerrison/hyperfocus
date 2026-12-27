import type { CollectionName } from '@superfocus/core';
import type { DesktopWindowKind } from './windows';

export interface StorageBridge {
  get(collection: CollectionName, id: string): Promise<unknown | null>;
  put(collection: CollectionName, id: string, value: unknown): Promise<void>;
  delete(collection: CollectionName, id: string): Promise<void>;
  list(collection: CollectionName): Promise<unknown[]>;
  clear(collection: CollectionName): Promise<void>;
}

export interface SuperfocusBridge {
  readonly platform: string;
  readonly versions: {
    readonly electron: string;
    readonly chrome: string;
    readonly node: string;
  };
  openWindow(kind: DesktopWindowKind): Promise<void>;
  readonly storage: StorageBridge;
}
