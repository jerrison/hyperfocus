import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from '../src/App';
import '../src/styles/index.css';

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root not found');

const capacitor = (window as unknown as { Capacitor?: { getPlatform?: () => string; isNativePlatform?: () => boolean } })
  .Capacitor;
const platform = capacitor?.isNativePlatform?.() ? (capacitor.getPlatform?.() ?? 'android') : 'web';

createRoot(container).render(
  <StrictMode>
    <App environment={{ platform }} />
  </StrictMode>,
);
