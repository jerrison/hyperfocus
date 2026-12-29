import { fireEvent, screen, waitFor } from '@testing-library/react';
import { Toaster } from 'sonner';
import { describe, expect, it } from 'vitest';
import { MemoryStorageAdapter, defaultAppSettings, type AppSettings } from '@superfocus/core';
import { renderWithProviders } from '../../test/render';
import { JournalSettingsTab } from './JournalSettingsTab';

async function savedSettings(storage: MemoryStorageAdapter): Promise<AppSettings> {
  return (await storage.get('appSettings', 'app')) as AppSettings;
}

function renderTab(settings?: AppSettings) {
  const storage = new MemoryStorageAdapter();
  if (settings) void storage.put('appSettings', 'app', settings);
  const view = renderWithProviders(
    <>
      <JournalSettingsTab />
      <Toaster />
    </>,
    { storage, seed: !settings },
  );
  return { ...view, storage };
}

describe('JournalSettingsTab', () => {
  it('defaults to local voice notes and shows provider fields after choosing a provider', async () => {
    const { storage } = renderTab();
    const local = await screen.findByRole('button', { name: /Local voice notes/ });
    expect(local).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /OpenAI-compatible/ })).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByLabelText('Transcription base URL')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /OpenAI-compatible/ }));
    expect(await screen.findByLabelText('Transcription base URL')).toBeInTheDocument();
    expect(screen.getByLabelText('Transcription model')).toBeInTheDocument();
    expect(screen.getByLabelText('Transcription API key')).toHaveAttribute('type', 'password');
    expect(await screen.findByText('OpenAI-compatible transcription selected')).toBeInTheDocument();
    await waitFor(async () => {
      expect((await savedSettings(storage)).journal.transcription.mode).toBe('openai-compatible');
    });
    expect((await savedSettings(storage)).journal.transcription).toMatchObject({
      baseUrl: '',
      model: '',
      apiKey: '',
    });
  });

  it('saves the endpoint, model and key, and switches back to local voice notes', async () => {
    const { storage } = renderTab();
    fireEvent.click(await screen.findByRole('button', { name: /OpenAI-compatible/ }));
    const baseUrl = await screen.findByLabelText('Transcription base URL');
    fireEvent.change(baseUrl, { target: { value: ' https://stt.example/v1/ ' } });
    fireEvent.change(screen.getByLabelText('Transcription model'), { target: { value: ' whisper-1 ' } });
    fireEvent.change(screen.getByLabelText('Transcription API key'), { target: { value: ' test-key ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save provider' }));

    expect(await screen.findByText('Transcription provider saved')).toBeInTheDocument();
    await waitFor(async () => {
      expect((await savedSettings(storage)).journal.transcription).toEqual({
        mode: 'openai-compatible',
        baseUrl: 'https://stt.example/v1/',
        model: 'whisper-1',
        apiKey: 'test-key',
      });
    });

    fireEvent.click(screen.getByRole('button', { name: /Local voice notes/ }));
    expect(await screen.findByText('Voice notes save with each entry — works offline')).toBeInTheDocument();
    await waitFor(async () => {
      const transcription = (await savedSettings(storage)).journal.transcription;
      expect(transcription.mode).toBe('local');
      expect(transcription.baseUrl).toBe('https://stt.example/v1/');
    });
    expect(screen.queryByLabelText('Transcription base URL')).not.toBeInTheDocument();
  });

  it('loads saved provider settings into the fields', async () => {
    const settings: AppSettings = {
      ...defaultAppSettings,
      journal: {
        transcription: {
          mode: 'openai-compatible',
          baseUrl: 'https://stt.example/v1',
          model: 'whisper-large',
          apiKey: 'saved-key',
        },
      },
    };
    renderTab(settings);
    await waitFor(() => expect(screen.getByLabelText('Transcription base URL')).toHaveValue('https://stt.example/v1'));
    expect(screen.getByLabelText('Transcription model')).toHaveValue('whisper-large');
    expect(screen.getByLabelText('Transcription API key')).toHaveValue('saved-key');
    expect(screen.getByRole('button', { name: /OpenAI-compatible/ })).toHaveAttribute('aria-pressed', 'true');
  });
});
