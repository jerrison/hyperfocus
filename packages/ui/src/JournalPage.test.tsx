import { createMemoryHistory } from '@tanstack/react-router';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryStorageAdapter,
  createJournalEntry,
  exportJournalJson,
  toDateKey,
  type JournalEntry,
  type Task,
} from '@superfocus/core';
import { App } from './App';
import { createAppRouter } from './router';
import { useUiStore } from './state/uiStore';
import { createTestBridge, seedCompletedOnboarding } from './test/helpers';

function renderJournal(options: { storage?: MemoryStorageAdapter; bridge?: ReturnType<typeof createTestBridge> } = {}) {
  const storage = options.storage ?? new MemoryStorageAdapter();
  seedCompletedOnboarding(storage);
  const router = createAppRouter({ history: createMemoryHistory({ initialEntries: ['/journal'] }) });
  render(<App router={router} storage={storage} environment={{ platform: 'darwin', bridge: options.bridge }} />);
  return { storage, router };
}

async function entriesIn(storage: MemoryStorageAdapter): Promise<JournalEntry[]> {
  return (await storage.list('journalEntries')) as unknown as JournalEntry[];
}

async function tasksIn(storage: MemoryStorageAdapter): Promise<Task[]> {
  return (await storage.list('tasks')) as unknown as Task[];
}

function pasteText(editor: HTMLElement, text: string) {
  const event = new Event('paste', { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', {
    value: {
      getData: (type: string) => (type === 'text/plain' ? text : ''),
      files: [],
      items: [],
      types: ['text/plain'],
    },
  });
  editor.dispatchEvent(event);
}

async function replaceEditorText(editor: HTMLElement, text: string) {
  editor.focus();
  const range = document.createRange();
  range.selectNodeContents(editor);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
  document.dispatchEvent(new Event('selectionchange'));
  pasteText(editor, text);
  await waitFor(() => expect(editor.textContent).toContain(text));
}

function selectEditorText(editor: HTMLElement, text: string) {
  editor.focus();
  const walker = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const index = node.textContent?.indexOf(text) ?? -1;
    if (index < 0) continue;
    const range = document.createRange();
    range.setStart(node, index);
    range.setEnd(node, index + text.length);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    return;
  }
  throw new Error(`Text not found in editor: ${text}`);
}

beforeEach(() => {
  useUiStore.setState({
    theme: 'light',
    view: 'day',
    currentDate: toDateKey(new Date()),
    settingsOpen: false,
    walkthroughActive: false,
    walkthroughStep: 0,
    shortcutsHelpOpen: false,
    journalIntent: null,
    journalHighlightId: null,
    selectedCoachThreadId: null,
    coachHandoff: null,
  });
});

