import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { Toaster } from 'sonner';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MemoryStorageAdapter,
  defaultAppSettings,
  type AppSettings,
  type JournalEntry,
  type Task,
} from '@superfocus/core';
import { renderWithProviders } from '../../test/render';
import { BraindumpPanel } from './BraindumpPanel';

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

function dictationSettings(): AppSettings {
  return {
    ...defaultAppSettings,
    journal: {
      ...defaultAppSettings.journal,
      transcription: {
        mode: 'openai-compatible',
        baseUrl: 'https://stt.example/v1',
        model: 'whisper-1',
        apiKey: 'test-key',
      },
    },
  };
}

function renderPanel(options: { settings?: AppSettings; storage?: MemoryStorageAdapter } = {}) {
  const storage = options.storage ?? new MemoryStorageAdapter();
  if (options.settings) void storage.put('appSettings', 'app', options.settings);
  const onCreated = vi.fn();
  const onClose = vi.fn();
  const view = renderWithProviders(
    <>
      <BraindumpPanel onCreated={onCreated} onClose={onClose} />
      <Toaster />
    </>,
    { storage, seed: !options.settings },
  );
  return { ...view, onCreated, onClose };
}

async function entriesIn(storage: MemoryStorageAdapter): Promise<JournalEntry[]> {
  return (await storage.list('journalEntries')) as unknown as JournalEntry[];
}

async function tasksIn(storage: MemoryStorageAdapter): Promise<Task[]> {
  return (await storage.list('tasks')) as unknown as Task[];
}

async function recordVoiceNote() {
  fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
  await screen.findByRole('button', { name: 'Stop recording' });
  fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
}

beforeEach(() => {
  vi.stubGlobal('MediaRecorder', FakeMediaRecorder);
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia },
    configurable: true,
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  stopTrack.mockClear();
  getUserMedia.mockClear();
});

