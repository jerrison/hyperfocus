import { useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  importJournalEntries,
  parseJournalImport,
  type JournalEntrySource,
  type JournalImportResult,
} from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import { readFileText } from '../../lib/exportFile';
import { Modal } from '../ui/Modal';

const SOURCES: readonly { id: 'auto' | JournalEntrySource; label: string }[] = [
  { id: 'auto', label: 'Auto-detect from the file' },
  { id: 'day_one', label: 'Day One' },
  { id: 'apple_journal', label: 'Apple Journal' },
  { id: 'notion', label: 'Notion' },
  { id: 'obsidian', label: 'Obsidian' },
  { id: 'evernote', label: 'Evernote' },
  { id: 'google_keep', label: 'Google Keep' },
  { id: 'daylio', label: 'Daylio' },
  { id: 'bear', label: 'Bear' },
  { id: 'apple_notes', label: 'Apple Notes' },
  { id: 'markdown', label: 'Markdown' },
];

const SOURCE_LABELS: Record<string, string> = {
  superfocus: 'Superfocus journal export',
  superfocus_journal: 'Superfocus journal export',
  'superfocus-journal': 'Superfocus journal export',
  day_one: 'Day One',
  apple_journal: 'Apple Journal',
  notion: 'Notion',
  obsidian: 'Obsidian',
  evernote: 'Evernote',
  google_keep: 'Google Keep',
  daylio: 'Daylio',
  bear: 'Bear',
  apple_notes: 'Apple Notes',
  markdown: 'Markdown',
  json: 'JSON',
  html: 'HTML',
  csv: 'CSV',
};

export function journalSourceLabel(source: string): string {
  return SOURCE_LABELS[source] ?? source;
}

export interface JournalImportDialogProps {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}

export function JournalImportDialog({ open, onClose, onImported }: JournalImportDialogProps) {
  const store = useLocalStore();
  const [source, setSource] = useState<'auto' | JournalEntrySource>('auto');
  const [fileName, setFileName] = useState('');
  const [baseResult, setBaseResult] = useState<JournalImportResult | null>(null);
  const [result, setResult] = useState<JournalImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const readIdRef = useRef(0);

  const applySource = (
    base: JournalImportResult | null,
    nextSource: 'auto' | JournalEntrySource,
  ): JournalImportResult | null => {
    if (!base) return null;
    if (nextSource === 'auto' || base.format === 'superfocus-journal') return base;
    return { ...base, entries: base.entries.map((entry) => ({ ...entry, source: nextSource })) };
  };

  const reset = () => {
    readIdRef.current += 1;
    setSource('auto');
    setFileName('');
    setBaseResult(null);
    setResult(null);
    setError(null);
    setImporting(false);
  };

  const close = () => {
    reset();
    onClose();
  };

  const onFile = async (file: File | null) => {
    if (!file) return;
    const readId = readIdRef.current + 1;
    readIdRef.current = readId;
    setError(null);
    setBaseResult(null);
    setResult(null);
    setFileName(file.name);
    try {
      const contents = await readFileText(file);
      if (readId !== readIdRef.current) return;
      const parsed = parseJournalImport(file.name, contents);
      setBaseResult(parsed);
      setResult(applySource(parsed, source));
    } catch (readError) {
      if (readId !== readIdRef.current) return;
      setError(
        readError instanceof Error
          ? readError.message
          : "Couldn't read that file. Check that it's a journal export or a text file.",
      );
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const runImport = async () => {
    if (!result || importing) return;
    setImporting(true);
    try {
      const imported = await importJournalEntries(store, result);
      toast(
        imported.imported > 0
          ? `Imported ${imported.imported} ${imported.imported === 1 ? 'entry' : 'entries'}`
          : 'Nothing new to import',
      );
      onImported();
      close();
    } catch {
      setError("Couldn't import that file. Check that it's a journal export or a text file.");
      setImporting(false);
    }
  };

  return (
    <Modal open={open} onClose={close} label="Import journal entries" className="max-w-xl">
      <div className="flex flex-col gap-4">
        <div>
          <h2 className="text-heading font-semibold text-foreground">Import journal entries</h2>
          <p className="mt-1 text-body text-muted-foreground">Each entry lands on the day you wrote it.</p>
        </div>
        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Source
          <select
            aria-label="Import source"
            value={source}
            onChange={(event) => {
              const nextSource = event.target.value as 'auto' | JournalEntrySource;
              setSource(nextSource);
              setResult(applySource(baseResult, nextSource));
            }}
            className="h-9 rounded-lg border border-border bg-card px-2.5 text-body text-foreground outline-none focus-visible:border-focus"
          >
            {SOURCES.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          File
          <input
            ref={fileInputRef}
            type="file"
            aria-label="Journal import file"
            accept=".json,.md,.markdown,.txt,.csv,.html,.htm,.enex"
            onChange={(event) => void onFile(event.target.files?.[0] ?? null)}
            className="text-body text-foreground file:mr-3 file:rounded-full file:border file:border-border file:bg-card file:px-3 file:py-1.5 file:text-body file:text-foreground"
          />
        </label>
        {fileName ? <p className="text-caption text-muted-foreground">Selected: {fileName}</p> : null}
        {error ? (
          <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-caption text-destructive-text">
            {error}
          </p>
        ) : null}
        {result ? (
          <div className="rounded-lg border border-border-subtle bg-surface-1 p-3 text-body">
            <p className="font-medium text-foreground">
              {result.entries.length} {result.entries.length === 1 ? 'entry' : 'entries'} ready
            </p>
            <p className="mt-1 text-caption text-muted-foreground">
              Detected: {journalSourceLabel(result.format)}
              {result.skipped > 0 ? ` · ${result.skipped} already in your journal or empty` : ''}
              {result.undated > 0 ? ` · ${result.undated} without a date, left out` : ''}
            </p>
            {result.entries[0] ? (
              <p className="mt-2 line-clamp-2 text-caption text-muted-foreground">
                First entry ({result.entries[0].date}): {result.entries[0].body}
              </p>
            ) : null}
          </div>
        ) : null}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={close}
            className="h-8 rounded-full border border-border bg-card px-3.5 text-body font-medium text-foreground transition-colors hover:bg-hover"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!result || result.entries.length === 0 || importing}
            onClick={() => void runImport()}
            className="h-8 rounded-full bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-40"
          >
            {importing ? 'Importing…' : 'Import'}
          </button>
        </div>
      </div>
    </Modal>
  );
}