describe('Journal page', () => {
  it('lists seeded entries with summary counts and adds a quick note', async () => {
    const { storage } = renderJournal();
    await screen.findByRole('region', { name: 'Journal' });
    expect(await screen.findByText('Season kickoff: protect the mornings and ship the calendar.')).toBeInTheDocument();
    expect(screen.getByText(/1 entry · 1 this month · 0 on calendar/)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Quick note'), { target: { value: 'Call the bank about the invoice' } });
    fireEvent.click(screen.getByRole('button', { name: 'Quick note' }));

    expect(await screen.findByText('Call the bank about the invoice')).toBeInTheDocument();
    await waitFor(async () => expect(await entriesIn(storage)).toHaveLength(2));
    expect(screen.getByLabelText('Quick note')).toHaveValue('');
  });

  it('composes a markdown entry with the formatting toolbar and shows it on the calendar', async () => {
    const { storage, router } = renderJournal();
    await screen.findByRole('region', { name: 'Journal' });

    const editor = screen.getByLabelText('Journal entry') as HTMLElement;
    editor.focus();
    pasteText(editor, 'Today I shipped the journal.');
    await waitFor(() => expect(editor.textContent).toContain('Today I shipped the journal.'));
    selectEditorText(editor, 'Today');
    fireEvent.click(screen.getByRole('button', { name: 'Bold' }));
    await waitFor(() => expect(editor.querySelector('strong')?.textContent).toBe('Today'));

    fireEvent.change(screen.getByLabelText('Entry kind'), { target: { value: 'reflection' } });
    fireEvent.click(screen.getByLabelText('Show on calendar'));
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));

    await waitFor(() => {
      const articles = screen.getAllByRole('article');
      expect(articles.some((node) => node.textContent?.includes('Today I shipped the journal.'))).toBe(true);
    });
    const article = screen
      .getAllByRole('article')
      .find((node) => node.textContent?.includes('Today I shipped the journal.')) as HTMLElement;
    expect(within(article).getByText('Reflection')).toBeInTheDocument();
    expect(within(article).getByText('On calendar')).toBeInTheDocument();
    expect(article.querySelector('strong')?.textContent).toBe('Today');

    await waitFor(async () => {
      const entries = await entriesIn(storage);
      const created = entries.find((entry) => entry.body.includes('shipped the journal'));
      expect(created).toMatchObject({ kind: 'reflection', format: 'markdown', showOnCalendar: true });
      expect(created?.body).toBe('**Today** I shipped the journal.');
    });

    await act(async () => {
      await router.navigate({ to: '/' });
    });
    await screen.findByRole('region', { name: 'Calendar' });
    const row = await screen.findByTestId('all-day-row');
    const chip = await within(row).findByRole('button', { name: /Today\*\* I shipped the journal/ });
    fireEvent.click(chip);
    await screen.findByRole('region', { name: 'Journal' });
    await waitFor(() => {
      const highlighted = document.querySelector('article.ring-2');
      expect(highlighted?.textContent).toContain('shipped the journal');
    });
  });

  it('edits and deletes entries', async () => {
    const { storage } = renderJournal();
    await screen.findByRole('region', { name: 'Journal' });
    const article = (await screen.findByText('Season kickoff: protect the mornings and ship the calendar.')).closest(
      'article',
    ) as HTMLElement;

    fireEvent.click(within(article).getByRole('button', { name: 'Edit' }));
    const editRegion = await screen.findByRole('region', { name: 'Edit journal entry' });
    const editor = within(editRegion).getByLabelText('Journal entry') as HTMLElement;
    await waitFor(() => expect(editor.textContent).toContain('Season kickoff'));
    await replaceEditorText(editor, 'Season kickoff: protect mornings.');
    fireEvent.click(within(editRegion).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(screen.getByText('Season kickoff: protect mornings.')).toBeInTheDocument());
    await waitFor(async () => {
      const entries = await entriesIn(storage);
      expect(entries[0]?.body).toBe('Season kickoff: protect mornings.');
      expect(entries[0]?.updatedAt).not.toBeNull();
    });

    const updatedArticle = screen.getByText('Season kickoff: protect mornings.').closest('article') as HTMLElement;
    fireEvent.click(within(updatedArticle).getByRole('button', { name: 'Delete' }));
    expect(within(updatedArticle).getByRole('button', { name: 'Confirm delete' })).toBeInTheDocument();
    fireEvent.click(within(updatedArticle).getByRole('button', { name: 'Cancel' }));
    expect(within(updatedArticle).getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    fireEvent.click(within(updatedArticle).getByRole('button', { name: 'Delete' }));
    fireEvent.click(within(updatedArticle).getByRole('button', { name: 'Confirm delete' }));
    await waitFor(() => expect(screen.queryByText('Season kickoff: protect mornings.')).not.toBeInTheDocument());
    await waitFor(async () => expect(await entriesIn(storage)).toHaveLength(0));
  });

  it('filters entries by kind, month and search', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    const now = new Date();
    const today = toDateKey(now);
    await storage.put(
      'journalEntries',
      'reflection-1',
      createJournalEntry({ body: 'Reflection on deep focus', date: today, kind: 'reflection', now }),
    );
    await storage.put(
      'journalEntries',
      'older-1',
      createJournalEntry({ body: 'Older note from last month', date: '2026-11-02', kind: 'note', now }),
    );
    renderJournal({ storage });
    await screen.findByRole('region', { name: 'Journal' });
    expect(await screen.findByText('Reflection on deep focus')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Reflections' }));
    expect(screen.getByText('Reflection on deep focus')).toBeInTheDocument();
    expect(screen.queryByText('Older note from last month')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    fireEvent.change(screen.getByLabelText('Filter by month'), { target: { value: '2026-11' } });
    expect(screen.getByText('Older note from last month')).toBeInTheDocument();
    expect(screen.queryByText('Reflection on deep focus')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Filter by month'), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText('Search journal'), { target: { value: 'deep' } });
    expect(screen.getByText('Reflection on deep focus')).toBeInTheDocument();
    expect(screen.queryByText('Older note from last month')).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Search journal'), { target: { value: 'nothing matches' } });
    expect(screen.getByText('No entries match your filters.')).toBeInTheDocument();
  });

  it('turns a brain dump into tasks', async () => {
    const { storage } = renderJournal();
    await screen.findByRole('region', { name: 'Journal' });

    fireEvent.click(screen.getByRole('button', { name: 'Brain dump' }));
    const panel = await screen.findByRole('region', { name: 'Brain dump' });
    fireEvent.change(within(panel).getByLabelText('Brain dump text'), {
      target: {
        value: 'Backtest PMT strategy v4 for 90 min by friday\nEmail Sam about the invoice tomorrow',
      },
    });
    fireEvent.click(within(panel).getByRole('button', { name: 'Turn into tasks' }));

    const drafts = await within(panel).findByRole('list', { name: 'Brain dump drafts' });
    const titles = within(drafts)
      .getAllByLabelText('Draft task title')
      .map((input) => (input as HTMLInputElement).value);
    expect(titles).toEqual(['Backtest PMT strategy v4', 'Email Sam about the invoice']);

    fireEvent.click(within(panel).getByRole('button', { name: 'Add 2 tasks' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Brain dump' })).not.toBeInTheDocument());
    await waitFor(async () => {
      const tasks = await tasksIn(storage);
      expect(tasks.some((task) => task.title === 'Backtest PMT strategy v4' && task.estimatedMinutes === 90)).toBe(true);
      expect(tasks.some((task) => task.title === 'Email Sam about the invoice')).toBe(true);
    });
  });

  it('imports entries from a Superfocus journal export and shows the imported badge', async () => {
    const { storage } = renderJournal();
    await screen.findByRole('region', { name: 'Journal' });

    const exported = exportJournalJson([
      createJournalEntry({ body: 'Imported from my old journal', date: '2026-12-20', kind: 'note', now: new Date() }),
    ]);
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import entries' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Superfocus export' }));
    expect(within(dialog).getByText('From Superfocus export')).toBeInTheDocument();
    const file = new File([exported], 'superfocus-journal.json', { type: 'application/json' });
    fireEvent.change(within(dialog).getByLabelText('Journal import file'), { target: { files: [file] } });

    expect(await within(dialog).findByText('1 new entry')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 1 entry' }));

    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Import entries' })).not.toBeInTheDocument());
    expect(await screen.findByText('Imported from my old journal')).toBeInTheDocument();
    expect(screen.getByText('Imported from JSON')).toBeInTheDocument();
    await waitFor(async () => expect(await entriesIn(storage)).toHaveLength(2));
  });

  it('imports markdown files with dates in the file name', async () => {
    const { storage } = renderJournal();
    await screen.findByRole('region', { name: 'Journal' });

    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import entries' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Markdown' }));
    const file = new File(['A markdown memory from the trip.'], '2026-11-15-trip.md', { type: 'text/markdown' });
    fireEvent.change(within(dialog).getByLabelText('Journal import file'), { target: { files: [file] } });

    expect(await within(dialog).findByText('1 new entry')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 1 entry' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Import entries' })).not.toBeInTheDocument());
    expect(await screen.findByText('A markdown memory from the trip.')).toBeInTheDocument();
    await waitFor(async () => {
      const entries = await entriesIn(storage);
      expect(entries.some((entry) => entry.body === 'A markdown memory from the trip.' && entry.date === '2026-11-15')).toBe(true);
    });
  });

  it('exports entries through the desktop bridge', async () => {
    const writeExport = vi.fn(async (fileName: string) => ({ path: `/tmp/exports/${fileName}` }));
    const bridge = createTestBridge({ writeExport });
    renderJournal({ bridge });
    await screen.findByRole('region', { name: 'Journal' });
    await screen.findByText('Season kickoff: protect the mornings and ship the calendar.');

    fireEvent.click(screen.getByRole('button', { name: 'Export' }));
    await waitFor(() => expect(writeExport).toHaveBeenCalledTimes(1));
    const [fileName, contents] = writeExport.mock.calls[0] as unknown as [string, string];
    expect(fileName).toMatch(/^superfocus-journal-\d{4}-\d{2}-\d{2}\.json$/);
    expect(JSON.parse(contents).entries[0].body).toContain('Season kickoff');
    expect(await screen.findByText(/Exported 1 entry to \/tmp\/exports\//)).toBeInTheDocument();
  });

  it('opens the composer and brain dump from UI store intents', async () => {
    renderJournal();
    await screen.findByRole('region', { name: 'Journal' });

    act(() => useUiStore.getState().requestJournalIntent('braindump'));
    expect(await screen.findByRole('region', { name: 'Brain dump' })).toBeInTheDocument();

    act(() => useUiStore.getState().requestJournalIntent('compose'));
    await waitFor(() => expect(screen.getByLabelText('Journal entry')).toHaveFocus());
  });

  it('preserves imported kind and converts an edited imported entry to markdown', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    await storage.put(
      'journalEntries',
      'imported-1',
      createJournalEntry({
        body: 'Plain imported text',
        date: '2026-12-20',
        kind: 'imported',
        format: 'plain',
        source: 'day_one',
        now: new Date(),
      }),
    );
    renderJournal({ storage });
    await screen.findByRole('region', { name: 'Journal' });
    const article = (await screen.findByText('Plain imported text')).closest('article') as HTMLElement;
    fireEvent.click(within(article).getByRole('button', { name: 'Edit' }));
    const editRegion = await screen.findByRole('region', { name: 'Edit journal entry' });
    expect(within(editRegion).getByLabelText('Entry kind')).toHaveValue('imported');
    const editor = within(editRegion).getByLabelText('Journal entry') as HTMLElement;
    await waitFor(() => expect(editor.textContent).toContain('Plain imported text'));
    await replaceEditorText(editor, 'Plain imported text edited');
    fireEvent.click(within(editRegion).getByRole('button', { name: 'Save changes' }));
    await waitFor(async () => {
      const entries = await entriesIn(storage);
      const edited = entries.find((entry) => entry.body === 'Plain imported text edited');
      expect(edited).toMatchObject({ kind: 'imported', format: 'markdown' });
    });
  });

  it('asks for a date instead of failing when the date is cleared', async () => {
    const { storage } = renderJournal();
    await screen.findByRole('region', { name: 'Journal' });
    const editor = screen.getByLabelText('Journal entry') as HTMLElement;
    editor.focus();
    pasteText(editor, 'No date note');
    await waitFor(() => expect(editor.textContent).toContain('No date note'));
    fireEvent.change(screen.getByLabelText('Entry date'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    expect(await screen.findByText('Pick a date for this entry.')).toBeInTheDocument();
    await waitFor(async () => expect(await entriesIn(storage)).toHaveLength(1));
  });

  it('imports files under the source chosen before the file is read', async () => {
    const { storage } = renderJournal();
    await screen.findByRole('region', { name: 'Journal' });
    fireEvent.click(screen.getByRole('button', { name: 'Import' }));
    const dialog = await screen.findByRole('dialog', { name: 'Import entries' });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Obsidian' }));
    expect(within(dialog).getByText('From Obsidian')).toBeInTheDocument();
    const file = new File(['A note from a file.'], '2026-11-15-note.md', { type: 'text/markdown' });
    fireEvent.change(within(dialog).getByLabelText('Journal import file'), { target: { files: [file] } });
    expect(await within(dialog).findByText('1 new entry')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Import 1 entry' }));
    await waitFor(async () => {
      const entries = await entriesIn(storage);
      expect(entries.some((entry) => entry.source === 'obsidian')).toBe(true);
    });
  });

  it('filters unlock reasons', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    await storage.put(
      'journalEntries',
      'unlock-1',
      createJournalEntry({ body: 'Needed a break', date: '2026-12-20', kind: 'unlockReason', now: new Date() }),
    );
    renderJournal({ storage });
    await screen.findByRole('region', { name: 'Journal' });
    fireEvent.click(screen.getByRole('button', { name: 'Unlock reasons' }));
    expect(screen.getByText('Needed a break')).toBeInTheDocument();
  });

  it('clears the calendar highlight after leaving the journal', async () => {
    const { storage, router } = renderJournal();
    await screen.findByRole('region', { name: 'Journal' });
    await screen.findByText('Season kickoff: protect the mornings and ship the calendar.');
    const entries = await entriesIn(storage);
    const entry = entries[0] as JournalEntry;
    act(() => useUiStore.getState().setJournalHighlightId(entry.id));
    await waitFor(() => expect(document.querySelector('article.ring-2')).not.toBeNull());
    await act(async () => {
      await router.navigate({ to: '/' });
    });
    await screen.findByRole('region', { name: 'Calendar' });
    await act(async () => {
      await router.navigate({ to: '/journal' });
    });
    await screen.findByRole('region', { name: 'Journal' });
    await waitFor(() => expect(document.querySelector('article.ring-2')).toBeNull());
  });

  it('shows the unlock reason option when editing an unlock reason entry', async () => {
    const storage = new MemoryStorageAdapter();
    seedCompletedOnboarding(storage);
    await storage.put(
      'journalEntries',
      'unlock-1',
      createJournalEntry({ body: 'Needed a break', date: '2026-12-20', kind: 'unlockReason', now: new Date() }),
    );
    renderJournal({ storage });
    await screen.findByRole('region', { name: 'Journal' });
    const article = (await screen.findByText('Needed a break')).closest('article') as HTMLElement;
    fireEvent.click(within(article).getByRole('button', { name: 'Edit' }));
    const editRegion = await screen.findByRole('region', { name: 'Edit journal entry' });
    expect(within(editRegion).getByLabelText('Entry kind')).toHaveValue('unlockReason');
    expect(within(editRegion).getByRole('option', { name: 'Unlock reason' })).toBeInTheDocument();
  });
});
