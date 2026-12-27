# Superfocus Clone

A private, local-first clone of [Superfocus](https://www.superfocus.me/) for macOS, Windows, Android, and iOS. Every screen, flow, and mechanic is reproduced; all data stays on the device. There are no Superfocus servers and no login.

This repository is the shared foundation (GTD-274) plus five feature slices: the local store with sample data, the main app shell (top bar, resizable navigation rail, right panel, coach bar, toasts), and the Day / Week / Month calendar (GTD-284); the Tasks page, goals/support areas/Inbox, milestones (including the calendar all-day row), and the Season lifecycle with planning, wrap, and restart (GTD-285); the desktop focus experience (GTD-286): focus timer and pomodoro, the floating timer window, tray controls, the Quick Schedule spotlight, block reminders and notices, and generative focus music; the Journal, Coach, Toolkit, Settings, onboarding and data-transfer surfaces (GTD-283); and Distraction Blocking, the Shield window, Attention Budget, Top Thing and website blocking (GTD-282). Platform builds land in GTD-275–279.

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
│   │       ├── domain.ts       # Season, Goal, Task, Subtask, Milestone, SeasonPlan, Block, FocusSession, JournalEntry, Coach*, Loop*, ToolkitSettings, AppSettings, CalendarSettings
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
│   │       ├── journal.ts      # journal entries, filters, markdown render, JSON export, Day One/Keep/Daylio/Markdown/HTML import
│   │       ├── braindump.ts    # brain dump → task drafts (estimates, deadlines, goal matching)
│   │       ├── coach.ts        # coach threads, messages, proposals, memory, local rule replies, syncs, pluggable OpenAI-compatible provider
│   │       ├── loops.ts        # loop templates, custom loops, due checks, loop runs
│   │       ├── toolkit.ts      # extension/integration cards, .ics parser, read-only system calendar import
│   │       ├── settings.ts     # app settings, onboarding, shortcuts, task CSV/paste import, clear/start fresh, bootstrap
│   │       ├── dataTransfer.ts # full JSON export/import across every collection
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
│           │   ├── shell/      # TopBar, NavRail, RightPanel, CoachBar, Toaster, popovers, ShortcutsHelp
│           │   ├── calendar/   # CalendarPanel, TimeGrid, MonthGrid, AllDayRow, BlockCard, BlockDetail, FocusScoreCard
│           │   ├── focus/      # FocusBar, FocusSessionCard, FocusSummary, FocusSummaryDialog, FocusRing, PomodoroControls, MusicControls, TopThingCard, BlockingCard
│           │   ├── top-thing/  # TopThingDoneDialog
│           │   ├── windows/    # MiniWindow, ReminderWindow, SpotlightWindow, ShieldWindow
│           │   ├── goals/      # GoalDialog, Duplicate/Delete dialogs, GoalMenu, useGoalActions
│           │   ├── tasks/      # TaskDetail, StackSection, MilestoneList
│           │   ├── season/     # PlanSeasonFlow, SeasonWrapFlow, RestartSeasonDialog
│           │   ├── journal/    # JournalComposer, RichTextEditor, BraindumpPanel, JournalImportDialog
│           │   ├── onboarding/ # OnboardingFlow, Walkthrough
│           │   ├── settings/   # SettingsModal (General, Coach, Distraction Blocking, Attention Budget, Top Thing, Import tasks, Desktop app, Download apps, Refer, Legal)
│           │   └── ui/         # IconButton, Popover, ProgressBar, ToggleRow, Switch, Modal
│           ├── data/           # TanStack Query hooks over the local store
│           ├── lib/            # calendar layout math, goal colors, icons, bridge storage, block actions, export files, formatting
│           ├── state/          # persisted UI store (view, date, rail, theme, filters, task/season UI state)
│           ├── pages/          # Calendar, Season, Tasks, Focus, Journal, Coach, Toolkit, Design
│           ├── router.tsx      # TanStack Router route tree
│           └── App.tsx         # QueryClient + LocalStore + bootstrapStore/ensureCoachSyncs
├── apps/
│   ├── desktop/                # Electron shell (5 renderer windows)
│   │   ├── electron.vite.config.ts
│   │   ├── electron-builder.yml
│   │   ├── e2e/                # Playwright _electron suite (shell, calendar, tasks, season, persistence, focus, journal, coach, toolkit, settings, onboarding, blocking, mechanics, shortcuts) + web build spec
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
| `pnpm test:e2e` | Build the app and run the Playwright `_electron` E2E suite against the built desktop app (plus the web build in Chromium); screenshots and traces are kept on failure. |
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
| Shield | `src/renderer/shield/index.html` | 420 px wide, 340 px initial height (140–900 px measured by content); centered horizontally, one third down the display; shows the lock or budget card and reveals after the renderer reports its height (600 ms fallback). |
| Spotlight | `src/renderer/spotlight/index.html` | 480×140 initial, min height 88, max width 900 (coach mode widens to 720); top 24% of the display; hides on blur unless pinned. |

`src/main/windows.ts` creates the main window and overlay windows; `src/main/widget.ts`, `spotlight.ts` and `reminderWindow.ts` own the floating timer (position persisted in `floating-window-state.json`, 120 ms hover poll with 8 px margin, 68 px bubble, 16 px card inset), the spotlight (1 s reveal fallback, `ready(openId)` handshake, pinned blur behavior) and the reminder window (600 ms reveal fallback, top-right placement). `src/main/shieldWindow.ts` owns the Shield window (420 px wide, 140–900 px height clamp, reveal on `ready()`/resize with a 600 ms fallback, `push()` updates only while visible). `src/main/helper.ts` runs the native `sffocuswatch` helper (`installed-apps`, `list-apps`, `shield`, `watch`; `SUPERFOCUS_HELPER_PATH` override for tests), `src/main/blockingController.ts` turns active lock windows and closed budget apps into helper arguments, spawns the shield/watch helpers, shows the lock or budget Shield card on blocked events and handles unlock commands (timed 5 minutes, reason + Journal entry capped at 500 characters, offline local unlock, pause session, extend budget, unlock budget for today), refreshes every 15 s (`SUPERFOCUS_BLOCKING_TICK_MS` override) and on focus status changes so scheduled locks, timed-unlock expiry and pause/resume take effect, prunes expired unlocks and refreshes the helper when a budget limit is reached, `src/main/budgetTracker.ts` accrues usage every 10 s while a budgeted app is frontmost and the Mac is unlocked, awake and not idle (60 s max gap, 300 s idle threshold) only while the Attention Budget extension is on, serializes day writes, warns once per limit per day at 5 minutes left and reports reached limits (extending clears the reached flag so a second hit notifies again), and `src/main/websiteBlocker.ts` serves `/blocked-sites.json` and `/shield` on `127.0.0.1` (port 47821, ephemeral fallback), honors the Attention Budget toggle, serializes hosts writes, writes the managed hosts block (admin prompt on macOS for the real `/etc/hosts`, `SUPERFOCUS_HOSTS_FILE` override for tests, `%SystemRoot%\System32\drivers\etc\hosts` on win32), reports `hostsApplied` from the hosts file markers and the extension timestamp from the generated manifest, and generates the MV3 browser extension under `<userData>/website-blocker-extension`. `src/main/focusEngine.ts` ticks the focus session every second (auto-break, chimes, snapshot broadcast, summary ownership), `src/main/tray.ts` renders the macOS tray title (` mm:ss · task`, 22-character task cap), tooltip and menu from `buildTrayMenuTemplate`, `src/main/reminderScheduler.ts` drives block reminders, notices and budget heads-ups, and `src/main/shortcuts.ts` registers the global shortcuts best-effort. `src/main/runtime.ts` wires them together (including `powerMonitor` lock/suspend events for budget accrual, a 500 ms debounce on extension regeneration and a blocking refresh when the focus status changes) and `src/main/index.ts` registers the IPC channels (`storage:*`, `desktop:*`, `spotlight:*`, `reminder:*`, `shield:*`, `blocking:*`). The preload exposes `window.superfocus` with storage, snapshot/command, navigation, chime, budget, tray diagnostics and the widget/spotlight/reminder/shield/blocking bridges. The native helper source lives in `apps/desktop/native/sffocuswatch.swift` and is built by `apps/desktop/scripts/build-helper.mjs` (macOS only; skipped on other platforms) into `apps/desktop/resources/sffocuswatch`, bundled as a macOS extra resource.

The main process sets `userData` to `<appData>/superfocus-clone`, so the clone never reads or writes the original app's `~/Library/Application Support/Superfocus` data. The scaffold uses appId `me.superfocus.clone` and productName `Superfocus Clone` so it can coexist with the installed original; final branding is a GTD-275 decision.

## Mobile companion scope

The mobile app is a companion to the desktop client, not the full client: Calendar (Day, 3 Days, Week, Month), My tasks, Coach, Journal, Stats, Brain dump, Start Focus, notifications, home-screen widgets, and on-phone app blocking. Full planning surfaces (season planning, coaching kickoff, calendar connections, Toolkit setup) stay on desktop/web. See `apps/mobile/README.md`.

## Design system

- **Tokens**: `packages/ui/src/styles/tokens.css` carries the light and dark oklch custom properties extracted from Superfocus 1.11.2 (`out/renderer/assets/styles-BXWEF4Ah.css`), plus layout tokens from `MECHANICS.md` / HYPE-2 (calendar hour height 72 px, time column 64 px, focus bar 44 px, window minimums, shield/spotlight/floating-timer widths). `src/styles/index.css` maps them into Tailwind v4 via `@theme inline`.
- **Fonts**: Public Sans, Geist Sans, Geist Mono, Stack Sans Headline/Text, IBM Plex Serif, Instrument Serif, and Caveat are extracted from the original app bundle into `packages/ui/src/assets/fonts/` and declared in `src/styles/fonts.css`.
- **Icons**: `lucide-react` is the placeholder icon set; the final icon inventory (Hugeicons in the original) is a follow-up.
- **Living style guide**: the `/design` route in the UI shell shows color, typography, radii, and layout tokens.

## Local data layer

`packages/core` defines the domain model with zod schemas and branded IDs: `Season`, `Goal` (season, support, inbox), `Task`, `Subtask`, `Milestone`, `SeasonPlan`, `Block`, `FocusSession` (pomodoro, pauses, quality, reflection, assessment, summary dismissal), `FocusSettings`, `ReminderSettings`, `MusicSettings`, `DesktopSettings`, `Notice`, `JournalEntry` (kind, format, show-on-calendar, tags, source, external id), `CoachThread`, `CoachMessage` (suggestions, proposals), `CoachMemoryEntry`, `CoachSync`, `SyncSession`, `Loop`, `LoopRun`, `ToolkitSettings`, `AppSettings` (profile, time, sidebar, coach provider, desktop shortcuts, privacy, onboarding, last task import), `CalendarSettings`, `BlockingPreset` (block/allow mode, websites, desktop apps, locks during focus/sleep/protected time/Top Thing), `BlockingSettings` (hold seconds, website blocking state), `BlockingUnlock` (timed/reason/local), `AttentionBudgetLimit` / `AttentionBudgetDay` (daily limits, usage, warnings, extensions, unlocks), and `TopThingSettings` / `TopThingDay` (done note, keep closed, preset, planned/done state). `StorageAdapter` is the persistence boundary (`get`, `put`, `delete`, `list`, `clear` over named collections: `seasons`, `seasonPlans`, `goals`, `milestones`, `tasks`, `subtasks`, `blocks`, `focusSessions`, `journalEntries`, `settings`, `focusSettings`, `reminderSettings`, `musicSettings`, `desktopSettings`, `notices`, `coachThreads`, `coachMessages`, `coachMemory`, `coachSyncs`, `syncSessions`, `loops`, `loopRuns`, `toolkitSettings`, `appSettings`, `blockingPresets`, `blockingSettings`, `blockingUnlocks`, `attentionBudgetSettings`, `attentionBudgetDays`, `topThingSettings`, `topThingDays`). `createLocalStore(adapter)` returns schema-validated collections.

Three adapters ship today:

- `JsonFileStorageAdapter` (desktop main process): writes `<userData>/store.json` atomically (temp file + rename) through a serialized write chain. On macOS `userData` is `~/Library/Application Support/superfocus-clone/store.json`; the clone never touches the original app's `~/Library/Application Support/Superfocus`.
- `LocalStorageAdapter` (web/mobile): one JSON document under `superfocus-clone:store:v1`.
- `MemoryStorageAdapter`: used by unit and component tests.

On first launch `bootstrapStore(store, today)` seeds the Winter 2026 sample season (7 goals, 4 milestones, 9 tasks, 4 subtasks, 11 blocks, 1 focus session, 1 journal entry) relative to today's week while onboarding is pending (or when the sample-data choice was made), and `ensureCoachSyncs` creates the default Daily and Weekly syncs. Both are idempotent: a store that already has data is left alone, so restarts never duplicate data.

## What works today (GTD-284 + GTD-285 + GTD-286)

- **Main shell**: 44 px top bar (collapse-rail button, Day/Week/Month switch, "Kick off your Season", Help, Download mobile app, Focus score popover), resizable and collapsible navigation rail (224 px default, 180–360 px drag, 56 px collapsed; season goals, support areas, inline add, goal filter, user menu with theme toggle, Help, Settings), right panel (focus score card + block detail in Day view), 38 px coach bar, sonner toasts.
- **Calendar**: Day / Week / Month views matching the original's layout — 64 px time column, 72 px hour height, 24-hour grid, sleep shading, today tint, now line with time pill, all-day row (collapsible), reality lane in Day view (planned task chips above the now line, placeholder below), overlapping blocks in 25% lanes, protected time drawn full-width behind blocks with dashed border and hatching, month grid with block counts.
- **Blocks**: double-click an empty column to create a 1-hour block; drag to move (0.25 h snap, 5 px threshold, cross-day in Week view); drag the top/bottom handle to resize (15-minute minimum); complete/reopen from the card or Block detail; edit title, type (Task/Event/Protected), goal, start/end, notes, all-day, and delete in Block detail; recurring blocks split into a single-day exception when moved, resized, completed, or deleted ("this occurrence"), or delete the whole series.
- **Protected time**: show/hide, "Move blocks with protected time" (dragging a protected block carries the blocks inside it), and the reality-lane toggle in Day view.
- **Focus score**: the original's formula (completed minutes ÷ planned minutes over counted blocks and planned tasks, excluding protected, all-day, and excluded blocks) shown in the right panel, the top-bar popover, and updated live as blocks and planned tasks are completed.
- **Persistence**: blocks, tasks, goals, calendar settings, and the UI state (view, theme, rail width, right panel) survive a restart; sample data is not reseeded.
- **Keyboard shortcuts**: `D` / `W` / `M` switch views, `T` jumps to today, `←` / `→` move by day/week/month, `Esc` clears the selection, `Cmd/Ctrl+B` toggles the right panel, `j` starts a new journal entry, `Cmd/Ctrl+J` opens the journal, `Cmd/Ctrl+Shift+D` opens Brain dump, `/` opens the coach, `c` opens Season, `?` shows the shortcuts cheat sheet, `Cmd/Ctrl+,` opens Settings, and `Cmd/Ctrl+Shift+A/J/C/F` open the Quick Schedule spotlight modes / toggle the floating timer.
- **Tasks page**: tasks grouped by season goal, support area, and Inbox with open-task counts and milestone progress; inline add task per group; task rows with complete/reopen, habit badge, recurrence badge, estimate, deadline, milestone, and subtask progress; Show completed filter; multi-select bulk actions (complete, reopen, add/remove Stack, move to goal, delete); today's Stack with reorder, complete, and remove; Task detail panel with title, complete/reopen, goal, milestone, estimate, deadline, recurrence presets and custom rule (interval, unit, weekdays, occurrences), habit toggle, Add/Remove Stack, notes, subtasks (add, rename, complete/reopen, reorder, delete), and delete task. Deleting a task (from the detail or in bulk) also deletes its subtasks and linked calendar blocks. Non-habit recurring tasks stay open ("Repeats — recurring tasks stay open") and cannot be completed from the calendar either; habits stay visible when done today, count as open again the next day (in the task list, Stack, group counts, calendar chips, and goal duplication), and are excluded from the focus score; calendar deadline and Stack chips hide a habit completed today on every day's column so a click never undoes today's completion. Choosing "Custom…" opens the custom recurrence editor with the task's current rule (defaulting to Monday when there is none) without saving a new one until a field changes; biweekly single-weekday rules read "Every 2 weeks on Monday".
- **Goals, support areas, and Inbox**: create, edit (name, kind, color, icon), duplicate (optionally with milestones and incomplete tasks/subtasks), reorder (Move up/down), archive, and delete goals from the Tasks and Season pages; deleting a goal moves its tasks and blocks to Inbox and deletes its milestones; archiving a goal hides it and its tasks, milestones, deadlines, and blocks from the Tasks page, Stack, and calendar until restored; archived goals can be restored or deleted from the Season page's "Show archived" section (with or without an active season).
- **Milestones**: per-goal milestone list with inline add, rename, due date, complete/reopen, reorder, and delete; deleting a milestone unlinks it from its tasks; open milestones appear in the calendar all-day row (Day view up to 4, Week view up to 2 plus "+N") and clicking one completes it.
- **Season page**: active season header with name, date range, Day X of Y progress, manifesto (signed by/at), season goals and support areas with task/milestone progress and goal actions, archived goals, and past seasons. Wrap season walks through five recap cards (manifesto, time by goal, tasks/blocks/focus sessions closed, focus minutes/best day/time of day, goal recap) and marks the season completed with a wrapped date; the header close button cancels the wrap without completing the season. Restart season lets you mark goals completed, keep/retarget/archive each goal, and choose whether the coach keeps what it knows, then continues into planning. Plan season is a seven-step flow (intro, duration 12/4/custom weeks, select existing goals and add new ones, ramble, follow-up questions, review/edit drafts and kinds, manifesto with signer name) that creates the active season starting on the day it is signed (even if a draft was resumed later) and demotes unselected non-archived season goals to support areas; signing and restart-continue ignore double clicks. The top-bar "Kick off your Season" opens the Season page and starts planning when there is no active season. Planning uses deterministic local rules for follow-up questions, goal drafts, and the manifesto draft (no server LLM).
- **Journal (GTD-283)**: dated entries with kind (note, reflection, imported), month/kind/search filters, quick note for today, markdown composer with a formatting toolbar (bold, italic, underline, bullet/numbered list, heading), edit and delete, "Show on calendar" (entries appear as chips in the calendar all-day row and open the journal highlighted), JSON export through the desktop bridge (`<userData>/exports/`), and import from Superfocus journal JSON, Day One, Google Keep, Daylio CSV, Markdown, HTML and other text exports (auto-detected or chosen source, idempotent by external id). Brain dump turns free-form lines into editable task drafts with estimates, deadlines and goal matching, then adds them as tasks.
- **Coach (GTD-283)**: chat threads with suggestions, local rule-based replies (weekly summary, next up, plan my day, review my week, propose a change, remember a fact, add a task, set up a loop) that work offline with no key, tool proposals with Keep this change / Skip this change, coach memory (manage, edit, delete, answer six questions, understanding percentage), daily and weekly syncs with guided questions and a saved summary, the bottom coach bar with a "Ready for our sync?" prompt when a sync is scheduled and not done today, and an optional OpenAI-compatible provider (base URL, model, API key stored locally) that falls back to local rules when unreachable.
- **Toolkit (GTD-283)**: Integrations (local calendar + read-only system calendar `.ics` import with re-import updates and clear, Slack/Meetings/MCP/API/Connectors local-first explanations), eight extension cards with persisted toggles (Pomodoro stays in sync with focus settings), and Loops with five templates (Morning brief, Never miss a task, Focus trend, Weekly review, Wrap your day), custom loops (name, description, daily/weekly/once schedule, time, weekdays, instructions, enabled), Run now with a saved run summary and "Open in Coach", edit, toggle and delete. The desktop main process also runs due loops every minute and creates a coach reminder notice.
- **Settings (GTD-283)**: General (profile name/email, sleep window, timezone, 12/24-hour clock, week start Monday/Sunday, calendar imports, auto-assign goals, update block times after focus, sidebar Tasks shortcut, show completed/archived goals, season manifesto editor, restart season, local profile clear, start fresh, JSON export/import), Coach (language, sync editor with create/delete, memory, provider), Import tasks (Todoist/Google Tasks local-first notes, CSV file and pasted-list import with last-import summary), Desktop app (block reminders and lead time, floating timer options, Reality Tracking toggle and permission status, shortcut recorder with conflict detection and reset, open at login), Download apps, Refer a friend, Legal & privacy (analytics toggles, privacy policy and terms dialogs), and Help & resources links.
- **Onboarding and walkthrough (GTD-283)**: first-run local-first welcome with "Continue with sample data" or "Start fresh", local profile step, plan-your-Season step (opens the season planner or continues to the tour), five-slide tour, and a replayable anchored walkthrough (six steps highlighting the calendar, Tasks, Journal, Coach bar, Toolkit and Settings) from Help, the shortcuts dialog, the user menu or Settings.
- **Data transfer (GTD-283)**: full JSON export of every collection and import that replaces the store, both from Settings → General; journal-only JSON export/import from the Journal page.
- **Focus timer (GTD-286)**: start focus from a block in Block detail, a task in Task detail, a Stack row, or the Focus page (today's blocks, planned tasks, open tasks); the 44 px focus bar shows the goal color, task title, clock (or `Break · mm:ss` / `+mm:ss` overtime) and pause/resume/finish controls; the right panel shows a live session card with progress ring, live focus quality ring and today's focused time. Pausing freezes the clock; resuming continues. Finishing marks the block completed, moves its start/end times to the session's start and actual focused duration (when "Update block times after focus" is on), and opens the session summary: focus quality score and band copy, focused/paused breakdown, "Finished this task?" (completes or reopens the task), "How did it feel?" (energizing/draining) with a reflection, "Was your focus well assessed?" (thumbs up, or thumbs down with feedback), and "Start next" for remaining blocks and planned tasks. Finishing a recurring block splits that day into a single completed occurrence and leaves the series untouched. Focus quality is computed locally as `round(100 × min(focused, planned) / (planned + paused))` (or `focused / (focused + paused)` when there is no planned duration) with bands at 90/70/50, where paused time counts manual pauses only — scheduled pomodoro breaks do not lower the score. The summary owner (main dialog or floating timer) persists across restarts, starting the next session dismisses the previous summary, and old ended sessions are migrated as dismissed so an upgrade never opens a stale summary. The Focus page shows today's finished time, session count, today's average quality, a 7-day history bar chart, today's finished sessions, pomodoro rhythm controls, music controls, and focus/reminder settings.
- **Pomodoro**: Off, 25/5, 50/10, and 90/15 rhythms from the Focus page or the tray; when the work phase ends the session pauses into a break automatically, plays the focus-end chime, counts down the break, plays the break-end chime, and runs into overtime (`+mm:ss`); the break is anchored to the end of the work stretch, so a delayed tick (sleep/wake) lands directly in overtime instead of starting a fresh break. "Skip break" / "Back to focus" resumes work with a fresh work phase.
- **Floating timer**: appears when focus starts ("Show floating timer when focus starts"), collapses to a 68 px bubble in mini mode and expands on hover, shows the task title (click opens the main window; overtime reads "Break over"), clock, progress bar, pause/resume, finish, expand/collapse, minimise/keep expanded, music toggle and station menu (closes on outside click or Escape), block-ended prompt ("Stop focus" / "Keep going"), subtasks (toggle, add, delete), and notes that flush on blur, finish, or task switch. Drag the header to move it and the right-edge handle to resize it between 320 and 600 px; position and width persist in `floating-window-state.json` and native resizes are tracked. Finishing from the widget shows the summary in the widget; finishing from the main window shows it in the main dialog and hides the widget. Only the main window owns audio, so the hidden widget never doubles music or chimes.
- **Tray**: macOS tray title ` mm:ss · task` (22-character task cap), tooltip, and menu with Pause/Resume/Finish, Focus on… (remaining blocks and planned tasks), Add task, Block reminders, Pomodoro submenu, auto-show and mini-mode checkboxes, Show/Hide floating timer for this session, Open Superfocus, version, and Quit. The tray ticks every second while active or counting a pomodoro phase. Closing the main window hides it to the tray; Open Superfocus or the dock icon brings it back with its state intact.
- **Quick Schedule spotlight**: global shortcut (best-effort) and in-app `Cmd/Ctrl+Shift+A` (task), `Cmd/Ctrl+Shift+J` (journal), `Cmd/Ctrl+Shift+C` (coach), `Cmd/Ctrl+Shift+F` (toggle floating timer); the spotlight window parses natural-language tasks (today/tonight/tomorrow/next week/weekdays/next weekday/in N days/in N hours/minutes/month-day/day-month/ISO/M/D/at times/noon/midnight/morning/afternoon/evening/for durations/#goal/due by|due|by, including "at 2pm on friday" and "friday by 2pm"; invalid calendar dates are ignored and "tonight" rolls to tomorrow after 8pm), previews the parsed title/when/goal, suggests goals for `#` tokens (arrow keys + Enter), creates the task and timed block, opens the created block in the main window ("Open in Superfocus"), adds journal notes, and hands coach prompts off to the Coach page. It pins itself while a draft is present so clicking away does not lose it, and uses goals and today's schedule pushed by the main process (recurring occurrences included). `Tab` cycles modes, `Esc` hides. In the browser build the same spotlight opens as a modal from the shortcuts and invalidates the app's queries.
- **Reminders and notices**: first launch primes notifications with a "Reminders are on" notice; block reminders appear in the top-right reminder window within the lead time (default 2 minutes; 0/1/2/5/10 minutes configurable), show countdown/"Starts now"/"Started N min ago" with a progress bar, and offer Start focus (or Start for sync blocks) and Dismiss; dismissing persists per block occurrence and rolls over daily; only the block in focus is suppressed (other blocks of the same task still remind). Notices (meeting/writing reports, coach reminders, budget, system) queue behind block reminders, linger 10 minutes, open their route in the main window and are marked read; unread notices reappear after a restart, and the reminder window requests the latest data on mount so a fast startup never drops it. `notifyBudgetUsage` sends a one-per-day heads-up notice when 5 minutes or less remain on an attention budget (hook for GTD-282).
- **Music**: seven generative WebAudio stations (Lo-fi beats, Electronic, Synthwave, Cinematic, Ambient, Coworking space, Brown noise) with track selection, play/mute, volume (default 30), and six chime styles (Chime, Bowl, Wood, Kalimba, Glass, Digital, or Off) synthesized in the renderer; the brown-noise station implements the original worklet algorithm (30 Hz leak, 0.023 drive, 0.7 knee, 0.7 width) with a 20 Hz high-pass, 1 kHz low-pass and 2-second gain ramp. Settings persist in `musicSettings`/`focusSettings` and sync to the floating timer's station menu. Audio is owned by the main window only, and a failed AudioContext creation is retried on the next attempt.

- **Distraction Blocking (GTD-282)**: Settings → Distraction Blocking with the extension switch, hold duration (10/20/30/60 seconds), presets (Blocklist/Allowlist, websites, desktop apps from the native helper's installed-apps list or manual name/bundle id, locks during Focus sessions / Sleep / Protected time / Top Thing), duplicate and delete, website blocking (hosts file apply/remove and MV3 browser extension generation), and a "Force unlock?" section that unblocks every active lock except focus sessions (pause the session to unlock those). Presets are off until the extension is turned on; no presets are seeded. Start fresh removes the managed hosts block.
- **Shield window (GTD-282)**: 420 px wide, centered one third down the display, content-measured height (140–900 px). Lock cards show the app icon/name, preset or block title, time left, and either "Pause session" / "Keep locked" for focus sessions or hold-to-unlock (configurable 10/20/30/60 s with a progress fill and screen-reader announcements) for protected time, sleep and Top Thing. After the hold, the reason form offers "Unlock" (saves the reason to the Journal as an `unlockReason` entry) and "Unlock for 5 minutes"; "Keep locked" dismisses. Budget cards show "You've used your N minutes on App today", "5 more minutes" (extends the limit by 300 s), hold-to-unlock "Open for the rest of today" with a reason (saved to the Journal), and "Got it". If saving an unlock fails, the shield shows "Could not unlock" with "Try again", "Unlock anyway" (local unlock) and "Keep blocking" using local-first copy ("We couldn't save that unlock just now. Try again, or unlock on this computer only."). Showing the same window fresh resets it to hold-to-unlock and clears any offline state. The Focus page's "Unlock distractions early" button opens the shield for the active lock or closed budget app.
- **Attention Budget (GTD-282)**: Settings → Attention Budget with the extension switch, daily limits (name, minutes per day, weekday toggles, websites, desktop apps, enabled), today's usage/state, and a "Force unlock?" section that reopens closed apps and sites for the rest of today. The main process tracks usage every 10 s while a budgeted app is frontmost (paused when the screen is locked, the Mac sleeps, or the user is idle for 5 minutes; a single tick accrues at most 60 s), warns once per limit per day at 5 minutes left (a notice in the store), and shows the budget shield when a limit is reached. Turning the extension off stops tracking, warnings, closing apps and budget website blocking. Extending a reached limit clears its reached flag so hitting the limit again shows the budget card again. The Focus page shows today's budget status.
- **Top Thing (GTD-282)**: Settings → Top Thing with the extension switch, "Ask what you got done", "Lock distractions until it's done", a preset picker, today's top thing, the last 7 days history ("Last 7 days · set on N, done on M"), and a "Force unlock?" section that clears today's top thing. The Focus page Top Thing card sets a task as today's top thing (with or without locking), shows the lock state, removes it, and opens the "What did you get done?" dialog ("Mark done" completes the task and saves the note to the Journal as a reflection; "Done for today, keep task open" keeps the task open; "Not yet" closes). The Top Thing lock only applies while "Lock distractions until it's done" is on; it uses the chosen preset, or the first preset that locks during Top Thing (nothing locks if no preset is marked for Top Thing), and clears when the task is completed or the day is done. Setting a new Top Thing the same day starts a new lock (unlocks do not carry over).
- **Website blocking (GTD-282)**: best effort. `WebsiteBlocker` serves `/blocked-sites.json` (active block-mode lock windows plus reached budget websites, as MV3 `declarativeNetRequest` redirect rules to `/shield`) and `/shield` on `127.0.0.1`; the generated extension in `<userData>/website-blocker-extension` refreshes that config every 30 s with `chrome.alarms` and clears its rules when the app is closed. Applying the hosts file writes a marked block (`# superfocus-clone website blocking start/end`) for every block-mode preset website (while Distraction Blocking is on) and enabled budget website (while Attention Budget is on); on macOS the real `/etc/hosts` is written through an administrator prompt, and removing it strips the block. The hosts controls are disabled off macOS with a note pointing to the browser extension. A partial managed block without an end marker is dropped without touching entries before it. Allowlist presets are skipped.
- **Native helper (GTD-282)**: `apps/desktop/native/sffocuswatch.swift` (macOS, Swift) implements `installed-apps`, `list-apps`, `shield --apps --allow --exempt --dry-run`, `watch --apps --dry-run` and `--version`; the shield helper watches the frontmost app, reports blocked apps as JSON lines, asks a newly opened blocked app to quit and forces it if it refuses, hides already-open blocked apps without quitting them, and treats an explicit `--allow` list as the only apps allowed (an empty list closes nothing); the watch helper reports the frontmost app for budget tracking, and the app's own bundle ids, Finder, System Settings, Screenshot, VoiceOver and Electron are exempt. Windows has no helper yet (the UI and controller are platform-gated through `desktopSystem`).

Not in this slice: mobile screens, payments/real accounts, server sync, and packaging (GTD-275–279).

## Verification on this Mac (2026-12-27)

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
✓ |core| src/mechanics.test.ts (new: MECHANICS.md values — calendar, defaults, focus score/timer, reminders, blocking, budget, sound, window, spotlight, tray, controls, coach, storage)
✓ |ui| src/mechanics.test.tsx (new: layout constants, overlap lanes, block card thresholds, sleep overlay, gauge, brown-noise worklet)
✓ |desktop| apps/desktop/src/main/mechanics.test.ts (new: Swift helper source checks, budget tracker constants, window size and traffic lights)
✓ |core| src/blocking.test.ts (presets, lock windows, unlocks, shield copy, helper args)
✓ |core| src/budget.test.ts (limits, statuses, accrual, heads-up, extend, unlock)
✓ |core| src/topThing.test.ts (set/clear/complete, history, lock preset)
✓ |core| src/websites.test.ts (normalize, hosts merge/strip, extension files, shield page)
✓ |desktop| apps/desktop/src/main/helper.test.ts (runJson, JSON line stream, exit, env override)
✓ |desktop| apps/desktop/src/main/shieldWindow.test.ts (clamp, reveal fallback, ready/resize, push, destroy, one-third placement)
✓ |desktop| apps/desktop/src/main/budgetTracker.test.ts (accrual, gap cap, idle/lock/suspend, heads-up, reached, re-reach, extension toggle, serialized writes, extend/unlock)
✓ |desktop| apps/desktop/src/main/blockingController.test.ts (helper args, shield cards, unlock flows, timed clamp, offline state, budget, periodic re-lock, reason cap, apps)
✓ |desktop| apps/desktop/src/main/websiteBlocker.test.ts (localhost server, extension files, hosts apply/remove, admin prompt)
✓ |ui| src/ShieldWindow.test.tsx (hold to unlock opt-in, reason, timed, focus pause, budget, offline, fresh-show reset, theme)
✓ |ui| src/BlockingSettings.test.tsx (presets, hold duration, budget limits, Top Thing settings, tabs)
✓ |ui| src/TopThing.test.tsx (set/done/keep open/remove, blocking card, budget card)
Test Files  53 passed (53)
Tests       702 passed (702)

$ pnpm test:e2e
$ pnpm build && pnpm --filter @superfocus/desktop test:e2e
dist/web/index.html + assets
out/main/index.js
out/preload/index.js
out/renderer/index.html + mini/ + reminder/ + shield/ + spotlight/
Running 78 tests using 1 worker
  78 passed (4.6m)
```

The E2E harness keeps a screenshot and trace on failure (`playwright.config.ts` `use.screenshot: 'only-on-failure'`, `use.trace: 'retain-on-failure'`), and CI installs Chromium for the web-build spec and uploads `apps/desktop/test-results` as `desktop-e2e-failure-screenshots` when the job fails.

What the E2E suite (`apps/desktop/e2e`, Playwright `_electron` against the built app, isolated `SUPERFOCUS_USER_DATA_DIR` per test) covers:

- **Shell** (`shell.spec.ts`): launch + sample-data seed to disk, Day/Week/Month switch, prev/next + Today in all three views, keyboard shortcuts (`D`/`W`/`M`/`T`/arrows/`Esc`/`Cmd-Ctrl+B`), rail collapse/expand/resize/reset, goal filter, new season goal and support area, theme toggle, top-bar popovers, coach bar → Coach page, Settings modal, Season/Toolkit/Tasks/Journal routes.
- **Journal** (`journal.spec.ts`): quick note, markdown composer with the formatting toolbar, show on calendar chip → highlighted journal entry, edit and delete (with confirmation), brain dump → tasks, journal JSON import and export to `<userData>/exports/`, Evernote `.enex` and generic CSV import.
- **Coach** (`coach.spec.ts`): local suggestion replies, proposal keep/skip, remember a fact, daily and weekly syncs end to end with the coach bar prompt hidden once done, coach settings (language, memory, provider mode), new/select/delete conversation.
- **Toolkit** (`toolkit.spec.ts`): integration cards and local-first dialogs, extension toggles (Pomodoro → focus settings, Reality Tracking, Stack), extension details and the "Open Distraction Blocking settings" link, `.ics` system calendar import and clear, loop template add/run/open in Coach/edit/toggle/delete and custom loop creation.
- **Blocking, shield, budget and Top Thing** (`blocking.spec.ts`): focus lock → shield with Pause session (pauses the session and hides the shield); focus lock paused from the Focus page stops enforcing and resumes with the shield again; protected-time lock → hold 10 s → reason unlock saved to the Journal, Keep locked, second lock force-unlocked from Settings; timed 5-minute unlock; Attention Budget limit → watch helper reports the frontmost app → limit reached → budget shield → "5 more minutes" (300 s extension) → seeded reached state → "Unlock distractions early" → hold → "Open for the rest of today" with a Journal reason; Settings "Reopen apps and sites today" force unlock through the main-process tracker; Top Thing set → lock shield copy → Keep locked → "What did you get done?" dialog → Mark done → task completed, Journal entry and lock cleared; browser extension generated, `/blocked-sites.json` and `/shield` served on localhost, hosts block applied to the test hosts file and removed. E2E always launches with a fake `sffocuswatch` script (`SUPERFOCUS_HELPER_PATH`), a temp hosts file (`SUPERFOCUS_HOSTS_FILE`), 200 ms budget and blocking ticks and a huge idle threshold, so it never touches real apps or `/etc/hosts`.
- **Settings** (`settings.spec.ts`): General (profile, sleep, timezone, week start, clock, imports, auto-assign, focus, sidebar Tasks shortcut, completed/archived goals, manifesto, restart season, local profile clear, JSON export/import), Import tasks (paste + CSV), Coach (language, sync edit/create/delete, memory, answers), Desktop app (reminders, floating timer, Reality Tracking, shortcut recorder/conflict/reset, open at login), Download apps, Refer a friend, Legal & privacy, Help links, and Start fresh → onboarding.
- **Onboarding** (`onboarding.spec.ts`): welcome → profile → plan → tour with sample data, Start fresh → season planner, and the full six-step walkthrough replay from Help and the `?` shortcuts dialog.
- **Calendar** (`calendar.spec.ts`): create by double-click, Block detail edits (title, type, goal, start/end, notes, completed, all-day, delete), drag move with 0.25 h snapping and 5 px threshold, resize with 15-minute minimum (including resizing a 15-minute block back up), complete/reopen blocks and planned tasks with focus-score updates, completing a scheduled task block together with its task (and keeping scheduled tasks out of the reality lane), recurring occurrence complete/delete and series delete, cross-day drag in Week view, overlap lanes, protected-time drag moving contained blocks (and the setting off), protected-time and reality-lane toggles, display density and 12/24-hour clock, all-day row deadlines/blocks/collapse, Month cell → Day, goal filter.
- **Tasks** (`tasks.spec.ts`): add a task inline, edit title/goal/milestone/estimate/deadline/recurrence (preset and custom rule)/habit/notes, add, complete, and reorder subtasks, add to Stack, and verify everything survives a restart; complete/reopen, Show completed, bulk complete/reopen/move/add to Stack, Stack reorder and remove, bulk delete with subtask cascade; create/edit/duplicate/archive/delete/reorder goals and add/rename/complete/reopen/reorder/delete milestones; complete and reopen milestones from the calendar all-day row.
- **Season** (`season.spec.ts`): active season view and wrap flow through all five cards to the empty state; plan flow from the empty state (duration, goal selection and new goal, ramble, follow-ups, review edits, manifesto, sign, ready dialog) creating season 2 with the expected goals and no leftover plan; restart flow with completed/retargeted/archived goals and coach memory off; wrap → "Plan my next season" with current goals preselected; top-bar kickoff when there is no active season.
- **Persistence** (`persistence.spec.ts`): block, goal, theme, density, clock, and view survive a restart with the same user data dir and the sample data is not reseeded; the store is written inside the configured user data directory.
- **Focus and desktop windows** (`focus.spec.ts`): start focus from a block and pause/resume/finish with the summary dialog (quality, energy, reflection, block completion); the floating timer bubble, card, expanded view (subtasks, notes, music station, finish in widget), dragging its header and resizing from its handle, and its window position/size persistence across restart; the block-ended prompt with extend/switch/finish; pomodoro auto-break, chimes, overtime and resume; the tray menu driving focus, settings, spotlight and floating-timer visibility; closing the main window hides it to the tray and reopens it; finishing a recurring block only completes that occurrence; the spotlight task/journal/coach modes, goal suggestions, draft pinning on blur, open-in-main and Escape; notification priming, block reminders, notices and the budget heads-up; the Focus page music/settings controls.
- **Mechanics** (`mechanics.spec.ts`): calendar/shell/focus geometry (top bar 44, coach bar 38, all-day row 28, time column 64, hour 72, 24 h grid, sleep overlay 3 % light / 25 % dark, double-click 1 h, 4 px drag does not move and 20 px snaps to 16:15, focus bar 44, ring stroke 4, bubble 68, widget min 320×96 and top-right 24 px, width clamp 320–600, tray title/tooltip, protected hatching); overlay geometry (main min 800×600, spotlight 480 px centred at 24 % from the top and resize to 88 px, reminder 380 px top-right below the widget, shield 420 px centred one third down); native helper `--version`, `installed-apps`, `list-apps`, `shield --dry-run`, empty allow list closes nothing, `--block-all` targets every non-exempt running app, and a running non-exempt app (when one is running) blocked and allowed.
- **Shortcuts** (`shortcuts.spec.ts`): `?` shortcuts dialog (Navigation/General/Global sections), `Cmd+,` settings, `c`/`d`/`w`/`m`, `/` coach focus, `j` journal focus, `Cmd+J`, `Cmd+Shift+D` brain dump, `t`; in-app `Cmd+Shift+A/J/C` spotlight modes (global ask-coach is `Ctrl+Cmd+C`) and Escape; `Cmd+Shift+F` toggles the floating timer; `getAppInfo().shortcutsRegistered` lists all five global shortcuts.
- **Web build** (`web.spec.ts`): Chromium against the static `packages/ui/dist/web` bundle — onboarding skip, Day/Week/Month, Tasks inline add, Journal quick note and brain dump → tasks, Coach suggestion conversation, Focus start/pause/resume/finish summary, reload persistence, no console errors.
- **Blocking** (`blocking.spec.ts`): hold-to-unlock is off by default (reason form directly) and the opt-in hold test turns it on; budget unlock uses "Open for the rest of today" then the reason form.

What is not covered by automated tests: real OS-level window tiling/positioning, the original app's live data (never touched), Windows/Android/iOS builds and runtime (CI builds them; only macOS runs the E2E suite), drag-and-drop reordering (goal, milestone, subtask, and Stack order use Move up/down controls instead), audible audio output (the WebAudio graph and brown-noise buffer are unit-tested; E2E checks the controls and state), OS notification banners and tray icon pixels (the tray menu model and state are unit/E2E tested), global shortcuts when another app already owns the chord (registration is best-effort; the in-app shortcuts and IPC are tested), real third-party integrations (Slack, Todoist, Google Tasks, meeting connectors, MCP and hosted APIs are explained as local-first and not connected), a live LLM provider call (the OpenAI-compatible request shape and local fallback are unit-tested; E2E saves settings without calling the network), OS login-item registration (only applied when packaged, so E2E never touches the Mac's login items), actual OS screen-recording/accessibility capture (Reality Tracking stores the toggle and shows permission status only), real app hiding/closing by the native `sffocuswatch` helper (the Swift helper's `--dry-run` commands were run on this Mac; E2E uses a fake helper that emits the same JSON lines, so no real apps are hidden or closed), writing the real `/etc/hosts` through the macOS administrator prompt (unit-tested with a fake `runAdmin`; E2E writes a temp hosts file), writing the Windows hosts file (the UI disables hosts controls off macOS and points to the browser extension), loading the generated browser extension in Chrome/Safari (the manifest, background script, `chrome.alarms` refresh and localhost config endpoint are unit/E2E tested), and the Windows helper (not implemented; the UI and controller are platform-gated). Known low-severity limits: `.ics` `RRULE` is read as its first occurrence, the timezone preference is stored but scheduling uses the system timezone, same-day exports share a date-only filename, the hosts block is static until removed (it does not follow lock windows; the browser extension follows active locks and reached budgets), and allowlist presets do not block websites (only blocklist presets and budget limits are written to the hosts file or extension rules).

The GTD-279 verification set is in `~/.capy/artifacts/captain-hyperfocus/renders/GTD-279/` (`clone/` 27 screens, `side-by-side/` 13 original-vs-clone pairs, `packaged/` the packaged macOS app and `packaged-verification.json`, `comparison.md`); the feature/interaction matrix is [docs/verification/matrix.md](docs/verification/matrix.md) and the mechanics audit is [docs/verification/mechanics.md](docs/verification/mechanics.md). Earlier screenshots: Day, Week, Month, dark Day, Day after restart are in `~/.capy/artifacts/captain-hyperfocus/renders/GTD-284/`; Tasks, Task detail, Season, wrap, and plan-flow screenshots are in `~/.capy/artifacts/captain-hyperfocus/renders/GTD-285/`; focus bar, floating timer (bubble, card, expanded), summary dialog, Focus page, spotlight (task, journal, coach), reminders (block, notice), tray state, and dark focus bar screenshots are in `~/.capy/artifacts/captain-hyperfocus/renders/GTD-286/`; Journal, Coach, Toolkit, Settings tabs, onboarding and walkthrough screenshots are in `~/.capy/artifacts/captain-hyperfocus/renders/GTD-283/`; Distraction Blocking, Attention Budget and Top Thing settings, Focus page cards, the Top Thing done dialog, the lock/reason/budget/focus Shield cards and the Toolkit extension links are in `~/.capy/artifacts/captain-hyperfocus/renders/GTD-282/`.

## CI

`.github/workflows/ci.yml` runs on push to `main`, pull requests, and manual dispatch:

| Job | Runner | What it does | Needs for release |
| --- | --- | --- | --- |
| `quality` | ubuntu-latest | `pnpm install --frozen-lockfile`, typecheck, lint, test, web build. | — |
| `desktop-macos` | macos-latest | Desktop build + unsigned `electron-builder --mac --dir`. | Apple Developer ID certificate + notarization secrets (GTD-275). |
| `e2e` | macos-latest | `pnpm test:e2e`: build the desktop app, install Playwright Chromium, run the Playwright `_electron` suite plus the web-build spec (78 tests); uploads `apps/desktop/test-results` as `desktop-e2e-failure-screenshots` on failure. | — |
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
- [docs/verification/matrix.md](docs/verification/matrix.md) — feature and interaction matrix (HYPE-2 §8 P0/P1/P2 and HYPE-3 §2) with tests and gaps.
- [docs/verification/mechanics.md](docs/verification/mechanics.md) — MECHANICS.md and HYPE-2 §7.2 correction checks, accepted differences and defects fixed in GTD-279.

## Follow-ups

- GTD-275 macOS build (signing/notarization), GTD-276 iOS build, GTD-277 Windows build, GTD-278 Android build.
- Gap tickets from GTD-279 verification: GTD-328 Reality Tracking, GTD-329 integrations/connectors, GTD-330 journal photos/voice/imports, GTD-331 Stats page, GTD-332 subtask nesting, GTD-333 OS integration/updates/analytics, GTD-334 coach depth, GTD-335 calendar/block editing depth, GTD-336 Top Thing/blocking polish, GTD-337 auth/accounts/growth.
- Install full Xcode and Android SDK/JDK on the build machine (not installed on Jerrison's Mac yet).
- SQLite / IndexedDB adapters if the JSON file and localStorage adapters stop being enough.
- Recurring-block edits currently change the whole series except complete/move/resize/delete-this-occurrence; a per-field scope prompt is follow-up work.
