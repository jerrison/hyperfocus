import { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Download, Plus, Sparkles, Upload } from 'lucide-react';
import { toast } from 'sonner';
import {
  createJournalEntry,
  exportJournalJson,
  filterJournalEntries,
  journalMonths,
  journalSummary,
  renderJournalHtml,
  sortJournalEntries,
  toDateKey,
  updateJournalEntry,
  type JournalEntry,
  type JournalEntryKind,
} from '@superfocus/core';
import { BraindumpPanel } from '../components/journal/BraindumpPanel';
import { JournalComposer } from '../components/journal/JournalComposer';
import { JournalImportDialog, journalSourceLabel } from '../components/journal/JournalImportDialog';
import { useDeleteJournalEntry, useJournalEntries, useSaveJournalEntry } from '../data/queries';
import { useAppEnvironment } from '../environment';
import { cn } from '../lib/cn';
import { exportTimestamp, saveExportFile } from '../lib/exportFile';
import { formatLongDate } from '../lib/format';
import { useUiStore } from '../state/uiStore';

const KIND_FILTERS: readonly { id: JournalEntryKind | 'all'; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'note', label: 'Notes' },
  { id: 'reflection', label: 'Reflections' },
  { id: 'unlockReason', label: 'Unlock reasons' },
  { id: 'imported', label: 'Imported' },
];

const KIND_LABELS: Record<JournalEntryKind, string> = {
  note: 'Note',
  reflection: 'Reflection',
  unlockReason: 'Unlock reason',
  imported: 'Imported',
};

