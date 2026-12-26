import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, type DesktopBridge } from '@superfocus/ui';
import '@superfocus/ui/styles.css';

const preload = window.superfocus;
const bridge: DesktopBridge | undefined = preload
  ? { platform: preload.platform, openWindow: (kind) => preload.openWindow(kind) }
  : undefined;

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root not found');

createRoot(container).render(
  <StrictMode>
    <App environment={{ platform: preload?.platform ?? 'web', bridge }} />
  </StrictMode>,
);
