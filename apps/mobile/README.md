# Mobile companion (Capacitor)

The mobile app is a companion to the desktop client, not the full client. It wraps the shared web build from `packages/ui/dist/web` with Capacitor for Android and iOS. The shared UI picks the mobile companion shell when the platform is `android`, `ios` or `mobile`, or when a web viewport is narrower than 768 px; desktop widths keep the desktop shell.

## Companion scope

- Calendar (Day, 3 Days, Week, Month) with week strip, Up next, Stack, quick add and block detail
- My tasks (grouped by goal, filters, search, inline add, Stack, task detail with subtasks, habits, estimates, deadlines)
- Coach (chat threads, suggestions, photo attach, voice input, local replies, proposals, sync cards, coach read)
- Journal (quick note, composer with photos/camera/voice notes/dictation, filters, search, show on calendar)
- Stats (Today / Week / Month / Season, coach read, focused time, focus score, focus quality, where time went, focus by day, habits)
- Brain dump (typed or spoken text → editable drafts → tasks; photo/screenshot attachments saved with a journal entry)
- Start Focus (today's blocks, planned/open tasks, break rhythm presets, subtasks, pause/resume, complete, summary)
- Settings (display name, light/dark, notifications, widgets, app blocking)
- On-phone app blocking (Android AccessibilityService + overlay; iOS Screen Time picker is GTD-276)
- Notifications (pre-block reminders that open the block, with a Start focus action)
- Home-screen widgets (Schedule, Progress today, Habit, Habit grid)
- Share sheet (text shared from another app opens Brain dump with that text)
- Deep links (`superfocus://block/<id>?date=…`, `superfocus://focus/<blockId>`, `superfocus://habit/<taskId>`, `superfocus://task/<taskId>`, `superfocus://braindump?text=…`, `superfocus://calendar|tasks|coach|journal|stats`). `superfocus://focus/pause` and `superfocus://focus/end` are internal: the overlay sends them through a non-exported receiver, and external `VIEW` intents for them are ignored so another app or web page cannot end a focus session.

Full planning surfaces (season planning, coaching kickoff, calendar connections, Toolkit setup) stay on desktop/web.

## Local-first differences from the original Android app

- No account, login, paywall or server sync. Everything lives in the WebView's local store (`superfocus-clone:store:v1`), shared with the web build.
- Brain dump photos and screenshots are saved as journal attachments; there is no server OCR. Typed or dictated text becomes tasks.
- The coach answers locally from the calendar, tasks and season; a hosted LLM provider configured on desktop/web is not called from the companion.
- App blocking runs only while a focus session is active. Block mode blocks selected apps; allow mode blocks everything except selected apps, and exempts Superfocus, the launcher, System UI, Settings, dialer and input methods. An empty allow list blocks nothing.
- The Accessibility Service only checks which app is in the foreground during a focus session and shows the blocking screen over blocked apps. It does not read screen content or track activity outside focus sessions.
- Widgets update whenever the app syncs (and on boot/package replace); they are not a live ticker.

## Android native overlay

The native Android sources live in `apps/mobile/native/android/` and are copied over the generated Capacitor project by `scripts/apply-android-overlay.mjs`. `apps/mobile/android` stays gitignored and is generated on demand.

- `MainActivity` registers `SuperfocusNativePlugin` and turns share-sheet text, `superfocus://` deep links and notification/widget taps into a pending launch intent.
- `SuperfocusNativePlugin` implements `getStatus`, `openSettings` (`accessibility`, `overlay`, `notifications`, `exactAlarm`, `appDetails`), `requestPermissions` (Capacitor permission aliases, resolving after the user answers), `getInstalledApps`, `setBlockingConfig`, `updateWidgets`, `scheduleReminders`, `getLaunchIntent`, `vibrate`, `speechAvailable`, `startSpeech` and `stopSpeech` (Android `SpeechRecognizer`), plus the built-in `addListener` events (`intent`, `speechPartial`, `speechResult`, `speechError`, `speechEnd`).
- `BlockingStore` persists blocking config, widget snapshot, reminders and the pending intent in `SharedPreferences` (`superfocus_native`).
- `BlockingPolicy` holds the pure block/allow/exempt rules (JVM unit-tested in `BlockingPolicyTest`).
- `SuperfocusAccessibilityService` watches `TYPE_WINDOW_STATE_CHANGED` during focus and asks `BlockOverlayController` to show or hide the blocking screen. It only ticks while a focus session is active and ignores window events outside focus. The overlay is a `TYPE_APPLICATION_OVERLAY` window; when overlay permission is missing it falls back to `BlockOverlayActivity`. Pause/End buttons send an explicit broadcast to the non-exported `FocusControlReceiver`, which queues the action and opens `MainActivity`; Open opens the app.
- `ReminderScheduler` schedules exact alarms (falling back to inexact when exact-alarm access is missing) and `ReminderReceiver` posts the reminder notification; `BootReceiver` reschedules after reboot or package replace.
- `WidgetUpdater` renders the four `AppWidgetProvider`s from the stored widget snapshot.

Manifest permissions: `INTERNET`, `POST_NOTIFICATIONS`, `RECEIVE_BOOT_COMPLETED`, `WAKE_LOCK`, `VIBRATE`, `SCHEDULE_EXACT_ALARM`, `SYSTEM_ALERT_WINDOW`, `RECORD_AUDIO`, `CAMERA`.

## Commands

```bash
pnpm --filter @superfocus/mobile build:web          # build the shared web bundle
pnpm --filter @superfocus/mobile add:android        # cap add android + apply the native overlay
pnpm --filter @superfocus/mobile android:overlay    # re-apply the native overlay after cap sync
pnpm --filter @superfocus/mobile sync               # build web, cap sync, re-apply the native overlay
pnpm --filter @superfocus/mobile open:android
pnpm --filter @superfocus/mobile test:android:emulator  # drive the debug APK on a running emulator
pnpm --filter @superfocus/mobile add:ios            # generate apps/mobile/ios (GTD-276)
pnpm --filter @superfocus/mobile open:ios
```

The native platform folders are generated on demand and are gitignored. CI generates them on the runner (see `.github/workflows/ci.yml`).

## Tests

- Core: `packages/core/src/mobile.test.ts` (settings, blocking rules, reminders, widget snapshot, intents, share/block links) and `stats.test.ts`.
- UI component: `packages/ui/src/mobile/MobileApp.test.tsx` (onboarding, tabs, 3-day view, quick add, block focus, tasks, coach, journal photo, brain dump, share intent, stats, blocking, settings, native sync, habit intent).
- Web E2E: `apps/desktop/e2e/mobile.spec.ts` runs the web build at 390×844 with a fake native plugin, fake speech and fake media recorder.
- Android JVM: `apps/mobile/native/android/app/src/test/java/me/superfocus/clone/BlockingPolicyTest.java` (`./gradlew testDebugUnitTest`).
- Android emulator E2E: `scripts/android-emulator-e2e.mjs` installs the debug APK on an emulator, attaches to the real WebView over CDP, drives the companion flows, and checks native prefs, share intent, deep link, a real AlarmManager reminder notification, widget provider registration, the AccessibilityService overlay and the overlay Pause button. Screenshots are written to `android-e2e-artifacts/`.

## CI

- `android` job: web build, `cap add android`, overlay, `cap sync android`, overlay, `./gradlew assembleDebug testDebugUnitTest`, uploads the debug APK and unit test results.
- `android-emulator` job: installs the emulator and `system-images;android-35;google_apis;x86_64`, builds the APK, boots a Pixel 6 AVD headless, runs `scripts/android-emulator-e2e.mjs`, and uploads screenshots.

Release signing (Android upload keystore, Apple team + provisioning profiles) is tracked in GTD-276 and GTD-278.
