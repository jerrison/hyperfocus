import { createMemoryHistory } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  MemoryStorageAdapter,
  toDateKey,
  type Block,
  type FocusSettings,
  type Loop,
  type LoopRun,
  type ToolkitSettings,
} from '@superfocus/core';
import { App } from './App';
import { createAppRouter } from './router';
import { useUiStore } from './state/uiStore';
import { seedCompletedOnboarding } from './test/helpers';

const ICS = [
  'BEGIN:VCALENDAR',
  'VERSION:2.0',
  'BEGIN:VEVENT',
  'UID:event-1@example.test',
  'DTSTART:20261228T170000Z',
  'DTEND:20261228T180000Z',
  'SUMMARY:Team sync',
  'END:VEVENT',
  'BEGIN:VEVENT',
  'UID:event-2@example.test',
  'DTSTART;VALUE=DATE:20261229',
  'DTEND;VALUE=DATE:20261230',
  'SUMMARY:Offsite',
  'END:VEVENT',
  'END:VCALENDAR',
].join('\r\n');

function renderToolkit(options: { storage?: MemoryStorageAdapter } = {}) {
  const storage = options.storage ?? new MemoryStorageAdapter();
  seedCompletedOnboarding(storage);
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/toolkit'] }) });
  render(<App router={router} storage={storage} environment={{ platform: 'darwin' }} />);
  return { storage, router };
}

async function list<T>(
  storage: MemoryStorageAdapter,
  collection: 'loops' | 'loopRuns' | 'blocks' | 'toolkitSettings' | 'focusSettings' | 'coachThreads',
): Promise<T[]> {
  return (await storage.list(collection)) as unknown as T[];
}

beforeEach(() => {
  useUiStore.setState({
    theme: 'light',
    view: 'day',
    currentDate: toDateKey(new Date()),
    settingsOpen: false,
    walkthroughActive: false,
    shortcutsHelpOpen: false,
    toolkitSection: null,
    selectedCoachThreadId: null,
  });
});

