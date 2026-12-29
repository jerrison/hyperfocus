import { describe, expect, it, vi } from 'vitest';
import type { TranscriptionProviderSettings } from './domain';
import { isTranscriptionConfigured, transcribeAudio } from './transcription';

const configured: TranscriptionProviderSettings = {
  mode: 'openai-compatible',
  baseUrl: 'https://speech.example/v1/',
  model: 'whisper-1',
  apiKey: 'local-key',
};

describe('transcription provider', () => {
  it('requires an openai-compatible endpoint and model', () => {
    expect(isTranscriptionConfigured({ mode: 'local', baseUrl: '', model: '', apiKey: '' })).toBe(false);
    expect(isTranscriptionConfigured({ ...configured, baseUrl: '' })).toBe(false);
    expect(isTranscriptionConfigured({ ...configured, baseUrl: 'ftp://speech.example' })).toBe(false);
    expect(isTranscriptionConfigured({ ...configured, model: ' ' })).toBe(false);
    expect(isTranscriptionConfigured(configured)).toBe(true);
  });

  it('posts the recording to the configured endpoint and returns the transcript', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return new Response(JSON.stringify({ text: 'Call Mom on Sunday' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;
    const text = await transcribeAudio({
      audio: new Uint8Array([1, 2, 3]),
      fileName: 'recording.webm',
      mimeType: 'audio/webm',
      settings: configured,
      language: 'en-US',
      fetchImpl,
    });
    expect(text).toBe('Call Mom on Sunday');
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://speech.example/v1/audio/transcriptions');
    expect(calls[0]?.init.method).toBe('POST');
    expect((calls[0]?.init.headers as Record<string, string>).Authorization).toBe('Bearer local-key');
    const form = calls[0]?.init.body as FormData;
    expect(form.get('model')).toBe('whisper-1');
    expect(form.get('language')).toBe('en-US');
    expect(form.get('file')).toBeInstanceOf(File);
  });

  it('accepts a plain-text answer and omits auth and language when not configured', async () => {
    let captured: RequestInit | undefined;
    const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
      captured = init;
      return new Response('Morning pages', { status: 200, headers: { 'content-type': 'text/plain' } });
    }) as typeof fetch;
    const text = await transcribeAudio({
      audio: new Blob(['audio'], { type: 'audio/mp4' }),
      fileName: 'recording.m4a',
      mimeType: 'audio/mp4',
      settings: { ...configured, apiKey: '' },
      fetchImpl,
    });
    expect(text).toBe('Morning pages');
    expect(captured?.headers).toBeUndefined();
    expect((captured?.body as FormData).get('language')).toBeNull();
  });

  it('reports configuration, HTTP and empty-transcript failures clearly', async () => {
    const base = { audio: new Uint8Array([1]), fileName: 'r.webm', mimeType: 'audio/webm' };
    await expect(transcribeAudio({ ...base, settings: { ...configured, baseUrl: '' } })).rejects.toThrow(
      'Add an http(s) endpoint URL for your transcription provider.',
    );
    await expect(transcribeAudio({ ...base, settings: { ...configured, model: '' } })).rejects.toThrow(
      'Add a model name for your transcription provider.',
    );
    const failing = (async () => new Response('nope', { status: 503 })) as typeof fetch;
    await expect(transcribeAudio({ ...base, settings: configured, fetchImpl: failing })).rejects.toThrow(
      'Transcription provider returned 503',
    );
    const noContentType = (async () =>
      new Response(JSON.stringify({ text: 'From JSON without header' }), { status: 200 })) as typeof fetch;
    await expect(
      transcribeAudio({ ...base, settings: configured, fetchImpl: noContentType }),
    ).resolves.toBe('From JSON without header');
    const malformed = (async () =>
      new Response('{nope', { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch;
    await expect(transcribeAudio({ ...base, settings: configured, fetchImpl: malformed })).rejects.toThrow(
      'Transcription provider returned an unreadable response.',
    );
    const nullJson = (async () =>
      new Response('null', { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch;
    await expect(transcribeAudio({ ...base, settings: configured, fetchImpl: nullJson })).rejects.toThrow(
      'No speech was detected in the recording. Try recording again.',
    );
    const empty = (async () =>
      new Response(JSON.stringify({ text: '  ' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof fetch;
    await expect(transcribeAudio({ ...base, settings: configured, fetchImpl: empty })).rejects.toThrow(
      'No speech was detected in the recording. Try recording again.',
    );
    const timeout = (async (_url: string | URL | Request, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      })) as typeof fetch;
    await expect(
      transcribeAudio({ ...base, settings: configured, fetchImpl: timeout, timeoutMs: 10 }),
    ).rejects.toThrow();
    expect(vi.isMockFunction(fetch)).toBe(false);
  });
});
