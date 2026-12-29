import { describe, expect, it } from 'vitest';
import { newNoticeId, newReportId } from './ids';
import {
  getMobileSettings,
  mobileReportNotifications,
  mobileReportUrl,
  resolveMobileIntent,
  saveMobileSettings,
} from './mobile';
import { noticeSchema } from './domain';
import { ingestReport } from './reports';
import { MemoryStorageAdapter } from './storage';
import { createLocalStore } from './store';

const NOW = new Date(2026, 11, 29, 14, 0, 0);

function notice(overrides: Partial<ReturnType<typeof noticeSchema.parse>> = {}) {
  return noticeSchema.parse({
    id: newNoticeId(),
    type: 'weekly_report',
    title: 'Weekly report ready',
    body: 'You finished 4 of 5 blocks this week.',
    route: '/coach?report=r1',
    reportId: newReportId(),
    createdAt: NOW.toISOString(),
    readAt: null,
    ...overrides,
  });
}

describe('mobile report deep links', () => {
  it('resolves report and coach report links to the coach tab', () => {
    expect(resolveMobileIntent({ url: 'superfocus://report/r1' })).toMatchObject({
      tab: 'coach',
      openReportId: 'r1',
    });
    expect(resolveMobileIntent({ url: 'superfocus://report/report%20one' })).toMatchObject({
      tab: 'coach',
      openReportId: 'report one',
    });
    expect(resolveMobileIntent({ url: 'superfocus://coach?report=r2&x=1' })).toMatchObject({
      tab: 'coach',
      openReportId: 'r2',
    });
    expect(resolveMobileIntent({ url: 'superfocus://coach' })).toMatchObject({ tab: 'coach', openReportId: null });
    expect(resolveMobileIntent({ url: 'superfocus://report' })).toMatchObject({ tab: null, openReportId: null });
    expect(resolveMobileIntent({ url: 'superfocus://tasks' })).toMatchObject({ tab: 'tasks', openReportId: null });
    expect(resolveMobileIntent(null)).toMatchObject({ openReportId: null });
  });

  it('builds encoded report URLs', () => {
    expect(mobileReportUrl('r1')).toBe('superfocus://report/r1');
    expect(mobileReportUrl('report one')).toBe('superfocus://report/report%20one');
    const resolved = resolveMobileIntent({ url: mobileReportUrl('report one') });
    expect(resolved.openReportId).toBe('report one');
  });
});

describe('mobile report notifications', () => {
  it('returns nothing unless report notifications are opted in', () => {
    const items = [notice()];
    expect(mobileReportNotifications(items, { reportNotifications: false, hideDetails: false })).toEqual([]);
  });

  it('includes only unread report notices and respects hide details', () => {
    const weekly = notice({ title: 'Weekly report ready', body: 'Strong week.' });
    const meeting = notice({ type: 'meeting_report', title: 'Meeting report ready', body: '2 action items.' });
    const read = notice({ readAt: NOW.toISOString() });
    const noReport = notice({ type: 'coach_reminder', reportId: null, route: null });
    const otherReport = notice({ type: 'writing_report', title: 'Writing report ready', body: 'Clear ask.' });
    const items = [weekly, meeting, read, noReport, otherReport];

    const detailed = mobileReportNotifications(items, { reportNotifications: true, hideDetails: false });
    expect(detailed).toEqual([
      {
        id: `${weekly.id}:detail`,
        reportId: weekly.reportId,
        title: 'Weekly report ready',
        body: 'Strong week.',
        url: mobileReportUrl(weekly.reportId ?? ''),
      },
      {
        id: `${meeting.id}:detail`,
        reportId: meeting.reportId,
        title: 'Meeting report ready',
        body: '2 action items.',
        url: mobileReportUrl(meeting.reportId ?? ''),
      },
      {
        id: `${otherReport.id}:detail`,
        reportId: otherReport.reportId,
        title: 'Writing report ready',
        body: 'Clear ask.',
        url: mobileReportUrl(otherReport.reportId ?? ''),
      },
    ]);

    const hidden = mobileReportNotifications(items, { reportNotifications: true, hideDetails: true });
    expect(hidden).toHaveLength(3);
    expect(hidden[0]).toMatchObject({ id: `${weekly.id}:hidden`, reportId: weekly.reportId, title: 'Superfocus', body: 'A new report is ready.' });
    expect(hidden.every((item) => item.title === 'Superfocus' && item.body === 'A new report is ready.')).toBe(true);
    expect(hidden.map((item) => item.id)).not.toEqual(detailed.map((item) => item.id));
  });

  it('maps an ingested report notice into a notification payload', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const { report } = await ingestReport(store, {
      kind: 'meeting',
      text: "Alice: We decided to ship Friday.\nBob: I'll draft the notes.",
      now: NOW,
    });
    const notices = await store.notices.list();
    const items = mobileReportNotifications(notices, { reportNotifications: true, hideDetails: false });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      reportId: report.id,
      title: 'Meeting report ready',
      body: report.summary,
      url: mobileReportUrl(report.id),
    });
  });

  it('persists the opt-in toggle without changing other notification settings', async () => {
    const store = createLocalStore(new MemoryStorageAdapter());
    const defaults = await getMobileSettings(store);
    expect(defaults.notifications.reportNotifications).toBe(false);
    await saveMobileSettings(store, { notifications: { leadSeconds: 300, hideDetails: false } });
    const enabled = await saveMobileSettings(store, { notifications: { reportNotifications: true } });
    expect(enabled.notifications).toEqual({
      enabled: true,
      leadSeconds: 300,
      quietHours: { enabled: false, startMinutes: 1320, endMinutes: 420 },
      hideDetails: false,
      reportNotifications: true,
    });
    const disabled = await saveMobileSettings(store, { notifications: { reportNotifications: false } });
    expect(disabled.notifications.reportNotifications).toBe(false);
    expect(disabled.notifications.leadSeconds).toBe(300);
    expect(disabled.notifications.hideDetails).toBe(false);
  });
});
