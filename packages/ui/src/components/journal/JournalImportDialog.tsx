import { useMemo, useRef, useState, type DragEvent } from 'react';
import { AlertTriangle, BookOpen, CalendarRange, CheckCircle2, ChevronLeft, ChevronRight, FileSpreadsheet, FileText, Image as ImageIcon, Upload } from 'lucide-react';
import { toast } from 'sonner';
import {
  importJournalEntries,
  parseJournalImportFiles,
  previewJournalImport,
  type JournalImportPreview,
  type JournalImportResult,
  type JournalImportSource,
} from '@superfocus/core';
import appleJournalIcon from '../../assets/icons/import/apple-journal.png';
import appleNotesIcon from '../../assets/icons/import/apple-notes.png';
import bearIcon from '../../assets/icons/import/bear.png';
import dayOneIcon from '../../assets/icons/import/day-one.png';
import daylioIcon from '../../assets/icons/import/daylio.png';
import evernoteIcon from '../../assets/icons/import/evernote.png';
import googleKeepIcon from '../../assets/icons/import/google-keep.png';
import markdownIcon from '../../assets/icons/import/markdown.svg';
import notionIcon from '../../assets/icons/import/notion.png';
import obsidianIcon from '../../assets/icons/import/obsidian.png';
import { useLocalStore } from '../../data/LocalStoreContext';
import { useAppEnvironment } from '../../environment';
import { cn } from '../../lib/cn';
import { Modal } from '../ui/Modal';

interface ImportSourceDef {
  id: JournalImportSource;
  label: string;
  hint: string;
  helpUrl: string | null;
  accept: string;
  icon: string | null;
  fallbackIcon?: typeof BookOpen;
}

const SOURCES: readonly ImportSourceDef[] = [
  {
    id: 'day_one',
    label: 'Day One',
    hint: 'Export your journal from Day One as JSON with media.',
    helpUrl: 'https://dayoneapp.com/guides/tips-and-tutorials/exporting-entries/',
    accept: '.zip,.json',
    icon: dayOneIcon,
  },
  {
    id: 'apple_journal',
    label: 'Apple Journal',
    hint: 'Export all entries from Journal on your iPhone.',
    helpUrl: 'https://support.apple.com/en-us/121822',
    accept: '.zip',
    icon: appleJournalIcon,
  },
  {
    id: 'notion',
    label: 'Notion',
    hint: 'Export your journal page from Notion as Markdown & CSV with subpages.',
    helpUrl: 'https://www.notion.com/help/export-your-content',
    accept: '.zip',
    icon: notionIcon,
  },
  {
    id: 'obsidian',
    label: 'Obsidian',
    hint: 'Zip the folder with your daily notes, or pick the notes themselves. Each note needs a date in its name or a date line at the top.',
    helpUrl: 'https://obsidian.md/help/data-storage',
    accept: '.zip,.md,.markdown,.txt',
    icon: obsidianIcon,
  },
  {
    id: 'daylio',
    label: 'Daylio',
    hint: 'In Daylio, open More › Export Entries and pick CSV.',
    helpUrl: null,
    accept: '.csv',
    icon: daylioIcon,
  },
  {
    id: 'evernote',
    label: 'Evernote',
    hint: 'Export your journal notes from the Evernote app on a Mac or PC as ENEX.',
    helpUrl: 'https://evernote.com/learn/how-to-export-your-notes',
    accept: '.enex',
    icon: evernoteIcon,
  },
  {
    id: 'google_keep',
    label: 'Google Keep',
    hint: 'Export only Keep from Google Takeout.',
    helpUrl: 'https://support.google.com/accounts/answer/3024190',
    accept: '.zip,.json',
    icon: googleKeepIcon,
  },
  {
    id: 'bear',
    label: 'Bear',
    hint: 'Back up your notes from Bear.',
    helpUrl: 'https://bear.app/faq/backup-restore/',
    accept: '.bear2bk,.zip',
    icon: bearIcon,
  },
  {
    id: 'apple_notes',
    label: 'Apple Notes',
    hint: 'Export your journal notes from Notes as Markdown. Each note needs a date in its title or headings.',
    helpUrl: 'https://support.apple.com/guide/notes/import-export-and-print-notes-not201900c07/mac',
    accept: '.zip,.md,.markdown,.txt',
    icon: appleNotesIcon,
  },
  {
    id: 'markdown',
    label: 'Markdown',
    hint: 'Export Markdown files from any app. Each entry needs a date in its file name, on a date line or as a heading.',
    helpUrl: null,
    accept: '.zip,.md,.markdown,.txt',
    icon: markdownIcon,
  },
  {
    id: 'superfocus',
    label: 'Superfocus export',
    hint: 'Import a Superfocus journal export (JSON) or a full data backup.',
    helpUrl: null,
    accept: '.json',
    icon: null,
    fallbackIcon: BookOpen,
  },
  {
    id: 'csv',
    label: 'CSV',
    hint: 'Import a CSV file with a date column and a note, notes, body or text column.',
    helpUrl: null,
    accept: '.csv',
    icon: null,
    fallbackIcon: FileSpreadsheet,
  },
];

