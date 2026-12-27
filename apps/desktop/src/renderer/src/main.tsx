import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App, createBridgeStorageAdapter } from '@superfocus/ui';
import '@superfocus/ui/styles.css';
import { desktopBridgeFromPreload } from '../bridge';

const preload = window.superfocus;
const bridge = desktopBridgeFromPreload(preload);
const storage = preload ? createBridgeStorageAdapter(preload.storage) : undefined;

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root not found');

createRoot(container).render(
  <StrictMode>
    <App environment={{ platform: preload?.platform ?? 'web', bridge }} storage={storage} />
  </StrictMode>,
);
