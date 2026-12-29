# Feature and interaction verification matrix (GTD-279)

Scope: every feature and interaction in HYPE-2 §8 (P0/P1/P2) and HYPE-3 §2 (mobile companion scope), mapped to automated tests (unit, component, E2E) and a visual check. Verified on 2026-12-27 against `main` at `fe29ed0` plus the GTD-279 PR (mechanics fixes, E2E harness, docs); calendar editing rows updated 2026-12-28 with GTD-335; journal rows updated 2026-12-28 with GTD-330; coach depth rows updated 2026-12-29 with GTD-334; reality tracking rows updated 2026-12-29 with GTD-328.

Legend:

- ✅ **Built** — implemented and verified by automated tests (unit/component/E2E) and screenshots.
- 🟡 **Partial** — the core works; the listed sub-items are gaps.
- ⬜ **Not built** — gap ticket or platform ticket; no claim of parity.
- ➖ **Accepted difference** — intentionally different, documented in `docs/verification/mechanics.md`.

Evidence paths are relative to the repo root. `core` = `packages/core/src`, `ui` = `packages/ui/src`, `main` = `apps/desktop/src/main`, `e2e` = `apps/desktop/e2e`. Renders are in `~/.capy/artifacts/captain-hyperfocus/renders/GTD-279/` (clone screens in `clone/`, side-by-side pairs in `side-by-side/`, packaged app in `packaged/`); GTD-331 renders are in `~/.capy/artifacts/captain-hyperfocus/renders/GTD-331/`; GTD-334 renders are in `~/.capy/artifacts/captain-hyperfocus/renders/GTD-334/`; GTD-328 renders are in `~/.capy/artifacts/captain-hyperfocus/renders/GTD-328/`.

## Desktop — HYPE-2 §8 P0 (core loop)

### P0-1 Calendar & time blocking

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Day / Week / Month views, default Week | ✅ | `e2e/shell.spec.ts` switches views; `e2e/mechanics.spec.ts`; `core/mechanics.test.ts` defaults; renders `side-by-side/01-03` | — |
| 0–24 h grid, 72 px/h, 64 px time column, 28 px all-day row, 0.25 h snap, 5 px drag threshold | ✅ | `core/mechanics.test.ts`; `ui/mechanics.test.tsx`; `e2e/mechanics.spec.ts`; `e2e/calendar.spec.ts` | — |
| Drag / resize with live snap, saved on release | ✅ | `e2e/calendar.spec.ts` move/resize; `e2e/mechanics.spec.ts` 20 px → 16:15 | — |
| Double-click creates a 1 h block | ✅ | `e2e/calendar.spec.ts` 16:00–17:00; `e2e/mechanics.spec.ts` | — |
| All-day row: unfinished deadlines/milestones, collapse, finished hidden | ✅ | `e2e/calendar.spec.ts` all-day row; `e2e/tasks.spec.ts` milestones; `core/calendar.test.ts` | — |
| Stack row: planned tasks, start focus, keyboard shortcuts (p/f/Enter/Backspace), context menu; reorder/remove on Tasks page; u unpins the hovered or selected block | ✅ | `e2e/tasks.spec.ts` Stack; `e2e/focus.spec.ts`; `e2e/calendar-editing.spec.ts` Stack shortcuts; `ui/CalendarEditing.test.tsx`; `core/mechanics.test.ts` plan-my-day | — |
| Protected time: full width behind blocks, hatching, visible/moves blocks, sleep shading 3 % light / 25 % dark, scope selector (full week / remaining week / today) | ✅ | `ui/mechanics.test.tsx`; `e2e/mechanics.spec.ts`; `e2e/calendar.spec.ts` protected drag and popover; `e2e/calendar-editing.spec.ts` scope selector and contained moves; `core/blockEditing.test.ts` visibility and contained moves | — |
| Block types: task, event, protected, ritual (`dailySync`/`weeklySync`); habit tasks | ✅ | `e2e/calendar.spec.ts` type group; `e2e/tasks.spec.ts` habit; `e2e/calendar-editing.spec.ts` ritual blocks; `core/blockEditing.test.ts`; `core/domain.ts` | — |
| Recurrence: presets and custom rule, complete/move/resize/delete this occurrence, this & following, all instances, series delete | ✅ | `e2e/tasks.spec.ts` recurrence editor; `e2e/calendar.spec.ts` recurring occurrence; `e2e/calendar-editing.spec.ts` scopes; `ui/CalendarEditing.test.tsx`; `core/blockEditing.test.ts` | — |
| Copy/paste block (`mod+c`/`mod+v`), duplicate to next day (`mod+d`), undo/redo (`mod+z`/`mod+shift+z`) | ✅ | `core/blockEditing.test.ts`; `core/undo.test.ts`; `ui/CalendarEditing.test.tsx`; `e2e/calendar-editing.spec.ts` | — |
| Drag modifiers (⌥ duplicate, ⌘ subtask), drag to all-day and back, right-click context menu (new block, new task with deadline, new daily/weekly sync, copy/duplicate/delete, pin/start/complete/remove) | ✅ | `core/blockEditing.test.ts`; `ui/CalendarEditing.test.tsx` context menu; `e2e/calendar-editing.spec.ts` drag modifiers and all-day | — |
| Display density, 12/24-hour clock, week start, goal filter, display toggles (show scheduled tasks / tasks finished today / all finished tasks) | ✅ | `e2e/calendar.spec.ts` density/clock; `e2e/shell.spec.ts` goal filter; `e2e/settings.spec.ts` week start; `e2e/calendar-editing.spec.ts` display toggles; `ui/CalendarEditing.test.tsx`; `core/blockEditing.test.ts` | — |
| Calendar imports: `.ics` read-only import, `treatAllImportsAsEvents` setting | ✅ | `e2e/toolkit.spec.ts` `.ics`; `e2e/settings.spec.ts`; `core/toolkit.test.ts` | Two-way calendar sync — GTD-329 |
| Focus score: finished / planned minutes, excludes protected/all-day/excluded, planned tasks count, 4 px gauge | ✅ | `core/mechanics.test.ts`; `e2e/calendar.spec.ts`; `e2e/mechanics.spec.ts` ring stroke 4 | — |
| Reality lane placeholder, toggle, segments, tracking since, idle fill | ✅ | `e2e/calendar.spec.ts` popover toggle and placeholder; `e2e/reality-tracking.spec.ts` lane segments, tracking since marker and idle fill; `ui/RealityTracking.test.tsx` | — |

### P0-2 Tasks & subtasks

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Inbox / season goal / support area grouping | ✅ | `e2e/tasks.spec.ts`; `e2e/shell.spec.ts` | — |
| Add task inline | ✅ | `e2e/tasks.spec.ts`; `e2e/web.spec.ts` | — |
| Task detail: title, goal, milestone, estimate, deadline, recurrence, habit, notes | ✅ | `e2e/tasks.spec.ts` | — |
| Subtasks: add, complete, reopen, edit, delete, reorder | ✅ | `e2e/tasks.spec.ts` | — |
| Subtask nesting, detach, block-scoped subtasks, ⌘-drag to add as subtask | ⬜ | — | GTD-332 |
| Complete/reopen, Show completed, bulk complete/reopen/move/add to Stack/delete | ✅ | `e2e/tasks.spec.ts` | — |
| Planned for / Stack, reorder, remove | ✅ | `e2e/tasks.spec.ts` | — |
| Import tasks: paste + CSV with column matching | ✅ | `e2e/settings.spec.ts` | Connector imports (Notion, Linear, Asana, Slack, Todoist) — GTD-329 |
| Auto-assign goals (`autoAssignGoals`) | ✅ | `e2e/settings.spec.ts`; `core/braindump.test.ts` | Triage suggestions — GTD-329 |
| Goals: create, edit, duplicate, archive, delete, reorder; milestones add/rename/complete/reopen/reorder/delete | ✅ | `e2e/tasks.spec.ts` | — |

