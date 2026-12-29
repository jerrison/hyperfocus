# Mechanics verification (GTD-279)

Every row of `MECHANICS.md` (the original app's rules and numbers) and every correction in HYPE-2 §7.2, checked against the clone. Status values:

- **Match** — the clone implements the value and an automated test asserts it.
- **Fixed in this PR** — the clone disagreed with `MECHANICS.md`; the defect was fixed test-first in the GTD-279 PR.
- **Accepted difference** — intentionally different, documented below.
- **Not built** — the feature does not exist in the clone yet (gap; see `matrix.md`).

Run the checks with `pnpm test` (unit/component, includes `packages/core/src/mechanics.test.ts`, `packages/ui/src/mechanics.test.tsx`, `apps/desktop/src/main/mechanics.test.ts`) and `pnpm test:e2e` (includes `apps/desktop/e2e/mechanics.spec.ts`). `MECHANICS.md` lives in the Craft Anything project (`/Users/jerrison/Documents/Craft Anything/superfocus/app/MECHANICS.md`), not in this repo.

## Calendar

| MECHANICS.md row | Value | Status | Evidence |
| --- | --- | --- | --- |
| hour height | 72 px | Match | `core/mechanics.test.ts` calendar; `ui/mechanics.test.tsx` layout constants; `e2e/mechanics.spec.ts` grid geometry |
| first hour shown | 0 h | Match | `ui/mechanics.test.tsx`; `e2e/mechanics.spec.ts` grid height 24 × 72 |
| last hour shown | 24 h | Match | same |
| shortest block | 0.25 h | Match | `core/calendar.test.ts`; `e2e/calendar.spec.ts` 15-minute minimum |
| time column width | 64 px | Match | `ui/mechanics.test.tsx`; `e2e/mechanics.spec.ts` |
| all-day row height | 28 px | Match | `ui/mechanics.test.tsx`; `e2e/mechanics.spec.ts` Week view all-day row |
| snap step | 0.25 h | Match | `ui/mechanics.test.tsx`; `e2e/mechanics.spec.ts` 20 px drag → 16:15; `e2e/calendar.spec.ts` |
| overlap indent per block | 25 % | Match | `ui/mechanics.test.tsx` overlap layout; `e2e/calendar.spec.ts` overlap lanes |
| most overlapping steps | 6 | Match | `ui/mechanics.test.tsx` |
| narrowest overlapping block | 20 % | Match | `ui/mechanics.test.tsx` |
| overlap order | start time, then longest first | Match | `ui/mechanics.test.tsx` |
| protected time layout | full width, behind other blocks | Match | `ui/mechanics.test.tsx`; `e2e/calendar.spec.ts` protected-time drag |
| move and resize | snap on drag, shown live, saved on release | Match | `e2e/calendar.spec.ts` move/resize; `e2e/mechanics.spec.ts` drag snap |
| drag starts after | 5 px | Match | `ui/lib/calendar.ts` `DRAG_THRESHOLD_PX = 5`; `e2e/mechanics.spec.ts` 4 px does not move, 20 px moves |
| title gets two lines from | 72 px | Match | `ui/mechanics.test.tsx` block card thresholds |
| time shown from block height | 55 px | Match | `ui/mechanics.test.tsx` |
| compact block below | 28 px | Match | `ui/mechanics.test.tsx` |
| unfinished deadlines and milestones shown all-day | yes | Match | `e2e/calendar.spec.ts` all-day row (deadline + all-day block); `e2e/tasks.spec.ts` milestones; `core/calendar.test.ts` calendar data |
| finished deadlines shown all-day | no | Match | `e2e/calendar.spec.ts` all-day row (clicking the deadline removes it) |
| double-click makes a block of | 1 h | Match | `e2e/calendar.spec.ts` 16:00–17:00; `e2e/mechanics.spec.ts` |
| sleep shading strength | 25 % | Match (corrected: light 3 %, dark 25 %) | `ui/mechanics.test.tsx` sleep overlay tokens; `e2e/mechanics.spec.ts` computed `--calendar-sleep-overlay` in both themes |
| coloured hatching on protected time | yes | Match (exact CSS) | `ui/mechanics.test.tsx`; `e2e/mechanics.spec.ts` `repeating-linear-gradient(135deg … 22%)` |

## Defaults

| MECHANICS.md row | Value | Status | Evidence |
| --- | --- | --- | --- |
| view | week | Match | `core/mechanics.test.ts` defaults; `ui/mechanics.test.tsx` starts on week |
| clock | 24-hour | Match | `core/mechanics.test.ts` |
| week starts | Monday | Match | `core/mechanics.test.ts` |
| show scheduled tasks | yes | Match | `core/blockEditing.test.ts`; `ui/CalendarEditing.test.tsx`; `e2e/calendar-editing.spec.ts` display toggles |
| show tasks finished today | yes | Match | `core/blockEditing.test.ts`; `ui/CalendarEditing.test.tsx`; `e2e/calendar-editing.spec.ts` display toggles |
| show all finished tasks | no | Match | `core/blockEditing.test.ts`; `ui/CalendarEditing.test.tsx`; `e2e/calendar-editing.spec.ts` display toggles |
| show archived goals | no | Match | `ui/mechanics.test.tsx` archived goals hidden; `e2e/tasks.spec.ts` archive |
| protected time visible | yes | Match | `core/mechanics.test.ts`; `e2e/calendar.spec.ts` popover toggle |
| protected time moves its blocks | yes | Match | `core/mechanics.test.ts`; `e2e/calendar.spec.ts` protected-time drag |
| protected time scope | full week | Match | Scope selector (Full week / Remaining week / Today) in the Protected time popover; `core/blockEditing.test.ts`; `ui/CalendarEditing.test.tsx`; `e2e/calendar-editing.spec.ts` |
| sleep | 23:00 to 07:00 | Match | `core/mechanics.test.ts` sleep defaults; `e2e/mechanics.spec.ts` sleep overlay |

## Focus score

| MECHANICS.md row | Value | Status | Evidence |
| --- | --- | --- | --- |
| score | finished minutes / planned minutes × 100, limited to 0–100 | Match | `core/mechanics.test.ts` focus score; `e2e/calendar.spec.ts` focus score updates |
| left out | protected, all-day and excluded blocks | Match | `core/mechanics.test.ts` |
| unscheduled tasks count when | planned for the day, with an estimate, not a habit | Match | `core/mechanics.test.ts` |
| gauge line width | 4 px | Match | `ui/mechanics.test.tsx`; `e2e/mechanics.spec.ts` ring `stroke-width="4"` |

## Focus timer

| MECHANICS.md row | Value | Status | Evidence |
| --- | --- | --- | --- |
| bar height | 44 px | Match | `e2e/mechanics.spec.ts` focus bar height |
| elapsed time | now − start − all pauses | Match | `core/mechanics.test.ts`; `core/focus.test.ts` |
| clock format | mm:ss, h:mm:ss from one hour | Match | `core/mechanics.test.ts` |
| break rhythm 1 | 25 / 5 min | Match | `core/mechanics.test.ts`; `e2e/focus.spec.ts` pomodoro |
| break rhythm 2 | 50 / 10 min | Match | `core/mechanics.test.ts`; `e2e/focus.spec.ts` |
| break rhythm 3 | 90 / 15 min | Match | `core/mechanics.test.ts` |
| after a work stretch | break starts by itself; when it ends, overtime counts up until you resume | Match | `core/mechanics.test.ts`; `e2e/focus.spec.ts` pomodoro auto-break/overtime |
| finished block takes the real focus time | yes | Match | `core/mechanics.test.ts`; `e2e/focus.spec.ts` |
| floating timer narrowest | 320 px | Match | `core/mechanics.test.ts`; `e2e/mechanics.spec.ts` `setWidth(100)` → 320 |
| floating timer widest | 600 px | Match | `core/mechanics.test.ts`; `e2e/mechanics.spec.ts` `setWidth(900)` → 600 |

## Reminders

| MECHANICS.md row | Value | Status | Evidence |
| --- | --- | --- | --- |
| on by default | yes | Match | `core/mechanics.test.ts` defaults; `e2e/focus.spec.ts` priming notice |
| lead time | 120 s | Match | `core/mechanics.test.ts`; `e2e/settings.spec.ts` "2 min before"; `e2e/focus.spec.ts` reminders |

## Distractions

| MECHANICS.md row | Value | Status | Evidence |
| --- | --- | --- | --- |
| apps that are never closed | itself, Finder, System Settings, Screenshot, VoiceOver Utility | Match | `core/mechanics.test.ts` exempt ids; `apps/desktop/src/main/mechanics.test.ts` Swift source; `e2e/mechanics.spec.ts` helper dry-run |
| what is closed | apps on the list, matched by bundle id, upper or lower case | Match | `core/mechanics.test.ts`; `apps/desktop/native/sffocuswatch.swift`; `e2e/mechanics.spec.ts` |
| allow only these apps | closes every other normal app in the app folders; an empty list closes nothing | **Fixed in this PR** | `sffocuswatch.swift` returns `!allow.isEmpty && !allow.contains(id)` when `--allow` is specified, so `--allow ""` closes nothing (`e2e/mechanics.spec.ts` dry-run targets `[]`); when active allowlists do not overlap the controller passes `--block-all` so every non-exempt app is blocked (`blockingController.test.ts` "blocks every app when allowlists do not overlap"; `e2e/mechanics.spec.ts` `--block-all` dry-run targets every non-exempt running app); `apps/desktop/src/main/mechanics.test.ts` Swift source; `core/mechanics.test.ts` allow-only |
| app folders | /Applications, /System/Applications, ~/Applications | Match | `apps/desktop/src/main/mechanics.test.ts` Swift source |
| app list depth | the folder and one folder down | Match | `apps/desktop/src/main/mechanics.test.ts` Swift source |
| an app that was already open | hidden, never quit; the lock window shows only if it was in front | Match (source + dry-run only) | `apps/desktop/src/main/mechanics.test.ts` Swift source; real OS hiding is not exercised (gap) |
| an app that is just being opened | asked to quit, forced if it refuses; the lock window shows | **Fixed in this PR** | `sffocuswatch.swift` now calls `terminate()` then `forceTerminate()` after 1 s if still running; `apps/desktop/src/main/mechanics.test.ts` Swift source; real OS quit is not exercised (gap) |
| look again after | 0.3 s | Match | `apps/desktop/src/main/mechanics.test.ts` Swift source |
| away, app time not recorded, from | 180 s | Match | `sffocuswatch.swift` `trackingAfkThresholdSec = 180`; `core/mechanics.test.ts`; `apps/desktop/src/main/mechanics.test.ts`; `trackingCapture.test.ts` records all-AFK chunks as idle spans; `e2e/reality-tracking.spec.ts` (fast all-AFK helper writes idle spans and fills idle time) |
| away, budget not counted, from | 300 s | Match | `apps/desktop/src/main/mechanics.test.ts` budget tracker constants; `budgetTracker.test.ts` idle threshold |
| longest gap counted at once | 60 s | Match | `apps/desktop/src/main/mechanics.test.ts`; `budgetTracker.test.ts` gap cap |
| daily budget at start | 30 min | Match | `core/mechanics.test.ts`; `ui/BlockingSettings.test.tsx` 30-minute default |
| budget heads-up, once a day, with | 5 min left | Match | `core/mechanics.test.ts`; `budgetTracker.test.ts`; `e2e/focus.spec.ts` budget heads-up notice |
| budget used up | closed when used time reaches the limit; starts over each day | Match | `core/mechanics.test.ts`; `e2e/blocking.spec.ts` budget close/extend/unlock |
| more time on the budget | 5 min | Match | `core/mechanics.test.ts`; `e2e/blocking.spec.ts` 300 s extension |
| short unlock | 5 min, never past the end of the protected time | **Fixed in this PR** | `blockingController.ts` clamps the timed unlock `until` to `window.endMs`; `blockingController.test.ts` timed-clamp test; `core/mechanics.test.ts`; `e2e/blocking.spec.ts` covers the 5-minute timed unlock flow (its 30-minute block is not clamped) |
| long unlock | until the protected time ends or the day is over; needs a reason | Match | `core/mechanics.test.ts`; `e2e/blocking.spec.ts` reason unlock; `ui/ShieldWindow.test.tsx` |
| longest reason | 500 characters | Match | `core/mechanics.test.ts`; `blockingController.test.ts` reason cap |
| focus session | can't be unlocked, only paused or finished | Match | `core/mechanics.test.ts`; `e2e/blocking.spec.ts` focus lock pause |
| which lock is shown first | the one that started first; the budget last | Match | `core/mechanics.test.ts` earliest-started ordering; `blockingController.test.ts` shows an active lock before a reached budget for the same app |
| closing apps during sleep hours at start | no | Match | `core/mechanics.test.ts` sleep locks off by default |
| hold to unlock at start | no | **Fixed in this PR** | `holdSeconds` is nullable and defaults to `null`; Settings → Distraction Blocking → Unlocking has an off-by-default "Hold to unlock" switch; the shield shows the reason form directly when off; `core/mechanics.test.ts`; `ui/BlockingSettings.test.tsx`; `ui/ShieldWindow.test.tsx`; `e2e/blocking.spec.ts` hold-off default and hold-on test |
| hold to unlock choices | 10 (first), 20, 30, 60 s | Match | `core/mechanics.test.ts`; `ui/BlockingSettings.test.tsx`; `e2e/blocking.spec.ts` hold test |
| lock window width | 420 px | Match | `core/mechanics.test.ts`; `e2e/mechanics.spec.ts` shield width 420 |
| lock window place | centred, one third of the way down | **Fixed in this PR** | `shieldPosition` y = `workArea.y + (workArea.height − size.height) / 3`; `core/mechanics.test.ts`; `shieldWindow.test.ts` initial and resized positions (a visible shield repositions when its height changes); `e2e/mechanics.spec.ts` shield bounds |

## Sound

| MECHANICS.md row | Value | Status | Evidence |
| --- | --- | --- | --- |
| volume at start | 30 % | Match | `core/mechanics.test.ts`; `ui/Focus.test.tsx` default music settings volume 30 |
| brown noise leak | 30 Hz | Match | `ui/mechanics.test.tsx` worklet parameters; `ui/audio/musicEngine.test.ts` |
| brown noise drive | 0.023 | Match | same |
| brown noise knee | 0.7 | Match | same |
| brown noise stereo width | 0.7 | Match | same |
| brown noise low-pass | 1000 Hz | Match | same |
| brown noise high-pass | 20 Hz | Match | same |
| music stations | generated chords, not the original recordings | Accepted difference | Clone has 7 generative WebAudio stations; the original's `office` mp3 loop and mp3 drum samples are not copied (HYPE-2 §7.2 correction) |

## Window

| MECHANICS.md row | Value | Status | Evidence |
| --- | --- | --- | --- |
| narrowest | 800 px | Match | `apps/desktop/src/main/mechanics.test.ts` `windows.ts`; `e2e/mechanics.spec.ts` main min size |
| shortest | 600 px | Match | same |
| window buttons at | 19, 15 px | Match | `apps/desktop/src/main/mechanics.test.ts` `windows.ts` `trafficLightPosition` |

## Controls

| MECHANICS.md row | Value | Status | Evidence |
| --- | --- | --- | --- |
| add a task | Cmd+Shift+A | Match | `core/mechanics.test.ts` default shortcuts; `e2e/shortcuts.spec.ts` Meta+Shift+A opens task spotlight |
| add a journal note | Cmd+Shift+J | Match | `core/mechanics.test.ts`; `e2e/shortcuts.spec.ts` Meta+Shift+J journal spotlight |
| floating timer | Cmd+Shift+F | Match | `core/mechanics.test.ts`; `e2e/shortcuts.spec.ts` toggles Focus Timer |
| day, week, month | D, W, M | Match | `e2e/shortcuts.spec.ts`; `e2e/shell.spec.ts` keyboard shortcuts |
| today | T | Match | `e2e/shortcuts.spec.ts` navigates to Calendar from Journal; `e2e/shell.spec.ts` resets the date to today |
| chat | / | Match | `e2e/shortcuts.spec.ts` opens Coach and focuses the input |
| side panel | Cmd+B | Match | `e2e/shell.spec.ts` keyboard shortcuts |
| shortcuts work while another app is in front | no | Match (corrected: yes for the 5 global shortcuts) | `core/mechanics.test.ts` registers all five; `e2e/shortcuts.spec.ts` `getAppInfo().shortcutsRegistered`; packaged app reports all five registered. Registration is best-effort if another app owns the chord |

## Coach

| MECHANICS.md row | Value | Status | Evidence |
| --- | --- | --- | --- |
| on track from | 70 % of planned minutes done in 7 days | Accepted difference | Clone uses local rules with the same 70 % / 40 % thresholds; the original computes this server-side (HYPE-2 §7.2). `core/mechanics.test.ts` |
| adjust from | 40 % of planned minutes done in 7 days | Accepted difference | same |
| plan my day fits at most | 6 tasks | Match | `core/mechanics.test.ts`; `core/blockEditing.test.ts` plan-my-day cap; daily sync summary names the capped plan and omitted count |
| length of a task without an estimate | 60 min | Match | `core/mechanics.test.ts` |

## Coach depth (GTD-334)

| Rule | Status | Evidence |
| --- | --- | --- |
| Live LLM provider is opt-in and calls only the configured OpenAI-compatible endpoint; photos are sent as image parts; unreachable providers fall back to local rules with a visible note | Accepted difference (local-first, ADR-0006) | `core/coachDepth.test.ts`; `ui/CoachDepth.test.tsx`; `e2e/coach-depth.spec.ts` (local fake HTTP endpoint and routed HTTPS endpoint); renderer CSP allows `https:` connections and `data:` audio; the mobile companion answers locally and does not call the provider |
| Meeting and writing reports work from pasted transcripts/documents with local analysis, action items → tasks and coaching-loop grades; Fathom/Grain/Granola/Zoom/Gmail/Slack show an unavailable message pointing to Integrations | Accepted difference | `core/reports.test.ts`; `ui/CoachDepth.test.tsx`; `e2e/coach-depth.spec.ts` |
| Weekly reports are created locally when a weekly sync completes; season reports are created locally on wrap and restart with a notice | Accepted difference | `core/reports.test.ts`; `ui/CoachDepth.test.tsx`; `ui/SeasonPage.test.tsx`; `e2e/coach-depth.spec.ts`; `e2e/season.spec.ts` |
| Compass energy insights, assessments and recommendations use local rules (30-day ratings, patterns, goal time distribution excluding ritual blocks, occurrence-level coverage) | Accepted difference | `core/compass.test.ts`; `ui/CoachDepth.test.tsx`; `e2e/coach-depth.spec.ts` |
| Coaching kickoff is a local conversation that schedules Coach syncs, saves memory and runs a first Compass assessment; Finish later resumes | Accepted difference | `core/kickoff.test.ts`; `ui/CoachDepth.test.tsx`; `e2e/coach-depth.spec.ts` |
| Mobile report notifications are opt-in (off by default), respect hide-details generic copy, use content-mode ids and open `superfocus://report/<id>` | Accepted difference | `core/mobileReports.test.ts`; `ui/MobileApp.test.tsx`; `e2e/mobile.spec.ts`; `ReportNotificationPlannerTest`; `SuperfocusKitChecks` |

## Rules in words

| Rule | Status | Evidence |
| --- | --- | --- |
| Overlaps: sort by start then longest first, 25 % lanes, max 6, min 20 % | Match | `ui/mechanics.test.tsx`; `e2e/calendar.spec.ts` overlap lanes |
| Dragging: pointer keeps its place, quarter-hour snaps, moving one day of a repeat changes only that day | Match | `e2e/calendar.spec.ts` move/resize and recurring occurrence tests; `e2e/mechanics.spec.ts` |
| Focus score: finished / planned minutes for the day; planned tasks count with their estimate | Match | `core/mechanics.test.ts`; `e2e/calendar.spec.ts` |
| Breaks: work stretch pauses the timer; after the break the bar counts overtime until resume | Match | `core/mechanics.test.ts`; `e2e/focus.spec.ts` pomodoro |
| Finishing: marks the block done and, when the setting is on, moves it to the real focus time | Match | `core/mechanics.test.ts`; `e2e/focus.spec.ts` |

## Calendar editing (GTD-335)

| Rule | Status | Evidence |
| --- | --- | --- |
| Copy/paste block (`mod+c`/`mod+v`), duplicate to next day (`mod+d`), undo/redo (`mod+z`/`mod+shift+z`) | Match | `core/blockEditing.test.ts`; `core/undo.test.ts`; `ui/CalendarEditing.test.tsx`; `e2e/calendar-editing.spec.ts` |
| Recurrence edit scopes: this occurrence, this & following, all instances (edit, move, delete, all-day) | Match | `core/blockEditing.test.ts`; `ui/CalendarEditing.test.tsx`; `e2e/calendar-editing.spec.ts` |
| Drag modifiers: ⌥ duplicates, ⌘ adds as subtask; drag timed ↔ all-day | Match | `core/blockEditing.test.ts`; `e2e/calendar-editing.spec.ts` |
| Protected time moves contained blocks for the chosen scope; recurring contained blocks shift without duplicating, and resizing does not move them | Match | `core/blockEditing.test.ts`; `e2e/calendar-editing.spec.ts` |
| Stack row shortcuts: p pin, f focus, Enter done, Backspace/Delete remove; u unpins the hovered or selected block | Match | `ui/CalendarEditing.test.tsx`; `e2e/calendar-editing.spec.ts` |
| Right-click context menu: new block, new task with deadline, new daily/weekly sync, copy/duplicate/delete, pin/start/complete/remove | Match | `ui/CalendarEditing.test.tsx`; `e2e/calendar-editing.spec.ts` |
| Ritual calendar blocks (`dailySync` weekdays, `weeklySync` weekly, 30 min, excluded from focus score) | Match | `core/blockEditing.test.ts`; `ui/CalendarEditing.test.tsx`; `e2e/calendar-editing.spec.ts` |
| Block detail Start/End edits keep the new start when End changes before the first save resolves | Match (race fixed) | `ui/CalendarEditing.test.tsx`; `e2e/calendar-editing.spec.ts` |

## Reality Tracking (GTD-328)

| Rule | Status | Evidence |
| --- | --- | --- |
| A frame every 10 s; a heartbeat every 5 s; away after 180 s | Match | `sffocuswatch.swift` `trackingScreenshotIntervalSec = 10`, `trackingHeartbeatIntervalSec = 5`, `trackingAfkThresholdSec = 180`; `core/tracking.ts` constants; `apps/desktop/src/main/mechanics.test.ts`; `e2e/mechanics.spec.ts` dry-run reports 10 / 5 / 180 |
| Chunks are 15 min; chunks with fewer than 6 frames are discarded unless flushed | Match | `TRACKING_CHUNK_MS = 15 min`, `TRACKING_MIN_CHUNK_FRAMES = 6`, `shouldKeepChunk`; `core/tracking.test.ts`; `trackingCapture.test.ts`; `apps/desktop/src/main/mechanics.test.ts` |
| Heartbeat stream kept for 24 h; spool capped at 5 GB (pending chunks older than 24 h purged before compositing; oldest pending/archived chunks removed over the cap; maintenance runs at startup and on the tick while capture is off) | Match | `TRACKING_STREAM_RETENTION_MS = 24 h`, `TRACKING_SPOOL_CAP_BYTES = 5 GB`, `trimHeartbeatStream`, `spoolPurgePlan`; `core/tracking.test.ts`; `trackingCapture.test.ts` (heartbeat stream file, expired pending discarded before composite, pending age purge, archived video/chunk cap, maintenance while tracking is off); `apps/desktop/src/main/mechanics.test.ts` |
| Capture watchdog: stalled after 3 min without frames, respawn after 5 s; tick every 60 s; idle spans at least 60 s; lock/suspend stops the helper and resumes on unlock | Match | `TRACKING_CAPTURE_STALL_MS = 3 min`, `TRACKING_RESPAWN_DELAY_MS = 5 s`, `TRACKING_TICK_MS = 60 s`, `TRACKING_MIN_IDLE_SPAN_MS = 60 s`; `core/tracking.test.ts` (`isCaptureStalled`, `isIdleSpan`); `trackingCapture.test.ts` stall/respawn delay, lock stops capture, unlock resumes, pause reset; `sffocuswatch.swift` checks lock state at startup and before writing a frame; `apps/desktop/src/main/mechanics.test.ts`; `e2e/reality-tracking.spec.ts` uses fast overrides |
| Helper modes: `--screenshots <dir> --privacy-rules <file>`, `composite --dir <dir> --out <mp4>`, `request-screen`; all have `--dry-run` except real capture; composite counts readable/written frames and fails if none | Match | `sffocuswatch.swift` ScreenCaptureKit capture, `AVAssetWriter` MP4 composite, `CGRequestScreenCaptureAccess`; `apps/desktop/src/main/mechanics.test.ts` Swift source; `e2e/mechanics.spec.ts` dry-runs and a real composite over synthetic JPEG frames (no real screen capture in tests); `trackingCapture.test.ts` composite retry |
| Privacy blocklist: 16 default password/wallet hints, custom apps, URL patterns, blocked titles stored as `hidden by your privacy settings` | Match | `TRACKING_DEFAULT_HINTS` (16), `isBlockedIdentifier`, `isBlockedWindow`, `redactBlockedHeartbeat`, `seedPrivacyBlocklist`; helper `PrivacyRules.blocksTitle`; main enforces the blocklist and URL patterns on raw heartbeats and scrubs stored chunks/stream on blocklist change or import; `core/tracking.test.ts`; `trackingCapture.test.ts`; `ui/RealityTracking.test.tsx` settings blocklist (apps + default list; default-covered apps are non-removable while the default list is on; URL patterns live in the blocklist data/import); `e2e/reality-tracking.spec.ts` adds/removes an app, persists across restart and checks the blocked title never reaches the store or UI |
| Prefs IPC: `desktop:get-tracking-prefs`, `desktop:toggle-auto-tracking`, `desktop:set-privacy-blocklist`, `desktop:list-apps`, `desktop:request-screen-recording`, `desktop:request-accessibility`, `desktop:delete-tracking-data` | Match | `apps/desktop/src/shared/ipc.ts`; `main/index.ts` handlers with `assertPrivacyBlocklist`; `preload/index.ts` + `shared/bridge.ts`; `e2e/reality-tracking.spec.ts` drives prefs/toggle/request-screen/delete through the real app |
| Reality lane segments, tracking since marker, idle fill card, focus quality breakdown, session breakdown (session pauses excluded; fill cards never overwrite tracked work), delete stored data | Match | `core/tracking.ts` (`buildRealityLane`, `classifyBeat`, `excludeSpans`, Unicode title tokens); `core/tracking.test.ts`; `ui/RealityTracking.test.tsx`; `e2e/reality-tracking.spec.ts` (finish flushes a short chunk, pause/URL rules covered in unit tests); `e2e/calendar.spec.ts` lane placeholder/toggle |
| Where tracking video goes | Accepted difference (local-first) | The original uploads chunks to its server for Focus Quality scoring; the clone composites MP4 chunks locally in `userData/tracking/videos/<start>.mp4`, stores chunk records/heartbeats/idle spans/fill cards in the local store, and computes the breakdown locally (`trackingCapture.ts`; `trackingCapture.test.ts`; `e2e/reality-tracking.spec.ts`). Nothing is uploaded. |

## MECHANICS.md "Left out or different on purpose" notes

| Note | Clone status |
| --- | --- |
| Accounts, syncing and links to other services need the original's servers | Not built — local-first (ADR-0001, ADR-0007); gap |
| Coach is a small set of rules on this computer, not an AI model | Match — local coach by default; optional OpenAI-compatible provider is called only when configured, with a visible local fallback; E2E uses local fake endpoints |
| Websites are not closed, only apps | Clone blocks websites best-effort via the managed hosts block and a generated MV3 extension (the original also ships a Chrome extension per HYPE-2); gap: real `/etc/hosts` admin prompt and loading the extension in a real browser are not exercised |
| Helper looks every 0.3 s, so a closed app can flash up briefly | Match — `sffocuswatch.swift` polls every 0.3 s |
| Original can have several named budgets; here one budget covers the whole list | Clone supports multiple named limits (better than the note); `core/budget.test.ts`; `ui/BlockingSettings.test.tsx`; `e2e/blocking.spec.ts` |
| Five-minute heads-up is a sound and an in-app message, not a system notification | Accepted difference — clone shows an in-app reminder-window notice; `e2e/focus.spec.ts` budget heads-up |
| Helper records window titles and hides 16 password/wallet apps; this app never records titles | Match — `sffocuswatch --screenshots --privacy-rules` records heartbeats and replaces titles of blocked apps with `hidden by your privacy settings` (16 default hints plus the custom blocklist); `apps/desktop/src/main/mechanics.test.ts` Swift source; `e2e/mechanics.spec.ts` dry-run; `e2e/reality-tracking.spec.ts` hides a blocked title in captured chunks and on the lane; the original uploads tracking video to its service, the clone keeps it local (accepted difference) |
| The look of a running session was read from code, not seen running | Verified — `e2e/focus.spec.ts`, `e2e/blocking.spec.ts`, `e2e/mechanics.spec.ts` and the GTD-279 renders cover the running focus bar, floating timer, summary, spotlight, reminder and shield windows |

## HYPE-2 §7.2 corrections to MECHANICS.md

| Correction | Clone status | Evidence |
| --- | --- | --- |
| Shortcuts work while another app is in front: yes for the 5 global shortcuts; in-app shortcuts only when focused | Match | `core/mechanics.test.ts`; `e2e/shortcuts.spec.ts`; packaged app `shortcutsRegistered` all true |
| Sleep shading: light 3 % (`oklch(20.5% .015 260/.03)`), dark 25 % (`oklch(0% 0 0/.25)`) | Match | `ui/mechanics.test.tsx`; `e2e/mechanics.spec.ts` computed style |
| Protected-time hatching: `repeating-linear-gradient(135deg, transparent 0 5px, color-mix(in oklch, currentColor 22%, transparent) 5px 6px)` | Match | `ui/mechanics.test.tsx`; `e2e/mechanics.spec.ts` |
| Music: 6 generative stations, `office` loops an mp3, drums are mp3 samples, 4 tracks per station | Accepted difference | Clone has 7 generative WebAudio stations (office synthesized); no copied audio assets |
| Coach 70 % / 40 % thresholds are server-side, not in the client | Accepted difference | Clone uses local rules with the same thresholds |
| Plan my day 6-task cap and 60-minute default not found in client | Match — 60-minute default and 6-task cap implemented locally | `core/mechanics.test.ts`; `core/blockEditing.test.ts` |
| Double-click 1 h handler exists; duration not confirmed in client | Match — clone creates 1 h | `e2e/calendar.spec.ts`; `e2e/mechanics.spec.ts` |

## Defects fixed in the GTD-279 PR

1. **Shield placement** — the shield window was centred vertically; `MECHANICS.md` says centred horizontally, one third of the way down. Fixed in `packages/core/src/blocking.ts` (`shieldPosition`) and `apps/desktop/src/main/shieldWindow.ts` (a visible shield repositions when its height changes, e.g. budget card → reason form), covered by `core/mechanics.test.ts`, `shieldWindow.test.ts`, `e2e/mechanics.spec.ts`.
2. **Timed unlock past protected time** — a 5-minute timed unlock could extend past the end of the protected block; `MECHANICS.md` says never past the end. Fixed in `apps/desktop/src/main/blockingController.ts`, covered by `blockingController.test.ts` and `e2e/blocking.spec.ts`.
3. **Hold to unlock on by default** — the shield required a 10 s hold even though `MECHANICS.md` says hold-to-unlock is off at start. Fixed: `holdSeconds` is nullable and defaults to `null`; Settings → Distraction Blocking → Unlocking has an off-by-default switch with 10/20/30/60 s choices; the shield shows the reason form directly when off. Covered by `core/mechanics.test.ts`, `ui/BlockingSettings.test.tsx`, `ui/ShieldWindow.test.tsx`, `e2e/blocking.spec.ts`.
4. **Helper empty allow list closed every app** — `sffocuswatch --allow ""` treated the empty list as "allow nothing" and closed every other app; `MECHANICS.md` says an empty list closes nothing. Fixed in `apps/desktop/native/sffocuswatch.swift` (`!allow.isEmpty && !allow.contains(id)`), covered by `apps/desktop/src/main/mechanics.test.ts` and `e2e/mechanics.spec.ts`. Disjoint allowlists (which the controller passes as an empty intersection) now use `--block-all` so every non-exempt app is blocked instead of nothing, covered by `blockingController.test.ts` and the `--block-all` dry-run.
5. **Helper quit fallback** — a newly opened blocked app was asked to quit but never force-quit if it refused; `MECHANICS.md` says forced if it refuses. Fixed in `sffocuswatch.swift` (`terminate()` then `forceTerminate()` after 1 s), covered by `apps/desktop/src/main/mechanics.test.ts`.
