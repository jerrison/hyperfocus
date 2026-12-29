import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Toaster } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryStorageAdapter,
  createJournalEntry,
  defaultAppSettings,
  type AppSettings,
  type JournalAttachment,
  type JournalEntry,
} from '@superfocus/core';
import { renderWithProviders } from '../../test/render';
import { JournalComposer } from './JournalComposer';

class FakeMediaRecorder {
  static isTypeSupported = () => true;
  state = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  constructor(public stream: MediaStream) {}
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['voice-bytes'], { type: 'audio/webm' }) });
    this.onstop?.();
  }
}

const stopTrack = vi.fn();
const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop: stopTrack }] }) as unknown as MediaStream);

function installRecorder() {
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia },
    configurable: true,
  });
}

function dictationSettings(overrides: Partial<AppSettings['journal']['transcription']> = {}): AppSettings {
  return {
    ...defaultAppSettings,
    journal: {
      ...defaultAppSettings.journal,
      transcription: {
        mode: 'openai-compatible',
        baseUrl: 'https://stt.example/v1',
        model: 'whisper-1',
        apiKey: 'test-key',
        ...overrides,
      },
    },
  };
}

function renderComposer(options: { editing?: JournalEntry | null; settings?: AppSettings; storage?: MemoryStorageAdapter } = {}) {
  const storage = options.storage ?? new MemoryStorageAdapter();
  if (options.settings) void storage.put('appSettings', 'app', options.settings);
  const onSaved = vi.fn();
  const onCancelEdit = vi.fn();
  const view = renderWithProviders(
    <>
      <JournalComposer editing={options.editing ?? null} onSaved={onSaved} onCancelEdit={onCancelEdit} />
      <Toaster />
    </>,
    { storage, seed: !options.settings },
  );
  return { ...view, onSaved, onCancelEdit };
}

async function entriesIn(storage: MemoryStorageAdapter): Promise<JournalEntry[]> {
  return (await storage.list('journalEntries')) as unknown as JournalEntry[];
}

