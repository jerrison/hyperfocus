import { toDateKey } from './date';
import type { SeasonRecap } from './seasons';
import {
  coachReportSchema,
  coachTargetSchema,
  noticeSchema,
  reportSourceSchema,
  type CoachReport,
  type CoachTarget,
  type CoachTargetSource,
  type DateKey,
  type Notice,
  type NoticeType,
  type ReportKind,
  type ReportSource,
  type ReportTargetGrade,
  type Task,
} from './domain';
import { newCoachTargetId, newNoticeId, newReportId, type CoachTargetId, type ReportId } from './ids';
import type { LocalStore } from './store';
import { createTask, nextOrder } from './tasks';

export interface ReportProviderInfo {
  id: ReportSource;
  label: string;
  kinds: readonly ReportKind[];
  requiresCredentials: boolean;
}

export const REPORT_PROVIDERS: readonly ReportProviderInfo[] = [
  { id: 'paste', label: 'Paste a transcript', kinds: ['meeting', 'writing'], requiresCredentials: false },
  { id: 'fathom', label: 'Fathom', kinds: ['meeting'], requiresCredentials: true },
  { id: 'grain', label: 'Grain', kinds: ['meeting'], requiresCredentials: true },
  { id: 'granola', label: 'Granola', kinds: ['meeting'], requiresCredentials: true },
  { id: 'zoom', label: 'Zoom', kinds: ['meeting'], requiresCredentials: true },
  { id: 'gmail', label: 'Gmail', kinds: ['writing'], requiresCredentials: true },
  { id: 'slack', label: 'Slack', kinds: ['writing'], requiresCredentials: true },
];

export function reportProvidersFor(kind: ReportKind): ReportProviderInfo[] {
  return REPORT_PROVIDERS.filter((provider) => provider.kinds.includes(kind));
}

export function reportProviderInfo(id: string, kind?: ReportKind): ReportProviderInfo | null {
  return (
    REPORT_PROVIDERS.find((provider) => provider.id === id && (kind ? provider.kinds.includes(kind) : true)) ?? null
  );
}

export class ReportProviderUnavailableError extends Error {
  readonly providerId: string;
  constructor(providerId: string, label: string, kind: ReportKind) {
    const example = kind === 'writing' ? 'paste a document' : 'paste a transcript';
    super(`${label} isn't connected yet. Connect it in Integrations (GTD-329), or ${example} to get a report now.`);
    this.name = 'ReportProviderUnavailableError';
    this.providerId = providerId;
  }
}

export interface ReportIngestInput {
  kind: 'meeting' | 'writing';
  providerId?: string;
  text?: string;
  title?: string;
  occurredAt?: Date;
  now?: Date;
}

export interface ReportIngestDocument {
  title?: string;
  text: string;
  occurredAt?: Date;
  sourceLabel?: string;
}

export interface ReportIngestProvider {
  id: string;
  label: string;
  kinds: readonly ReportKind[];
  requiresCredentials: boolean;
  ingest(input: ReportIngestInput): ReportIngestDocument | Promise<ReportIngestDocument>;
}

export const pasteReportProvider: ReportIngestProvider = {
  id: 'paste',
  label: 'Paste a transcript',
  kinds: ['meeting', 'writing'],
  requiresCredentials: false,
  ingest(input) {
    return {
      title: input.title,
      text: input.text ?? '',
      occurredAt: input.occurredAt,
      sourceLabel: input.kind === 'writing' ? 'Pasted document' : 'Pasted transcript',
    };
  },
};

export const DEFAULT_REPORT_PROVIDERS: readonly ReportIngestProvider[] = [pasteReportProvider];

export interface ReportIngestDeps {
  providers?: readonly ReportIngestProvider[];
}

export interface ReportActionItemDraft {
  id: string;
  text: string;
}

export interface ReportAnalysis {
  summary: string;
  wentWell: string[];
  notWell: string[];
  recommendations: string[];
  actionItems: ReportActionItemDraft[];
  why: string[];
  metrics: Record<string, number | string>;
}

function splitSentences(text: string): string[] {
  return text
    .replace(/\r/g, '')
    .replace(/\n+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function cleanLine(line: string): string {
  return line
    .replace(/^\s*[-*•]\s+/, '')
    .replace(/^\s*\d+[.)]\s+/, '')
    .replace(/^\s*\[[ xX]?\]\s+/, '')
    .trim();
}

function truncate(text: string, max = 160): string {
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

function uniqueStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(trimmed);
  }
  return result;
}

