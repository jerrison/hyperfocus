import { useEffect, useState } from 'react';
import { useNavigate } from '@tanstack/react-router';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  ReportProviderUnavailableError,
  ingestReport,
  reportProvidersFor,
  type CoachReport,
  type ReportKind,
} from '@superfocus/core';
import { useLocalStore } from '../../data/LocalStoreContext';
import { useUiStore } from '../../state/uiStore';
import { Modal } from '../ui/Modal';
import { ReportDetail } from './ReportDetail';

export interface NewReportDialogProps {
  open: boolean;
  onClose: () => void;
  onCreated: (report: CoachReport) => void;
}

type ReportInputKind = Extract<ReportKind, 'meeting' | 'writing'>;

export function NewReportDialog({ open, onClose, onCreated }: NewReportDialogProps) {
  const store = useLocalStore();
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const requestToolkitSection = useUiStore((state) => state.requestToolkitSection);
  const [kind, setKind] = useState<ReportInputKind>('meeting');
  const [providerId, setProviderId] = useState('paste');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const providers = reportProvidersFor(kind);
  const selectedProvider = providers.find((provider) => provider.id === providerId) ?? providers[0];
  const unavailableMessage =
    selectedProvider?.requiresCredentials && selectedProvider
      ? new ReportProviderUnavailableError(selectedProvider.id, selectedProvider.label, kind).message
      : null;

  useEffect(() => {
    if (!open) {
      setError(null);
    }
  }, [open]);

  const chooseKind = (next: ReportInputKind) => {
    setKind(next);
    setProviderId('paste');
    setError(null);
  };

  const submit = async () => {
    if (busy) return;
    setError(null);
    if (!text.trim()) {
      setError(kind === 'meeting' ? 'Paste a transcript to analyze.' : 'Paste a document to analyze.');
      return;
    }
    setBusy(true);
    try {
      const result = await ingestReport(store, {
        kind,
        providerId,
        title,
        text,
        now: new Date(),
      });
      setTitle('');
      setText('');
      setKind('meeting');
      setProviderId('paste');
      await queryClient.invalidateQueries();
      toast('Report ready');
      onCreated(result.report);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Couldn't create that report.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} label="New report" className="max-w-2xl">
      <div className="flex flex-col gap-3">
        <div>
          <h2 className="text-heading font-semibold text-foreground">New report</h2>
          <p className="text-caption text-muted-foreground">
            Paste a transcript or writing draft and your coach reads it locally.
          </p>
        </div>

        <div role="group" aria-label="Report kind" className="inline-flex w-fit rounded-full bg-secondary p-0.5">
          {(['meeting', 'writing'] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={kind === option}
              onClick={() => chooseKind(option)}
              className={
                kind === option
                  ? 'h-7 rounded-full bg-card px-3 text-body font-medium text-foreground shadow-sm'
                  : 'h-7 rounded-full px-3 text-body text-muted-foreground hover:text-foreground'
              }
            >
              {option === 'meeting' ? 'Meeting' : 'Writing'}
            </button>
          ))}
        </div>

        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Source
          <select
            aria-label="Report source"
            value={selectedProvider?.id ?? 'paste'}
            onChange={(event) => {
              setProviderId(event.target.value);
              setError(null);
            }}
            className="h-9 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
          >
            {providers.map((provider) => (
              <option key={provider.id} value={provider.id}>
                {provider.id === 'paste'
                  ? kind === 'writing'
                    ? 'Paste a document'
                    : 'Paste a transcript'
                  : provider.label}
              </option>
            ))}
          </select>
        </label>

        {unavailableMessage ? (
          <div
            role="note"
            data-testid="report-provider-unavailable"
            className="flex flex-col gap-2 rounded-lg border border-border bg-surface-1 p-3 text-body text-foreground"
          >
            <p>{unavailableMessage}</p>
            <button
              type="button"
              onClick={() => {
                onClose();
                requestToolkitSection('integrations');
                void navigate({ to: '/toolkit' });
              }}
              className="h-7 w-fit rounded-full border border-border bg-card px-3 text-caption font-medium text-foreground hover:bg-hover"
            >
              Open Integrations
            </button>
          </div>
        ) : null}

        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          Title (optional)
          <input
            aria-label="Report title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            placeholder={kind === 'meeting' ? 'Weekly product sync' : 'Launch announcement'}
            className="h-9 rounded-lg border border-border bg-card px-2 text-body text-foreground outline-none focus-visible:border-focus"
          />
        </label>

        <label className="flex flex-col gap-1 text-caption text-muted-foreground">
          {kind === 'meeting' ? 'Transcript' : 'Document'}
          <textarea
            aria-label={kind === 'meeting' ? 'Transcript' : 'Document'}
            value={text}
            rows={8}
            onChange={(event) => {
              setText(event.target.value);
              setError(null);
            }}
            placeholder={
              kind === 'meeting'
                ? 'Alice: We decided to launch Friday.\nBob: I’ll draft the release notes.'
                : 'Can you review the launch plan by Friday? I think we maybe need one more pass.'
            }
            className="resize-y rounded-lg border border-border bg-card px-2 py-1.5 text-body text-foreground outline-none focus-visible:border-focus"
          />
        </label>

        {error ? (
          <p role="alert" className="text-caption text-destructive">
            {error}
          </p>
        ) : null}

        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="h-8 rounded-full border border-border bg-card px-3 text-body font-medium text-foreground hover:bg-hover"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || Boolean(unavailableMessage)}
            onClick={() => void submit()}
            className="h-8 rounded-full bg-primary px-3.5 text-body font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-40"
          >
            {busy ? 'Reading…' : 'Create report'}
          </button>
        </div>
      </div>
    </Modal>
  );
}

export function ReportDetailDialog({
  report,
  onClose,
  onChanged,
}: {
  report: CoachReport | null;
  onClose: () => void;
  onChanged?: () => void;
}) {
  return (
    <Modal open={Boolean(report)} onClose={onClose} label="Report" className="max-w-2xl">
      {report ? (
        <div className="flex flex-col gap-3">
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-heading font-semibold text-foreground">{report.title}</h2>
            <button
              type="button"
              onClick={onClose}
              className="h-7 shrink-0 rounded-full border border-border bg-card px-2.5 text-caption font-medium text-foreground hover:bg-hover"
            >
              Close report
            </button>
          </div>
          <ReportDetail report={report} onChanged={onChanged} />
        </div>
      ) : null}
    </Modal>
  );
}

