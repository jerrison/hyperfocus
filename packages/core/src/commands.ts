import type { DesktopCommand } from './desktop';
import type { ChimeStyle, FocusSession } from './domain';
import {
  addSubtaskInStore,
  deleteSubtaskInStore,
  dismissBlockEndInStore,
  dismissReminderInStore,
  dismissSessionSummaryInStore,
  finishFocusInStore,
  getFocusSettings,
  getReminderSettings,
  markNoticeReadInStore,
  pauseFocusInStore,
  reorderSubtasksInStore,
  resumeFocusInStore,
  setAutoShowWidgetInStore,
  setBlockRemindersEnabledInStore,
  setChimeStyleInStore,
  setFocusPomodoroInStore,
  setMusicStationInStore,
  setMusicTrackInStore,
  setMusicVolumeInStore,
  setReminderLeadInStore,
  setTaskFinishedInStore,
  setUpdateBlockTimesInStore,
  setWidgetMiniInStore,
  startFocusInStore,
  submitSessionAssessmentInStore,
  submitSessionReflectionInStore,
  toggleMusicInStore,
  toggleSubtaskInStore,
  updateSessionNotesInStore,
  updateSubtaskTitleInStore,
} from './focusStore';
import type { FocusSessionId, NoticeId } from './ids';
import type { LocalStore } from './store';

export type FocusEvent =
  | { type: 'session-started'; sessionId: FocusSessionId }
  | { type: 'session-ended'; sessionId: FocusSessionId }
  | { type: 'summary-dismissed'; sessionId: FocusSessionId }
  | { type: 'chime'; style: ChimeStyle; phase: 'focus-end' | 'break-end' };

export interface FocusCommandResult {
  changed: boolean;
  events: FocusEvent[];
  session?: FocusSession | null;
  summarySessionId?: FocusSessionId | null;
}

export async function executeFocusCommand(
  store: LocalStore,
  command: DesktopCommand,
  options: { now?: Date } = {},
): Promise<FocusCommandResult> {
  const now = options.now ?? new Date();
  switch (command.type) {
    case 'startBlock': {
      try {
        const session = await startFocusInStore(store, {
          blockId: command.blockId,
          occurrenceDate: command.occurrenceDate ?? null,
          now,
        });
        return { changed: true, events: [{ type: 'session-started', sessionId: session.id }], session };
      } catch {
        return { changed: false, events: [] };
      }
    }
    case 'startTask': {
      try {
        const session = await startFocusInStore(store, { taskId: command.taskId, now });
        return { changed: true, events: [{ type: 'session-started', sessionId: session.id }], session };
      } catch {
        return { changed: false, events: [] };
      }
    }
    case 'pause': {
      const session = await pauseFocusInStore(store, now);
      return { changed: session !== null, events: [], session };
    }
    case 'resume': {
      const session = await resumeFocusInStore(store, now);
      return { changed: session !== null, events: [], session };
    }
    case 'finish': {
      const result = await finishFocusInStore(store, { now });
      if (!result) return { changed: false, events: [] };
      return {
        changed: true,
        events: [{ type: 'session-ended', sessionId: result.session.id }],
        session: result.session,
        summarySessionId: result.session.id,
      };
    }
    case 'setPomodoro': {
      await setFocusPomodoroInStore(store, command.pref);
      return { changed: true, events: [] };
    }
    case 'toggleBlockReminders': {
      const settings = await getReminderSettings(store);
      await setBlockRemindersEnabledInStore(store, !settings.enabled);
      return { changed: true, events: [] };
    }
    case 'toggleAutoShow': {
      const settings = await getFocusSettings(store);
      await setAutoShowWidgetInStore(store, !settings.autoShowWidget);
      return { changed: true, events: [] };
    }
    case 'toggleWidgetMini': {
      const settings = await getFocusSettings(store);
      await setWidgetMiniInStore(store, !settings.widgetMini);
      return { changed: true, events: [] };
    }
    case 'setUpdateBlockTimes': {
      await setUpdateBlockTimesInStore(store, command.value);
      return { changed: true, events: [] };
    }
    case 'setChimeStyle': {
      await setChimeStyleInStore(store, command.style);
      return { changed: true, events: [] };
    }
    case 'setTaskFinished': {
      await setTaskFinishedInStore(store, command.sessionId, command.finished, now);
      return { changed: true, events: [] };
    }
    case 'submitAssessment': {
      await submitSessionAssessmentInStore(store, command.sessionId, {
        rating: command.rating,
        feedback: command.feedback ?? null,
      });
      return { changed: true, events: [] };
    }
    case 'submitReflection': {
      await submitSessionReflectionInStore(store, command.sessionId, {
        energyRating: command.energyRating,
        reflection: command.reflection ?? null,
      });
      return { changed: true, events: [] };
    }
    case 'updateNotes': {
      await updateSessionNotesInStore(store, command.sessionId, command.text);
      return { changed: true, events: [] };
    }
    case 'toggleSubtask': {
      await toggleSubtaskInStore(store, command.subtaskId, now);
      return { changed: true, events: [] };
    }
    case 'addSubtask': {
      await addSubtaskInStore(store, command.taskId, command.title);
      return { changed: true, events: [] };
    }
    case 'updateSubtask': {
      await updateSubtaskTitleInStore(store, command.subtaskId, command.title);
      return { changed: true, events: [] };
    }
    case 'deleteSubtask': {
      await deleteSubtaskInStore(store, command.subtaskId);
      return { changed: true, events: [] };
    }
    case 'reorderSubtasks': {
      await reorderSubtasksInStore(store, command.taskId, command.ids);
      return { changed: true, events: [] };
    }
    case 'selectStation': {
      await setMusicStationInStore(store, command.station, command.track);
      return { changed: true, events: [] };
    }
    case 'selectTrack': {
      await setMusicTrackInStore(store, command.track);
      return { changed: true, events: [] };
    }
    case 'toggleMusic': {
      await toggleMusicInStore(store);
      return { changed: true, events: [] };
    }
    case 'setMusicVolume': {
      await setMusicVolumeInStore(store, command.volume);
      return { changed: true, events: [] };
    }
    case 'dismissBlockEnd': {
      await dismissBlockEndInStore(store, command.sessionId);
      return { changed: true, events: [] };
    }
    case 'dismissSummary': {
      await dismissSessionSummaryInStore(store, command.sessionId, now);
      return { changed: true, events: [{ type: 'summary-dismissed', sessionId: command.sessionId }] };
    }
    case 'dismissReminder': {
      await dismissReminderInStore(store, command.key, now);
      return { changed: true, events: [] };
    }
    case 'markNoticeRead': {
      await markNoticeReadInStore(store, command.noticeId as NoticeId, now);
      return { changed: true, events: [] };
    }
    case 'setReminderLead': {
      await setReminderLeadInStore(store, command.leadSeconds);
      return { changed: true, events: [] };
    }
    default:
      return { changed: false, events: [] };
  }
}