const MEETING_SPEAKER_RE = /^([A-Z][A-Za-z0-9 .'’-]{0,30}):\s+(.*)$/;
const MEETING_ACTION_RE =
  /\b(i'?ll|i will|we'?ll|we will|let'?s|todo|to-do|action item|action:|follow[- ]?up|next steps?|need to|needs to|can you|could you|would you|please|will send|will share|will draft|will book|will schedule|will check|will follow|will set up|will prepare|will write|will review|take care of)\b/i;
const MEETING_DECISION_RE =
  /\b(decided|decision|agreed|we'?re going with|we will go with|approved|signed off|let'?s go with|final call|settled on)\b/i;
const MEETING_POSITIVE_RE =
  /\b(great|good|clear|shipped|done|resolved|aligned|agreed|decided|progress|helpful|worked well|success|win|thanks|appreciate|on track|unblocked|love|excited|strong)\b/i;
const MEETING_NEGATIVE_RE =
  /\b(blocked|blocker|unclear|confus(?:ed|ing)|late|missed|didn'?t|did not|issue|concern|problem|delay(?:ed)?|stuck|risk|worried|frustrat(?:ed|ing)|fail(?:ed)?|overdue|off track|too long|bottleneck|disagree)\b/i;

export function analyzeMeetingTranscript(text: string): ReportAnalysis {
  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const speakerLines: { speaker: string; content: string }[] = [];
  for (const line of lines) {
    const match = MEETING_SPEAKER_RE.exec(line);
    if (match?.[1] && match[2]) speakerLines.push({ speaker: match[1].trim(), content: match[2].trim() });
  }
  const hasSpeakers = speakerLines.length >= Math.max(1, Math.ceil(lines.length * 0.5));
  const contentLines = hasSpeakers ? speakerLines.map((line) => line.content) : lines.map(cleanLine);
  const sentences = contentLines.flatMap((line) => splitSentences(line));
  const words = text.trim().split(/\s+/).filter(Boolean);
  const speakers = [...new Set(speakerLines.map((line) => line.speaker))];

  const actionItems: ReportActionItemDraft[] = [];
  const seenActions = new Set<string>();
  for (const line of contentLines) {
    for (const sentence of splitSentences(line)) {
      if (!MEETING_ACTION_RE.test(sentence)) continue;
      const cleaned = truncate(cleanLine(sentence), 160);
      const key = cleaned.toLowerCase();
      if (!cleaned || seenActions.has(key)) continue;
      seenActions.add(key);
      actionItems.push({ id: crypto.randomUUID(), text: cleaned });
    }
  }
  const decisions = uniqueStrings(
    contentLines
      .flatMap((line) => splitSentences(line))
      .filter((sentence) => MEETING_DECISION_RE.test(sentence))
      .map((sentence) => truncate(cleanLine(sentence), 160)),
  );
  const wentWell = uniqueStrings(
    sentences
      .filter((sentence) => MEETING_POSITIVE_RE.test(sentence))
      .map((sentence) => truncate(cleanLine(sentence), 160)),
  ).slice(0, 4);
  const notWell = uniqueStrings(
    sentences
      .filter((sentence) => MEETING_NEGATIVE_RE.test(sentence))
      .map((sentence) => truncate(cleanLine(sentence), 160)),
  ).slice(0, 4);

  if (wentWell.length === 0) {
    if (decisions.length > 0) {
      wentWell.push(`You made ${decisions.length} clear ${decisions.length === 1 ? 'decision' : 'decisions'}.`);
    }
    if (actionItems.length > 0) {
      wentWell.push(
        `You left with ${actionItems.length} clear action ${actionItems.length === 1 ? 'item' : 'items'}.`,
      );
    }
    if (speakers.length > 1) wentWell.push(`${speakers.length} people contributed to the conversation.`);
    if (wentWell.length === 0) wentWell.push('The transcript is clear enough to turn into a recap.');
  }
  if (notWell.length === 0) notWell.push('No blockers or concerns were raised in the transcript.');

  const questionCount = sentences.filter((sentence) => sentence.trim().endsWith('?')).length;
  const recommendations: string[] = [];
  if (actionItems.length > 0) {
    recommendations.push(
      `Turn the ${actionItems.length} action ${actionItems.length === 1 ? 'item' : 'items'} into blocks before your next meeting.`,
    );
  } else {
    recommendations.push('Close the next meeting by naming one owner and due date for each next step.');
  }
  if (decisions.length > 0) {
    recommendations.push(
      `Share a short recap with the ${decisions.length} ${decisions.length === 1 ? 'decision' : 'decisions'} so everyone stays aligned.`,
    );
  }
  if (speakers.length >= 2) {
    const wordCounts = new Map<string, number>();
    for (const line of speakerLines) {
      wordCounts.set(line.speaker, (wordCounts.get(line.speaker) ?? 0) + line.content.split(/\s+/).filter(Boolean).length);
    }
    const total = [...wordCounts.values()].reduce((sum, value) => sum + value, 0);
    const top = [...wordCounts.entries()].sort((a, b) => b[1] - a[1])[0];
    if (top && total > 0) {
      const share = Math.round((top[1] / total) * 100);
      if (share >= 65) {
        recommendations.push(`${top[0]} had ${share}% of the words — invite others in earlier.`);
      }
    }
  }
  if (questionCount === 0) recommendations.push('Ask one question early to surface risks.');

  const why = [
    'Action items come from lines with phrases like “I’ll”, “will”, “TODO”, “follow up” or “next step”.',
    'What didn’t work comes from lines with words like “blocked”, “unclear”, “missed” or “risk”.',
  ];
  if (speakers.length >= 2) why.push('Talk balance is each speaker’s share of the transcript words.');
  why.push('This analysis runs locally on the pasted transcript.');

  const summary = `${speakers.length > 1 ? `${speakers.length} speakers, ` : ''}${hasSpeakers ? speakerLines.length : lines.length} ${
    hasSpeakers ? 'turns' : 'lines'
  }, ${actionItems.length} action ${actionItems.length === 1 ? 'item' : 'items'}, ${decisions.length} ${
    decisions.length === 1 ? 'decision' : 'decisions'
  }.`;

  return {
    summary,
    wentWell: wentWell.slice(0, 4),
    notWell: notWell.slice(0, 4),
    recommendations: recommendations.slice(0, 4),
    actionItems: actionItems.slice(0, 8),
    why,
    metrics: {
      words: words.length,
      lines: lines.length,
      turns: hasSpeakers ? speakerLines.length : 0,
      speakers: speakers.length,
      questions: questionCount,
      decisions: decisions.length,
      actionItems: actionItems.length,
    },
  };
}

const WRITING_HEDGE_RE =
  /\b(just|maybe|perhaps|kind of|sort of|i think|i guess|possibly|probably|really|very|actually|basically|sorry to bother|does that make sense|might|somewhat|a bit)\b/gi;
const WRITING_ASK_RE =
  /\?|\b(can you|could you|would you|please|need you to|i'?d like|i would like|let'?s|i propose|my ask|ask:|request:|action needed|next step)\b/i;
const WRITING_PASSIVE_RE = /\b(is|are|was|were|be|been|being)\s+([a-z]+(?:ed|en))\b/gi;

export function analyzeWritingDocument(text: string): ReportAnalysis {
  const normalized = text.replace(/\r/g, '').trim();
  const paragraphs = normalized
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.trim())
    .filter(Boolean);
  const words = normalized.split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const sentences = splitSentences(normalized);
  const sentenceLengths = sentences.map((sentence) => sentence.split(/\s+/).filter(Boolean).length);
  const avgSentenceWords =
    sentenceLengths.length === 0 ? 0 : Math.round(sentenceLengths.reduce((sum, value) => sum + value, 0) / sentenceLengths.length);
  const longestSentenceWords = sentenceLengths.length === 0 ? 0 : Math.max(...sentenceLengths);
  const hedgeMatches = normalized.match(WRITING_HEDGE_RE) ?? [];
  const hedgeExamples = [...new Set(hedgeMatches.map((match) => match.toLowerCase()))].slice(0, 3);
  const hedgeCount = hedgeMatches.length;
  const passiveCount = (normalized.match(WRITING_PASSIVE_RE) ?? []).length;
  const numberCount = (normalized.match(/\b\d+(?:[.,]\d+)?%?\b/g) ?? []).length;
  const bulletLines = normalized.split(/\r?\n/).filter((line) => /^\s*(?:[-*•]|\d+[.)])\s+/.test(line)).length;
  const longestParagraphWords = paragraphs.reduce(
    (max, paragraph) => Math.max(max, paragraph.split(/\s+/).filter(Boolean).length),
    0,
  );
  const questionCount = (normalized.match(/\?/g) ?? []).length;
  const opening = sentences.slice(0, 2).join(' ').slice(0, 260);
  const clearAskEarly = WRITING_ASK_RE.test(opening);
  const clearAskAny = WRITING_ASK_RE.test(normalized);

  const wentWell: string[] = [];
  if (clearAskEarly) wentWell.push('The ask is clear in the first two sentences.');
  if (sentences.length > 0 && avgSentenceWords <= 18) {
    wentWell.push(`Sentences are short and easy to scan (average ${avgSentenceWords} words).`);
  }
  if (hedgeCount === 0 || (hedgeCount === 1 && wordCount >= 40)) wentWell.push('Confident wording with no filler hedges.');
  if (sentences.length > 0 && passiveCount <= 1) wentWell.push('Active voice carries most of the message.');
  if (numberCount >= 1) wentWell.push(`Uses ${numberCount} concrete ${numberCount === 1 ? 'number' : 'numbers'}.`);
  if (bulletLines >= 1) wentWell.push('A list makes the next steps easy to scan.');
  if (wentWell.length === 0) wentWell.push(`The draft is focused at ${wordCount} words.`);

  const notWell: string[] = [];
  if (!clearAskAny) {
    notWell.push('There’s no clear ask or next step.');
  } else if (!clearAskEarly) {
    notWell.push('The ask appears late — put it in the first two sentences.');
  }
  if (avgSentenceWords > 20) {
    notWell.push(`Sentences average ${avgSentenceWords} words; the longest is ${longestSentenceWords} words.`);
  }
  if (hedgeCount >= 2) {
    notWell.push(
      `${hedgeCount} hedging words weaken the message (${hedgeExamples.map((word) => `“${word}”`).join(', ')}).`,
    );
  }
  if (passiveCount >= 2) notWell.push(`${passiveCount} passive constructions make the message feel indirect.`);
  if (numberCount === 0 && wordCount >= 40) notWell.push('No concrete numbers or dates back up the message.');
  if (longestParagraphWords > 120) notWell.push(`One paragraph runs ${longestParagraphWords} words — split it.`);

  const recommendations: string[] = [];
  if (!clearAskAny) recommendations.push('Lead with the ask in the first two sentences.');
  else if (!clearAskEarly) recommendations.push('Move the ask to the first two sentences.');
  if (avgSentenceWords > 20) recommendations.push('Keep sentences under 25 words; split the longest one.');
  if (hedgeCount >= 2) recommendations.push('Cut hedging words like “just”, “maybe” and “I think”.');
  if (passiveCount >= 2) recommendations.push('Switch passive constructions to active voice.');
  if (numberCount === 0 && wordCount >= 40) recommendations.push('Add one concrete number or date to make it specific.');
  if (longestParagraphWords > 120) recommendations.push('Break the longest paragraph into shorter ones.');
  if (recommendations.length === 0) recommendations.push('Read it once out loud and cut anything you would not say.');

  const why = [
    'Sentence length is the average word count per sentence.',
    'Hedges are words like “just”, “maybe”, “I think” and “really”.',
    'Passive voice is counted from “is/are/was/were” plus a past participle.',
    'This analysis runs locally on the pasted text.',
  ];

  const summary = `${wordCount} ${wordCount === 1 ? 'word' : 'words'}, ${sentences.length} ${
    sentences.length === 1 ? 'sentence' : 'sentences'
  }, average ${avgSentenceWords} words per sentence, ${hedgeCount} ${hedgeCount === 1 ? 'hedge' : 'hedges'}.`;

  return {
    summary,
    wentWell: wentWell.slice(0, 4),
    notWell: notWell.slice(0, 4),
    recommendations: recommendations.slice(0, 4),
    actionItems: [],
    why,
    metrics: {
      words: wordCount,
      sentences: sentences.length,
      avgSentenceWords,
      longestSentenceWords,
      hedges: hedgeCount,
      passive: passiveCount,
      numbers: numberCount,
      questions: questionCount,
      paragraphs: paragraphs.length,
      bullets: bulletLines,
    },
  };
}

export function analyzeReport(kind: 'meeting' | 'writing', text: string): ReportAnalysis {
  return kind === 'meeting' ? analyzeMeetingTranscript(text) : analyzeWritingDocument(text);
}

function targetSourceFor(kind: 'meeting' | 'writing'): CoachTargetSource {
  return kind === 'meeting' ? 'meeting_report' : 'writing_report';
}

export function gradeCoachingTarget(
  target: Pick<CoachTarget, 'label' | 'detail'>,
  text: string,
  analysis: ReportAnalysis,
): { score: number; note: string } {
  const label = `${target.label} ${target.detail}`.toLowerCase();
  const metrics = analysis.metrics;
  if (/\b(hedg\w*|confiden\w*|direct)\b/.test(label)) {
    const hedges = Number(metrics.hedges ?? 0);
    if (hedges <= 1) return { score: 5, note: `Only ${hedges} hedging ${hedges === 1 ? 'word' : 'words'} found.` };
    if (hedges <= 3) return { score: 3, note: `${hedges} hedging words found.` };
    return { score: 1, note: `${hedges} hedging words weakened the message.` };
  }
  if (/\b(sentences?|concise|short|tight)\b/.test(label)) {
    const avg = Number(metrics.avgSentenceWords ?? 0);
    if (avg > 0 && avg <= 18) return { score: 5, note: `Sentences average ${avg} words.` };
    if (avg <= 25) return { score: 3, note: `Sentences average ${avg} words.` };
    return { score: 1, note: `Sentences average ${avg} words — too long.` };
  }
  if (/\b(active voice|passive)\b/.test(label)) {
    const passive = Number(metrics.passive ?? 0);
    if (passive <= 1) return { score: 5, note: `Only ${passive} passive construction${passive === 1 ? '' : 's'}.` };
    if (passive <= 3) return { score: 3, note: `${passive} passive constructions found.` };
    return { score: 1, note: `${passive} passive constructions made it indirect.` };
  }
  if (/\b(numbers?|specific|concrete|data)\b/.test(label)) {
    const numbers = Number(metrics.numbers ?? 0);
    if (numbers >= 2) return { score: 5, note: `Uses ${numbers} concrete numbers.` };
    if (numbers === 1) return { score: 3, note: 'Uses one concrete number.' };
    return { score: 1, note: 'No concrete numbers or dates.' };
  }
  if (/\b(listen|question\w*|curious)\b/.test(label)) {
    const questions = Number(metrics.questions ?? 0);
    if (questions >= 2) return { score: 5, note: `Asked ${questions} questions.` };
    if (questions === 1) return { score: 3, note: 'Asked one question.' };
    return { score: 1, note: 'No questions came up.' };
  }
  if (/\b(ask|request|clear next step|lead with)\b/.test(label)) {
    const opening = text.replace(/\s+/g, ' ').trim().slice(0, 260);
    if (WRITING_ASK_RE.test(opening)) return { score: 5, note: 'The ask is clear in the first two sentences.' };
    if (WRITING_ASK_RE.test(text)) return { score: 3, note: 'The ask is there, but later in the text.' };
    return { score: 1, note: 'No clear ask in this report.' };
  }
  if (/\b(actions?|follow\w*|next steps?|owners?)\b/.test(label)) {
    const actions = Number(metrics.actionItems ?? 0);
    if (actions >= 2) return { score: 5, note: `${actions} action items came out of it.` };
    if (actions === 1) return { score: 4, note: 'One action item came out of it.' };
    return { score: 2, note: 'No action items came out of it.' };
  }
  if (/\b(decisions?|align\w*)\b/.test(label)) {
    const decisions = Number(metrics.decisions ?? 0);
    if (decisions >= 2) return { score: 5, note: `${decisions} decisions were made.` };
    if (decisions === 1) return { score: 4, note: 'One decision was made.' };
    return { score: 2, note: 'No decisions were made.' };
  }
  const positives = analysis.wentWell.length;
  const negatives = analysis.notWell.filter((line) => !line.startsWith('No blockers')).length;
  if (negatives === 0 && positives > 0) return { score: 5, note: 'Nothing was flagged in this report.' };
  if (positives > negatives) return { score: 4, note: 'More strengths than issues in this report.' };
  if (positives === negatives) return { score: 3, note: 'An even mix of strengths and issues.' };
  return { score: 2, note: 'More issues than strengths in this report.' };
}

export function targetAverage(target: Pick<CoachTarget, 'grades'>): number | null {
  if (target.grades.length === 0) return null;
  const total = target.grades.reduce((sum, grade) => sum + grade.score, 0);
  return Math.round((total / target.grades.length) * 10) / 10;
}

export function listCoachTargets(store: LocalStore): Promise<CoachTarget[]> {
  return store.coachTargets.list().then((targets) =>
    targets.sort((a, b) => {
      const aTime = a.endedAt ?? a.startedAt;
      const bTime = b.endedAt ?? b.startedAt;
      return bTime.localeCompare(aTime) || a.id.localeCompare(b.id);
    }),
  );
}

export interface CreateCoachTargetInput {
  label: string;
  detail?: string;
  source: CoachTargetSource;
  now?: Date;
}

export async function createCoachTarget(store: LocalStore, input: CreateCoachTargetInput): Promise<CoachTarget> {
  const now = input.now ?? new Date();
  const label = input.label.trim();
  if (!label) throw new Error('A coaching loop needs a label');
  const target = coachTargetSchema.parse({
    id: newCoachTargetId(),
    label,
    detail: input.detail?.trim() ?? '',
    source: input.source,
    status: 'active',
    startedAt: now.toISOString(),
    endedAt: null,
    grades: [],
  });
  await store.coachTargets.save(target);
  return target;
}

export async function archiveCoachTarget(store: LocalStore, id: CoachTargetId, now: Date = new Date()): Promise<CoachTarget | null> {
  const target = await store.coachTargets.get(id);
  if (!target) return null;
  const updated = coachTargetSchema.parse({ ...target, status: 'ended', endedAt: now.toISOString() });
  await store.coachTargets.save(updated);
  return updated;
}

export interface GradeReportWithTargetResult {
  report: CoachReport;
  target: CoachTarget;
}

export async function gradeReportWithTarget(
  store: LocalStore,
  reportId: ReportId | string,
  targetId: CoachTargetId | string,
  now: Date = new Date(),
): Promise<GradeReportWithTargetResult | null> {
  const report = await store.coachReports.get(reportId as ReportId);
  const target = await store.coachTargets.get(targetId as CoachTargetId);
  if (!report || !target) return null;
  if (report.kind !== 'meeting' && report.kind !== 'writing') return null;
  if (coachingLoopSourceFor(report.kind) !== target.source) return null;
  const analysis = analyzeReport(report.kind, report.rawText);
  const grade = gradeCoachingTarget(target, report.rawText, analysis);
  const targetGrade = {
    reportId: report.id,
    score: grade.score,
    note: grade.note,
    gradedAt: now.toISOString(),
  };
  const reportGrade = {
    targetId: target.id,
    label: target.label,
    score: grade.score,
    note: grade.note,
  };
  const updatedTarget = coachTargetSchema.parse({
    ...target,
    grades: [...target.grades.filter((entry) => entry.reportId !== report.id), targetGrade],
  });
  const updatedReport = coachReportSchema.parse({
    ...report,
    targetGrades: [...report.targetGrades.filter((entry) => entry.targetId !== target.id), reportGrade],
    updatedAt: now.toISOString(),
  });
  await store.coachTargets.save(updatedTarget);
  await store.coachReports.save(updatedReport);
  return { report: updatedReport, target: updatedTarget };
}

export function reportNoticeType(kind: ReportKind): NoticeType {
  if (kind === 'meeting') return 'meeting_report';
  if (kind === 'writing') return 'writing_report';
  if (kind === 'weekly') return 'weekly_report';
  return 'season_report';
}

export function reportNoticeTitle(kind: ReportKind): string {
  if (kind === 'meeting') return 'Meeting report ready';
  if (kind === 'writing') return 'Writing report ready';
  if (kind === 'weekly') return 'Weekly report ready';
  return 'Season report ready';
}

export function reportNoticeBody(report: Pick<CoachReport, 'summary' | 'title'>): string {
  const summary = report.summary.trim();
  return summary ? truncate(summary, 160) : `${report.title} is ready to review.`;
}

export function reportRoute(reportId: string): string {
  return `/coach?report=${encodeURIComponent(reportId)}`;
}

export async function createReportNotice(store: LocalStore, report: CoachReport, now: Date = new Date()): Promise<Notice> {
  const notice = noticeSchema.parse({
    id: newNoticeId(),
    type: reportNoticeType(report.kind),
    title: reportNoticeTitle(report.kind),
    body: reportNoticeBody(report),
    route: reportRoute(report.id),
    reportId: report.id,
    createdAt: now.toISOString(),
    readAt: null,
  });
  await store.notices.save(notice);
  return notice;
}

export interface IngestReportResult {
  report: CoachReport;
  notice: Notice;
}

export async function ingestReport(
  store: LocalStore,
  input: ReportIngestInput,
  deps: ReportIngestDeps = {},
): Promise<IngestReportResult> {
  const now = input.now ?? new Date();
  const providerId = input.providerId ?? 'paste';
  const providers = deps.providers ?? DEFAULT_REPORT_PROVIDERS;
  const info = reportProviderInfo(providerId, input.kind);
  if (!info) throw new Error(`Unknown report source: ${providerId}`);
  const provider = providers.find((item) => item.id === providerId && item.kinds.includes(input.kind));
  if (!provider) {
    if (info.requiresCredentials) throw new ReportProviderUnavailableError(providerId, info.label, input.kind);
    throw new Error(`Unknown report source: ${providerId}`);
  }
  const document = await provider.ingest(input);
  const text = (document.text ?? '').trim();
  if (!text) throw new Error(input.kind === 'meeting' ? 'Paste a transcript to analyze.' : 'Paste a document to analyze.');
  const occurredAt = document.occurredAt ?? input.occurredAt ?? now;
  const title =
    (document.title ?? input.title ?? '').trim() ||
    (input.kind === 'meeting' ? `Meeting notes · ${toDateKey(occurredAt)}` : `Writing review · ${toDateKey(occurredAt)}`);
  const analysis = analyzeReport(input.kind, text);

  const targets = await listCoachTargets(store);
  const targetSource = targetSourceFor(input.kind);
  const targetGrades: ReportTargetGrade[] = [];
  const reportId = newReportId();
  for (const target of targets) {
    if (target.status !== 'active' || target.source !== targetSource) continue;
    const grade = gradeCoachingTarget(target, text, analysis);
    targetGrades.push({ targetId: target.id, label: target.label, score: grade.score, note: grade.note });
    await store.coachTargets.save(
      coachTargetSchema.parse({
        ...target,
        grades: [...target.grades, { reportId, score: grade.score, note: grade.note, gradedAt: now.toISOString() }],
      }),
    );
  }

  const source = reportSourceSchema.parse(providerId);
  const report = coachReportSchema.parse({
    id: reportId,
    kind: input.kind,
    title,
    occurredAt: occurredAt.toISOString(),
    source,
    sourceLabel: document.sourceLabel ?? provider.label,
    rawText: text,
    summary: analysis.summary,
    wentWell: analysis.wentWell,
    notWell: analysis.notWell,
    recommendations: analysis.recommendations,
    actionItems: analysis.actionItems.map((item) => ({ ...item, taskId: null })),
    targetGrades,
    why: analysis.why,
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });
  await store.coachReports.save(report);
  const notice = await createReportNotice(store, report, now);
  return { report, notice };
}

export async function markReportNoticeRead(
  store: LocalStore,
  reportId: string,
  now: Date = new Date(),
): Promise<Notice | null> {
  const notices = await store.notices.list();
  const match = notices.find((notice) => notice.reportId === reportId && notice.readAt === null);
  if (!match) return null;
  const updated = noticeSchema.parse({ ...match, readAt: now.toISOString() });
  await store.notices.save(updated);
  return updated;
}

export async function listReports(store: LocalStore): Promise<CoachReport[]> {
  const reports = await store.coachReports.list();
  return reports.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id));
}

