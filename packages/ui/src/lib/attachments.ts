import type { JournalAttachment } from '@superfocus/core';

export const MAX_ATTACHMENT_DATA_URL_LENGTH = 1_500_000;
export const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

export function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(new Error('Could not read that file.'));
    reader.readAsDataURL(file);
  });
}

function downscaleDataUrl(dataUrl: string, maxDimension: number, forceEncode = false): Promise<string> {
  return new Promise((resolve, reject) => {
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      resolve(dataUrl);
      return;
    }
    const image = new Image();
    let settled = false;
    const finish = (value: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(value);
    };
    const fail = (message: string) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      reject(new Error(message));
    };
    const timer = window.setTimeout(() => fail('That image took too long to process.'), 4000);
    image.onload = () => {
      try {
        const scale = Math.min(1, maxDimension / Math.max(image.width || 1, image.height || 1));
        if (scale >= 1 && !forceEncode) {
          finish(dataUrl);
          return;
        }
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.width * scale));
        canvas.height = Math.max(1, Math.round(image.height * scale));
        const context = canvas.getContext('2d');
        if (!context) {
          fail('Could not process that image.');
          return;
        }
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        finish(canvas.toDataURL('image/jpeg', 0.82));
      } catch {
        fail('Could not process that image.');
      }
    };
    image.onerror = () => fail('Could not read that image.');
    image.src = dataUrl;
  });
}

export async function fileToPhotoAttachment(file: File): Promise<JournalAttachment> {
  if (file.size > MAX_PHOTO_BYTES) throw new Error('That image is too large.');
  const raw = await readFileAsDataUrl(file);
  let dataUrl = raw;
  if (file.size > 500_000 || raw.length > MAX_ATTACHMENT_DATA_URL_LENGTH) {
    dataUrl = await downscaleDataUrl(raw, 1280, raw.length > MAX_ATTACHMENT_DATA_URL_LENGTH);
    if (dataUrl.length > MAX_ATTACHMENT_DATA_URL_LENGTH) {
      dataUrl = await downscaleDataUrl(dataUrl, 800, true);
    }
  }
  if (dataUrl.length > MAX_ATTACHMENT_DATA_URL_LENGTH) {
    throw new Error('That image is too large to save.');
  }
  return {
    id: crypto.randomUUID(),
    kind: 'photo',
    dataUrl,
    name: file.name || 'photo.jpg',
    mimeType: dataUrl.startsWith('data:image/jpeg') ? 'image/jpeg' : file.type || 'image/png',
    durationMs: null,
    transcript: null,
    createdAt: new Date().toISOString(),
  };
}

export function dataUrlToPhotoAttachment(dataUrl: string, name = 'Shared image'): JournalAttachment | null {
  if (!dataUrl.startsWith('data:image/')) return null;
  if (dataUrl.length > MAX_ATTACHMENT_DATA_URL_LENGTH) return null;
  const mimeType = /^data:(image\/[a-zA-Z0-9.+-]+);/.exec(dataUrl)?.[1] ?? 'image/jpeg';
  return {
    id: crypto.randomUUID(),
    kind: 'photo',
    dataUrl,
    name,
    mimeType,
    durationMs: null,
    transcript: null,
    createdAt: new Date().toISOString(),
  };
}

export function voiceAttachment(input: {
  dataUrl: string;
  mimeType: string;
  durationMs: number;
  transcript?: string | null;
  name?: string;
}): JournalAttachment {
  return {
    id: crypto.randomUUID(),
    kind: 'voice',
    dataUrl: input.dataUrl,
    name: input.name ?? 'voice-note.webm',
    mimeType: input.mimeType || 'audio/webm',
    durationMs: Math.max(0, Math.round(input.durationMs)),
    transcript: input.transcript?.trim() ? input.transcript.trim() : null,
    createdAt: new Date().toISOString(),
  };
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return readFileAsDataUrl(blob);
}