export function JournalPage() {
  const { bridge } = useAppEnvironment();
  const entriesQuery = useJournalEntries();
  const saveEntry = useSaveJournalEntry();
  const deleteEntry = useDeleteJournalEntry();
  const entries = useMemo(() => sortJournalEntries(entriesQuery.data ?? []), [entriesQuery.data]);

  const journalIntent = useUiStore((state) => state.journalIntent);
  const clearJournalIntent = useUiStore((state) => state.clearJournalIntent);
  const journalHighlightId = useUiStore((state) => state.journalHighlightId);
  const setJournalHighlightId = useUiStore((state) => state.setJournalHighlightId);

  const [kindFilter, setKindFilter] = useState<JournalEntryKind | 'all'>('all');
  const [monthFilter, setMonthFilter] = useState('');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<JournalEntry | null>(null);
  const [composerNonce, setComposerNonce] = useState(0);
  const [quickNote, setQuickNote] = useState('');
  const [quickSaving, setQuickSaving] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [braindumpOpen, setBraindumpOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const braindumpRef = useRef<HTMLDivElement>(null);
  const composerRef = useRef<HTMLDivElement>(null);
  const entryRefs = useRef(new Map<string, HTMLElement>());

  useEffect(() => {
    if (!journalIntent) return;
    if (journalIntent.kind === 'braindump') {
      setBraindumpOpen(true);
      requestAnimationFrame(() => braindumpRef.current?.scrollIntoView({ block: 'nearest' }));
    } else {
      setEditing(null);
      setComposerNonce(journalIntent.nonce);
      requestAnimationFrame(() => composerRef.current?.scrollIntoView({ block: 'nearest' }));
    }
    clearJournalIntent();
  }, [journalIntent, clearJournalIntent]);

  useEffect(() => {
    if (!journalHighlightId) return;
    const node = entryRefs.current.get(journalHighlightId);
    node?.scrollIntoView({ block: 'nearest' });
  }, [journalHighlightId, entries]);


  const todayKey = toDateKey(new Date());
  const summary = journalSummary(entries, todayKey);
  const months = journalMonths(entries);
  const filtered = useMemo(
    () => filterJournalEntries(entries, { kind: kindFilter, month: monthFilter || null, search }),
    [entries, kindFilter, monthFilter, search],
  );
  const hasFilters = kindFilter !== 'all' || monthFilter !== '' || search.trim() !== '';

  const addQuickNote = async () => {
    const body = quickNote.trim();
    if (!body || quickSaving) return;
    setQuickSaving(true);
    try {
      const entry = createJournalEntry({ body, date: todayKey, kind: 'note', format: 'plain' });
      await saveEntry.mutateAsync(entry);
      setQuickNote('');
      toast('Quick note added');
    } catch {
      toast("Couldn't save that note.");
    } finally {
      setQuickSaving(false);
    }
  };

  const toggleCalendar = async (entry: JournalEntry) => {
    const updated = updateJournalEntry(entry, { showOnCalendar: !entry.showOnCalendar });
    await saveEntry.mutateAsync(updated);
    toast(updated.showOnCalendar ? 'Shown on calendar' : 'Removed from calendar');
  };

  const removeEntry = async (entry: JournalEntry) => {
    await deleteEntry.mutateAsync(entry.id);
    if (editing?.id === entry.id) setEditing(null);
    if (journalHighlightId === entry.id) setJournalHighlightId(null);
    setPendingDeleteId(null);
    toast('Entry deleted');
  };

  const exportEntries = async () => {
    const json = exportJournalJson(entries);
    const path = await saveExportFile(bridge, `superfocus-journal-${exportTimestamp()}.json`, json);
    toast(`Exported ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'} to ${path}`);
  };

  return (
    <section aria-label="Journal" className="flex min-w-0 flex-1 flex-col overflow-hidden rounded-xl border border-border bg-card">
      <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-6">
        <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <span className="inline-flex size-10 items-center justify-center rounded-xl bg-muted text-foreground">
                <BookOpen className="size-5" aria-hidden="true" />
              </span>
              <h1 className="text-display font-semibold tracking-tight">Journal</h1>
              <p className="text-sm text-muted-foreground">
                Dated notes, reflections, and imported entries. {summary.total} {summary.total === 1 ? 'entry' : 'entries'} ·{' '}
                {summary.thisMonth} this month · {summary.onCalendar} on calendar
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-tour="braindump"
                aria-expanded={braindumpOpen}
                onClick={() => setBraindumpOpen((open) => !open)}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-body font-medium text-foreground transition-colors hover:bg-hover"
              >
                <Sparkles className="size-3.5 text-coach" aria-hidden="true" />
                Brain dump
              </button>
              <button
                type="button"
                onClick={() => setImportOpen(true)}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-body font-medium text-foreground transition-colors hover:bg-hover"
              >
                <Upload className="size-3.5" aria-hidden="true" />
                Import
              </button>
              <button
                type="button"
                onClick={() => void exportEntries()}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-border bg-card px-3 text-body font-medium text-foreground transition-colors hover:bg-hover"
              >
                <Download className="size-3.5" aria-hidden="true" />
                Export
              </button>
            </div>
          </header>

          <div className="flex items-center gap-2 rounded-xl border border-border bg-surface-1 p-2">
            <input
              aria-label="Quick note"
              value={quickNote}
              onChange={(event) => setQuickNote(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  void addQuickNote();
                }
              }}
              placeholder="Add a quick note for today…"
              className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-card px-3 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
            />
            <button
              type="button"
              disabled={!quickNote.trim()}
              onClick={() => void addQuickNote()}
              className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-primary px-3 text-body font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-40"
            >
              <Plus className="size-3.5" aria-hidden="true" />
              Quick note
            </button>
          </div>

          {braindumpOpen ? (
            <div ref={braindumpRef}>
              <BraindumpPanel
                onClose={() => setBraindumpOpen(false)}
                onCreated={() => {
                  setBraindumpOpen(false);
                }}
              />
            </div>
          ) : null}

          <div ref={composerRef}>
            <JournalComposer
              editing={editing}
              autoFocusNonce={composerNonce}
              onSaved={() => undefined}
              onCancelEdit={() => setEditing(null)}
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div role="group" aria-label="Filter by kind" className="inline-flex h-8 items-center rounded-full bg-secondary p-0.5">
              {KIND_FILTERS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={kindFilter === item.id}
                  onClick={() => setKindFilter(item.id)}
                  className={cn(
                    'h-7 rounded-full px-3 text-caption transition-colors',
                    kindFilter === item.id
                      ? 'bg-card font-medium text-foreground shadow-sm'
                      : 'text-muted-foreground hover:text-foreground',
                  )}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <select
              aria-label="Filter by month"
              value={monthFilter}
              onChange={(event) => setMonthFilter(event.target.value)}
              className="h-8 rounded-full border border-border bg-card px-3 text-caption text-foreground outline-none focus-visible:border-focus"
            >
              <option value="">All months</option>
              {months.map((month) => (
                <option key={month} value={month}>
                  {month}
                </option>
              ))}
            </select>
            <input
              aria-label="Search journal"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search entries…"
              className="h-8 min-w-[160px] flex-1 rounded-full border border-border bg-card px-3 text-caption text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
            />
          </div>

          {filtered.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-body text-muted-foreground">
              {hasFilters ? 'No entries match your filters.' : 'No entries yet. Your syncs and notes show up here.'}
            </p>
          ) : (
            <ul className="flex flex-col gap-3" aria-label="Journal entries">
              {filtered.map((entry) => {
                const highlighted = journalHighlightId === entry.id;
                return (
                  <li
                    key={entry.id}
                    ref={(node) => {
                      if (node) entryRefs.current.set(entry.id, node);
                      else entryRefs.current.delete(entry.id);
                    }}
                  >
                    <article
                      aria-label={`Journal entry ${entry.date}`}
                      data-entry-id={entry.id}
                      className={cn(
                        'rounded-xl border bg-card p-4 shadow-sm transition-colors',
                        highlighted ? 'border-primary ring-2 ring-ring' : 'border-border',
                      )}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-caption font-medium text-muted-foreground">{formatLongDate(entry.date)}</span>
                        <span className="rounded-full bg-muted px-2 py-0.5 text-caption font-medium text-muted-foreground">
                          {KIND_LABELS[entry.kind]}
                        </span>
                        {entry.source !== 'local' ? (
                          <span className="rounded-full bg-selected px-2 py-0.5 text-caption font-medium text-foreground">
                            Imported from {journalSourceLabel(entry.source)}
                          </span>
                        ) : null}
                        {entry.showOnCalendar ? (
                          <span className="rounded-full border border-border px-2 py-0.5 text-caption text-muted-foreground">
                            On calendar
                          </span>
                        ) : null}
                        <div className="ml-auto flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void toggleCalendar(entry)}
                            className="rounded-full px-2.5 py-1 text-caption font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
                          >
                            {entry.showOnCalendar ? 'Remove from calendar' : 'Show on calendar'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditing(entry)}
                            className="rounded-full px-2.5 py-1 text-caption font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
                          >
                            Edit
                          </button>
                          {pendingDeleteId === entry.id ? (
                            <>
                              <button
                                type="button"
                                onClick={() => void removeEntry(entry)}
                                className="rounded-full bg-destructive/10 px-2.5 py-1 text-caption font-medium text-destructive-text transition-colors hover:bg-hover"
                              >
                                Confirm delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setPendingDeleteId(null)}
                                className="rounded-full px-2.5 py-1 text-caption font-medium text-muted-foreground transition-colors hover:bg-hover hover:text-foreground"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setPendingDeleteId(entry.id)}
                              className="rounded-full px-2.5 py-1 text-caption font-medium text-destructive-text transition-colors hover:bg-hover"
                            >
                              Delete
                            </button>
                          )}
                        </div>
                      </div>
                      {entry.title ? <h3 className="mt-2 text-body font-semibold text-foreground">{entry.title}</h3> : null}
                      <div
                        className="journal-body mt-2 text-body text-foreground"
                        dangerouslySetInnerHTML={{ __html: renderJournalHtml(entry.body, entry.format, entry.attachments) }}
                      />
                      {entry.tags.length > 0 ? (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {entry.tags.map((tag) => (
                            <span key={tag} className="rounded-full bg-muted px-2 py-0.5 text-caption text-muted-foreground">
                              #{tag}
                            </span>
                          ))}
                        </div>
                      ) : null}
                    </article>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
      <JournalImportDialog
        open={importOpen}
        onClose={() => setImportOpen(false)}
        onImported={() => {
          void entriesQuery.refetch();
        }}
      />
    </section>
  );
}
