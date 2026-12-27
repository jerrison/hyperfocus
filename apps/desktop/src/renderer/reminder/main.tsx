import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ReminderWindow } from '@superfocus/ui';
import '@superfocus/ui/styles.css';
import { desktopBridgeFromPreload } from '../bridge';

const bridge = desktopBridgeFromPreload(window.superfocus);

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root not found');

createRoot(container).render(
  <StrictMode>
    <ReminderWindow bridge={bridge} />
  </StrictMode>,
);
