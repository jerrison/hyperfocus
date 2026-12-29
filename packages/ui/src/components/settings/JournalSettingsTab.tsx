import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { saveJournalTranscriptionSettings } from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import { useAppSettings, useSaveAppSettings } from '../../data/queries';
import { cn } from '../../lib/cn';

export function JournalSettingsTab() {
  const store = useLocalStore();
  const appSettings = useAppSettings().data;
  const saveAppSettingsMutation = useSaveAppSettings();
  const [baseUrl, setBaseUrl] = useState('');
  const [model, setModel] = useState('');
  const [apiKey, setApiKey] = useState('');

  const savedBaseUrl = appSettings?.journal.transcription.baseUrl;
  const savedModel = appSettings?.journal.transcription.model;
  const savedApiKey = appSettings?.journal.transcription.apiKey;

  useEffect(() => {
    if (savedBaseUrl === undefined) return;
    setBaseUrl(savedBaseUrl);
    setModel(savedModel ?? '');
    setApiKey(savedApiKey ?? '');
  }, [savedBaseUrl, savedModel, savedApiKey]);

  if (!appSettings) return null;
  const provider = appSettings.journal.transcription;

  const setMode = async (mode: 'local' | 'openai-compatible') => {
    const next = await saveJournalTranscriptionSettings(store, { mode });
    saveAppSettingsMutation.mutate(next);
    toast(mode === 'local' ? 'Voice notes save with each entry — works offline' : 'OpenAI-compatible transcription selected');
  };

  const saveProvider = async () => {
    const next = await saveJournalTranscriptionSettings(store, {
      baseUrl: baseUrl.trim(),
      model: model.trim(),
      apiKey: apiKey.trim(),
    });
    saveAppSettingsMutation.mutate(next);
    toast('Transcription provider saved');
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-heading-lg font-semibold text-foreground">Journal</h2>
        <p className="mt-1 text-body text-muted-foreground">Photos, voice notes and dictation</p>
      </div>

      <div className="flex flex-col gap-2">
        <h3 className="text-body font-semibold text-foreground">Voice dictation</h3>
        <div className="rounded-xl border border-border bg-card p-4">
          <p className="text-caption text-muted-foreground">
            Voice notes work offline with no key: recordings are saved on the entry with playback. Add your own
            OpenAI-compatible transcription endpoint to turn speech into text instead.
          </p>
          <div role="group" aria-label="Dictation provider" className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              aria-pressed={provider.mode === 'local'}
              onClick={() => void setMode('local')}
              className={cn(
                'rounded-lg border px-3 py-2 text-left transition-colors',
                provider.mode === 'local' ? 'border-primary bg-selected' : 'border-border bg-card hover:bg-hover',
              )}
            >
              <p className="text-body font-medium text-foreground">Local voice notes</p>
              <p className="text-caption text-muted-foreground">Default · works offline</p>
            </button>
            <button
              type="button"
              aria-pressed={provider.mode === 'openai-compatible'}
              onClick={() => void setMode('openai-compatible')}
              className={cn(
                'rounded-lg border px-3 py-2 text-left transition-colors',
                provider.mode === 'openai-compatible' ? 'border-primary bg-selected' : 'border-border bg-card hover:bg-hover',
              )}
            >
              <p className="flex items-center gap-1.5 text-body font-medium text-foreground">
                OpenAI-compatible
                <span className="rounded-full bg-warning/15 px-1.5 py-0.5 text-caption font-medium text-warning-text">
                  Uses network
                </span>
              </p>
              <p className="text-caption text-muted-foreground">Your endpoint and key</p>
            </button>
          </div>
          {provider.mode === 'openai-compatible' ? (
            <div className="mt-3 flex flex-col gap-2 border-t border-border-subtle pt-3">
              <label className="flex flex-col gap-1 text-caption text-muted-foreground">
                Base URL
                <input
                  aria-label="Transcription base URL"
                  value={baseUrl}
                  onChange={(event) => setBaseUrl(event.target.value)}
                  placeholder="https://your-provider.example/v1"
                  className="h-9 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
                />
              </label>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="flex flex-col gap-1 text-caption text-muted-foreground">
                  Model
                  <input
                    aria-label="Transcription model"
                    value={model}
                    onChange={(event) => setModel(event.target.value)}
                    placeholder="whisper-1"
                    className="h-9 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
                  />
                </label>
                <label className="flex flex-col gap-1 text-caption text-muted-foreground">
                  API key
                  <input
                    type="password"
                    aria-label="Transcription API key"
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                    placeholder="Stored only on this device"
                    className="h-9 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
                  />
                </label>
              </div>
              <p className="text-caption text-muted-foreground">
                Your key stays on this device and is only sent to the endpoint you configure. Recordings are sent to
                that endpoint for transcription; if it can&apos;t be reached, the recording is saved as a voice note.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void saveProvider()}
                  className="h-8 rounded-full bg-primary px-3.5 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
                >
                  Save provider
                </button>
              </div>
            </div>
          ) : (
            <p className="mt-3 text-caption text-muted-foreground">
              Recordings save as voice notes on the entry with playback. The composer&apos;s Record button adds a voice note.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
