import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { SpotlightWindow } from '@superfocus/ui';
import '@superfocus/ui/styles.css';

const container = document.getElementById('root');
if (!container) throw new Error('Root element #root not found');

createRoot(container).render(
  <StrictMode>
    <SpotlightWindow />
  </StrictMode>,
);
