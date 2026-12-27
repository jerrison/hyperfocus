# Superfocus Clone

A private, local-first clone of [Superfocus](https://www.superfocus.me/) for macOS, Windows, Android, and iOS. Every screen, flow, and mechanic is reproduced; all data stays on the device. There are no Superfocus servers and no login.

This repository is the shared foundation (GTD-274) plus three feature slices: the local store with sample data, the main app shell (top bar, resizable navigation rail, right panel, coach bar, toasts), and the Day / Week / Month calendar (GTD-284); the Tasks page, goals/support areas/Inbox, milestones (including the calendar all-day row), and the Season lifecycle with planning, wrap, and restart (GTD-285); and the desktop focus experience (GTD-286): focus timer and pomodoro, the floating timer window, tray controls, the Quick Schedule spotlight, block reminders and notices, and generative focus music. Feature screens and platform builds land in GTD-275–279 and GTD-282–286.

## Stack

- **Shared UI** (`packages/ui`): React 19 + TypeScript + Vite, TanStack Router, TanStack Query, Radix UI, Hugeicons, sonner toasts, Tailwind v4 with oklch CSS custom-property tokens, Zustand (persisted UI state), zod, date-fns.
- **Desktop** (`apps/desktop`): Electron + electron-vite + electron-builder for macOS and Windows; JSON file store in the main process; Playwright `_electron` E2E suite.
- **Mobile** (`apps/mobile`): Capacitor wrapper around the shared web build for Android and iOS (companion app scope).
- **Core** (`packages/core`): zod domain model, branded IDs, storage adapter interface, in-memory / localStorage / JSON-file adapters, recurrence expansion, focus score, sample data, and typed collections.
- **Tooling**: pnpm workspaces, TypeScript 6, ESLint 10 + typescript-eslint, Vitest 5 + Testing Library, Playwright, GitHub Actions.

## Repository layout

```
.
├── GLOSSARY.md                 # domain language (no implementation details)
├── docs/adr/                   # 0001–0008 decisions
├── packages/
│   ├── core/                   # domain model + local data layer
│   │   └── src/
│   │       ├── ids.ts          # branded UUID schemas + factories
│   │       ├── domain.ts       # Season, Goal, Task, Subtask, Milestone, SeasonPlan, Block, FocusSession, JournalEntry, CalendarSettings
│   │       ├── date.ts         # date keys, week/month math, minute helpers
│   │       ├── recurrence.ts   # RRULE subset (daily/weekly/weekdays/weekends) + exceptions, counts, descriptions
│   │       ├── tasks.ts        # task factories, ordering, goal progress, complete/reopen/move/delete, Stack helpers, goal duplicate/delete
│   │       ├── seasons.ts      # season naming/day info, plan drafts, follow-ups, manifesto, apply plan/handoff, recap
│   │       ├── focusScore.ts   # focus score formula from the original
│   │       ├── focus.ts        # focus sessions, pomodoro phases, focus quality, history
│   │       ├── focusStore.ts   # focus commands over the local store (sessions, settings, music, notices)
│   │       ├── commands.ts     # executeFocusCommand dispatcher
│   │       ├── desktop.ts      # desktop snapshot, tray title/menu, widget/spotlight/reminder geometry, shortcuts
│   │       ├── reminders.ts    # block reminder candidates, phases, CTAs, budget heads-up
│   │       ├── spotlight.ts    # Quick Schedule natural-language parser
│   │       ├── music.ts        # music stations, tracks, chime styles
│   │       ├── seed.ts         # sample data (Winter 2026 season) + ensureSampleData
│   │       ├── storage.ts      # StorageAdapter interface + MemoryStorageAdapter
│   │       ├── localStorage.ts # localStorage adapter (web/mobile)
│   │       ├── jsonFileStorage.ts # atomic JSON file adapter (desktop main)
│   │       ├── collection.ts   # schema-validated collection repository
│   │       └── store.ts        # createLocalStore(adapter)
│   └── ui/                     # shared React UI shell + design tokens
│       ├── web/                # standalone web entry (Capacitor webDir)
│       └── src/
│           ├── styles/         # tokens.css (light + dark), fonts.css, base.css, index.css
│           ├── assets/fonts/   # fonts extracted from Superfocus 1.11.2
│           ├── audio/          # MusicEngine (WebAudio stations, brown noise, chimes), MusicProvider
│           ├── focus/          # FocusContext (desktop bridge or local-store focus clock)
│           ├── components/
│           │   ├── shell/      # TopBar, NavRail, RightPanel, CoachBar, Toaster, popovers
│           │   ├── calendar/   # CalendarPanel, TimeGrid, MonthGrid, AllDayRow, BlockCard, BlockDetail, FocusScoreCard
│           │   ├── focus/      # FocusBar, FocusSessionCard, FocusSummary, FocusSummaryDialog, FocusRing, PomodoroControls, MusicControls
│           │   ├── windows/    # MiniWindow, ReminderWindow, SpotlightWindow, ShieldWindow
│           │   ├── goals/      # GoalDialog, Duplicate/Delete dialogs, GoalMenu, useGoalActions
│           │   ├── tasks/      # TaskDetail, StackSection, MilestoneList
│           │   ├── season/     # PlanSeasonFlow, SeasonWrapFlow, RestartSeasonDialog
│           │   └── ui/         # IconButton, Popover, ProgressBar, ToggleRow, Modal
│           ├── data/           # TanStack Query hooks over the local store
│           ├── lib/            # calendar layout math, goal colors, icons, bridge storage, block actions, formatting
│           ├── state/          # persisted UI store (view, date, rail, theme, filters, task/season UI state)
│           ├── pages/          # Calendar, Season, Tasks, Focus, Journal, Coach, Toolkit, Design
│           ├── router.tsx      # TanStack Router route tree
│           └── App.tsx         # QueryClient + LocalStore + sample-data bootstrap
├── apps/
│   ├── desktop/                # Electron shell (5 renderer windows)
│   │   ├── electron.vite.config.ts
│   │   ├── electron-builder.yml
│   │   ├── e2e/                # Playwright _electron suite (shell, calendar, tasks, season, persistence, focus)
│   │   └── src/
│   │       ├── main/           # app lifecycle, windows, focus engine, tray, reminders, spotlight, widget, shortcuts, IPC, JSON store
│   │       ├── preload/        # contextBridge: window.superfocus (storage, snapshot, commands, widget/spotlight/reminder bridges)
│   │       ├── shared/         # bridge, IPC channel and window-kind contracts
│   │       └── renderer/       # index.html + mini/, reminder/, shield/, spotlight/
│   └── mobile/                 # Capacitor wrapper (Android + iOS)
├── .github/workflows/ci.yml    # quality, macOS, Windows, Android, iOS jobs
├── package.json                # root scripts
├── pnpm-workspace.yaml
├── tsconfig.base.json
├── eslint.config.js
└── vitest.config.ts
```

## Commands

Run from the repository root. Requires Node >= 24 and pnpm 12.31.0.

| Command | What it does |
| --- | --- |
| `pnpm install` | Install workspace dependencies. |
| `pnpm dev` | Run the Electron desktop app in dev mode (downloads the Electron binary on first run). |
| `pnpm dev:web` | Run the shared UI in a browser with Vite. |
| `pnpm typecheck` | Typecheck the root config and every workspace package. |
| `pnpm lint` | ESLint across the repo. |
| `pnpm test` | Vitest across `packages/core` and `packages/ui` (unit + component tests). |
| `pnpm test:e2e` | Build the app and run the Playwright `_electron` E2E suite against the built desktop app. |
| `pnpm build` | Build the shared web bundle (`packages/ui/dist/web`) and the Electron app (`apps/desktop/out`). |
| `pnpm build:web` | Build only the shared web bundle. |
| `pnpm --filter @superfocus/desktop package:mac` | Build a macOS DMG/ZIP with electron-builder (unsigned unless signing env is set). |
| `pnpm --filter @superfocus/desktop package:win` | Build a Windows NSIS installer with electron-builder. |
| `pnpm --filter @superfocus/desktop package:dir` | Build an unpacked app for the current platform. |
| `pnpm --filter @superfocus/mobile build:web` | Build the shared web bundle for Capacitor. |
| `pnpm --filter @superfocus/mobile add:android` | Generate `apps/mobile/android` (needs Android Studio/SDK to build). |
| `pnpm --filter @superfocus/mobile add:ios` | Generate `apps/mobile/ios` (needs Xcode to build). |
| `pnpm --filter @superfocus/mobile sync` | Copy the web build into the generated native projects. |

## Desktop windows

The original desktop app has five renderer windows. The scaffold keeps one shared renderer build with five HTML entry points, all rendered from `@superfocus/ui`:

| Window | Entry | Size / behavior |
| --- | --- | --- |
| Main | `src/renderer/index.html` | 1440×900 default, min 800×600; full app shell with routes, focus bar, summary dialog and local spotlight fallback. |
| Mini (floating timer) | `src/renderer/mini/index.html` | 320×96 default (min width 320, max 600, height measured by content); frameless, transparent, always on top; collapses to a 68 px bubble in mini mode and expands on hover. |
| Reminder | `src/renderer/reminder/index.html` | 380 px wide, min height 96; frameless, transparent, top-right 24 px margin, pushed below the floating timer when they overlap. |
| Shield | `src/renderer/shield/index.html` | 420×340; centered horizontally, one third down the display (placeholder for GTD-282). |
| Spotlight | `src/renderer/spotlight/index.html` | 480×140 initial, min height 88, max width 900 (coach mode widens to 720); top 24% of the display; hides on blur unless pinned. |

`src/main/windows.ts` creates the main window, shield and overlay windows; `src/main/widget.ts`, `spotlight.ts` and `reminderWindow.ts` own the floating timer (position persisted in `floating-window-state.json`, 120 ms hover poll with 8 px margin, 68 px bubble, 16 px card inset), the spotlight (1 s reveal fallback, `ready(openId)` handshake, pinned blur behavior) and the reminder window (600 ms reveal fallback, top-right placement). `src/main/focusEngine.ts` ticks the focus session every second (auto-break, chimes, snapshot broadcast, summary ownership), `src/main/tray.ts` renders the macOS tray title (` mm:ss · task`, 22-character task cap), tooltip and menu from `buildTrayMenuTemplate`, `src/main/reminderScheduler.ts` drives block reminders, notices and budget heads-ups, and `src/main/shortcuts.ts` registers the global shortcuts best-effort. `src/main/runtime.ts` wires them together and `src/main/index.ts` registers the IPC channels (`storage:*`, `desktop:*`, `spotlight:*`, `reminder:*`). The preload exposes `window.superfocus` with storage, snapshot/command, navigation, chime, budget, tray diagnostics and the widget/spotlight/reminder bridges.

The main process sets `userData` to `<appData>/superfocus-clone`, so the clone never reads or writes the original app's `~/Library/Application Support/Superfocus` data. The scaffold uses appId `me.superfocus.clone` and productName `Superfocus Clone` so it can coexist with the installed original; final branding is a GTD-275 decision.

## Mobile companion scope

The mobile app is a companion to the desktop client, not the full client: Calendar (Day, 3 Days, Week, Month), My tasks, Coach, Journal, Stats, Brain dump, Start Focus, notifications, home-screen widgets, and on-phone app blocking. Full planning surfaces (season planning, coaching kickoff, calendar connections, Toolkit setup) stay on desktop/web. See `apps/mobile/README.md`.

## Design system

- **Tokens**: `packages/ui/src/styles/tokens.css` carries the light and dark oklch custom properties extracted from Superfocus 1.11.2 (`out/renderer/assets/styles-BXWEF4Ah.css`), plus layout tokens from `MECHANICS.md` / HYPE-2 (calendar hour height 72 px, time column 64 px, focus bar 44 px, window minimums, shield/spotlight/floating-timer widths). `src/styles/index.css` maps them into Tailwind v4 via `@theme inline`.
- **Fonts**: Public Sans, Geist Sans, Geist Mono, Stack Sans Headline/Text, IBM Plex Serif, Instrument Serif, and Caveat are extracted from the original app bundle into `packages/ui/src/assets/fonts/` and declared in `src/styles/fonts.css`.
- **Icons**: `lucide-react` is the placeholder icon set; the final icon inventory (Hugeicons in the original) is a follow-up.
- **Living style guide**: the `/design` route in the UI shell shows color, typography, radii, and layout tokens.

## Local data layer

`packages/core` defines the domain model with zod schemas and branded IDs: `Season`, `Goal` (season, support, inbox), `Task`, `Subtask`, `Milestone`, `SeasonPlan`, `Block`, `FocusSession` (pomodoro, pauses, quality, reflection, assessment, summary dismissal), `FocusSettings`, `ReminderSettings`, `MusicSettings`, `DesktopSettings`, `Notice`, `JournalEntry`, and `CalendarSettings`. `StorageAdapter` is the persistence boundary (`get`, `put`, `delete`, `list`, `clear` over named collections: `seasons`, `goals`, `milestones`, `tasks`, `subtasks`, `seasonPlans`, `blocks`, `focusSessions`, `focusSettings`, `reminderSettings`, `musicSettings`, `desktopSettings`, `notices`, `journalEntries`, `settings`). `createLocalStore(adapter)` returns schema-validated collections.

Three adapters ship today:

- `JsonFileStorageAdapter` (desktop main process): writes `<userData>/store.json` atomically (temp file + rename) through a serialized write chain. On macOS `userData` is `~/Library/Application Support/superfocus-clone/store.json`; the clone never touches the original app's `~/Library/Application Support/Superfocus`.
- `LocalStorageAdapter` (web/mobile): one JSON document under `superfocus-clone:store:v1`.
- `MemoryStorageAdapter`: used by unit and component tests.

On first launch `ensureSampleData(store, today)` seeds the Winter 2026 sample season (7 goals, 4 milestones, 9 tasks, 4 subtasks, 11 blocks, 1 focus session, 1 journal entry) relative to today's week. It is idempotent: a store that already has a season is left alone, so restarts never duplicate data.

## What works today (GTD-284 + GTD-285 + GTD-286)

- **Main shell**: 44 px top bar (collapse-rail button, Day/Week/Month switch, "Kick off your Season", Help, Download mobile app, Focus score popover), resizable and collapsible navigation rail (224 px default, 180–360 px drag, 56 px collapsed; season goals, support areas, inline add, goal filter, user menu with theme toggle, Help, Settings), right panel (focus score card + block detail in Day view), 38 px coach bar, sonner toasts.
- **Calendar**: Day / Week / Month views matching the original's layout — 64 px time column, 72 px hour height, 24-hour grid, sleep shading, today tint, now line with time pill, all-day row (collapsible), reality lane in Day view (planned task chips above the now line, placeholder below), overlapping blocks in 25% lanes, protected time drawn full-width behind blocks with dashed border and hatching, month grid with block counts.
- **Blocks**: double-click an empty column to create a 1-hour block; drag to move (0.25 h snap, 5 px threshold, cross-day in Week view); drag the top/bottom handle to resize (15-minute minimum); complete/reopen from the card or Block detail; edit title, type (Task/Event/Protected), goal, start/end, notes, all-day, and delete in Block detail; recurring blocks split into a single-day exception when moved, resized, completed, or deleted ("this occurrence"), or delete the whole series.
- **Protected time**: show/hide, "Move blocks with protected time" (dragging a protected block carries the blocks inside it), and the reality-lane toggle in Day view.
- **Focus score**: the original's formula (completed minutes ÷ planned minutes over counted blocks and planned tasks, excluding protected, all-day, and excluded blocks) shown in the right panel, the top-bar popover, and updated live as blocks and planned tasks are completed.
- **Persistence**: blocks, tasks, goals, calendar settings, and the UI state (view, theme, rail width, right panel) survive a restart; sample data is not reseeded.
- **Keyboard shortcuts**: `D` / `W` / `M` switch views, `T` jumps to today, `←` / `→` move by day/week/month, `Esc` clears the selection, `Cmd/Ctrl+B` toggles the right panel.
- **Tasks page**: tasks grouped by season goal, support area, and Inbox with open-task counts and milestone progress; inline add task per group; task rows with complete/reopen, habit badge, recurrence badge, estimate, deadline, milestone, and subtask progress; Show completed filter; multi-select bulk actions (complete, reopen, add/remove Stack, move to goal, delete); today's Stack with reorder, complete, and remove; Task detail panel with title, complete/reopen, goal, milestone, estimate, deadline, recurrence presets and custom rule (interval, unit, weekdays, occurrences), habit toggle, Add/Remove Stack, notes, subtasks (add, rename, complete/reopen, reorder, delete), and delete task. Deleting a task (from the detail or in bulk) also deletes its subtasks and linked calendar blocks. Non-habit recurring tasks stay open ("Repeats — recurring tasks stay open") and cannot be completed from the calendar either; habits stay visible when done today, count as open again the next day (in the task list, Stack, group counts, calendar chips, and goal duplication), and are excluded from the focus score; calendar deadline and Stack chips hide a habit completed today on every day's column so a click never undoes today's completion. Choosing "Custom…" opens the custom recurrence editor with the task's current rule (defaulting to Monday when there is none) without saving a new one until a field changes; biweekly single-weekday rules read "Every 2 weeks on Monday".
- **Goals, support areas, and Inbox**: create, edit (name, kind, color, icon), duplicate (optionally with milestones and incomplete tasks/subtasks), reorder (Move up/down), archive, and delete goals from the Tasks and Season pages; deleting a goal moves its tasks and blocks to Inbox and deletes its milestones; archiving a goal hides it and its tasks, milestones, deadlines, and blocks from the Tasks page, Stack, and calendar until restored; archived goals can be restored or deleted from the Season page's "Show archived" section (with or without an active season).
- **Milestones**: per-goal milestone list with inline add, rename, due date, complete/reopen, reorder, and delete; deleting a milestone unlinks it from its tasks; open milestones appear in the calendar all-day row (Day view up to 4, Week view up to 2 plus "+N") and clicking one completes it.
- **Season page**: active season header with name, date range, Day X of Y progress, manifesto (signed by/at), season goals and support areas with task/milestone progress and goal actions, archived goals, and past seasons. Wrap season walks through five recap cards (manifesto, time by goal, tasks/blocks/focus sessions closed, focus minutes/best day/time of day, goal recap) and marks the season completed with a wrapped date; the header close button cancels the wrap without completing the season. Restart season lets you mark goals completed, keep/retarget/archive each goal, and choose whether the coach keeps what it knows, then continues into planning. Plan season is a seven-step flow (intro, duration 12/4/custom weeks, select existing goals and add new ones, ramble, follow-up questions, review/edit drafts and kinds, manifesto with signer name) that creates the active season starting on the day it is signed (even if a draft was resumed later) and demotes unselected non-archived season goals to support areas; signing and restart-continue ignore double clicks. The top-bar "Kick off your Season" opens the Season page and starts planning when there is no active season. Planning uses deterministic local rules for follow-up questions, goal drafts, and the manifesto draft (no server LLM).
- **Placeholders**: Toolkit and Journal routes render placeholder cards; the top-bar pills, coach bar, settings gear, and sync button show toasts for their follow-up tickets.
- **Focus timer (GTD-286)**: start focus from a block in Block detail, a task in Task detail, a Stack row, or the Focus page (today's blocks, planned tasks, open tasks); the 44 px focus bar shows the goal color, task title, clock (or `Break · mm:ss` / `+mm:ss` overtime) and pause/resume/finish controls; the right panel shows a live session card with progress ring, live focus quality ring and today's focused time. Pausing freezes the clock; resuming continues. Finishing marks the block completed, moves its start/end times to the session's start and actual focused duration (when "Update block times after focus" is on), and opens the session summary: focus quality score and band copy, focused/paused breakdown, "Finished this task?" (completes or reopens the task), "How did it feel?" (energizing/draining) with a reflection, "Was your focus well assessed?" (thumbs up, or thumbs down with feedback), and "Start next" for remaining blocks and planned tasks. Finishing a recurring block splits that day into a single completed occurrence and leaves the series untouched. Focus quality is computed locally as `round(100 × min(focused, planned) / (planned + paused))` (or `focused / (focused + paused)` when there is no planned duration) with bands at 90/70/50, where paused time counts manual pauses only — scheduled pomodoro breaks do not lower the score. The summary owner (main dialog or floating timer) persists across restarts, starting the next session dismisses the previous summary, and old ended sessions are migrated as dismissed so an upgrade never opens a stale summary. The Focus page shows today's finished time, session count, today's average quality, a 7-day history bar chart, today's finished sessions, pomodoro rhythm controls, music controls, and focus/reminder settings.
- **Pomodoro**: Off, 25/5, 50/10, and 90/15 rhythms from the Focus page or the tray; when the work phase ends the session pauses into a break automatically, plays the focus-end chime, counts down the break, plays the break-end chime, and runs into overtime (`+mm:ss`); the break is anchored to the end of the work stretch, so a delayed tick (sleep/wake) lands directly in overtime instead of starting a fresh break. "Skip break" / "Back to focus" resumes work with a fresh work phase.
- **Floating timer**: appears when focus starts ("Show floating timer when focus starts"), collapses to a 68 px bubble in mini mode and expands on hover, shows the task title (click opens the main window; overtime reads "Break over"), clock, progress bar, pause/resume, finish, expand/collapse, minimise/keep expanded, music toggle and station menu (closes on outside click or Escape), block-ended prompt ("Stop focus" / "Keep going"), subtasks (toggle, add, delete), and notes that flush on blur, finish, or task switch. Drag the header (or bubble) to move it and the right-edge handle to resize it between 320 and 600 px; position and width persist in `floating-window-state.json` and native resizes are tracked. Finishing from the widget shows the summary in the widget; finishing from the main window shows it in the main dialog and hides the widget. Only the main window owns audio, so the hidden widget never doubles music or chimes.
- **Tray**: macOS tray title ` mm:ss · task` (22-character task cap), tooltip, and menu with Pause/Resume/Finish, Focus on… (remaining blocks and planned tasks), Add task, Block reminders, Pomodoro submenu, auto-show and mini-mode checkboxes, Show/Hide floating timer for this session, Open Superfocus, version, and Quit. The tray ticks every second while active or counting a pomodoro phase. Closing the main window hides it to the tray; Open Superfocus or the dock icon brings it back with its state intact.
- **Quick Schedule spotlight**: global shortcut (best-effort) and in-app `Cmd/Ctrl+Shift+A` (task), `Cmd/Ctrl+Shift+J` (journal), `Cmd/Ctrl+Shift+C` (coach), `Cmd/Ctrl+Shift+F` (toggle floating timer); the spotlight window parses natural-language tasks (today/tonight/tomorrow/next week/weekdays/next weekday/in N days/in N hours/minutes/month-day/day-month/ISO/M/D/at times/noon/midnight/morning/afternoon/evening/for durations/#goal/due by|due|by, including "at 2pm on friday" and "friday by 2pm"; invalid calendar dates are ignored and "tonight" rolls to tomorrow after 8pm), previews the parsed title/when/goal, suggests goals for `#` tokens (arrow keys + Enter), creates the task and timed block, opens the created block in the main window ("Open in Superfocus"), adds journal notes, and hands coach prompts off to the Coach page. It pins itself while a draft is present so clicking away does not lose it, and uses goals and today's schedule pushed by the main process (recurring occurrences included). `Tab` cycles modes, `Esc` hides. In the browser build the same spotlight opens as a modal from the shortcuts and invalidates the app's queries.
- **Reminders and notices**: first launch primes notifications with a "Reminders are on" notice; block reminders appear in the top-right reminder window within the lead time (default 2 minutes; 0/1/2/5/10 minutes configurable), show countdown/"Starts now"/"Started N min ago" with a progress bar, and offer Start focus (or Start for sync blocks) and Dismiss; dismissing persists per block occurrence and rolls over daily; only the block in focus is suppressed (other blocks of the same task still remind). Notices (meeting/writing reports, coach reminders, budget, system) queue behind block reminders, linger 10 minutes, open their route in the main window and are marked read; unread notices reappear after a restart, and the reminder window requests the latest data on mount so a fast startup never drops it. `notifyBudgetUsage` sends a one-per-day heads-up notice when 5 minutes or less remain on an attention budget (hook for GTD-282).
- **Music**: seven generative WebAudio stations (Lo-fi beats, Electronic, Synthwave, Cinematic, Ambient, Coworking space, Brown noise) with track selection, play/mute, volume (default 30), and six chime styles (Chime, Bowl, Wood, Kalimba, Glass, Digital, or Off) synthesized in the renderer; the brown-noise station implements the original worklet algorithm (30 Hz leak, 0.023 drive, 0.7 knee, 0.7 width) with a 20 Hz high-pass, 1 kHz low-pass and 2-second gain ramp. Settings persist in `musicSettings`/`focusSettings` and sync to the floating timer's station menu. Audio is owned by the main window only, and a failed AudioContext creation is retried on the next attempt.

Not in this slice: shield/blocking, attention budget UI, Top Thing, journal/coach/toolkit/settings/onboarding screens, mobile screens, and packaging (GTD-275–279, GTD-282–286).

## Verification on this Mac (2026-12-26)

Environment: macOS arm64, Node v26.15.1, pnpm 12.31.0, Electron 45.8.2.

```text
$ pnpm typecheck
$ tsc --noEmit -p tsconfig.json && pnpm -r --if-present typecheck
packages/core typecheck: Done
apps/mobile typecheck: Done
packages/ui typecheck: Done
apps/desktop typecheck: Done

$ pnpm lint
$ eslint .
(0 errors, 0 warnings)

$ pnpm test
✓ |core| src/ids.test.ts (2 tests)
✓ |core| src/store.test.ts (6 tests)
✓ |core| src/recurrence.test.ts (3 tests)
✓ |core| src/adapters.test.ts (8 tests)
✓ |core| src/tasks.test.ts (21 tests)
✓ |core| src/seasons.test.ts (14 tests)
✓ |core| src/calendar.test.ts (17 tests)
✓ |core| src/focus.test.ts (33 tests)
✓ |core| src/focusStore.test.ts (26 tests)
✓ |core| src/reminders.test.ts (12 tests)
✓ |core| src/spotlight.test.ts (24 tests)
✓ |core| src/music.test.ts (6 tests)
✓ |core| src/desktop.test.ts (23 tests)
✓ |desktop| apps/desktop/src/main/focusEngine.test.ts (16 tests)
✓ |desktop| apps/desktop/src/main/reminderScheduler.test.ts (10 tests)
✓ |desktop| apps/desktop/src/main/trayMenu.test.ts (3 tests)
✓ |desktop| apps/desktop/src/main/validation.test.ts (6 tests)
✓ |ui| src/lib/format.test.ts (4 tests)
✓ |ui| src/lib/calendar.test.ts (10 tests)
✓ |ui| src/audio/musicEngine.test.ts (8 tests)
✓ |ui| src/App.test.tsx (17 tests)
✓ |ui| src/SeasonPage.test.tsx (10 tests)
✓ |ui| src/TasksPage.test.tsx (18 tests)
✓ |ui| src/Focus.test.tsx (11 tests)
✓ |ui| src/Windows.test.tsx (21 tests)
Test Files  25 passed (25)
Tests       329 passed (329)

$ pnpm test:e2e
$ pnpm build && pnpm --filter @superfocus/desktop test:e2e
dist/web/index.html + assets (813.34 kB JS, 40.01 kB CSS)
out/main/index.js  182.72 kB
out/preload/index.js 0.93 kB
out/renderer/index.html + mini/ + reminder/ + shield/ + spotlight/
Running 46 tests using 1 worker
  46 passed (2.1m)
```

What the E2E suite (`apps/desktop/e2e`, Playwright `_electron` against the built app, isolated `SUPERFOCUS_USER_DATA_DIR` per test) covers:

- **Shell** (`shell.spec.ts`): launch + sample-data seed to disk, Day/Week/Month switch, prev/next + Today in all three views, keyboard shortcuts (`D`/`W`/`M`/`T`/arrows/`Esc`/`Cmd-Ctrl+B`), rail collapse/expand/resize/reset, goal filter, new season goal and support area, theme toggle, top-bar/coach/settings toasts and popovers, Season/Tasks routes and placeholder routes.
- **Calendar** (`calendar.spec.ts`): create by double-click, Block detail edits (title, type, goal, start/end, notes, completed, all-day, delete), drag move with 0.25 h snapping and 5 px threshold, resize with 15-minute minimum (including resizing a 15-minute block back up), complete/reopen blocks and planned tasks with focus-score updates, completing a scheduled task block together with its task (and keeping scheduled tasks out of the reality lane), recurring occurrence complete/delete and series delete, cross-day drag in Week view, overlap lanes, protected-time drag moving contained blocks (and the setting off), protected-time and reality-lane toggles, display density and 12/24-hour clock, all-day row deadlines/blocks/collapse, Month cell → Day, goal filter.
- **Tasks** (`tasks.spec.ts`): add a task inline, edit title/goal/milestone/estimate/deadline/recurrence (preset and custom rule)/habit/notes, add, complete, and reorder subtasks, add to Stack, and verify everything survives a restart; complete/reopen, Show completed, bulk complete/reopen/move/add to Stack, Stack reorder and remove, bulk delete with subtask cascade; create/edit/duplicate/archive/delete/reorder goals and add/rename/complete/reopen/reorder/delete milestones; complete and reopen milestones from the calendar all-day row.
- **Season** (`season.spec.ts`): active season view and wrap flow through all five cards to the empty state; plan flow from the empty state (duration, goal selection and new goal, ramble, follow-ups, review edits, manifesto, sign, ready dialog) creating season 2 with the expected goals and no leftover plan; restart flow with completed/retargeted/archived goals and coach memory off; wrap → "Plan my next season" with current goals preselected; top-bar kickoff when there is no active season.
- **Persistence** (`persistence.spec.ts`): block, goal, theme, density, clock, and view survive a restart with the same user data dir and the sample data is not reseeded; the store is written inside the configured user data directory.
- **Focus and desktop windows** (`focus.spec.ts`): start focus from a block and pause/resume/finish with the summary dialog (quality, energy, reflection, block completion); the floating timer bubble, card, expanded view (subtasks, notes, music station, finish in widget), dragging its header and resizing from its handle, and its window position/size persistence across restart; the block-ended prompt with extend/switch/finish; pomodoro auto-break, chimes, overtime and resume; the tray menu driving focus, settings, spotlight and floating-timer visibility; closing the main window hides it to the tray and reopens it; finishing a recurring block only completes that occurrence; the spotlight task/journal/coach modes, goal suggestions, draft pinning on blur, open-in-main and Escape; notification priming, block reminders, notices and the budget heads-up; the Focus page music/settings controls.

What is not covered by automated tests: real OS-level window tiling/positioning, the original app's live data (never touched), Windows/Android/iOS builds and runtime (CI builds them; only macOS runs the E2E suite), drag-and-drop reordering (goal, milestone, subtask, and Stack order use Move up/down controls instead), audible audio output (the WebAudio graph and brown-noise buffer are unit-tested; E2E checks the controls and state), OS notification banners and tray icon pixels (the tray menu model and state are unit/E2E tested), global shortcuts when another app already owns the chord (registration is best-effort; the in-app shortcuts and IPC are tested), and the placeholder surfaces' future behavior.

Screenshots of the running app (Day, Week, Month, dark Day, Day after restart) are in `~/.capy/artifacts/captain-hyperfocus/renders/GTD-284/`; Tasks, Task detail, Season, wrap, and plan-flow screenshots are in `~/.capy/artifacts/captain-hyperfocus/renders/GTD-285/`; focus bar, floating timer (bubble, card, expanded), summary dialog, Focus page, spotlight (task, journal, coach), reminders (block, notice), tray state, and dark focus bar screenshots are in `~/.capy/artifacts/captain-hyperfocus/renders/GTD-286/`.

## CI

`.github/workflows/ci.yml` runs on push to `main`, pull requests, and manual dispatch:

| Job | Runner | What it does | Needs for release |
| --- | --- | --- | --- |
| `quality` | ubuntu-latest | `pnpm install --frozen-lockfile`, typecheck, lint, test, web build. | — |
| `desktop-macos` | macos-latest | Desktop build + unsigned `electron-builder --mac --dir`. | Apple Developer ID certificate + notarization secrets (GTD-275). |
| `e2e` | macos-latest | `pnpm test:e2e`: build the desktop app and run the Playwright `_electron` suite (46 tests). | — |
| `desktop-windows` | windows-latest | Desktop build + unsigned `electron-builder --win --dir`. | Windows code-signing certificate (GTD-277). |
| `android` | ubuntu-latest | Web build, `cap add android`, `cap sync android`, `./gradlew assembleDebug`. | Android SDK + JDK 21 on the runner; upload keystore secrets for release (GTD-278). |
| `ios` | macos-latest | Web build, `cap add ios`, `cap sync ios`, unsigned simulator `xcodebuild`. | Xcode on the runner; Apple team, certificates, provisioning profiles for device/TestFlight (GTD-276). |

## Docs

- [GLOSSARY.md](GLOSSARY.md) — domain terms (Season, Season goal, Support area, Task, Subtask, Block, Protected time, Focus session, Focus score, Break rhythm, Shield, Attention Budget, Daily sync, Journal, Toolkit, Coach, and related terms).
- [docs/adr/0001-client-clone-local-first.md](docs/adr/0001-client-clone-local-first.md)
- [docs/adr/0002-deep-mode-private-clone.md](docs/adr/0002-deep-mode-private-clone.md)
- [docs/adr/0003-shared-typescript-stack.md](docs/adr/0003-shared-typescript-stack.md)
- [docs/adr/0004-project-home.md](docs/adr/0004-project-home.md)
- [docs/adr/0005-craft-anything-role.md](docs/adr/0005-craft-anything-role.md)
- [docs/adr/0006-ai-coach-pluggable-llm.md](docs/adr/0006-ai-coach-pluggable-llm.md)
- [docs/adr/0007-integrations-local-first.md](docs/adr/0007-integrations-local-first.md)
- [docs/adr/0008-build-deliverables.md](docs/adr/0008-build-deliverables.md)

## Follow-ups

- GTD-275 macOS build, GTD-276 iOS build, GTD-277 Windows build, GTD-278 Android build, GTD-279 verification.
- GTD-282–286: focus timer and desktop windows, coach, settings, and the remaining screens (Toolkit, Journal).
- Install full Xcode and Android SDK/JDK on the build machine (not installed on Jerrison's Mac yet).
- SQLite / IndexedDB adapters if the JSON file and localStorage adapters stop being enough.
- Recurring-block edits currently change the whole series except complete/move/resize/delete-this-occurrence; a per-field scope prompt is follow-up work.