describe('Toolkit page', () => {
  it('renders integrations, 8 extensions and loop templates', async () => {
    renderToolkit();
    await screen.findByRole('region', { name: 'Toolkit' });

    const integrations = screen.getByRole('region', { name: 'Integrations' });
    for (const name of ['Calendar', 'Slack', 'Meetings', 'MCP', 'API', 'Connectors for your coach']) {
      expect(within(integrations).getByText(name)).toBeInTheDocument();
    }

    const extensions = screen.getByRole('region', { name: 'Extensions' });
    expect(within(extensions).getAllByRole('switch')).toHaveLength(8);
    for (const name of [
      'Distraction Blocking',
      'Attention Budget',
      'Top Thing',
      'Pomodoro',
      'Reality Tracking',
      'Meetings Coach',
      'Writing Coach',
      'Stack',
    ]) {
      expect(within(extensions).getByText(name)).toBeInTheDocument();
    }
    await waitFor(() =>
      expect(within(extensions).getByRole('switch', { name: 'Enable Stack' })).toHaveAttribute('aria-checked', 'true'),
    );
    expect(within(extensions).getByRole('switch', { name: 'Enable Pomodoro' })).toHaveAttribute('aria-checked', 'false');

    const loops = screen.getByRole('region', { name: 'Loops' });
    expect(within(loops).getByText('Morning brief')).toBeInTheDocument();
    expect(within(loops).getByText('Never miss a task')).toBeInTheDocument();
    expect(within(loops).getByText('Focus trend')).toBeInTheDocument();
    expect(within(loops).queryByText('Weekly review')).not.toBeInTheDocument();
    expect(within(loops).getByText('No loops yet. Add a template or create your own.')).toBeInTheDocument();

    fireEvent.click(within(loops).getByRole('button', { name: 'See more' }));
    expect(within(loops).getByText('Weekly review')).toBeInTheDocument();
    expect(within(loops).getByText('Wrap your day')).toBeInTheDocument();
  });

  it('toggles extensions and keeps Pomodoro in sync with focus settings', async () => {
    const { storage } = renderToolkit();
    await screen.findByRole('region', { name: 'Toolkit' });

    fireEvent.click(screen.getByRole('switch', { name: 'Enable Pomodoro' }));
    await waitFor(async () => {
      const focus = await list<FocusSettings>(storage, 'focusSettings');
      expect(focus[0]?.pomodoro.enabled).toBe(true);
    });
    expect(screen.getByRole('switch', { name: 'Enable Pomodoro' })).toHaveAttribute('aria-checked', 'true');

    fireEvent.click(screen.getByRole('switch', { name: 'Enable Reality Tracking' }));
    await waitFor(async () => {
      const toolkit = await list<ToolkitSettings>(storage, 'toolkitSettings');
      expect(toolkit[0]?.extensions.realityTracking).toBe(true);
    });
    expect(await screen.findByText('Reality Tracking turned on')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch', { name: 'Enable Stack' }));
    await waitFor(async () => {
      const toolkit = await list<ToolkitSettings>(storage, 'toolkitSettings');
      expect(toolkit[0]?.extensions.stack).toBe(false);
    });

    fireEvent.click(within(screen.getByRole('region', { name: 'Extensions' })).getByRole('button', { name: 'See more' }));
    expect(screen.getByText(/Presets block or allow chosen apps and websites/)).toBeInTheDocument();
    expect(screen.getByText(/Daily minute allowances for distracting apps and websites/)).toBeInTheDocument();
    expect(screen.getByText(/Pick one task a day, lock distractions until it is done/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open Distraction Blocking settings' }));
    const dialog = await screen.findByRole('dialog', { name: 'Settings' });
    expect(await within(dialog).findByRole('heading', { name: 'Distraction Blocking' })).toBeInTheDocument();
  });

  it('reads a system calendar .ics file and clears imported events', async () => {
    const { storage } = renderToolkit();
    await screen.findByRole('region', { name: 'Toolkit' });

    fireEvent.click(screen.getByRole('button', { name: /Your local calendar and a read-only system calendar import/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Calendar integration' });
    expect(within(dialog).getByText('Local calendar')).toBeInTheDocument();
    expect(within(dialog).getByText('System calendar (read-only)')).toBeInTheDocument();

    const file = new File([ICS], 'calendar.ics', { type: 'text/calendar' });
    fireEvent.change(within(dialog).getByLabelText('System calendar .ics file'), { target: { files: [file] } });

    expect(await screen.findByText('Read 2 events from your system calendar')).toBeInTheDocument();
    await waitFor(async () => {
      const blocks = await list<Block>(storage, 'blocks');
      expect(blocks.filter((block) => block.source === 'systemCalendar')).toHaveLength(2);
    });
    expect(await within(dialog).findByText(/Last read .* from calendar\.ics · 2 events in your calendar/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Clear imported events' }));
    expect(await screen.findByText('Removed 2 imported events')).toBeInTheDocument();
    await waitFor(async () => {
      const blocks = await list<Block>(storage, 'blocks');
      expect(blocks.filter((block) => block.source === 'systemCalendar')).toHaveLength(0);
    });
  });

  it('explains local-first integrations', async () => {
    renderToolkit();
    await screen.findByRole('region', { name: 'Toolkit' });

    fireEvent.click(screen.getByRole('button', { name: /Show teammates when you're in deep work/ }));
    const slack = await screen.findByRole('dialog', { name: 'Slack integration' });
    expect(within(slack).getByText(/no Slack account or server connection/)).toBeInTheDocument();
    fireEvent.click(within(slack).getByRole('button', { name: 'Close' }));

    fireEvent.click(screen.getByRole('button', { name: /Build your own tools on Superfocus/ }));
    const api = await screen.findByRole('dialog', { name: 'API integration' });
    expect(within(api).getByText(/export and import JSON from Settings → General/)).toBeInTheDocument();
  });

  it('adds a loop template, runs it, edits it and deletes it', async () => {
    const { storage, router } = renderToolkit();
    await screen.findByRole('region', { name: 'Toolkit' });
    const loops = screen.getByRole('region', { name: 'Loops' });

    const morningCard = within(loops).getByText('Morning brief').closest('div') as HTMLElement;
    fireEvent.click(within(morningCard).getByRole('button', { name: 'Add loop' }));
    expect(await screen.findByText('Added loop “Morning brief”')).toBeInTheDocument();
    await waitFor(async () => expect(await list<Loop>(storage, 'loops')).toHaveLength(1));
    expect(within(morningCard).getByRole('button', { name: 'Added' })).toBeDisabled();

    const yours = await within(loops).findByRole('list', { name: 'Your loops' });
    fireEvent.click(within(yours).getByRole('button', { name: 'Run now' }));
    await waitFor(async () => expect(await list<LoopRun>(storage, 'loopRuns')).toHaveLength(1));
    expect(await within(yours).findByText(/Last run/)).toBeInTheDocument();
    expect(within(yours).getByRole('button', { name: 'Open in Coach' })).toBeInTheDocument();

    fireEvent.click(within(yours).getByRole('button', { name: 'Edit' }));
    const editor = await screen.findByRole('dialog', { name: 'Edit loop' });
    fireEvent.change(within(editor).getByLabelText('Loop name'), { target: { value: 'Morning brief v2' } });
    fireEvent.change(within(editor).getByLabelText('Loop time'), { target: { value: '08:15' } });
    fireEvent.change(within(editor).getByLabelText('Loop instructions'), { target: { value: 'Keep it short.' } });
    fireEvent.click(within(editor).getByRole('button', { name: 'Save loop' }));
    await waitFor(async () => {
      const saved = (await list<Loop>(storage, 'loops'))[0];
      expect(saved?.name).toBe('Morning brief v2');
      expect(saved?.time).toBe('08:15');
      expect(saved?.instructions).toBe('Keep it short.');
    });
    expect(await screen.findByText('Morning brief v2')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('switch', { name: 'Enable Morning brief v2' }));
    await waitFor(async () => expect((await list<Loop>(storage, 'loops'))[0]?.enabled).toBe(false));

    fireEvent.click(screen.getByRole('button', { name: 'Open in Coach' }));
    await screen.findByRole('region', { name: 'Coach' });
    expect(router.state.location.pathname).toBe('/coach');
    expect(useUiStore.getState().selectedCoachThreadId).not.toBeNull();

    await act(async () => {
      await router.navigate({ to: '/toolkit' });
    });
    await screen.findByRole('region', { name: 'Toolkit' });
    fireEvent.click(await screen.findByRole('button', { name: 'Delete loop Morning brief v2' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(async () => expect(await list<Loop>(storage, 'loops')).toHaveLength(0));
    expect(await screen.findByText('Deleted loop “Morning brief v2”')).toBeInTheDocument();
  });

  it('creates a custom loop', async () => {
    const { storage } = renderToolkit();
    await screen.findByRole('region', { name: 'Toolkit' });

    fireEvent.click(screen.getByRole('button', { name: 'New loop' }));
    const dialog = await screen.findByRole('dialog', { name: 'New loop' });
    fireEvent.change(within(dialog).getByLabelText('Loop name'), { target: { value: 'Evening wrap' } });
    fireEvent.change(within(dialog).getByLabelText('Loop description'), { target: { value: 'Close the day' } });
    fireEvent.change(within(dialog).getByLabelText('Loop schedule'), { target: { value: 'weekly' } });
    fireEvent.change(within(dialog).getByLabelText('Loop time'), { target: { value: '18:00' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sat' }));
    fireEvent.change(within(dialog).getByLabelText('Loop instructions'), { target: { value: 'Summarize the day.' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create loop' }));

    await waitFor(async () => {
      const loops = await list<Loop>(storage, 'loops');
      expect(loops).toHaveLength(1);
      expect(loops[0]).toMatchObject({
        name: 'Evening wrap',
        description: 'Close the day',
        schedule: 'weekly',
        time: '18:00',
        weekdays: [1, 2, 3, 4, 5, 6],
        instructions: 'Summarize the day.',
      });
    });
    expect(await screen.findByText('Created loop “Evening wrap”')).toBeInTheDocument();
  });

  it('scrolls to the requested section and clears the intent', async () => {
    renderToolkit();
    await screen.findByRole('region', { name: 'Toolkit' });
    act(() => useUiStore.getState().requestToolkitSection('loops'));
    await waitFor(() => expect(useUiStore.getState().toolkitSection).toBeNull());
  });

  it('asks for a time when a loop time is cleared', async () => {
    renderToolkit();
    await screen.findByRole('region', { name: 'Toolkit' });
    fireEvent.click(screen.getByRole('button', { name: 'New loop' }));
    const dialog = await screen.findByRole('dialog', { name: 'New loop' });
    fireEvent.change(within(dialog).getByLabelText('Loop name'), { target: { value: 'Evening wrap' } });
    fireEvent.change(within(dialog).getByLabelText('Loop time'), { target: { value: '' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create loop' }));
    expect(await screen.findByText('Pick a time for this loop.')).toBeInTheDocument();
    expect(screen.getByRole('dialog', { name: 'New loop' })).toBeInTheDocument();
  });

  it('saves once loops without weekday filters', async () => {
    const { storage } = renderToolkit();
    await screen.findByRole('region', { name: 'Toolkit' });
    fireEvent.click(screen.getByRole('button', { name: 'New loop' }));
    const dialog = await screen.findByRole('dialog', { name: 'New loop' });
    fireEvent.change(within(dialog).getByLabelText('Loop name'), { target: { value: 'One-off' } });
    fireEvent.change(within(dialog).getByLabelText('Loop schedule'), { target: { value: 'once' } });
    fireEvent.change(within(dialog).getByLabelText('Loop time'), { target: { value: '18:00' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create loop' }));
    await waitFor(async () => {
      const loops = await list<Loop>(storage, 'loops');
      expect(loops.find((loop) => loop.name === 'One-off')?.weekdays).toEqual([]);
    });
  });
});
