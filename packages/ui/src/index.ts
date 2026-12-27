export { App, type AppProps } from './App';
export { createAppRouter, type AppRouter } from './router';
export { createBridgeStorageAdapter, type StorageBridge } from './lib/bridgeStorage';
export { MiniWindow, type MiniWindowProps } from './components/windows/MiniWindow';
export { ReminderWindow, type ReminderWindowProps } from './components/windows/ReminderWindow';
export { ShieldWindow } from './components/windows/ShieldWindow';
export { SpotlightWindow, type SpotlightWindowProps } from './components/windows/SpotlightWindow';
export {
  desktopWindowKinds,
  type DesktopBridge,
  type DesktopWindowKind,
  type ReminderBridge,
  type ReminderCommand,
  type SpotlightBridge,
  type WidgetBridge,
} from './lib/windows';