describe('BraindumpPanel', () => {
  it('turns typed text into tasks and saves an attached screenshot with the journal entry', async () => {
    const { storage, onCreated } = renderPanel();
    fireEvent.change(screen.getByLabelText('Brain dump text'), { target: { value: 'Call the plumber tomorrow' } });
    const photo = new File([new Uint8Array([137, 80, 78, 71])], 'whiteboard.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Brain dump image'), { target: { files: [photo] } });
    expect(await screen.findByRole('img', { name: 'whiteboard.png' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Turn into tasks' }));
    const drafts = await screen.findByRole('list', { name: 'Brain dump drafts' });
    expect(within(drafts).getByLabelText('Draft task title')).toHaveValue('Call the plumber');
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 task' }));

    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Added 1 task and saved the photo to Journal')).toBeInTheDocument();
    const tasks = await tasksIn(storage);
    expect(tasks.some((task) => task.title === 'Call the plumber')).toBe(true);
    const entries = await entriesIn(storage);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ title: 'Brain dump', body: 'Call the plumber tomorrow', kind: 'note' });
    expect(entries[0]?.attachments).toHaveLength(1);
    expect(entries[0]?.attachments[0]).toMatchObject({ kind: 'photo', name: 'whiteboard.png' });
  });

  it('saves a screenshot-only brain dump to Journal and removes it when asked', async () => {
    const { storage, onCreated } = renderPanel();
    const photo = new File([new Uint8Array([137, 80, 78, 71])], 'whiteboard.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Brain dump image'), { target: { files: [photo] } });
    await screen.findByRole('img', { name: 'whiteboard.png' });
    expect(screen.getByRole('button', { name: 'Save to Journal' })).toBeEnabled();

    fireEvent.click(screen.getByRole('button', { name: 'Remove photo' }));
    await waitFor(() => expect(screen.queryByRole('img', { name: 'whiteboard.png' })).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Save to Journal' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Turn into tasks' })).toBeDisabled();

    fireEvent.change(screen.getByLabelText('Brain dump image'), { target: { files: [photo] } });
    await screen.findByRole('img', { name: 'whiteboard.png' });
    fireEvent.click(screen.getByRole('button', { name: 'Save to Journal' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith([]));
    const entries = await entriesIn(storage);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ title: 'Brain dump', body: 'Brain dump' });
    expect(entries[0]?.attachments[0]).toMatchObject({ kind: 'photo', name: 'whiteboard.png' });
    expect(await tasksIn(storage)).toHaveLength(0);
  });

  it('keeps drafts when a screenshot is added and saves only the journal entry from Save to Journal', async () => {
    const { storage, onCreated } = renderPanel();
    fireEvent.change(screen.getByLabelText('Brain dump text'), { target: { value: 'Call the plumber tomorrow' } });
    fireEvent.click(screen.getByRole('button', { name: 'Turn into tasks' }));
    const drafts = await screen.findByRole('list', { name: 'Brain dump drafts' });
    const title = within(drafts).getByLabelText('Draft task title');
    fireEvent.change(title, { target: { value: 'Call the plumber about the leak' } });

    const photo = new File([new Uint8Array([137, 80, 78, 71])], 'whiteboard.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Brain dump image'), { target: { files: [photo] } });
    await screen.findByRole('img', { name: 'whiteboard.png' });
    expect(within(screen.getByRole('list', { name: 'Brain dump drafts' })).getByLabelText('Draft task title')).toHaveValue(
      'Call the plumber about the leak',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Save to Journal' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith([]));
    expect(await entriesIn(storage)).toHaveLength(1);
    expect(await tasksIn(storage)).toHaveLength(0);
    expect((await entriesIn(storage))[0]).toMatchObject({ title: 'Brain dump', body: 'Call the plumber tomorrow' });
  });

  it('reuses the saved journal entry when a task save fails and the brain dump is retried', async () => {
    const { storage, onCreated } = renderPanel();
    const originalPut = storage.put.bind(storage);
    let failTask = true;
    vi.spyOn(storage, 'put').mockImplementation(async (collection, id, value) => {
      if (collection === 'tasks' && failTask) {
        failTask = false;
        throw new Error('disk full');
      }
      return originalPut(collection, id, value);
    });
    fireEvent.change(screen.getByLabelText('Brain dump text'), { target: { value: 'Call the plumber tomorrow' } });
    const photo = new File([new Uint8Array([137, 80, 78, 71])], 'whiteboard.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Brain dump image'), { target: { files: [photo] } });
    await screen.findByRole('img', { name: 'whiteboard.png' });
    fireEvent.click(screen.getByRole('button', { name: 'Turn into tasks' }));
    await screen.findByRole('list', { name: 'Brain dump drafts' });
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 task' }));
    expect(await screen.findByText("Couldn't save that brain dump.")).toBeInTheDocument();
    expect(await entriesIn(storage)).toHaveLength(1);
    expect(await tasksIn(storage)).toHaveLength(0);

    fireEvent.click(screen.getByRole('button', { name: 'Add 1 task' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect(await entriesIn(storage)).toHaveLength(1);
    expect((await tasksIn(storage)).some((task) => task.title === 'Call the plumber')).toBe(true);
  });

  it('saves a voice note locally with playback when dictation is not configured', async () => {
    const { storage } = renderPanel();
    expect(
      await screen.findByText(
        'Screenshots and voice notes save with a Journal entry. Set up dictation in Settings → Journal to turn speech into text.',
      ),
    ).toBeInTheDocument();
    await recordVoiceNote();

    expect(await screen.findByText('Saved as a voice note')).toBeInTheDocument();
    expect(screen.getByText(/Voice note · 0:0\d/)).toBeInTheDocument();
    expect(document.querySelector('audio')?.getAttribute('src')).toMatch(/^data:audio\/webm;base64,/);
    expect(stopTrack).toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Save to Journal' }));
    await waitFor(async () => expect(await entriesIn(storage)).toHaveLength(1));
    const [entry] = await entriesIn(storage);
    expect(entry?.attachments).toHaveLength(1);
    expect(entry?.attachments[0]).toMatchObject({ kind: 'voice', mimeType: 'audio/webm' });
  });

  it('transcribes dictation with the configured provider and turns it into tasks', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ text: 'Call the bank on Friday' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { storage, onCreated } = renderPanel({ settings: dictationSettings() });
    expect(await screen.findByText('Dictation is on: recordings are transcribed by your provider.')).toBeInTheDocument();
    await recordVoiceNote();

    expect(await screen.findByText('Dictation added')).toBeInTheDocument();
    expect(screen.getByLabelText('Brain dump text')).toHaveValue('Call the bank on Friday');
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://stt.example/v1/audio/transcriptions');
    expect(init.headers).toEqual({ Authorization: 'Bearer test-key' });

    fireEvent.click(screen.getByRole('button', { name: 'Turn into tasks' }));
    await screen.findByRole('list', { name: 'Brain dump drafts' });
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 task' }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledTimes(1));
    expect((await tasksIn(storage)).some((task) => task.title === 'Call the bank on Friday')).toBe(true);
    expect(await entriesIn(storage)).toHaveLength(0);
  });

  it('falls back to a voice note when transcription fails', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 500 })));
    const { storage } = renderPanel({ settings: dictationSettings() });
    await screen.findByText('Dictation is on: recordings are transcribed by your provider.');
    await recordVoiceNote();

    expect(await screen.findByText(/Saved as a voice note instead\./)).toBeInTheDocument();
    expect(document.querySelector('audio')?.getAttribute('src')).toMatch(/^data:audio\/webm;base64,/);
    expect(screen.getByLabelText('Brain dump text')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Save to Journal' }));
    await waitFor(async () => expect(await entriesIn(storage)).toHaveLength(1));
    const [entry] = await entriesIn(storage);
    expect(entry?.attachments[0]?.kind).toBe('voice');
  });

  it('shows a clear message when a recording cannot be saved as a voice note', async () => {
    getUserMedia.mockRejectedValueOnce(new Error('denied'));
    renderPanel();
    fireEvent.click(screen.getByRole('button', { name: 'Start recording' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Microphone permission is needed to record a voice note.',
    );
  });
});