const SOURCE_LABELS: Record<string, string> = {
  superfocus: 'Superfocus export',
  superfocus_journal: 'Superfocus export',
  'superfocus-journal': 'Superfocus export',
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

const COPY = {
  title: 'Import entries',
  subtitle: 'Pick the app your journal is in now. Each entry lands on the day you wrote it.',
  landsOnDay: 'Each entry lands on the day you wrote it.',
  fromApp: (name: string) => `From ${name}`,
  howToExport: (name: string) => `How to export from ${name}`,
  dropPrompt: 'Drop your export here',
  chooseFiles: 'Choose files',
  reading: 'Reading your export',
  back: 'Back',
  done: 'Done',
  newEntries: (count: number) => `${count.toLocaleString()} new ${count === 1 ? 'entry' : 'entries'}`,
  alreadyHere: (count: number) => `${count.toLocaleString()} ${count === 1 ? 'entry' : 'entries'} already in your journal`,
  photos: (count: number) => `${count.toLocaleString()} ${count === 1 ? 'photo' : 'photos'}`,
  range: (first: string, last: string) => (first === last ? first : `${first} to ${last}`),
  undated: (count: number) => `${count.toLocaleString()} ${count === 1 ? 'entry' : 'entries'} without a date, left out`,
  tooLong: (count: number) => `${count.toLocaleString()} ${count === 1 ? 'entry' : 'entries'} too long to import, left out`,
  dayOnly: 'Apple Journal saves the day, not the time, so these entries sit at the start of their day.',
  nothingFound: (name: string) => `No entries found. Check that this is the export from ${name}.`,
  nothingNew: 'Everything in this export is already in your journal.',
  importButton: (count: number) => `Import ${count.toLocaleString()} ${count === 1 ? 'entry' : 'entries'}`,
  importing: (count: number) => `Importing ${count.toLocaleString()} ${count === 1 ? 'entry' : 'entries'}`,
  imported: (count: number) => `Imported ${count.toLocaleString()} ${count === 1 ? 'entry' : 'entries'}`,
  readFailed: (name: string) => `Couldn't read that export. Check that it's the one from ${name}.`,
  importFailed: "Couldn't finish the import. Entries added so far stay, and importing the same file again adds the rest.",
};

const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'short', year: 'numeric' });

function formatRange(first: string | null, last: string | null): string {
  if (!first || !last) return '';
  const parse = (key: string) => {
    const [year, month, day] = key.split('-').map(Number);
    return new Date(year ?? 1970, (month ?? 1) - 1, day ?? 1, 12);
  };
  return COPY.range(monthFormat.format(parse(first)), monthFormat.format(parse(last)));
}

function SummaryRow({ icon: IconComponent, children, warning = false }: { icon: typeof BookOpen; children: React.ReactNode; warning?: boolean }) {
  return (
    <div className={cn('flex items-start gap-2.5 text-body', warning ? 'text-warning-text' : 'text-foreground')}>
      <IconComponent className={cn('mt-px size-4 shrink-0', !warning && 'text-muted-foreground')} aria-hidden="true" />
      <span>{children}</span>
    </div>
  );
}

type Step = 'pick' | 'drop' | 'preview' | 'importing';

export interface JournalImportDialogProps {
  open: boolean;
  onClose: () => void;
  onImported: () => void;
}

