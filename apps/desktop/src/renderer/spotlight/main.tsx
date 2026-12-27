import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SpotlightWindow } from '@superfocus/ui';
import '@superfocus/ui/styles.css';
import { desktopBridgeFromPreload, rendererStoreFromPreload } from '../bridge';

const preload = window.superfocus;
const bridge = desktopBridgeFromPreload(preload);
const store = rendererStoreFromPreload(preload);

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root not found');

createRoot(container).render(
  <StrictMode>
    <SpotlightWindow bridge={bridge} store={store} />
  </StrictMode>,
);