### P0-3 Goals, support areas, milestones, seasons

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Goal colors/icons, archive/restore/duplicate, support areas, Inbox | ✅ | `e2e/tasks.spec.ts`; `e2e/shell.spec.ts`; `e2e/settings.spec.ts` show completed/archived | — |
| Milestones on goals and in the all-day row | ✅ | `e2e/tasks.spec.ts`; `e2e/calendar.spec.ts` | — |
| Season lifecycle: plan → active → wrap | ✅ | `e2e/season.spec.ts`; `core/seasons.test.ts` | — |
| Season planning flow (duration, goals, ramble, follow-ups, review, manifesto, sign) | ✅ | `e2e/season.spec.ts`; `e2e/onboarding.spec.ts` | Intro videos/paywall/consent steps — GTD-337 |
| Season wrap, restart with goal handoff and coach memory choice, plan next season | ✅ | `e2e/season.spec.ts` | — |
| Manifesto edit/re-sign | ✅ | `e2e/settings.spec.ts`; `e2e/season.spec.ts` | — |
| Holiday break dialog, GoalBreak mini-game | ⬜ | — | GTD-333 (optional) |

### P0-4 Focus timer & sessions

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Start focus from a block or task | ✅ | `e2e/focus.spec.ts`; `e2e/mechanics.spec.ts` | — |
| Pause / resume / finish | ✅ | `e2e/focus.spec.ts`; `e2e/web.spec.ts` | — |
| Elapsed math (now − start − pauses), mm:ss / h:mm:ss | ✅ | `core/mechanics.test.ts`; `core/focus.test.ts` | — |
| Pomodoro 25/5, 50/10, 90/15; auto break, overtime, resume | ✅ | `e2e/focus.spec.ts`; `core/mechanics.test.ts` | — |
| Focus bar 44 px, pause/resume, finish, quality ring, today total | ✅ | `e2e/mechanics.spec.ts`; `e2e/focus.spec.ts` | — |
| Session summary: quality band, finished this task?, energy, reflection, assessment, start next | ✅ | `e2e/focus.spec.ts`; `ui/Focus.test.tsx`; `core/mechanics.test.ts` | — |
| Update block times after focus | ✅ | `e2e/focus.spec.ts`; `core/mechanics.test.ts` | — |
| Focus history and focus score | ✅ | `ui/Focus.test.tsx`; `e2e/calendar.spec.ts` score; `e2e/focus.spec.ts` Focus page | — |
| Focus page: start list, pomodoro, music, chimes, settings | ✅ | `e2e/focus.spec.ts`; `e2e/mechanics.spec.ts`; render `clone/14-focus-page.png` | — |
| Block-ended prompt, keep going, switch, finish | ✅ | `e2e/focus.spec.ts` | — |
| Recurring block: finishing focus completes only that occurrence | ✅ | `e2e/focus.spec.ts` | — |
| Focus quality bands (90/70/50) | ✅ | `core/mechanics.test.ts` | — |

### P0-5 Floating timer widget + tray

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Width 320–600 px, compact height 96, bubble 68 px, card inset 16 | ✅ | `core/mechanics.test.ts`; `e2e/mechanics.spec.ts`; `e2e/focus.spec.ts` | — |
| Bubble, card, expanded states; hover/mini | ✅ | `e2e/focus.spec.ts`; renders `clone/18-19` | — |
| Auto-show when focus starts, hide when it ends | ✅ | `e2e/focus.spec.ts`; `e2e/mechanics.spec.ts` | — |
| Drag and resize, position/size persistence | ✅ | `e2e/focus.spec.ts`; `e2e/mechanics.spec.ts` | — |
| Tray title ` mm:ss · task` (22-char cap), tooltip, menu | ✅ | `e2e/focus.spec.ts` tray menu; `e2e/mechanics.spec.ts` tray state; `core/mechanics.test.ts`; `main/trayMenu.test.ts` | — |
| Global shortcuts: new task, new journal entry, ask coach, toggle floating timer, show main | ✅ | `e2e/shortcuts.spec.ts`; `core/mechanics.test.ts`; packaged app `shortcutsRegistered` all true | Best-effort if another app owns the chord — accepted limit |
| Close main window hides to tray and reopens | ✅ | `e2e/focus.spec.ts` | — |

### P0-6 Spotlight quick-add

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Cmd+Shift+A task, Cmd+Shift+J journal, Cmd+Shift+C in-app coach spotlight (global ask-coach is Ctrl+Cmd+C) | ✅ | `e2e/shortcuts.spec.ts`; `core/mechanics.test.ts` | — |
| Natural-language task parsing (time, duration, goal hashtag) | ✅ | `core/spotlight.test.ts`; `e2e/focus.spec.ts`; render `clone/15` | Unmatched `#hashtag` stays in the title — accepted difference |
| Goal search and suggestions | ✅ | `core/spotlight.test.ts`; `e2e/focus.spec.ts` | — |
| Journal note mode | ✅ | `e2e/focus.spec.ts`; render `clone/16` | — |
| Coach handoff mode | ✅ | `e2e/focus.spec.ts`; render `clone/17` | — |
| Draft pinning on blur, open in main, Escape | ✅ | `e2e/focus.spec.ts` | — |

### P0-7 Reminders & notifications

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Block reminders on by default, 120 s lead, configurable lead | ✅ | `core/mechanics.test.ts`; `e2e/focus.spec.ts`; `e2e/settings.spec.ts` | — |
| Reminder window 380 px, top-right 24 px, below floating timer, progress bar, Start focus/Open/Dismiss | ✅ | `core/mechanics.test.ts`; `e2e/mechanics.spec.ts`; `e2e/focus.spec.ts`; render `clone/21` | — |
| Dismiss per block occurrence/day | ✅ | `e2e/focus.spec.ts`; `core/reminders.test.ts` | — |
| Desktop notices (meeting/writing/coach/budget/system) queue, linger, open route, mark read | ✅ | `e2e/focus.spec.ts`; `e2e/coach-depth.spec.ts`; `main/reminderScheduler.test.ts` | External meeting/writing connectors — GTD-329; pasted reports and weekly/season reports create notices that open `/coach?report=<id>` |
| Budget heads-up once a day at 5 min left | ✅ | `core/mechanics.test.ts`; `e2e/focus.spec.ts` | In-app notice, not an OS notification — accepted difference (GTD-336) |
| First-run priming notice | ✅ | `e2e/focus.spec.ts` | — |
| OS notification banners | ⬜ | — | GTD-336 |

### P0-8 Journal

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Entries list, filters (All/Notes/Reflections/Unlock reasons/Imported), month filter, search | ✅ | `ui/JournalPage.test.tsx`; `e2e/journal.spec.ts` | — |
| Rich-text composer (TipTap) with formatting toolbar, slash blocks, date, kind, show on calendar | ✅ | `ui/components/journal/RichTextEditor.test.tsx`; `ui/components/journal/JournalComposer.test.tsx`; `e2e/journal.spec.ts`; renders GTD-330 | — |
| Composer photos, voice notes and optional dictation provider (Settings → Journal) | ✅ | `ui/components/journal/JournalComposer.test.tsx`; `ui/components/settings/JournalSettingsTab.test.tsx`; `e2e/journal.spec.ts`; renders GTD-330 | Speech-to-text needs an OpenAI-compatible endpoint and key (stored locally, redacted from exports); local voice notes work offline |
| Quick note | ✅ | `e2e/journal.spec.ts`; `e2e/web.spec.ts` | — |
| Brain dump → tasks (text, drafts, add tasks; desktop screenshots and voice dictation save with a Journal entry) | ✅ | `ui/components/journal/BraindumpPanel.test.tsx`; `e2e/journal.spec.ts`; `e2e/web.spec.ts`; `core/braindump.test.ts` | Desktop has no OCR engine; screenshots save with the Journal entry |
| Import: Day One, Apple Journal, Notion, Obsidian, Daylio, Evernote, Google Keep, Bear, Apple Notes, Markdown, Superfocus JSON, CSV | ✅ | `core/journalImport.test.ts`; `ui/components/journal/JournalImportDialog.test.tsx`; `e2e/journal.spec.ts`; renders GTD-330 | — |
| Export entries to `<userData>/exports/` | ✅ | `e2e/journal.spec.ts` | — |
| Show on calendar chip → highlighted entry | ✅ | `e2e/journal.spec.ts` | — |