function pasteText(editor: HTMLElement, text: string) {
  editor.focus();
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

async function recordVoiceNote() {
  fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
  await screen.findByRole('button', { name: 'Stop recording' });
  fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
}

beforeEach(() => {
  installRecorder();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  stopTrack.mockClear();
  getUserMedia.mockClear();
});

describe('JournalComposer', () => {
  it('adds a photo, shows a preview and saves it with the entry', async () => {
    const { storage, onSaved } = renderComposer();
    const input = screen.getByLabelText('Photo file');
    const photo = new File([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], 'note.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [photo] } });

    const preview = await screen.findByRole('img', { name: 'note.png' });
    expect(preview.getAttribute('src')).toMatch(/^data:image\/png;base64,/);
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const [entry] = await entriesIn(storage);
    expect(entry).toMatchObject({ body: '', format: 'markdown', kind: 'note' });
    expect(entry?.attachments).toHaveLength(1);
    expect(entry?.attachments[0]).toMatchObject({ kind: 'photo', name: 'note.png', mimeType: 'image/png' });
    expect(entry?.attachments[0]?.dataUrl).toMatch(/^data:image\/png;base64,/);
  });

  it('removes a photo and disables saving when nothing is left', async () => {
    renderComposer();
    expect(screen.getByRole('button', { name: 'Add note' })).toBeDisabled();
    const photo = new File([new Uint8Array([137, 80, 78, 71])], 'note.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Photo file'), { target: { files: [photo] } });
    await screen.findByRole('img', { name: 'note.png' });
    expect(screen.getByRole('button', { name: 'Add note' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo' }));
    await waitFor(() => expect(screen.queryByRole('img', { name: 'note.png' })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Add note' })).toBeDisabled();
  });

  it('shows a toast and keeps the entry empty when a photo cannot be read', async () => {
    renderComposer();
    const huge = new File([new Uint8Array(8 * 1024 * 1024 + 1)], 'huge.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Photo file'), { target: { files: [huge] } });
    expect(await screen.findByText("Couldn't read that photo.")).toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add note' })).toBeDisabled();
  });

  it('saves a voice note locally with playback when dictation is not configured', async () => {
    const { storage, onSaved } = renderComposer();
    expect(
      screen.getByText('Voice notes save with the entry. Set up dictation in Settings → Journal to turn speech into text.'),
    ).toBeInTheDocument();
    await recordVoiceNote();

    expect(await screen.findByText('Saved as a voice note')).toBeInTheDocument();
    expect(screen.getByText(/Voice note · 0:0\d/)).toBeInTheDocument();
    const audio = document.querySelector('audio');
    expect(audio?.getAttribute('src')).toMatch(/^data:audio\/webm;base64,/);
    expect(stopTrack).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const [entry] = await entriesIn(storage);
    expect(entry?.attachments).toHaveLength(1);
    expect(entry?.attachments[0]).toMatchObject({ kind: 'voice', mimeType: 'audio/webm', name: 'voice-note.webm' });
    expect(entry?.attachments[0]?.dataUrl).toMatch(/^data:audio\/webm;base64,/);
  });

  it('disables saving while a recording is in progress', async () => {
    renderComposer();
    const photo = new File([new Uint8Array([137, 80, 78, 71])], 'note.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Photo file'), { target: { files: [photo] } });
    await screen.findByRole('img', { name: 'note.png' });
    expect(screen.getByRole('button', { name: 'Add note' })).toBeEnabled();
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
    await screen.findByRole('button', { name: 'Stop recording' });
    expect(screen.getByRole('button', { name: 'Add note' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    expect(await screen.findByText('Saved as a voice note')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Add note' })).toBeEnabled();
  });

  it('ignores a second Record click while the microphone permission prompt is pending', async () => {
    let resolveStream!: (stream: MediaStream) => void;
    getUserMedia.mockImplementationOnce(
      () => new Promise<MediaStream>((resolve) => {
        resolveStream = resolve;
      }),
    );
    renderComposer();
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    await act(async () => {
      resolveStream({ getTracks: () => [{ stop: stopTrack }] } as unknown as MediaStream);
    });
    await screen.findByRole('button', { name: 'Stop recording' });
    fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
    expect(await screen.findByRole('button', { name: 'Remove voice note' })).toBeInTheDocument();
    expect(stopTrack).toHaveBeenCalledTimes(1);
  });

  it('removes a saved voice note before saving', async () => {
    renderComposer();
    await recordVoiceNote();
    await screen.findByText(/Voice note · 0:0\d/);
    fireEvent.click(screen.getByRole('button', { name: 'Remove voice note' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Remove voice note' })).not.toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Add note' })).toBeDisabled();
  });

  it('shows an error when microphone permission is denied', async () => {
    getUserMedia.mockRejectedValueOnce(new Error('denied'));
    renderComposer();
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Microphone permission is needed to record a voice note.');
    expect(screen.getByRole('button', { name: 'Start recording' })).toBeInTheDocument();
  });

  it('transcribes a recording with the configured provider and appends it to the note', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ text: 'dictated words' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { storage, onSaved } = renderComposer({ settings: dictationSettings() });
    expect(
      await screen.findByText('Dictation is on: recordings are transcribed by your provider.'),
    ).toBeInTheDocument();
    const editor = screen.getByRole('textbox', { name: 'Journal entry' });
    pasteText(editor, 'Existing note.');
    await waitFor(() => expect(editor.textContent).toContain('Existing note.'));

    await recordVoiceNote();

    expect(await screen.findByText('Dictation added')).toBeInTheDocument();
    await waitFor(() => expect(editor.textContent).toContain('Existing note. dictated words'));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://stt.example/v1/audio/transcriptions');
    expect(init.method).toBe('POST');
    expect(init.headers).toEqual({ Authorization: 'Bearer test-key' });
    expect(init.body).toBeInstanceOf(FormData);
    expect((init.body as FormData).get('model')).toBe('whisper-1');
    expect(screen.queryByRole('button', { name: 'Remove voice note' })).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const [entry] = await entriesIn(storage);
    expect(entry).toMatchObject({ body: 'Existing note. dictated words', format: 'markdown' });
    expect(entry?.attachments).toEqual([]);
  });

  it('saves the recording as a voice note when transcription fails', async () => {
    const fetchMock = vi.fn(async () => new Response('nope', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    const { storage, onSaved } = renderComposer({ settings: dictationSettings() });
    expect(
      await screen.findByText('Dictation is on: recordings are transcribed by your provider.'),
    ).toBeInTheDocument();
    await recordVoiceNote();

    expect(await screen.findByText(/Saved as a voice note instead\./)).toBeInTheDocument();
    expect(document.querySelector('audio')?.getAttribute('src')).toMatch(/^data:audio\/webm;base64,/);
    expect(screen.getByRole('button', { name: 'Remove voice note' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    const [entry] = await entriesIn(storage);
    expect(entry?.body).toBe('');
    expect(entry?.attachments).toHaveLength(1);
    expect(entry?.attachments[0]?.kind).toBe('voice');
  });

  it('keeps existing attachments when editing and removes only the chosen one', async () => {
    const storage = new MemoryStorageAdapter();
    const photo: JournalAttachment = {
      id: 'photo-1',
      kind: 'photo',
      dataUrl: 'data:image/png;base64,AAAA',
      name: 'desk.png',
      mimeType: 'image/png',
      durationMs: null,
      transcript: null,
      createdAt: '2026-12-20T10:00:00.000Z',
    };
    const voice: JournalAttachment = {
      id: 'voice-1',
      kind: 'voice',
      dataUrl: 'data:audio/webm;base64,AAAA',
      name: 'voice-note.webm',
      mimeType: 'audio/webm',
      durationMs: 3000,
      transcript: null,
      createdAt: '2026-12-20T10:00:00.000Z',
    };
    const editing = createJournalEntry({
      body: 'Original note',
      date: '2026-12-20',
      kind: 'reflection',
      attachments: [photo, voice],
      now: new Date('2026-12-20T10:00:00.000Z'),
    });
    await storage.put('journalEntries', editing.id, editing);
    const { onSaved, onCancelEdit } = renderComposer({ editing, storage });
    const region = screen.getByRole('region', { name: 'Edit journal entry' });
    await waitFor(() =>
      expect((within(region).getByLabelText('Journal entry') as HTMLElement).textContent).toContain('Original note'),
    );
    expect(within(region).getByRole('img', { name: 'desk.png' })).toBeInTheDocument();
    expect(within(region).getByText('Voice note · 0:03')).toBeInTheDocument();

    fireEvent.click(within(region).getByRole('button', { name: 'Remove photo' }));
    await waitFor(() => expect(within(region).queryByRole('img', { name: 'desk.png' })).not.toBeInTheDocument());
    fireEvent.click(within(region).getByRole('button', { name: 'Save changes' }));

    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect(onCancelEdit).toHaveBeenCalledTimes(1);
    const entries = await entriesIn(storage);
    const updated = entries.find((entry) => entry.id === editing.id);
    expect(updated).toMatchObject({ body: 'Original note', kind: 'reflection', format: 'markdown' });
    expect(updated?.attachments.map((item) => item.id)).toEqual(['voice-1']);
  });

  it('shows a validation toast and does not save when the date is cleared', async () => {
    const { storage, onSaved } = renderComposer();
    const editor = screen.getByRole('textbox', { name: 'Journal entry' });
    pasteText(editor, 'No date note');
    await waitFor(() => expect(editor.textContent).toContain('No date note'));
    fireEvent.change(screen.getByLabelText('Entry date'), { target: { value: '' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add note' }));
    expect(await screen.findByText('Pick a date for this entry.')).toBeInTheDocument();
    expect(onSaved).not.toHaveBeenCalled();
    expect(await entriesIn(storage)).toHaveLength(0);
  });

  it('saves with Cmd/Ctrl+Enter', async () => {
    const { onSaved } = renderComposer();
    const editor = screen.getByRole('textbox', { name: 'Journal entry' });
    pasteText(editor, 'Keyboard saved note');
    await waitFor(() => expect(editor.textContent).toContain('Keyboard saved note'));
    await act(async () => {
      fireEvent.keyDown(editor, { key: 'Enter', metaKey: true });
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
  });
});
