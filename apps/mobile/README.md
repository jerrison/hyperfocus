# Mobile companion (Capacitor)

The mobile app is a companion to the desktop client, not the full client. It wraps the shared web build from `packages/ui/dist/web` with Capacitor for Android and iOS. The shared UI picks the mobile companion shell when the platform is `android`, `ios` or `mobile`, or when a web viewport is narrower than 768 px; desktop widths keep the desktop shell.

## Companion scope

- Calendar (Day, 3 Days, Week overview, Month) with week strip, Up next, Stack, quick add and block detail
- My tasks (grouped by goal, filters, search, inline add, Stack, task detail with subtasks, habits, estimates, deadlines)
- Coach (chat threads, suggestions, photo attach, voice input, local replies, proposals, sync cards, coach read)
- Journal (quick note, composer with photos/camera/voice notes/dictation, filters, search, show on calendar)
- Stats (Today / Week / Month / Season, coach read, focused time, focus score, focus quality, where time went, focus by day, habits)
- Brain dump (typed or spoken text → editable drafts → tasks; photo/screenshot attachments saved with a journal entry)
- Start Focus (today's blocks, planned/open tasks, break rhythm presets, subtasks, pause/resume, complete, summary)
- Settings (display name, Light/Dark/System appearance, notifications, widgets, app blocking, JSON export/import, help walkthrough, version/build, privacy notes)
- On-phone app blocking (Android AccessibilityService + overlay; iOS Screen Time picker with ManagedSettings shields behind the Family Controls entitlement check)
- Notifications (pre-block reminders that open the block, with Start focus, Snooze 5 min and Dismiss actions; snoozed alarms survive 60 s reschedules; recurring reminders roll forward natively without duplicate ids and sync keeps the next occurrence beyond the 48-hour horizon; one-off snoozes survive a sync; no alarms or snoozes are scheduled while notification permission is denied; quiet hours and hide-details in Settings; an ongoing focus-timer notification on the Android lock screen; permission requested in context with an explanation; exact-alarm rationale and timezone/DST reschedule; content hidden on secure lock screens; iOS Time Sensitive only for reminders within an hour when the entitlement is present)
- Home-screen widgets (Schedule, Progress today, Habit, Habit grid; Quick actions on iOS) with dark colors, distinct previews, target sizes (Android Schedule 4×3 to fit the 48 dp Focus button), Habit check-in taps, habit-row links, next-block deep links and boundary refresh
- Share sheet (text shared from another app opens Brain dump with that text; iOS also accepts images and saves them with the brain dump)
- App shortcuts (Add task, Brain dump, Start focus, Coach on Android; Add task, Brain dump, Start focus, Open stats as iOS App Intents/App Shortcuts)
- Android Back/predictive back closes the top sheet/overlay, then returns to Calendar, then exits; the blocking overlay traps Back. iOS left-edge swipe-back sends the same `backButton` event to close the top sheet/overlay
- Deep links (`superfocus://block/<id>?date=…`, `superfocus://focus/<blockId>`, `superfocus://habit/<taskId>`, `superfocus://task/<taskId>`, `superfocus://braindump?text=…`, `superfocus://quick-add`, `superfocus://calendar|tasks|coach|journal|stats`). `superfocus://focus/pause` and `superfocus://focus/end` are internal: on Android the overlay sends them through a non-exported receiver, on iOS the Live Activity Pause/End App Intents write a pending focus action to the App Group; external links for them are ignored so another app or web page cannot end a focus session.

Full planning surfaces (season planning, coaching kickoff, calendar connections, Toolkit setup) stay on desktop/web.

## Local-first differences from the original Android app

- No account, login, paywall or server sync. Everything lives in the WebView's local store (`superfocus-clone:store:v1`), shared with the web build.
- Brain dump photos and screenshots are saved as journal attachments; there is no server OCR. Typed or dictated text becomes tasks.
- The coach answers locally from the calendar, tasks and season; a hosted LLM provider configured on desktop/web is not called from the companion.
- App blocking runs only while a focus session is active. Block mode blocks selected apps; allow mode blocks everything except selected apps, and exempts Superfocus, the launcher, System UI, Settings, dialer and input methods. An empty allow list blocks nothing.
- The Accessibility Service only checks which app is in the foreground during a focus session and shows the blocking screen over blocked apps. It does not read screen content or track activity outside focus sessions.
- Widgets update whenever the app syncs, when the next block boundary passes, and on boot/package replace/timezone/time changes; they are not a live ticker.
- Appearance defaults to System (Light/Dark/System in Settings). Widgets and the blocking overlay follow the Android system light/dark mode via `values-night`; the status/navigation bars follow the app's resolved theme, including an app override while the phone is in the other appearance.
- Text follows the Android system font scale up to 200% in the WebView; on iOS the WebView text size follows Dynamic Type (82–200% via `webkitTextSizeAdjust`); `text-micro` and `text-caption` are 12 px minimum.
- iOS safe areas use `viewport-fit=cover` plus `env(safe-area-inset-*)` on the shell, overlays and sheets; the native shell also disables WebView content inset adjustment so the web layout owns the insets.
- Quick add accepts plain language (for example `Write report Friday 2pm for 1h #Work`), shows parsed chips before saving, keeps Goal, Estimate and Deadline controls so a misparse can be corrected, and confirms before switching a draft to brain dump. Mobile calendar blocks open block detail; completion lives in Stack, block detail and task lists.
- `allowBackup=false` is deliberate: the local store is the only copy, so Settings offers JSON export/import and a backup hint instead of a cloud backup. Export writes to `Downloads/Superfocus/` on Android 10+.

## Android native overlay

The native Android sources live in `apps/mobile/native/android/` and are copied over the generated Capacitor project by `scripts/apply-android-overlay.mjs`. `apps/mobile/android` stays gitignored and is generated on demand.

- `MainActivity` registers `SuperfocusNativePlugin`, turns share-sheet text, `superfocus://` deep links and notification/widget taps into a pending launch intent, handles Android Back/predictive back through the WebView, and applies the system font scale to the WebView (`setTextZoom`, capped at 200%).
- `SuperfocusNativePlugin` implements `getStatus`, `openSettings` (`accessibility`, `overlay`, `notifications`, `exactAlarm`, `appDetails`), `requestPermissions` (Capacitor permission aliases, resolving after the user answers; notifications and microphone are requested separately by feature), `getInstalledApps`, `setBlockingConfig`, `updateWidgets`, `scheduleReminders`, `getLaunchIntent`, `vibrate`, `exitApp`, `getAppInfo`, `setSystemBars` (status/navigation bar icon appearance, contrast and background follow the resolved Light/Dark/System theme), `saveExportFile`, `speechAvailable`, `startSpeech` and `stopSpeech` (Android `SpeechRecognizer`, device locale when `language` is `auto`), plus the built-in `addListener` events (`intent`, `backButton`, `speechPartial`, `speechResult`, `speechError`, `speechEnd`).
- `BlockingStore` persists blocking config, widget snapshot, reminders and the pending intent in `SharedPreferences` (`superfocus_native`).
- `BlockingPolicy` holds the pure block/allow/exempt rules (JVM unit-tested in `BlockingPolicyTest`).
- `SuperfocusAccessibilityService` watches `TYPE_WINDOW_STATE_CHANGED` during focus and asks `BlockOverlayController` to show or hide the blocking screen. It only ticks while a focus session is active and ignores window events outside focus. The overlay is a focusable `TYPE_APPLICATION_OVERLAY` window that consumes Back while focus is active; when overlay permission is missing it falls back to `BlockOverlayActivity`. Pause/End buttons send an explicit broadcast to the non-exported `FocusControlReceiver`, which queues the action and opens `MainActivity`; Open opens the app.
- `ReminderScheduler` schedules exact alarms (falling back to inexact when exact-alarm access is missing), recomputes local wall-clock times and body text on timezone/DST changes, rolls recurring reminders forward natively with `blockId:date` ids and dedupe, keeps the next occurrence of each recurring series beyond the 48-hour sync horizon, tracks snoozed ids and active block ids so one-off snoozes survive a sync and are canceled when notifications are turned off or the block is deleted, and schedules a daily 02:05 refresh; `ReminderReceiver` posts the reminder notification with Start focus, Snooze 5 min (recomputed body, exact when allowed, survives reschedules) and Dismiss actions; `BootReceiver` reschedules after reboot, package replace, timezone, time or date changes. `Notifications` also posts an ongoing focus-timer notification whose chronometer excludes paused time and clears it when focus ends; notification content is private on secure lock screens.
- `WidgetUpdater` renders the four `AppWidgetProvider`s from the stored widget snapshot, recomputes the next block from local time, shows a refresh prompt when the snapshot is from a previous day, deep links Schedule to the next block, adds a 48 dp Focus button, opens a habit from its row and toggles it from its check, and schedules a refresh at the next block boundary (skipping completed items). Widget colors and the blocking overlay have `values-night` variants.

Manifest permissions: `INTERNET`, `POST_NOTIFICATIONS`, `RECEIVE_BOOT_COMPLETED`, `WAKE_LOCK`, `VIBRATE`, `SCHEDULE_EXACT_ALARM`, `SYSTEM_ALERT_WINDOW`, `RECORD_AUDIO`. The app does not hold `CAMERA`: photo capture uses Android's system camera through the file chooser, so no camera permission is requested.

## iOS native overlay

The native iOS sources live in `apps/mobile/native/ios/` and are copied over the generated Capacitor project by `scripts/apply-ios-overlay.mjs`, which also patches `App.xcodeproj/project.pbxproj` (local `SuperfocusKit` Swift package, `SuperfocusWidgets` and `SuperfocusShare` extension targets embedded in PlugIns, entitlements, Info.plist and the E2E scripts as resources). `apps/mobile/ios` stays gitignored and is generated on demand. Deployment target is iOS 17.0.

- `SuperfocusKit` (Swift package, also built and checked on macOS): `ReminderPlanner` (timezone/DST wall-clock reminders, recurrence roll-forward, dedupe, quiet hours, hide-details copy, snooze copy), `WidgetPlanner` (next block from local time, stale/disabled states, refresh boundary, deep links), `DeepLink` (URL routing and external focus-control rejection), `BlockingPolicy`, `SuperfocusStore` (App Group `group.me.superfocus.clone`), `Theme` (goal colors) and `FocusActivityAttributes` (ActivityKit). `swift run --package-path apps/mobile/native/ios/SuperfocusKit SuperfocusKitChecks` runs the mechanics checks.
- `App.swift` / `AppDelegate.swift`: SwiftUI app hosting `SuperfocusBridgeViewController`; routes `superfocus://` URLs into a pending intent, registers notification categories and handles Start focus / Snooze 5 min / Dismiss, reschedules on timezone/significant-time changes, dispatches pending intents on foreground and App Intent notifications.
- `CapacitorView.swift`: registers `SuperfocusNativePlugin` in `capacitorDidLoad`, injects the Dynamic Type text scale, maps a left-edge swipe to the `backButton` event, and disables WebView content inset adjustment so safe areas come from the shared CSS.
- `SuperfocusNativePlugin.swift`: implements `getStatus`, `openSettings` (`screenTime` opens the app's Settings page), `requestPermissions` (notifications, microphone/speech, Screen Time), `getInstalledApps` (empty on iOS), `getBlockingSelection`, `presentAppPicker`, `clearBlockingSelection`, `setBlockingConfig`, `updateWidgets`, `updateLiveActivity`, `scheduleReminders` (with `hideDetails`), `getLaunchIntent`, `vibrate` (impact haptics), `exitApp`, `getAppInfo`, `setSystemBars`, `saveExportFile` (Documents/Superfocus, visible in Files), `speechAvailable`, `startSpeech`, `stopSpeech` (on-device preference, device locale), plus `getDebugState`/`debugBack` for the simulator E2E.
- `NotificationController`: `SF_REMINDER` category with Start focus / Snooze 5 min / Dismiss; schedules up to 60 reminders with a generation guard, keeps one-off snoozes across reschedules, removes snoozes for deleted blocks, marks reminders within an hour Time Sensitive only when the Time Sensitive entitlement is present, and hides block titles/bodies when hide-details is on.
- `ScreenTimeController`: checks the Family Controls entitlement with `SecTaskCopyValueForEntitlement`, requests individual authorization, presents `FamilyActivityPicker`, stores the opaque `FamilyActivitySelection` in the App Group, and applies `ManagedSettingsStore` shields only while focus is active and not paused (block list or allow list). Without the entitlement the UI explains why blocking is unavailable and disables the picker.
- `LiveActivityController` + `SuperfocusWidgets/FocusLiveActivity.swift`: starts/updates/ends the focus Live Activity (lock screen + Dynamic Island, timer, task title, goal color, Pause/End App Intent buttons, deep link to focus); ending uses a 15-minute dismissal policy.
- `SuperfocusWidgets`: WidgetKit bundle with Schedule (small/medium/large), Progress today (small/medium), Habit (small/medium, row opens the habit, check toggles it), Habit grid (medium/large, last 7 days) and Quick actions (small/medium: Add task, Brain dump, Start focus, Coach). Widgets read the App Group snapshot, recompute the next block from local time, show disabled/stale states, deep link to the exact block/habit/stats/tasks, and refresh at the next block boundary or midnight.
- `SuperfocusShare/ShareViewController.swift`: share extension for text, URLs and images; downscales images to a JPEG data URL, writes a pending share intent to the App Group and completes; the next app open lands in Brain dump with the text and image preview.
- `Shared/SuperfocusIntents.swift` + `App/AppShortcuts.swift`: App Intents and App Shortcuts for Add task, Brain dump, Start focus and Open stats, plus Pause focus / End focus intents used by the Live Activity buttons.
- `E2ERunner.swift` + `e2e-helper.js` + `e2e-script.js`: in-app simulator E2E driver; the host script `scripts/ios-simulator-e2e.mjs` boots a simulator, installs and launches the app with `--e2e`, answers host requests (device screenshots via `simctl io`, `simctl openurl`, `simctl ui appearance`) and collects `result.json` and PNGs.

Entitlements (`App/App.entitlements`): App Group `group.me.superfocus.clone`, `com.apple.developer.family-controls`, `com.apple.developer.usernotifications.time-sensitive`. The simulator build signs ad-hoc so the App Group and entitlement checks work; a device or TestFlight build needs an Apple team, provisioning profiles and Apple's approval for the Family Controls entitlement. Without that entitlement the app still builds and runs, and App blocking shows the unavailable state.

Info.plist usage descriptions: microphone, speech recognition, camera and photo library; `NSSupportsLiveActivities`; `UIFileSharingEnabled` + `LSSupportsOpeningDocumentsInPlace` so exported JSON is visible in Files; `superfocus` URL scheme.

## Privacy and data

- Local-first: no account, login, server sync or analytics. Calendar, tasks, journal, focus sessions, settings and the coach thread live in the WebView's local store on the device.
- `allowBackup=false`: Android cloud backup is off so journal entries and any coach provider key are not copied to a cloud backup. Use Settings → Data & backup → Export JSON to write a backup to `Downloads/Superfocus/` and Import JSON to restore it on another device. Importing replaces everything currently in the app.
- Permissions are optional and requested in context: notifications when you enable reminders, microphone when you start voice input, Accessibility and display-over-other-apps after an in-app disclosure, exact alarms with a rationale and graceful inexact fallback, and battery optimization as an optional reliability step.
- The Accessibility Service only checks the foreground app during focus sessions and shows the blocking screen over apps you chose. It does not read screen content or track activity outside focus sessions.
- The coach answers locally on the companion; a hosted LLM provider configured on desktop/web is not called from the phone.
- iOS: Screen Time access uses Apple's Family Controls picker; Superfocus stores opaque tokens in the App Group and never sees app usage or screen content. Shields apply only while a focus session is active and not paused, and lift on pause or end. The share extension writes shared text/images to the App Group for Brain dump; nothing leaves the device. Exported JSON is written to the app's Documents folder (`On My iPhone › Superfocus Clone › Superfocus`).

## Commands

```bash
pnpm --filter @superfocus/mobile build:web          # build the shared web bundle
pnpm --filter @superfocus/mobile add:android        # cap add android + apply the native overlay
pnpm --filter @superfocus/mobile android:overlay    # re-apply the native overlay after cap sync
pnpm --filter @superfocus/mobile sync               # build web, cap sync, re-apply the native overlay
pnpm --filter @superfocus/mobile open:android
pnpm --filter @superfocus/mobile test:android:emulator  # drive the debug APK on a running emulator
pnpm --filter @superfocus/mobile add:ios            # cap add ios + apply the native overlay
pnpm --filter @superfocus/mobile ios:overlay        # re-apply the native overlay after cap sync
pnpm --filter @superfocus/mobile sync:ios           # build web, cap sync ios, re-apply the native overlay
pnpm --filter @superfocus/mobile ios:checks         # swift run SuperfocusKitChecks (macOS or Linux)
pnpm --filter @superfocus/mobile test:ios:simulator # drive the built simulator app (needs Xcode + a simulator)
pnpm --filter @superfocus/mobile open:ios
```

The native platform folders are generated on demand and are gitignored. CI generates them on the runner (see `.github/workflows/ci.yml`).

## Tests

- Core: `packages/core/src/mobile.test.ts` (settings, blocking rules, reminders, widget snapshot, intents, share/block links) and `stats.test.ts`.
- UI component: `packages/ui/src/mobile/MobileApp.test.tsx` (35 tests: onboarding, tabs, 3-day view, plain-language quick add chips and manual corrections, block focus, tasks, coach, journal photo, brain dump, share intent, stats, split permissions and disclosures, settings, System theme, export/import, sheet focus trap/swipe/unsaved confirm and confirm-dialog focus, Android Back including dirty sheets after re-renders, quick-add shortcut and stale selection, quick-add braindump confirm, denied notification permission, help walkthrough, empty states, native sync, habit intent).
- Web E2E: `apps/desktop/e2e/mobile.spec.ts` runs the web build at 390×844 with a fake native plugin, fake speech and fake media recorder; it also measures every visible touch target (≥48 px) on a weekday across the five tabs, quick-add sheet, calendar day grid and week overview, checks 200% text scaling, System theme changes and system-bar sync, light/dark text contrast, export, help and Back.
- Android JVM: `apps/mobile/native/android/app/src/test/java/me/superfocus/clone/BlockingPolicyTest.java` and `ReminderTimeTest.java` (timezone/DST wall-clock reminders and daily refresh; `./gradlew testDebugUnitTest`).
- Android emulator E2E: `scripts/android-emulator-e2e.mjs` installs the debug APK on an emulator, attaches to the real WebView over CDP, drives the companion flows, and checks native prefs, share intent, deep links, Back from quick add, plain-language chips, task detail, journal composer, stats periods, calendar views, blocking allow mode, a real AlarmManager reminder notification with Start focus/Snooze/Dismiss actions, the ongoing focus-timer notification and its removal, JSON export to Downloads, widget provider registration, the AccessibilityService overlay, Back trapped by the overlay, the overlay Pause button, and system appearance/bar changes. Screenshots are written to `android-e2e-artifacts/`.
- iOS Swift package: `swift run --package-path apps/mobile/native/ios/SuperfocusKit SuperfocusKitChecks` (86 checks: reminder time math, DST, recurrence, quiet hours, hide-details copy, snooze copy, deep links, external focus-control rejection, blocking policy, widget planner, store round trips, JS snapshot decoding, theme).
- iOS simulator E2E: `scripts/ios-simulator-e2e.mjs` boots an iPhone simulator, installs the ad-hoc signed app, launches it with `--e2e`, and drives the real WebView through onboarding, Dynamic Type injection, calendar views, tasks, coach, journal, stats, settings (appearance, quiet hours, hide details, widgets, export), the Screen Time blocking flow, quick add (task + block), swipe-back, focus + Live Activity sync, deep links (including ignored external focus/end), shared text + image brain dump, reminder scheduling with quiet hours and hide-details, widget snapshot sync and dark appearance. Device screenshots are captured with `simctl io` into `ios-e2e-artifacts/`.

## CI

- `android` job: web build, `cap add android`, overlay, `cap sync android`, overlay, `./gradlew assembleDebug testDebugUnitTest`, uploads the debug APK and unit test results.
- `android-emulator` job: installs the emulator and `system-images;android-35;google_apis;x86_64`, builds the APK, boots a Pixel 6 AVD headless, runs `scripts/android-emulator-e2e.mjs`, and uploads screenshots.
- `ios` job: web build, `cap add ios`, `cap sync ios`, native overlay, `SuperfocusKitChecks`, ad-hoc signed simulator build, `scripts/ios-simulator-e2e.mjs`, and an unsigned device `.ipa`; uploads `ios-simulator-e2e` (screenshots, `result.json`, log) and `ios-unsigned-ipa`.

Release signing (Android upload keystore, Apple team + provisioning profiles) is tracked in GTD-276 and GTD-278.
