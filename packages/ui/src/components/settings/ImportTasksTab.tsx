import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CheckSquare, FileSpreadsheet, ListTodo, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import {
  importTasksFromCsv,
  importTasksFromText,
  recordTaskImport,
  type TaskImportResult,
} from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import { useAppSettings } from '../../data/queries';
import { readFileText } from '../../lib/exportFile';
import { formatSignedDate } from '../../lib/format';

type Panel = 'todoist' | 'google-tasks' | 'csv' | 'list' | null;

const CARDS: readonly { id: Exclude<Panel, null>; name: string; description: string; icon: typeof ListTodo }[] = [
  { id: 'todoist', name: 'Todoist', description: 'Import your tasks from Todoist.', icon: CheckSquare },
  { id: 'google-tasks', name: 'Google Tasks', description: 'Bring your Google Tasks into Superfocus.', icon: ListTodo },
  { id: 'csv', name: 'CSV file', description: 'Import tasks from any app that exports CSV.', icon: FileSpreadsheet },
  { id: 'list', name: 'Another app or list', description: 'Bring in tasks from other apps, notes or a screenshot.', icon: Sparkles },
];

export function ImportTasksTab() {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const appSettings = useAppSettings().data;
  const [panel, setPanel] = useState<Panel>(null);
  const [listText, setListText] = useState('');
  const [result, setResult] = useState<TaskImportResult | null>(null);
  const [busy, setBusy] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const autoAssignGoals = appSettings?.time.autoAssignGoals ?? true;

  const finishImport = async (source: string, imported: TaskImportResult) => {
    await recordTaskImport(store, source, imported.tasks.length, new Date());
    await queryClient.invalidateQueries();
    setResult(imported);
    toast(
      imported.tasks.length > 0
        ? `Imported ${imported.tasks.length} ${imported.tasks.length === 1 ? 'task' : 'tasks'}`
        : 'No tasks found in that import',
    );
  };

  const onCsvFile = async (file: File | null) => {
    if (!file || busy) return;
    setBusy(true);
    try {
      const contents = await readFileText(file);
      const imported = await importTasksFromCsv(store, contents, { autoAssignGoals });
      await finishImport('CSV file', imported);
    } catch {
      toast("Couldn't read that CSV file.");
    } finally {
      setBusy(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  };

  const importList = async () => {
    if (!listText.trim() || busy) return;
    setBusy(true);
    try {
      const imported = await importTasksFromText(store, listText, { autoAssignGoals });
      await finishImport('Pasted list', imported);
      setListText('');
    } catch {
      toast("Couldn't import that list.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="text-heading-lg font-semibold text-foreground">Import tasks</h2>
        <p className="mt-1 text-body text-muted-foreground">
          Bring in the tasks you already track so that Superfocus plans your season around real work.
        </p>
      </div>

      <div className="overflow-hidden rounded-xl border border-border bg-card">
        {CARDS.map((card, index) => {
          const IconComponent = card.icon;
          return (
            <button
              key={card.id}
              type="button"
              aria-expanded={panel === card.id}
              onClick={() => {
                setPanel(panel === card.id ? null : card.id);
                setResult(null);
              }}
              className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-hover ${
                index > 0 ? 'border-t border-border-subtle' : ''
              }`}
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
                <IconComponent className="size-4" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-body font-medium text-foreground">{card.name}</span>
                <span className="block text-caption text-muted-foreground">{card.description}</span>
              </span>
            </button>
          );
        })}
      </div>

      {panel === 'todoist' || panel === 'google-tasks' ? (
        <div className="rounded-xl border border-border bg-surface-1 p-4">
          <p className="text-body font-medium text-foreground">
            {panel === 'todoist' ? 'Todoist' : 'Google Tasks'} needs an account connection
          </p>
          <p className="mt-1 text-caption text-muted-foreground">
            The local-first clone has no server, login or OAuth, so it can&apos;t connect to {panel === 'todoist' ? 'Todoist' : 'Google Tasks'} directly.
            Export your tasks as a CSV file from {panel === 'todoist' ? 'Todoist' : 'Google Tasks'} and import them here — or paste a list.
          </p>
          <div className="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setPanel('csv')}
              className="h-8 rounded-full bg-primary px-3.5 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              Import from CSV instead
            </button>
            <button
              type="button"
              onClick={() => setPanel('list')}
              className="h-8 rounded-full border border-border bg-card px-3.5 text-caption font-medium text-foreground transition-colors hover:bg-hover"
            >
              Paste a list
            </button>
          </div>
        </div>
      ) : null}

      {panel === 'csv' ? (
        <div className="rounded-xl border border-border bg-surface-1 p-4">
          <p className="text-body font-medium text-foreground">Match your columns</p>
          <p className="mt-1 text-caption text-muted-foreground">
            Use a header row with any of: title, notes, estimate, deadline, goal. Missing columns are left empty.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => fileRef.current?.click()}
              className="h-8 rounded-full bg-primary px-3.5 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary-hover"
            >
              {busy ? 'Importing…' : 'Choose CSV file'}
            </button>
            <input
              ref={fileRef}
              type="file"
              aria-label="Task CSV file"
              accept=".csv,text/csv"
              className="sr-only"
              onChange={(event) => void onCsvFile(event.target.files?.[0] ?? null)}
            />
          </div>
        </div>
      ) : null}

      {panel === 'list' ? (
        <div className="rounded-xl border border-border bg-surface-1 p-4">
          <label className="flex flex-col gap-1 text-caption text-muted-foreground">
            Paste tasks, one per line
            <textarea
              aria-label="Paste tasks"
              value={listText}
              rows={4}
              onChange={(event) => setListText(event.target.value)}
              placeholder={'Call the bank tomorrow\nBacktest PMT strategy v4 for 90 min by friday'}
              className="rounded-lg border border-border bg-card px-3 py-2 text-body text-foreground outline-none placeholder:text-muted-foreground focus-visible:border-focus"
            />
          </label>
          <button
            type="button"
            disabled={!listText.trim() || busy}
            onClick={() => void importList()}
            className="mt-2 h-8 rounded-full bg-primary px-3.5 text-caption font-medium text-primary-foreground transition-colors hover:bg-primary-hover disabled:pointer-events-none disabled:opacity-40"
          >
            {busy ? 'Importing…' : 'Import tasks'}
          </button>
        </div>
      ) : null}

      {result ? (
        <p role="status" className="text-caption text-muted-foreground">
          Imported {result.tasks.length} {result.tasks.length === 1 ? 'task' : 'tasks'}
          {result.skipped > 0 ? ` · ${result.skipped} skipped` : ''}.
        </p>
      ) : null}

      {appSettings?.lastTaskImport ? (
        <p className="text-caption text-muted-foreground">
          Last import: {appSettings.lastTaskImport.count} {appSettings.lastTaskImport.count === 1 ? 'task' : 'tasks'} from{' '}
          {appSettings.lastTaskImport.source} on {formatSignedDate(appSettings.lastTaskImport.at)}. Tasks you already imported stay
          in Superfocus. You can reconnect anytime.
        </p>
      ) : (
        <p className="text-caption text-muted-foreground">
          Tasks you already imported stay in Superfocus. You can reconnect anytime.
        </p>
      )}
    </div>
  );
}
