import type { DesktopBridge } from './windows';

export async function saveExportFile(
  bridge: DesktopBridge | undefined,
  fileName: string,
  contents: string,
  mimeType = 'application/json',
): Promise<string> {
  if (bridge?.writeExport) {
    const result = await bridge.writeExport(fileName, contents);
    return result.path;
  }
  try {
    const blob = new Blob([contents], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    anchor.click();
    URL.revokeObjectURL(url);
  } catch {
    // Downloads are unavailable in this environment; the caller still reports the file name.
  }
  return fileName;
}

export async function readFileText(file: File): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read file'));
    reader.readAsText(file);
  });
}

export function exportTimestamp(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}