export function JournalImportDialog({ open, onClose, onImported }: JournalImportDialogProps) {
  const store = useLocalStore();
  const { bridge } = useAppEnvironment();
  const [step, setStep] = useState<Step>('pick');
  const [source, setSource] = useState<ImportSourceDef | null>(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [result, setResult] = useState<JournalImportResult | null>(null);
  const [preview, setPreview] = useState<JournalImportPreview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const readIdRef = useRef(0);

  const newCount = preview?.newEntries.length ?? 0;

  const reset = () => {
    readIdRef.current += 1;
    setStep('pick');
    setSource(null);
    setBusy(false);
    setDragOver(false);
    setResult(null);
    setPreview(null);
    setError(null);
  };

  const close = () => {
    reset();
    onClose();
  };

  const backToPick = () => {
    reset();
  };

  const backToDrop = () => {
    readIdRef.current += 1;
    setStep('drop');
    setBusy(false);
    setResult(null);
    setPreview(null);
    setError(null);
  };

  const pickSource = (item: ImportSourceDef) => {
    setSource(item);
    setStep('drop');
    setError(null);
  };

  const openHelp = (url: string) => {
    if (bridge?.openExternal) {
      void bridge.openExternal(url);
      return;
    }
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const readFiles = async (fileList: File[]) => {
    if (!source || fileList.length === 0 || busy) return;
    const readId = readIdRef.current + 1;
    readIdRef.current = readId;
    setBusy(true);
    setError(null);
    setResult(null);
    setPreview(null);
    try {
      const files = await Promise.all(
        fileList.map(async (file) => ({ name: file.webkitRelativePath || file.name, bytes: new Uint8Array(await file.arrayBuffer()) })),
      );
      const parsed = parseJournalImportFiles(files, source.id);
      if (readId !== readIdRef.current) return;
      const existing = await store.journalEntries.list();
      if (readId !== readIdRef.current) return;
      setResult(parsed);
      setPreview(previewJournalImport(existing, parsed));
      setStep('preview');
    } catch (readError) {
      if (readId !== readIdRef.current) return;
      setError(readError instanceof Error && readError.message ? `${COPY.readFailed(source.label)} ${readError.message}` : COPY.readFailed(source.label));
    } finally {
      if (readId === readIdRef.current) setBusy(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const runImport = async () => {
    if (!result || !preview || step === 'importing') return;
    if (newCount === 0) {
      close();
      return;
    }
    setStep('importing');
    setBusy(true);
    try {
      const imported = await importJournalEntries(store, result);
      toast(COPY.imported(imported.imported));
      onImported();
      close();
    } catch {
      setError(COPY.importFailed);
      setStep('preview');
      setBusy(false);
    }
  };

  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragOver(false);
    void readFiles([...(event.dataTransfer.files ?? [])]);
  };

  const previewRows = useMemo(() => {
    if (!preview || !source) return null;
    const rows: React.ReactNode[] = [];
    if (newCount > 0) rows.push(<SummaryRow key="new" icon={FileText}>{COPY.newEntries(newCount)}</SummaryRow>);
    else
      rows.push(
        <SummaryRow key="none" icon={AlertTriangle} warning>
          {result && result.entries.length === 0 ? COPY.nothingFound(source.label) : COPY.nothingNew}
        </SummaryRow>,
      );
    if (newCount > 0 && preview.first && preview.last) {
      rows.push(
        <SummaryRow key="range" icon={CalendarRange}>
          {formatRange(preview.first, preview.last)}
        </SummaryRow>,
      );
    }
    if (newCount > 0 && preview.photos > 0) {
      rows.push(
        <SummaryRow key="photos" icon={ImageIcon}>
          {COPY.photos(preview.photos)}
        </SummaryRow>,
      );
    }
    if (preview.known > 0 && newCount > 0) {
      rows.push(
        <SummaryRow key="known" icon={CheckCircle2}>
          {COPY.alreadyHere(preview.known)}
        </SummaryRow>,
      );
    }
    if (preview.undated > 0) {
      rows.push(
        <SummaryRow key="undated" icon={AlertTriangle} warning>
          {COPY.undated(preview.undated)}
        </SummaryRow>,
      );
    }
    if (preview.tooLong > 0) {
      rows.push(
        <SummaryRow key="tooLong" icon={AlertTriangle} warning>
          {COPY.tooLong(preview.tooLong)}
        </SummaryRow>,
      );
    }
    if (preview.dayOnly) {
      rows.push(
        <p key="dayOnly" className="text-caption text-muted-foreground">
          {COPY.dayOnly}
        </p>,
      );
    }
    return rows;
  }, [newCount, preview, result, source]);

  return (
    <Modal open={open} onClose={close} label={COPY.title} className="max-w-xl">
      <div className="flex max-h-[75vh] flex-col gap-4 overflow-hidden">
        <div className="flex items-start justify-between gap-3">
          {step === 'drop' ? (
            <button
              type="button"
              onClick={backToPick}
              className="mt-1 inline-flex h-7 items-center gap-1 rounded-full px-2 text-caption font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
            >
              <ChevronLeft className="size-3.5" aria-hidden="true" />
              {COPY.back}
            </button>
          ) : null}
          <div className="min-w-0 flex-1">
            <h2 className="text-heading font-semibold text-foreground">
              {source && step !== 'pick' ? COPY.fromApp(source.label) : COPY.title}
            </h2>
            <p className="mt-1 text-body text-muted-foreground">
              {step === 'pick' ? COPY.subtitle : step === 'drop' ? source?.hint : COPY.landsOnDay}
            </p>
          </div>
        </div>

        {step === 'pick' ? (
          <div className="flex min-h-0 flex-col gap-1 overflow-y-auto pr-1">
            {SOURCES.map((item) => {
              const FallbackIcon = item.fallbackIcon ?? BookOpen;
              return (
                <button
                  key={item.id}
                  type="button"
                  data-source={item.id}
                  onClick={() => pickSource(item)}
                  className="flex items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-hover"
                >
                  {item.icon ? (
                    <img src={item.icon} alt="" className="size-5 shrink-0 rounded-sm" />
                  ) : (
                    <FallbackIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  )}
                  <span className="min-w-0 flex-1 text-body font-medium text-foreground">{item.label}</span>
                  <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
              );
            })}
          </div>
        ) : null}

        {step === 'drop' && source ? (
          <div className="flex flex-col gap-3">
            {source.helpUrl ? (
              <button
                type="button"
                onClick={() => source.helpUrl && openHelp(source.helpUrl)}
                className="inline-flex w-fit items-center gap-1 text-body text-primary hover:underline"
              >
                {COPY.howToExport(source.label)}
                <ChevronRight className="size-3.5" aria-hidden="true" />
              </button>
            ) : null}
            <div
              onDragOver={(event) => {
                event.preventDefault();
                setDragOver(true);
              }}
              onDragLeave={() => setDragOver(false)}
              onDrop={onDrop}
              className={cn(
                'flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed px-4 py-8 text-center transition-colors',
                dragOver ? 'border-primary bg-selected' : 'border-border-strong bg-surface-1',
              )}
            >
              <Upload className="size-6 text-muted-foreground" aria-hidden="true" />
              <p className="text-body text-foreground">{busy ? COPY.reading : COPY.dropPrompt}</p>
              <input
                ref={fileInputRef}
                type="file"
                aria-label="Journal import file"
                accept={source.accept}
                multiple
                className="sr-only"
                onChange={(event) => void readFiles([...(event.target.files ?? [])])}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex h-8 items-center rounded-full border border-border bg-card px-3.5 text-body font-medium text-foreground transition-colors hover:bg-hover disabled:opacity-40"
              >
                {busy ? COPY.reading : COPY.chooseFiles}
              </button>
              <p className="text-caption text-muted-foreground">
                Accepted: {source.accept.split(',').join(', ')}
              </p>
            </div>
            {error ? (
              <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-caption text-destructive-text">
                {error}
              </p>
            ) : null}
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={close}
                className="h-8 rounded-full border border-border bg-card px-3.5 text-body font-medium text-foreground transition-colors hover:bg-hover"
              >
                Cancel
              </button>
            </div>
          </div>
        ) : null}

        {step === 'preview' && source && preview ? (
          <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
            <div className="flex flex-col gap-2.5 rounded-xl border border-border-subtle bg-surface-1 p-3">
              {previewRows}
            </div>
            {error ? (
              <p role="alert" className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-caption text-destructive-text">
                {error}
              </p>
            ) : null}
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={backToDrop}
                className="h-8 rounded-full border border-border bg-card px-3.5 text-body font-medium text-foreground transition-colors hover:bg-hover"
              >
                {COPY.back}
              </button>
              {newCount > 0 ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void runImport()}
                  className="inline-flex h-8 items-center rounded-full bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-40"
                >
                  {COPY.importButton(newCount)}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={close}
                  className="inline-flex h-8 items-center rounded-full bg-primary px-4 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
                >
                  {COPY.done}
                </button>
              )}
            </div>
          </div>
        ) : null}

        {step === 'importing' ? (
          <div className="flex min-h-40 flex-col items-center justify-center gap-2 text-body text-muted-foreground">
            <span role="status">{COPY.importing(newCount)}</span>
          </div>
        ) : null}
      </div>
    </Modal>
  );
}