export async function getReport(store: LocalStore, id: ReportId | string): Promise<CoachReport | null> {
  return (await store.coachReports.get(id as ReportId)) ?? null;
}

export interface WeeklyReportInput {
  dateKey: DateKey;
  summary: string;
  wentWell: string[];
  notWell: string[];
  recommendations: string[];
  rawText?: string;
  now?: Date;
}

export async function createWeeklyReport(store: LocalStore, input: WeeklyReportInput): Promise<IngestReportResult> {
  const now = input.now ?? new Date();
  const report = coachReportSchema.parse({
    id: newReportId(),
    kind: 'weekly',
    title: `Weekly report · ${input.dateKey}`,
    occurredAt: now.toISOString(),
    source: 'coach',
    sourceLabel: 'Weekly sync',
    rawText: input.rawText ?? '',
    summary: input.summary,
    wentWell: input.wentWell,
    notWell: input.notWell,
    recommendations: input.recommendations,
    actionItems: [],
    targetGrades: [],
    why: [
      'Built from your weekly sync answers and this week’s blocks, tasks and focus sessions.',
      'This analysis runs locally on your data.',
    ],
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });
  await store.coachReports.save(report);
  const notice = await createReportNotice(store, report, now);
  return { report, notice };
}

export interface SeasonReportInput {
  seasonName: string;
  summary: string;
  wentWell: string[];
  notWell: string[];
  recommendations: string[];
  now?: Date;
}

