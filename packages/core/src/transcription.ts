import type { TranscriptionProviderSettings } from './domain';

export interface TranscribeAudioInput {
  audio: Blob | Uint8Array;
  fileName: string;
  mimeType: string;
  settings: TranscriptionProviderSettings;
  language?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function isTranscriptionConfigured(settings: TranscriptionProviderSettings | null | undefined): boolean {
  if (!settings || settings.mode !== 'openai-compatible') return false;
  return /^https?:\/\//i.test(settings.baseUrl.trim()) && settings.model.trim().length > 0;
}

export function transcriptionEndpoint(settings: Pick<TranscriptionProviderSettings, 'baseUrl'>): string {
  return `${settings.baseUrl.trim().replace(/\/+$/, '')}/audio/transcriptions`;
}

export async function transcribeAudio(input: TranscribeAudioInput): Promise<string> {
  const { settings } = input;
  const baseUrl = settings.baseUrl.trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(baseUrl)) throw new Error('Add an http(s) endpoint URL for your transcription provider.');
  if (!settings.model.trim()) throw new Error('Add a model name for your transcription provider.');
  const type = input.mimeType || 'audio/webm';
  const blob =
    input.audio instanceof Uint8Array
      ? new Blob([input.audio as unknown as BlobPart], { type })
      : input.audio;
  const form = new FormData();
  const fileName = input.fileName || (type.includes('mp4') ? 'recording.m4a' : 'recording.webm');
  form.append('file', blob, fileName);
  form.append('model', settings.model.trim());
  if (input.language && input.language !== 'auto') form.append('language', input.language);
  const fetchImpl = input.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), input.timeoutMs ?? 30_000);
  try {
    const response = await fetchImpl(`${baseUrl}/audio/transcriptions`, {
      method: 'POST',
      headers: settings.apiKey.trim() ? { Authorization: `Bearer ${settings.apiKey.trim()}` } : undefined,
      body: form,
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Transcription provider returned ${response.status}`);
    const contentType = response.headers?.get?.('content-type') ?? '';
    const raw = await response.text();
    const trimmed = raw.trim();
    const isJsonHeader = contentType.includes('application/json');
    let parsed: { text?: unknown } | null = null;
    let parseSucceeded = false;
    if (isJsonHeader || trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        parsed = JSON.parse(trimmed) as { text?: unknown };
        parseSucceeded = true;
      } catch {
        if (isJsonHeader) throw new Error('Transcription provider returned an unreadable response.');
      }
    }
    if (parseSucceeded) {
      const text = parsed && typeof parsed === 'object' && typeof parsed.text === 'string' ? parsed.text.trim() : '';
      if (!text) throw new Error('No speech was detected in the recording. Try recording again.');
      return text;
    }
    if (!trimmed) throw new Error('No speech was detected in the recording. Try recording again.');
    return trimmed;
  } finally {
    clearTimeout(timeout);
  }
}