### P0-9 Settings

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| General: profile, sleep, timezone, week start, clock, imports, auto-assign, focus, sidebar, goals, manifesto, restart season, data export/import, Start fresh | ✅ | `e2e/settings.spec.ts`; `e2e/mechanics.spec.ts` | Account/billing sections — GTD-337 |
| Coach: language, syncs, memory, provider mode, conversations | ✅ | `e2e/settings.spec.ts`; `e2e/coach.spec.ts`; `e2e/coach-depth.spec.ts` | — |
| Import tasks: paste + CSV | ✅ | `e2e/settings.spec.ts` | Connectors — GTD-329 |
| Desktop app: reminders, floating timer, Reality Tracking toggle, shortcuts recorder/conflict/reset, open at login | ✅ | `e2e/settings.spec.ts`; `e2e/shortcuts.spec.ts` | Auto-update — GTD-333; open-at-login applied only when packaged (verification gap) |
| Download apps, Refer a friend, Legal & privacy, Help links | ✅ | `e2e/settings.spec.ts` | Real downloads/referral/billing — GTD-337 |
| Distraction Blocking, Attention Budget, Top Thing tabs | ✅ | `e2e/blocking.spec.ts`; `ui/BlockingSettings.test.tsx`; `ui/TopThing.test.tsx` | — |
| Integrations and Extensions (Toolkit) | ✅ | `e2e/toolkit.spec.ts` | Real integrations — GTD-329 |
| Start fresh → onboarding | ✅ | `e2e/settings.spec.ts`; `e2e/onboarding.spec.ts` | — |

### P0-10 Auth & onboarding

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Welcome, profile, plan, tour with sample data or fresh start | ✅ | `e2e/onboarding.spec.ts`; render `clone/25` | — |
| Walkthrough replay from Help and `?` shortcuts dialog | ✅ | `e2e/onboarding.spec.ts` | — |
| Season planner from onboarding | ✅ | `e2e/onboarding.spec.ts`; `e2e/season.spec.ts` | — |
| Login (magic link, password, OTP, Google), desktop loopback OAuth, deep-link exchange | ⬜ | — | GTD-337 (local-first ADR-0001) |
| Paywall / checkout / account deletion | ⬜ | — | GTD-337 |

## Desktop — HYPE-2 §8 P1 (accountability & focus depth)

### P1-11 Distraction Blocking

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Presets: block/allow, websites, desktop apps, duplicate/edit/delete | ✅ | `e2e/blocking.spec.ts`; `ui/BlockingSettings.test.tsx`; `core/blocking.test.ts` | Allowlist presets do not block websites (only blocklist presets and budgets) — accepted limit |
| Lock during focus sessions, protected time, sleep, Top Thing | ✅ | `e2e/blocking.spec.ts` focus/protected/Top Thing; `core/blocking.test.ts` sleep; `ui/BlockingSettings.test.tsx` | — |
| Shield window 420 px, centred one third down (repositions when resized), lock/budget/focus/top-thing cards | ✅ | `e2e/mechanics.spec.ts`; `e2e/blocking.spec.ts`; `main/shieldWindow.test.ts`; `core/mechanics.test.ts`; render `clone/22` | — |
| Hold-to-unlock opt-in (10/20/30/60 s, default off) | ✅ | `e2e/blocking.spec.ts` hold-off default and hold-on; `ui/BlockingSettings.test.tsx`; `ui/ShieldWindow.test.tsx`; `core/mechanics.test.ts` | — |
| Timed 5-minute unlock clamped to protected end | ✅ | `main/blockingController.test.ts` timed-clamp test; `core/mechanics.test.ts`; `e2e/blocking.spec.ts` covers the timed unlock flow | — |
| Reason unlock saved to Journal (500-char cap) | ✅ | `e2e/blocking.spec.ts`; `core/mechanics.test.ts`; `main/blockingController.test.ts` | — |
| Offline local unlock | ✅ | `ui/ShieldWindow.test.tsx`; `main/blockingController.test.ts` | Not exercised in E2E (unit/component only) |
| Force unlock from Settings | ✅ | `e2e/blocking.spec.ts`; `core/blocking.test.ts` | — |
| Focus lock cannot unlock, only pause/finish | ✅ | `e2e/blocking.spec.ts`; `core/mechanics.test.ts` | — |
| Lock priority: earliest started first, budget last | ✅ | `core/mechanics.test.ts`; `core/blocking.test.ts` | — |
| Native helper: exempt apps, block/allow, app folders/depth, hide vs quit, 0.3 s poll, empty allow list closes nothing, disjoint allowlists block every app (`--block-all`), force-quit fallback | ✅ | `main/helper.test.ts`; `main/mechanics.test.ts` Swift source; `main/blockingController.test.ts` disjoint allowlists; `e2e/mechanics.spec.ts` dry-run; `core/mechanics.test.ts` | Real OS hiding/closing not exercised (verification gap) |
| Website blocking: managed hosts block + generated MV3 extension + localhost config/shield | ✅ | `e2e/blocking.spec.ts`; `main/websiteBlocker.test.ts`; `core/websites.test.ts` | Real `/etc/hosts` admin prompt and loading the extension in a real browser not exercised (verification gap) |
| Windows helper | ⬜ | — | GTD-277 |

### P1-12 Attention Budget

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Daily limits per desktop app/website, multiple named limits, 30-min default | ✅ | `e2e/blocking.spec.ts`; `ui/BlockingSettings.test.tsx`; `core/budget.test.ts`; `core/mechanics.test.ts` | `phone_app` items — GTD-336 |
| Usage tracking: 10 s tick, 60 s max gap, 300 s idle, lock/suspend pause | ✅ | `main/budgetTracker.test.ts`; `main/mechanics.test.ts`; `e2e/blocking.spec.ts` | — |
| 5-minute heads-up once a day | ✅ | `core/mechanics.test.ts`; `main/budgetTracker.test.ts`; `e2e/focus.spec.ts` | In-app notice — accepted difference |
| Budget reached → closes app, budget shield, 5 more minutes, unlock rest of today with reason | ✅ | `e2e/blocking.spec.ts`; `ui/ShieldWindow.test.tsx`; `core/mechanics.test.ts` | — |
| Force unlock today's budget from Settings | ✅ | `e2e/blocking.spec.ts`; `ui/BlockingSettings.test.tsx` | — |

### P1-13 Top Thing

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| One task per day, set/remove, skip locking | ✅ | `e2e/blocking.spec.ts`; `ui/TopThing.test.tsx`; `core/topThing.test.ts` | — |
| Lock distractions until done, shield copy, keep locked | ✅ | `e2e/blocking.spec.ts`; `core/blocking.test.ts` | — |
| Done note → task completed + Journal entry; keep task open | ✅ | `e2e/blocking.spec.ts`; `ui/TopThing.test.tsx`; `core/topThing.test.ts` | Photo attachments — GTD-336 |
| Force unlock | ✅ | `core/topThing.test.ts`; `ui/TopThing.test.tsx` | Post-force-unlock feedback — GTD-336 |
| Goal-preset assignment ("Move Top Thing here?") | ⬜ | — | GTD-336 |