export async function createSeasonReport(store: LocalStore, input: SeasonReportInput): Promise<IngestReportResult> {
  const now = input.now ?? new Date();
  const report = coachReportSchema.parse({
    id: newReportId(),
    kind: 'season',
    title: `Season report · ${input.seasonName}`,
    occurredAt: now.toISOString(),
    source: 'coach',
    sourceLabel: 'Season wrap',
    rawText: '',
    summary: input.summary,
    wentWell: input.wentWell,
    notWell: input.notWell,
    recommendations: input.recommendations,
    actionItems: [],
    targetGrades: [],
    why: ['Built from the season recap and the goals, tasks and focus sessions in this season.'],
    createdAt: now.toISOString(),
    updatedAt: now.toISOString(),
  });
  await store.coachReports.save(report);
  const notice = await createReportNotice(store, report, now);
  return { report, notice };
}

export interface SeasonReportContent {
  seasonName: string;
  summary: string;
  wentWell: string[];
  notWell: string[];
  recommendations: string[];
}

export function buildSeasonReportContent(recap: SeasonRecap): SeasonReportContent {
  const { season } = recap;
  const trackedMinutes = recap.goals.reduce((sum, goal) => sum + goal.minutes, 0);
  const summaryParts = [
    `${season.name} ran ${recap.totalDays} ${recap.totalDays === 1 ? 'day' : 'days'} (${recap.weeks} ${recap.weeks === 1 ? 'week' : 'weeks'}).`,
    `You closed ${recap.tasksCompleted} of ${recap.tasksTotal} tasks, completed ${recap.blocksCompleted} blocks and logged ${trackedMinutes} minutes across ${recap.focusSessions} focus sessions.`,
  ];
  if (recap.topGoal) summaryParts.push(`Most of your time went to “${recap.topGoal.goal.name}”.`);

  const wentWell: string[] = [];
  if (recap.topGoal) {
    wentWell.push(
      `“${recap.topGoal.goal.name}” got ${recap.topGoal.minutes} focused minutes (${Math.round(recap.topGoal.share * 100)}% of your time).`,
    );
  }
  if (recap.bestDay) wentWell.push(`Your best day was ${recap.bestDay.dateKey} with ${recap.bestDay.minutes} focused minutes.`);
  if (recap.tasksCompleted > 0) {
    wentWell.push(`You closed ${recap.tasksCompleted} ${recap.tasksCompleted === 1 ? 'task' : 'tasks'} this season.`);
  }
  if (recap.manifesto) wentWell.push('You signed a manifesto for the season.');
  if (wentWell.length === 0) wentWell.push('You made it to the end of the season and wrapped it up.');

  const notWell: string[] = [];
  const openTasks = Math.max(0, recap.tasksTotal - recap.tasksCompleted);
  if (openTasks > 0) notWell.push(`${openTasks} ${openTasks === 1 ? 'task' : 'tasks'} stayed open at the end of the season.`);
  if (recap.focusSessions === 0) notWell.push('No focus sessions were recorded this season.');
  if (recap.goals.length === 0) notWell.push('No season goals were set.');
  if (notWell.length === 0) notWell.push('Nothing was flagged in this wrap.');

  const recommendations: string[] = [];
  if (recap.topGoal) recommendations.push(`Give “${recap.topGoal.goal.name}” a head start next season.`);
  else recommendations.push('Pick one goal for next season and block it first.');
  if (recap.timeOfDay) recommendations.push(`You focus best in the ${recap.timeOfDay} — protect that time next season.`);
  if (openTasks > 0) recommendations.push('Carry forward only the open tasks you still care about.');
  else recommendations.push('Close the season by archiving what no longer matters.');

  return {
    seasonName: season.name,
    summary: summaryParts.join(' '),
    wentWell: wentWell.slice(0, 4),
    notWell: notWell.slice(0, 4),
    recommendations: recommendations.slice(0, 4),
  };
}

