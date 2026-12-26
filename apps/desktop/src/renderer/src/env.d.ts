/// <reference types="vite/client" />
import type { SuperfocusBridge } from '../../shared/bridge';

declare global {
  interface Window {
    readonly superfocus?: SuperfocusBridge;
  }
}

export {};