### P1-14 Coach

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Chat threads: new, select, delete, history | ✅ | `e2e/coach.spec.ts`; `e2e/settings.spec.ts` | — |
| Coach bar, suggestions, coach read, memory | ✅ | `e2e/coach.spec.ts`; `e2e/shell.spec.ts`; render `side-by-side/12` | — |
| Tool proposals: keep/skip, change summaries | ✅ | `e2e/coach.spec.ts`; `core/coach.test.ts` | — |
| Daily and weekly syncs | ✅ | `e2e/coach.spec.ts`; `e2e/web.spec.ts` | — |
| Coach settings: language, memory, provider mode, conversations | ✅ | `e2e/coach.spec.ts`; `e2e/settings.spec.ts`; `e2e/coach-depth.spec.ts` | — |
| Live LLM provider call (OpenAI-compatible) with local fallback | ✅ | `e2e/coach-depth.spec.ts` (local fake HTTP endpoint, photo image parts, 500 fallback, routed HTTPS endpoint through the renderer CSP); `ui/CoachDepth.test.tsx`; `core/coachDepth.test.ts` | Needs an OpenAI-compatible endpoint and key stored locally; unreachable providers fall back to local rules with a visible note; the mobile companion answers locally and does not call a provider configured on desktop/web |
| Spotlight handoff | ✅ | `e2e/focus.spec.ts` | — |
| Loops (Toolkit) | ✅ | `e2e/toolkit.spec.ts`; `core/loops.test.ts` | — |
| Voice input, images | ✅ | `e2e/coach-depth.spec.ts`; `ui/CoachDepth.test.tsx`; `core/coachDepth.test.ts`; renders GTD-334 | Voice notes work offline; dictation uses the configured transcription provider; up to 4 photos per message, sent as image parts to a live provider |
| Meeting Coach and Writing Coach reports | ✅ | `e2e/coach-depth.spec.ts`; `ui/CoachDepth.test.tsx`; `core/reports.test.ts`; renders GTD-334 | Paste a transcript/document locally; Fathom/Grain/Granola/Zoom/Gmail/Slack show an unavailable message pointing to Integrations (GTD-329); action items → tasks, coaching loops created from a report or the sidebar (grade/average, archive), notices/deep links |
| Weekly and season reports | ✅ | `e2e/coach-depth.spec.ts`; `e2e/season.spec.ts`; `ui/CoachDepth.test.tsx`; `ui/SeasonPage.test.tsx`; `core/reports.test.ts`; `core/coachDepth.test.ts`; `core/kickoff.test.ts` | Weekly sync completion creates a weekly report + notice (the CTA stays hidden after a next-day completion); season wrap/restart creates a season report + notice (restart uses the post-handoff goals, and a failed wrap save keeps the dialog open for retry) |
| Compass assessments, energy insights, recommendations | ✅ | `e2e/coach-depth.spec.ts`; `ui/CoachDepth.test.tsx`; `core/compass.test.ts`; renders GTD-334 | Local rules: 30-day energy insights (gives/drains, patterns, time distribution), assessment, apply/dismiss/reflection; reflection saves a Journal entry |
| Coaching kickoff conversation | ✅ | `e2e/coach-depth.spec.ts`; `ui/CoachDepth.test.tsx`; `core/kickoff.test.ts`; renders GTD-334 | Top-bar "Kick off your Season" opens the kickoff dialog (season planner stays on the Season page); creates Daily/Weekly Coach sync blocks, updates the built-in Coach sync schedules to 17:30 weekdays / Sunday 20:00, saves memory, the kickoff thread and first Compass assessment; Finish later resumes where it left off; hidden when complete |

### P1-15 Daily/weekly sync & planning sessions

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Daily sync and weekly sync conversations | ✅ | `e2e/coach.spec.ts`; `e2e/web.spec.ts` | — |
| Plan my day | ✅ | `core/mechanics.test.ts`; `core/blockEditing.test.ts`; `ui/CoachPage.test.tsx` | — |
| Wrap your day loop template | ✅ | `core/loops.test.ts`; `e2e/toolkit.spec.ts` | — |
| Prepare for tomorrow, Plan next week, weekly review CTA cutoff | ✅ | `e2e/coach-depth.spec.ts`; `ui/CoachDepth.test.tsx`; `core/coachDepth.test.ts` | Weekly review CTA shifts to the previous day before the 14:00 cutoff; completing the weekly sync creates a weekly report + notice |
| Ritual calendar blocks (`dailySync`/`weeklySync`) | ✅ | `core/blockEditing.test.ts`; `ui/CalendarEditing.test.tsx`; `e2e/calendar-editing.spec.ts` | — |

### P1-16 Toolkit

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Integrations cards and local-first dialogs (Calendar, Slack, Meetings, MCP, API, Connected apps) | ✅ | `e2e/toolkit.spec.ts`; `ui/ToolkitPage.test.tsx` | Real integrations — GTD-329 |
| Extensions: 8 cards with toggles and details | ✅ | `e2e/toolkit.spec.ts`; `ui/ToolkitPage.test.tsx`; `core/toolkit.test.ts` | — |
| Loops: templates, add/run/edit/toggle/delete, custom loop | ✅ | `e2e/toolkit.spec.ts`; `core/loops.test.ts` | — |
| System calendar `.ics` import and clear | ✅ | `e2e/toolkit.spec.ts` | — |
| MCP server, API keys, connectors | ⬜ | — | GTD-329 |

### P1-17 Music & sound

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| 7 stations, volume 30 %, mute/play, station picker | ✅ | `e2e/focus.spec.ts` controls; `core/mechanics.test.ts` and `ui/Focus.test.tsx` default volume 30; `ui/audio/musicEngine.test.ts` | — |
| Chimes: 6 styles + off | ✅ | `core/music.test.ts`; `e2e/focus.spec.ts` | — |
| Brown-noise worklet parameters | ✅ | `ui/mechanics.test.tsx`; `ui/audio/musicEngine.test.ts` | — |
| Original mp3 drums and office loop | ➖ | — | Accepted difference: 7 generative WebAudio stations (office synthesized) |

### P1-18 Reality Tracking

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Extension card, Desktop app toggle, permission status | ✅ | `e2e/settings.spec.ts`; `e2e/toolkit.spec.ts`; `e2e/reality-tracking.spec.ts` permission requests when denied; `ui/ToolkitPage.test.tsx`; `ui/RealityTracking.test.tsx` (live prefs status, bridge toggle, blocklist waits for prefs, default-covered apps non-removable while the default list is on) | HYPE-2 intro nudge and richer first-run picker are not built; URL patterns in the blocklist data are matched but not editable in Settings |
| Screen capture, privacy blocklist, chunks → video, heartbeats | ✅ | `core/tracking.test.ts`; `main/trackingCapture.test.ts` (raw heartbeat privacy, URL patterns, spool caps, maintenance while off, composite retry, restart recovery, lock stops capture, reload/scrub on blocklist change); `main/helper.test.ts`; `main/mechanics.test.ts`; `e2e/mechanics.spec.ts` helper dry-run and composite over synthetic frames; `e2e/reality-tracking.spec.ts` fake tracking helper captures frames without a chunk, finish flushes the chunk, composites video and hides blocked titles; `ui/RealityTracking.test.tsx` privacy blocklist editor; `core/dataTransfer.test.ts` imported chunk scrubbing and video path validation | Local-first: chunks are composited and stored on this computer, not uploaded (accepted difference). Real ScreenCaptureKit capture and the macOS TCC prompt are not exercised in tests (fake helper in E2E; helper dry-run/composite on synthetic frames) |
| Reality lane segments, tracking since, idle fill, delete stored data | ✅ | `core/tracking.test.ts`; `ui/RealityTracking.test.tsx`; `e2e/reality-tracking.spec.ts` idle fill, persisted blocklist edit, delete stored data and stop capture | Lane days are fixed 24 h windows from local midnight (DST days shift by an hour); a session spanning midnight is scored on its start day. Export/import restores tracking records (scrubbed against the imported blocklist) but not video files. URL patterns in the blocklist data are matched but not editable in Settings |
| Focus quality breakdown | ✅ | `core/tracking.test.ts` (`buildRealityLane`, `excludeSpans`); `ui/RealityTracking.test.tsx` card and session breakdown; `e2e/reality-tracking.spec.ts` day breakdown and focus summary breakdown | — |

### P1-19 Integrations

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Local-first integration dialogs and `.ics` import | ✅ | `e2e/toolkit.spec.ts` | — |
| Google Calendar / Apple / iCal two-way sync | ⬜ | — | GTD-329 |
| Slack status during focus | ⬜ | — | GTD-329 |
| Meeting note providers (Fathom, Grain, Granola, Zoom) | ⬜ | — | GTD-329 |
| Writing Coach sources | 🟡 | `e2e/coach-depth.spec.ts`; `core/reports.test.ts`; `ui/CoachDepth.test.tsx` | Paste a document locally ✅; Gmail/Slack connectors — GTD-329 |
| Connectors (Notion, Linear, Asana, Slack, Todoist, Google Drive) | ⬜ | — | GTD-329 |
| MCP server and API keys | ⬜ | — | GTD-329 |

