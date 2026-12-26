# Mobile companion (Capacitor)

The mobile app is a companion to the desktop client, not the full client. It wraps the shared web build from `packages/ui/dist/web` with Capacitor for Android and iOS.

## Companion scope

- Calendar (Day, 3 Days, Week, Month)
- My tasks
- Coach
- Journal
- Stats
- Brain dump
- Start Focus
- Notifications
- Home-screen widgets
- On-phone app blocking (iOS Screen Time picker, Android AccessibilityService + overlay)

Full planning surfaces (season planning, coaching kickoff, calendar connections, Toolkit setup) stay on desktop/web.

## Commands

```bash
pnpm --filter @superfocus/mobile build:web   # build the shared web bundle
pnpm --filter @superfocus/mobile add:android # generate apps/mobile/android (needs Android Studio/SDK to build)
pnpm --filter @superfocus/mobile add:ios     # generate apps/mobile/ios (needs Xcode + CocoaPods to build)
pnpm --filter @superfocus/mobile sync        # copy the web build into the native projects
pnpm --filter @superfocus/mobile open:android
pnpm --filter @superfocus/mobile open:ios
```

The native platform folders are generated on demand and are gitignored in the scaffold. CI generates them on the runner (see `.github/workflows/ci.yml`).

## Prerequisites not installed on Jerrison's Mac yet

- Android: Android Studio, Android SDK (platform tools + build tools), JDK 21.
- iOS: Xcode (full app, not only Command Line Tools) and CocoaPods.

Release signing (Android upload keystore, Apple team + provisioning profiles) is tracked in GTD-276 and GTD-278.
