import { createMemoryHistory } from '@tanstack/react-router';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';
import type { DesktopBridge } from './lib/windows';
import { createAppRouter } from './router';
import { useUiStore } from './state/uiStore';

function renderApp(options: { bridge?: DesktopBridge } = {}) {
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/'] }) });
  render(<App router={router} environment={{ platform: 'darwin', bridge: options.bridge }} />);
  return router;
}

beforeEach(() => {
  useUiStore.setState({ theme: 'light' });
  document.documentElement.classList.remove('dark');
  document.documentElement.removeAttribute('data-theme');
});

describe('App shell', () => {
  it('renders the shared shell on the Today route', async () => {
    renderApp();
    expect(await screen.findByRole('heading', { name: 'Today' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument();
    expect(await screen.findByText(/stored locally/i)).toBeInTheDocument();
  });

  it('navigates between surfaces', async () => {
    renderApp();
    await screen.findByRole('heading', { name: 'Today' });
    fireEvent.click(screen.getByRole('link', { name: 'Tasks' }));
    expect(await screen.findByRole('heading', { name: 'Tasks' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Tasks' })).toHaveAttribute('aria-current', 'page');
  });

  it('toggles the dark theme on the document root', async () => {
    renderApp();
    await screen.findByRole('heading', { name: 'Today' });
    const toggle = screen.getByRole('switch', { name: 'Dark theme' });
    expect(document.documentElement).not.toHaveClass('dark');
    fireEvent.click(toggle);
    await waitFor(() => expect(document.documentElement).toHaveClass('dark'));
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
  });

  it('opens desktop windows through the bridge when present', async () => {
    const openWindow: DesktopBridge['openWindow'] = vi.fn(async () => undefined);
    renderApp({ bridge: { platform: 'darwin', openWindow } });
    await screen.findByRole('heading', { name: 'Today' });
    fireEvent.click(screen.getByRole('button', { name: 'Mini timer' }));
    expect(openWindow).toHaveBeenCalledWith('mini');
  });

  it('shows the desktop-only hint when no bridge is present', async () => {
    renderApp();
    await screen.findByRole('heading', { name: 'Today' });
    expect(screen.getByText(/desktop app/i)).toBeInTheDocument();
  });
});