### P1-20 Growth

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Refer a friend tab (local placeholder) | 🟡 | `e2e/settings.spec.ts` | Real referral — GTD-337 |
| Paywall / checkout / billing portal | ⬜ | — | GTD-337 |
| Spark 2027 import | ⬜ | — | GTD-337 |
| Waitlist | ⬜ | — | GTD-337 |

## Desktop — HYPE-2 §8 P2 (polish / parity)

### P2-21 Updates & OS integration

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Open at login (stored; applied when packaged) | 🟡 | `e2e/settings.spec.ts` | Applied only in packaged builds — verification gap |
| External-link allow-list (`https`, `http`, `mailto`) | ✅ | `main/validation.test.ts` | — |
| Close to tray, tray menu, window min size 800×600, traffic lights 19,15 | ✅ | `e2e/focus.spec.ts`; `e2e/mechanics.spec.ts`; `main/mechanics.test.ts` | — |
| Auto-update (electron-updater), deep links, single-instance lock, macOS app menu | ⬜ | — | GTD-333 |

### P2-22 Analytics & privacy

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Product analytics and usage-data toggles stored | ✅ | `e2e/settings.spec.ts` | — |
| PostHog events, Sentry | ⬜ | — | GTD-333 |

### P2-23 Seasonal extras

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| HolidayBreakDialog, GoalBreak mini-game | ⬜ | — | GTD-333 (optional) |

### P2-24 Sandbox / OG / waitlist

| Feature / interaction | Status | Evidence | Gap |
| --- | --- | --- | --- |
| Web build runs the desktop shell in Chromium | ✅ | `e2e/web.spec.ts` (1280×900 desktop shell); renders `clone/26-27` | — |
| Web build runs the mobile companion shell below 768 px | ✅ | `e2e/mobile.spec.ts` (390×844); renders `~/.capy/artifacts/captain-hyperfocus/renders/GTD-278/` | iOS native shell is PR #14 (GTD-276) |
| Sandbox / OG / waitlist routes | ⬜ | — | GTD-333 (not needed unless web parity is in scope) |

## Mobile companion — HYPE-3 §2