export function createSeasonReportFromRecap(
  store: LocalStore,
  recap: SeasonRecap,
  now: Date = new Date(),
): Promise<IngestReportResult> {
  return createSeasonReport(store, { ...buildSeasonReportContent(recap), now });
}

export interface AddReportActionItemResult {
  task: Task;
  report: CoachReport;
}

export async function addReportActionItemAsTask(
  store: LocalStore,
  reportId: ReportId | string,
  actionItemId: string,
  now: Date = new Date(),
): Promise<AddReportActionItemResult> {
  const report = await store.coachReports.get(reportId as ReportId);
  if (!report) throw new Error('Report not found');
  const item = report.actionItems.find((entry) => entry.id === actionItemId);
  if (!item) throw new Error('Action item not found');
  if (item.taskId) {
    const existing = await store.tasks.get(item.taskId);
    if (existing) return { task: existing, report };
  }
  const goals = await store.goals.list();
  const inbox = goals.find((goal) => goal.kind === 'inbox' && !goal.archived) ?? null;
  const tasks = await store.tasks.list();
  const task = createTask({
    title: item.text,
    goalId: inbox?.id ?? null,
    order: nextOrder(tasks.filter((entry) => entry.goalId === (inbox?.id ?? null))),
    now,
  });
  await store.tasks.save(task);
  const updated = coachReportSchema.parse({
    ...report,
    actionItems: report.actionItems.map((entry) => (entry.id === actionItemId ? { ...entry, taskId: task.id } : entry)),
    updatedAt: now.toISOString(),
  });
  await store.coachReports.save(updated);
  return { task, report: updated };
}

export function reportKindLabel(kind: ReportKind): string {
  if (kind === 'meeting') return 'Meeting report';
  if (kind === 'writing') return 'Writing report';
  if (kind === 'weekly') return 'Weekly report';
  return 'Season report';
}

export function targetSourceLabel(source: CoachTargetSource, count = 1): string {
  if (source === 'meeting_report') return count === 1 ? 'meeting' : 'meetings';
  return count === 1 ? 'writing report' : 'writing reports';
}

export function coachingLoopSourceFor(kind: ReportKind): CoachTargetSource | null {
  if (kind === 'meeting') return 'meeting_report';
  if (kind === 'writing') return 'writing_report';
  return null;
}

export function targetSummary(target: CoachTarget): string {
  const average = targetAverage(target);
  if (average === null) return 'Not graded yet';
  return `${average.toFixed(1)} average over ${target.grades.length} ${targetSourceLabel(target.source, target.grades.length)}`;
}
