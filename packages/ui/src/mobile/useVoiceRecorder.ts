import { useCallback, useEffect, useRef, useState } from 'react';
import type { JournalAttachment } from '@superfocus/core';
import { blobToDataUrl, MAX_ATTACHMENT_DATA_URL_LENGTH, voiceAttachment } from './attachments';

export const MAX_VOICE_DURATION_MS = 60_000;
export const MAX_VOICE_BYTES = 1_500_000;

function recorderSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices !== 'undefined' &&
    typeof navigator.mediaDevices.getUserMedia === 'function' &&
    typeof MediaRecorder !== 'undefined'
  );
}

export interface VoiceRecorder {
  recording: boolean;
  elapsedMs: number;
  error: string | null;
  supported: boolean;
  start: () => Promise<void>;
  stop: () => Promise<JournalAttachment | null>;
  cancel: () => void;
}

export function useVoiceRecorder(): VoiceRecorder {
  const [recording, setRecording] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [supported, setSupported] = useState(() => recorderSupported());
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const startedAtRef = useRef(0);
  const timerRef = useRef<number | null>(null);
  const stopResolveRef = useRef<((attachment: JournalAttachment | null) => void) | null>(null);

  const cleanup = useCallback(() => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    for (const track of streamRef.current?.getTracks() ?? []) track.stop();
    streamRef.current = null;
    recorderRef.current = null;
    chunksRef.current = [];
    setRecording(false);
  }, []);

  useEffect(() => {
    setSupported(recorderSupported());
    return () => {
      cleanup();
    };
  }, [cleanup]);

  const start = useCallback(async () => {
    if (!recorderSupported()) {
      setSupported(false);
      setError("Voice recording isn't available here.");
      return;
    }
    if (recorderRef.current) return;
    setError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mimeType = typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : '';
      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
      recorderRef.current = recorder;
      chunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) chunksRef.current.push(event.data);
      };
      recorder.onstop = () => {
        const durationMs = Date.now() - startedAtRef.current;
        const chunks = chunksRef.current;
        const type = recorder.mimeType || mimeType || 'audio/webm';
        cleanup();
        const resolve = stopResolveRef.current;
        stopResolveRef.current = null;
        if (chunks.length === 0) {
          resolve?.(null);
          return;
        }
        const blob = new Blob(chunks, { type });
        if (durationMs > MAX_VOICE_DURATION_MS) {
          setError('Voice notes are limited to 60 seconds.');
          resolve?.(null);
          return;
        }
        if (blob.size > MAX_VOICE_BYTES) {
          setError('That voice note is too large to save.');
          resolve?.(null);
          return;
        }
        void blobToDataUrl(blob)
          .then((dataUrl) => {
            if (dataUrl.length > MAX_ATTACHMENT_DATA_URL_LENGTH) {
              setError('That voice note is too large to save.');
              resolve?.(null);
              return;
            }
            resolve?.(
              voiceAttachment({
                dataUrl,
                mimeType: type,
                durationMs,
                name: type.includes('mp4') ? 'voice-note.m4a' : 'voice-note.webm',
              }),
            );
          })
          .catch(() => resolve?.(null));
      };
      startedAtRef.current = Date.now();
      setElapsedMs(0);
      recorder.start();
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        const elapsed = Date.now() - startedAtRef.current;
        setElapsedMs(elapsed);
        if (elapsed >= MAX_VOICE_DURATION_MS && recorder.state !== 'inactive') {
          setError('Voice notes are limited to 60 seconds.');
          try {
            recorder.stop();
          } catch {
            cleanup();
          }
        }
      }, 200);
    } catch {
      cleanup();
      setError('Microphone permission is needed to record a voice note.');
    }
  }, [cleanup]);

  const stop = useCallback(async () => {
    const recorder = recorderRef.current;
    if (!recorder) return null;
    return new Promise<JournalAttachment | null>((resolve) => {
      stopResolveRef.current = resolve;
      try {
        recorder.stop();
      } catch {
        cleanup();
        resolve(null);
      }
    });
  }, [cleanup]);

  const cancel = useCallback(() => {
    const recorder = recorderRef.current;
    stopResolveRef.current = null;
    if (recorder) {
      try {
        recorder.stop();
      } catch {
        // Ignore stop failures while cancelling.
      }
    }
    cleanup();
  }, [cleanup]);

  return { recording, elapsedMs, error, supported, start, stop, cancel };
}