Legend for the original columns: ✅ present, ➖ not available on that platform, ❓ not confirmed. Clone status is for this repo: desktop = Electron app; web = shared web build (`packages/ui/dist/web`, desktop shell at desktop widths and mobile companion shell below 768 px); Android = GTD-278 (built and exercised on an emulator in CI); iOS = GTD-276 (PR #14: native overlay built; simulator build and E2E verified locally with Xcode 27.3 on iPhone 18 Pro, iOS 27.3). For the web build: **web ✅** = exercised by `e2e/web.spec.ts` or `e2e/mobile.spec.ts`; **web ◐** = the shared shell renders it but no web E2E covers it; **web ➖** = desktop-main only (the web build has no Electron bridge, so blocking enforcement, budget tracking, Top Thing lock, website blocking, tray, floating timer, global shortcuts and the reminder window do not run in a browser). Android evidence: `ui/MobileApp.test.tsx` (component), `e2e/mobile.spec.ts` (web build at 390×844 with fake native), `android-emulator-e2e.mjs` (real APK on an emulator), `BlockingPolicyTest` (JVM).

| Feature | iOS | Android | Web | Desktop | Clone status | Evidence / gap |
| --- | --- | --- | --- | --- | --- | --- |
| Seasons & season planning | ➖ | ➖ | ✅ | ✅ | Desktop ✅; web ◐; mobile ➖ (companion scope) | `e2e/season.spec.ts`; GTD-276/278 |
| Goals, milestones, support areas, tasks, subtasks, estimates | ✅ | ✅ | ✅ | ✅ | Desktop ✅; web ✅ tasks inline add (web.spec), ◐ goals/milestones/subtasks; Android ✅ tasks grouped by goal, filters, search, inline add, Stack, task detail with subtasks/estimate/deadline/habit; iOS ✅ shared tasks UI (Playwright 390×844 + component tests), simulator E2E verified (iPhone 18 Pro, iOS 27.3) | `e2e/tasks.spec.ts`; `e2e/web.spec.ts`; `e2e/mobile.spec.ts`; `ui/MobileApp.test.tsx`; subtask nesting GTD-332 |
| Calendar views (Day / 3 Days / Week / Month) | ✅ | ✅ | ✅ | ✅ | Desktop ✅ Day/Week/Month; web ✅ Day/Week/Month (web.spec); Android ✅ Day/3 Days/Week overview/Month with week strip, Up next, Stack; iOS ✅ shared Day/3 Days/Week/Month (Playwright + component tests), simulator E2E verified (iPhone 18 Pro, iOS 27.3) | `e2e/shell.spec.ts`; `e2e/web.spec.ts`; `e2e/mobile.spec.ts`; `ui/MobileApp.test.tsx` |
| Time blocking / edit blocks / protected time | ✅ | ✅ | ✅ | ✅ | Desktop ✅; web ◐ (shared shell, not E2E-tested); Android ✅ plain-language quick add with parsed chips (date/time/duration/goal), quick-add block, block detail (title/time/all-day/complete/delete), start focus from block; drag/resize stays desktop; iOS ✅ shared quick add/block detail/start focus, simulator E2E verified (iPhone 18 Pro, iOS 27.3) | `e2e/calendar.spec.ts`; `e2e/mobile.spec.ts`; `ui/MobileApp.test.tsx` |
| Stack (ordered task row + projected times) | ✅ | ✅ | ✅ | ✅ | Desktop ✅; web ◐; Android ✅ Stack strip on Calendar + Stack section on Tasks with complete/reorder/remove; iOS ✅ shared Stack strip/section, simulator E2E verified (iPhone 18 Pro, iOS 27.3) | `e2e/tasks.spec.ts`; `e2e/mobile.spec.ts`; `ui/MobileApp.test.tsx` |
| Habits (consistency, widgets) | ✅ | ✅ | ✅ | ✅ | Desktop ✅ habit tasks + Stats habit summary (7/14/30 days); web ✅ Stats habit summary (web.spec); Android ✅ habit check-ins, streaks, Habit + Habit grid widgets; iOS ✅ shared habit check-ins/streaks + Habit/Habit grid WidgetKit widgets (home-screen rendering not exercised) | `e2e/tasks.spec.ts`; `e2e/stats.spec.ts`; `ui/StatsPage.test.tsx`; `ui/MobileApp.test.tsx`; `android-emulator-e2e.mjs`; `SuperfocusWidgets.swift` |
| Energy ratings & insights | ✅ | ✅ | ✅ | ✅ | Desktop ✅ energy rating in summary + Stats energy card (energizing/draining) + Compass energy insights (gives/drains, patterns, time distribution) and check-in recommendations; web ◐ (Stats energy card renders in web.spec; Compass dialog shared desktop shell, not web E2E); Android ✅ energy rating in focus summary (shared dialog), Compass dialog desktop only; iOS ✅ shared focus summary, simulator E2E verified (iPhone 18 Pro, iOS 27.3), Compass dialog desktop only | `e2e/focus.spec.ts`; `e2e/stats.spec.ts`; `e2e/coach-depth.spec.ts`; `core/compass.test.ts`; `ui/CoachDepth.test.tsx`; `ui/StatsPage.test.tsx`; `ui/MobileApp.test.tsx`; GTD-334 |
| Journal (notes, photos, voice; import/export) | ✅ | ✅ | ✅ | ✅ | Desktop ✅ TipTap rich-text composer, photos, voice notes, optional dictation provider, all 12 import sources and export (GTD-330); web ✅ quick note + brain dump (web.spec); Android ✅ quick note, composer with photo/camera/voice note/dictation, attachments, filters, search, show on calendar; iOS ✅ shared journal UI + native speech/share image, simulator E2E verified (iPhone 18 Pro, iOS 27.3) | `e2e/journal.spec.ts`; `e2e/web.spec.ts`; `e2e/mobile.spec.ts`; `ui/MobileApp.test.tsx`; `ui/components/journal/*`; `ui/components/settings/JournalSettingsTab.test.tsx`; `core/journalImport.test.ts`; renders GTD-330 |
| Stats (coach read, focused time, focus score, focus quality, where time went) | ✅ | ✅ | ✅ | ✅ | Desktop ✅ Stats page: Today/Week/Month/Season, coach read, focused time, focus score with trend vs previous period and daily history, focus quality, tasks, energy ratings, where time went by goal, focus by day, habits with 7/14/30-day summary, Customize (hide sections), empty state; web ✅ (web.spec); Android ✅ Today/Week/Month/Season, coach read, focused time, focus score, focus quality, where time went, focus by day, habits; iOS ✅ shared stats, simulator E2E verified (iPhone 18 Pro, iOS 27.3) | `core/stats.test.ts`; `ui/StatsPage.test.tsx`; `e2e/stats.spec.ts`; `e2e/web.spec.ts`; `ui/MobileApp.test.tsx`; `e2e/mobile.spec.ts`; GTD-331 |
| Coach chat (text, voice, images) | ✅ | ✅ | ✅ | ✅ | Desktop ✅ text, voice notes/dictation, up to 4 photos, live provider with image parts and local fallback; web ✅ suggestion conversation (web.spec); Android ✅ chat threads, suggestions, photo attach, native voice input, local replies, reports list/read sheet, opt-in report notifications + deep link; proposal UI wired to shared core, not E2E-tested on mobile; iOS ✅ shared chat + native speech + report notifications/report sheet, simulator E2E verified (iPhone 18 Pro, iOS 27.3) | `e2e/coach.spec.ts`; `e2e/coach-depth.spec.ts`; `e2e/web.spec.ts`; `e2e/mobile.spec.ts`; `ui/CoachDepth.test.tsx`; `core/coachDepth.test.ts`; `ui/MobileApp.test.tsx`; renders GTD-334 |
| Coach syncs (Daily 15 min, Weekly 30 min) | ✅ | ✅ | ✅ | ✅ | Desktop ✅ daily/weekly syncs, weekly completion creates a report + notice; web ◐; Android ✅ shared mobile shell sync cards/answer flow E2E (mobile.spec) including weekly report + report notification; emulator not exercised; iOS ✅ shared sync cards/answer flow + weekly report notification E2E (mobile.spec), simulator E2E verified (iPhone 18 Pro, iOS 27.3) | `e2e/coach.spec.ts`; `e2e/coach-depth.spec.ts`; `e2e/mobile.spec.ts`; `ui/MobileApp.test.tsx`; `core/reports.test.ts` |
| Coach read (On track / Adjust / Off track) | ✅ | ✅ | ✅ | ✅ | Desktop ✅ Coach + Stats cards; web ◐ (Stats Coach read card visible in web.spec); Android ✅ Coach + Stats cards; iOS ✅ shared Coach + Stats cards, simulator E2E verified (iPhone 18 Pro, iOS 27.3) | `e2e/coach.spec.ts`; `e2e/stats.spec.ts`; `e2e/web.spec.ts`; `ui/StatsPage.test.tsx`; `e2e/mobile.spec.ts`; `ui/MobileApp.test.tsx` |
| Coaching kickoff | ➖ | ➖ | ✅ | ✅ | Desktop ✅ top-bar "Kick off your Season" opens the coaching kickoff dialog (Later/Start, 4 steps, sync blocks, first Compass assessment, CTA hidden when complete); season planner remains on the Season page; web ◐ shared desktop shell, no web E2E; mobile ➖ (companion scope) | `e2e/coach-depth.spec.ts`; `e2e/season.spec.ts`; `ui/CoachDepth.test.tsx`; `core/kickoff.test.ts`; GTD-334 |
| Brain dump (voice / type / photo / screenshot → tasks) | ✅ | ✅ | ✅ | ✅ | Desktop ✅ text, screenshots and voice dictation saved with a Journal entry; text/dictation → tasks; no desktop OCR (GTD-330); web ✅ text → tasks (web.spec), highlights/chips in the mobile shell (mobile.spec); Android ✅ typed/spoken text → drafts with goal/estimate/deadline chips and highlighted spans → tasks, share-sheet text, photos/screenshots read on device with ML Kit OCR and fed to the parser, no-text/unavailable/error keeps the image as a journal attachment; iOS ✅ shared drafts/chips/highlights, shared text + image → on-device Vision OCR, simulator E2E verified (iPhone 18 Pro, iOS 27.3) | `e2e/journal.spec.ts`; `e2e/web.spec.ts`; `e2e/mobile.spec.ts`; `ui/MobileApp.test.tsx`; `ui/components/journal/BraindumpPanel.test.tsx`; `android-emulator-e2e.mjs`; `OcrPayloadTest.java`; `ios-simulator-e2e.mjs`; renders GTD-330 |
| Focus sessions (timer, pause/resume, subtasks, complete, energy check, block time update) | ✅ | ✅ | ✅ | ✅ | Desktop ✅; web ✅ start/pause/resume/finish (web.spec); Android ✅ start from block/task, ring + clock, subtasks, pause/resume, complete, summary, blocking chip; iOS ✅ shared focus screen + Live Activity sync, simulator E2E verified (iPhone 18 Pro, iOS 27.3) | `e2e/focus.spec.ts`; `e2e/web.spec.ts`; `e2e/mobile.spec.ts`; `ui/MobileApp.test.tsx`; `android-emulator-e2e.mjs` |
| Live Activity / lock-screen timer | ✅ | ➖ | ➖ | ➖ | iOS ◐ Live Activity (lock screen + Dynamic Island) with timer/task, Pause/End intents, deep link, ends immediately with 15-min dismissal; simulator sync verified, lock-screen rendering not exercised | `FocusLiveActivity.swift`; `LiveActivityController.swift`; `SuperfocusKitChecks`; `e2e/mobile.spec.ts`; GTD-276 |
| Home-screen widgets (Schedule, Progress today, Habit, Habit grid, Quick actions) | ✅ | ✅ | ➖ | ➖ | Android ✅ 4 providers registered and updated from the widget snapshot, dark colors, distinct previews, target sizes (Schedule 4×3 for the 48 dp Focus button), Schedule deep link to next block, Habit row opens the habit and check toggles it, boundary refresh skipping completed items, app shortcuts; launcher rendering not exercised; iOS ◐ 5 WidgetKit widgets (Schedule, Progress today, Habit, Habit grid, Quick actions) with deep links, interactive links, dark mode, multiple sizes, Dynamic Type, boundary refresh, full-day schedule items; snapshot sync verified in simulator; home-screen rendering not exercised | `android-emulator-e2e.mjs`; `WidgetUpdater`; `SuperfocusWidgets.swift`; `WidgetPlanner.swift`; `SuperfocusKitChecks`; `core/mobile.test.ts`; `e2e/mobile.spec.ts`; GTD-276 |
| Mobile notifications (pre-block reminders, tap to open) | ✅ | ✅ | ➖ | ✅ | Desktop ✅ reminders + report notices (weekly/season/meeting/writing open `/coach?report=<id>` with "View report"); web ➖; Android ✅ AlarmManager + ReminderReceiver, split permission request with explanation, Start focus/Snooze/Dismiss actions (snooze recomputes body, uses exact alarms when allowed and survives reschedules), no alarms while permission is denied, ongoing focus-timer notification anchored to active elapsed time, exact-alarm rationale, timezone/DST reschedule, recurring reminders roll forward natively with deduped ids and keep the next occurrence beyond the 48-hour sync horizon, one-off snoozes survive syncs and are canceled when their block is deleted, private lock-screen visibility, opt-in report notifications on a separate Reports channel (immediate notification with dedupe/delivered ids, hide-details generic copy, tap opens `superfocus://report/<id>`); real alarm notification and action labels verified on emulator; report channel planner covered by JVM test, not exercised on emulator; tap-to-open-block and Start focus intents unit-tested in core, not tapped on emulator; quiet hours and in-app lock-screen visibility setting not built; iOS ◐ UNUserNotificationCenter reminders with Start focus/Snooze 5 min/Dismiss, quiet hours (persisted in the App Group and applied on native reschedule), hide-details on by default (generic title/body and snooze), Time Sensitive ≤1h with entitlement, timezone/significant-time reschedule, recurring roll-forward, opt-in report notifications (1 s local notification with dedupe/removal, hide-details generic copy, tap opens report URL); simulator scheduling verified (3 pending reminders, quiet-hours skip, hide-details copy); report planner covered by Swift checks, report notification display/tap not exercised in simulator; lock-screen rendering not exercised | `e2e/focus.spec.ts`; `e2e/coach-depth.spec.ts`; `e2e/mobile.spec.ts`; `android-emulator-e2e.mjs`; `core/mobile.test.ts`; `core/mobileReports.test.ts`; `ui/MobileApp.test.tsx`; `ReminderTimeTest`; `ReportNotificationPlannerTest`; `NotificationController.swift`; `ReminderPlanner.swift`; `ReportNotificationPlanner.swift`; `SuperfocusKitChecks`; GTD-276 / GTD-334 |
| Focus music | ❓ | ❓ | ✅ | ✅ | Desktop ✅; web ◐; mobile ⬜ (no mobile music controls) | `e2e/focus.spec.ts`; GTD-276/278 |
| Pomodoro (25/5, 50/10, 90/15, custom) | ❓ | ❓ | ✅ | ✅ | Desktop ✅; web ◐; Android ◐ break rhythm presets on the focus screen (shared core); iOS ◐ break rhythm presets on the focus screen (shared core) | `e2e/focus.spec.ts`; `ui/MobileApp.test.tsx`; `core/focus.test.ts` |
| Slack status during focus | ✅ | ✅ | ✅ | ✅ | ⬜ | GTD-329 |
| Distraction Blocking — phone app blocking | ✅ | ✅ | ➖ | ➖ | Android ✅ AccessibilityService + overlay, block/allow lists, split permissions with pre-Accessibility/overlay disclosures, light/dark overlay, focusable overlay traps Back, pause from overlay verified on emulator and overlay re-show is suppressed briefly after Pause/End (End uses the same internal receiver, not tapped); overlay fallback activity when overlay permission is missing not exercised; iOS ◐ Screen Time flow (Notifications + Screen Time access rows, Family Controls disclosure, FamilyActivityPicker, selection counts, Clear selection), ManagedSettings shields only during active unpaused focus (block list, or allow mode shielding every app except selected apps), entitlement read from the provisioning profile (simulator treats it as present), authorization-gated shields; system picker/authorization and a real blocked app not exercised | `ui/MobileApp.test.tsx`; `e2e/mobile.spec.ts`; `android-emulator-e2e.mjs`; `BlockingPolicyTest`; `ScreenTimeController.swift`; `BlockingScreen.tsx`; GTD-276 |
| Distraction Blocking — website blocking | ❓ | ❓ | ✅ | ✅ | Desktop ✅ hosts + MV3 extension; web ➖ (desktop main only); mobile ➖ | `e2e/blocking.spec.ts`; loading the extension in a real browser not exercised |
| Distraction Blocking — desktop app blocking | ➖ | ➖ | ➖ | ✅ | Desktop ✅; web ➖; mobile ➖ | `e2e/blocking.spec.ts` |
| Distraction Blocking presets (block/allow, locks, unlock rules) | ✅ | ✅ | ✅ | ✅ | Desktop ✅; web ◐ settings UI only (no enforcement); Android ◐ block/allow mode + app lists (desktop presets/locks/unlock rules stay desktop); iOS ◐ block/allow mode + Screen Time selection (allow mode shields every app except selected apps; categories/websites ignored in allow mode; desktop presets/locks/unlock rules stay desktop) | `e2e/blocking.spec.ts`; `ui/BlockingSettings.test.tsx`; `ui/MobileApp.test.tsx` |
| Top Thing (one task/block per day; optional preset lock) | ❓ | ❓ | ✅ | ✅ | Desktop ✅; web ◐ UI only (no lock enforcement); mobile ⬜ | `e2e/blocking.spec.ts`; `ui/TopThing.test.tsx` |
| Attention Budget (daily allowances; +5 min) | ❓ | ❓ | ✅ | ✅ | Desktop ✅; web ◐ settings UI only (no tracking); mobile ⬜ | `e2e/blocking.spec.ts`; `core/budget.test.ts` |
| Reality Tracking / Focus Quality Score | ➖ | ➖ | ➖ | ✅ | Desktop ✅ local capture pipeline (fake helper in E2E), privacy blocklist, reality lane, idle fill, focus quality breakdown, delete stored data; web ➖; mobile ➖; chunks stay local (accepted difference: no server upload) | `e2e/reality-tracking.spec.ts`; `e2e/mechanics.spec.ts`; `ui/RealityTracking.test.tsx`; `main/trackingCapture.test.ts`; `core/tracking.test.ts`; GTD-328 |
| Meetings Coach (Fathom / Granola / Grain transcripts → reports) | ✅ | ✅ | ✅ | ✅ | Desktop ✅ paste a transcript locally (summary, speakers/turns/decisions/action items, action item → task, coaching-loop grades); Fathom/Grain/Granola/Zoom connectors show the unavailable message pointing to Integrations (GTD-329); mobile ✅ report sheet (action items → tasks, start a coaching loop from a report) + opt-in report notifications; web ◐ shared shell | `e2e/coach-depth.spec.ts`; `core/reports.test.ts`; `ui/CoachDepth.test.tsx`; `e2e/mobile.spec.ts`; `ui/MobileApp.test.tsx`; GTD-329 / GTD-334 |
| Writing Coach (Gmail / Slack sources → reports) | ✅ | ✅ | ✅ | ✅ | Desktop ✅ paste a document locally (hedges, asks, coaching-loop grades, recommendations, report notice); Gmail/Slack connectors show the unavailable message pointing to Integrations (GTD-329); mobile ✅ report sheet (action items → tasks, start a coaching loop from a report) + opt-in report notifications; web ◐ shared shell | `e2e/coach-depth.spec.ts`; `core/reports.test.ts`; `ui/CoachDepth.test.tsx`; `e2e/mobile.spec.ts`; `ui/MobileApp.test.tsx`; GTD-329 / GTD-334 |
| Loops (scheduled / on-demand coach routines) | ❓ | ❓ | ✅ | ✅ | Desktop ✅; web ◐; mobile ⬜ | `e2e/toolkit.spec.ts` |
| Connectors (Gmail, Slack, Notion, Linear, Asana, Google Drive) | ❓ | ❓ | ✅ | ✅ | ⬜ | GTD-329 |
| MCP connector | ➖ | ➖ | ✅ | ✅ | ⬜ | GTD-329 |
| Calendar sync (Google, Outlook, Apple/iCloud, ICS; import/export) | ✅ | ✅ | ✅ | ✅ | Desktop 🟡 read-only `.ics`; sync ⬜; web ◐; mobile ⬜ | `e2e/toolkit.spec.ts`; GTD-329 |
| Integrations setup (Slack, Zoom, Fathom, Granola, Grain, Todoist/Google Tasks, ICS) | ➖ | ➖ | ✅ | ✅ | Desktop 🟡 local-first dialogs; real ⬜; web ◐; mobile ➖ | `e2e/toolkit.spec.ts`; GTD-329 |
| Chrome extension website blocking | ➖ | ➖ | ✅ | ✅ | Desktop ✅ generated MV3 extension; web ➖; real browser load not exercised | `e2e/blocking.spec.ts`; `main/websiteBlocker.test.ts` |
| Global shortcuts / floating timer / tray / block reminders / auto-update / open at login | ➖ | ➖ | ➖ | ✅ | Desktop 🟡 all but auto-update; web ➖; mobile ➖ | `e2e/shortcuts.spec.ts`; `e2e/focus.spec.ts`; GTD-333 |
| Account deletion (30-day restore window) | ✅ | ✅ | ✅ | ✅ | ⬜ | GTD-337 |
| Billing / plan purchase / plan change | ➖ | ➖ | ✅ | ✅ | ⬜ | GTD-337 |
| Referral ("Give a month, get a month") | ❓ | ❓ | ✅ | ✅ | Desktop 🟡 placeholder tab; real ⬜; web ◐; mobile ⬜ | `e2e/settings.spec.ts`; GTD-337 |
| Spark 2027 bundle | ➖ | ➖ | ✅ | ✅ | ⬜ | GTD-337 |
| Waitlist | ➖ | ➖ | ✅ | ✅ | ⬜ | GTD-337 |
| Sandbox / demo routes | ➖ | ➖ | ✅ | ✅ | ⬜ | GTD-333 |

Mobile-only rows (Live Activity, widgets, phone app blocking, mobile notifications, mobile auth handoff, share sheet) are tracked in GTD-276 (iOS) and GTD-278 (Android). The Android companion is built in GTD-278: the shared web build switches to the mobile companion shell below 768 px and on Capacitor platforms (`e2e/mobile.spec.ts` at 390×844), and the debug APK is exercised on an Android 15 emulator (`android-emulator-e2e.mjs`) including the share sheet, deep links, a real reminder notification, widget provider registration and the AccessibilityService overlay. The iOS companion is built in PR #14 (GTD-276): the shared mobile UI plus an iOS native overlay (notifications, WidgetKit widgets, Live Activity, Screen Time flow, share extension, App Intents, speech, haptics, deep links, swipe-back, safe areas, Dynamic Type) and a simulator E2E script; the simulator run and side-by-side renders are pending Xcode on the build Mac and GitHub Actions is disabled (no minutes).

## Screens and interactions covered by E2E

Every product screen, route, modal, popover and overlay window has at least one Playwright `_electron` test (or the web-build Chromium test). The internal `/design` route (design-system reference page, not linked from the app) has no E2E test:

| Screen / surface | E2E coverage |
| --- | --- |
| Main shell: rail, top bar, view switcher, right panel, user menu, theme, toasts | `shell.spec.ts`, `mechanics.spec.ts`, `shortcuts.spec.ts` |
| Calendar Day / Week / Month, all-day row, Stack, protected time, sleep shading, now line | `shell.spec.ts`, `calendar.spec.ts`, `mechanics.spec.ts` |
| Block detail panel | `calendar.spec.ts`, `mechanics.spec.ts` |
| Tasks page, task detail, goals/milestones, Stack | `tasks.spec.ts` |
| Season page, planner, wrap, restart | `season.spec.ts` |
| Journal page, composer, brain dump, import/export | `journal.spec.ts` |
| Coach page, syncs, proposals, memory, settings, reports, Compass, kickoff, voice/images, live provider | `coach.spec.ts`, `coach-depth.spec.ts` |
| Toolkit page, integrations, extensions, loops | `toolkit.spec.ts` |
| Settings modal: General, Coach, Import tasks, Desktop app, Download apps, Refer a friend, Legal, Distraction Blocking, Attention Budget, Top Thing | `settings.spec.ts`, `blocking.spec.ts`, `mechanics.spec.ts` |
| Onboarding welcome/profile/plan/tour, walkthrough | `onboarding.spec.ts` |
| Focus page, focus bar, focus history | `focus.spec.ts`, `mechanics.spec.ts` |
| Stats page: periods, coach read, focus score trend/history, quality, energy, where time went, habits, Customize, empty state | `stats.spec.ts`, `web.spec.ts` |
| Floating timer: bubble, card, expanded | `focus.spec.ts`, `mechanics.spec.ts` |
| Focus summary dialog | `focus.spec.ts`, `mechanics.spec.ts` |
| Reality Tracking: lane, breakdown card, idle fill dialog, Settings → Desktop privacy blocklist/permissions/delete, Focus summary breakdown | `reality-tracking.spec.ts`, `RealityTracking.test.tsx` |
| Spotlight: task, journal, coach | `focus.spec.ts`, `shortcuts.spec.ts` |
| Reminder window: block reminder, notice, priming, budget heads-up, report notice CTA | `focus.spec.ts`, `mechanics.spec.ts`, `coach-depth.spec.ts` |
| Shield window: lock, reason, timed unlock, hold, budget, focus, Top Thing | `blocking.spec.ts`, `mechanics.spec.ts` |
| Keyboard shortcuts dialog | `shortcuts.spec.ts`, `onboarding.spec.ts` |
| Persistence across restart | `persistence.spec.ts`, `focus.spec.ts`, `tasks.spec.ts` |
| Web build in Chromium | `web.spec.ts` |

## Gaps and tickets

Gap tickets filed from this verification (Linear project Hyperfocus, state Someday):

- **GTD-328** — Reality Tracking: screen-capture pipeline, privacy blocklist and reality lane data. **Implemented in GTD-328** (see P1-18 and the calendar reality lane row; local-first: chunks are composited and stored on this computer rather than uploaded).
- **GTD-329** — Integrations and connectors: calendar sync, Slack, meetings, writing coach, MCP and API.
- **GTD-330** — Journal: photos, voice dictation, rich-text editor and the remaining import sources. **Implemented in GTD-330** (see the P0-8 and mobile Journal/Brain dump rows).
- **GTD-332** — Subtasks: nesting, detaching and block-scoped subtasks.
- **GTD-333** — OS integration and updates: auto-update, deep links, single instance, app menu, analytics, seasonal extras.
- **GTD-334** — Coach depth: voice, images, meeting and writing reports, compass energy insights, live LLM. **Implemented in GTD-334** (see P1-14, P1-15 and the Coach/Meetings/Writing/Notifications rows; external connectors remain GTD-329).
- **GTD-335** — Calendar and block editing depth: copy/paste, undo/redo, recurrence scopes, drag modifiers, context menu, display toggles, protected-time scope, ritual blocks, planning prompts.
- **GTD-336** — Top Thing and blocking polish: photo attachments, goal presets, Lock now, post-unlock feedback, phone-app budget items, system heads-up.
- **GTD-337** — Auth, accounts, growth and paywall (local-first follow-up).

Platform tickets (not built yet):

- **GTD-275** — macOS app: packaged unsigned app verified side by side in this pass; Developer ID signing + notarization and a release feed remain (needs Jerrison's words).
- **GTD-276** — iOS companion app (HYPE-3 §2 mobile rows; comment added with the gap list).
- **GTD-277** — Windows app (Windows helper not implemented; UI and controller are platform-gated).
- **GTD-278** — Android companion app (HYPE-3 §2 mobile rows; comment added with the gap list).

Accepted differences (documented in `docs/verification/mechanics.md`):

- Music stations are 7 generative WebAudio stations (no copied mp3 drums or office loop).
- Coach 70 % / 40 % thresholds are local rules (the original computes them server-side); the 6-task plan-my-day cap is implemented locally.
- Five-minute budget heads-up is an in-app reminder notice, not an OS notification.
- Allowlist presets do not block websites (only blocklist presets and budgets are written to hosts/extension rules).
- `.ics` `RRULE` is read as its first occurrence; timezone preference is stored but scheduling uses the system timezone; same-day exports share a date-only filename.
- Tasks and Journal are full pages in the clone; the original shows them as side panels beside the calendar.
- Meeting/writing report providers (Fathom, Grain, Granola, Zoom, Gmail, Slack) are external connectors tracked in GTD-329; pasting a transcript or document works locally, and the external options show what needs connecting.
- Compass energy insights and check-ins run locally from block/focus ratings; the original computes some of this server-side.

Verification gaps (not automated; listed in README):

- Real OS-level hiding/closing by the native `sffocuswatch` helper (Swift source and `--dry-run` verified; E2E uses a fake helper).
- Real `/etc/hosts` administrator prompt and loading the generated extension in a real browser.
- Audible audio output, OS notification banners, tray icon pixels, global shortcuts when another app owns the chord.
- Real third-party LLM/transcription providers with live credentials (the live provider path is tested against a local fake OpenAI-compatible endpoint), real third-party integrations, OS login-item registration, actual screen recording/accessibility capture.
- Windows and iOS runtime (CI builds them; only macOS runs the desktop Electron E2E suite; Android runtime is covered by the emulator E2E job through the WebView CDP connection and adb).
- Android widget rendering on a launcher, the overlay fallback activity when overlay permission is missing, iOS Screen Time blocking, and real speech-recognition audio.
