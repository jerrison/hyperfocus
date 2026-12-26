# Superfocus Clone

A private, local-first clone of [Superfocus](https://www.superfocus.me/) for macOS, Windows, Android, and iOS. Every screen, flow, and mechanic is reproduced; all data stays on the device. There are no Superfocus servers and no login.

This repository is the shared foundation (GTD-274): design docs from the round-1 grill, a pnpm monorepo, the shared React UI shell and design tokens, the local data layer, the Electron desktop shell, the Capacitor mobile shell, and CI. Feature screens and platform builds land in GTD-275–279.

## Stack

- **Shared UI** (`packages/ui`): React 19 + TypeScript + Vite, TanStack Router, TanStack Query, Radix UI, framer-motion, Recharts, Tailwind v4 with oklch CSS custom-property tokens, Zustand, zod, date-fns.
- **Desktop** (`apps/desktop`): Electron + electron-vite + electron-builder for macOS and Windows.
- **Mobile** (`apps/mobile`): Capacitor wrapper around the shared web build for Android and iOS (companion app scope).
- **Core** (`packages/core`): zod domain model, branded IDs, storage adapter interface, in-memory adapter, and typed collections.
- **Tooling**: pnpm workspaces, TypeScript 6, ESLint 10 + typescript-eslint, Vitest 5 + Testing Library, GitHub Actions.

## Repository layout

```
.
├── GLOSSARY.md                 # domain language (no implementation details)
├── docs/adr/                   # 0001–0005 round-1 decisions
├── packages/
│   ├── core/                   # domain model + local data layer
│   │   └── src/
│   │       ├── ids.ts          # branded UUID schemas + factories
│   │       ├── domain.ts       # Season, Goal, Task, Subtask, Block, FocusSession, JournalEntry
│   │       ├── storage.ts      # StorageAdapter interface + MemoryStorageAdapter
│   │       ├── collection.ts   # schema-validated collection repository
│   │       └── store.ts        # createLocalStore(adapter)
│   └── ui/                     # shared React UI shell + design tokens
│       ├── web/                # standalone web entry (Capacitor webDir)
│       └── src/
│           ├── styles/         # tokens.css (light + dark), fonts.css, base.css, index.css
│           ├── assets/fonts/   # fonts extracted from Superfocus 1.11.2
│           ├── components/     # AppShell, PlaceholderPage, window placeholders
│           ├── pages/          # Today, Tasks, Focus, Journal, Coach, Toolkit, Design
│           ├── router.tsx      # TanStack Router route tree
│           └── App.tsx         # QueryClient + LocalStore + environment providers
├── apps/
│   ├── desktop/                # Electron shell (5 renderer windows)
│   │   ├── electron.vite.config.ts
│   │   ├── electron-builder.yml
│   │   └── src/
│   │       ├── main/           # app lifecycle, window specs, IPC
│   │       ├── preload/        # contextBridge: window.superfocus
│   │       ├── shared/         # bridge + window-kind contracts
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
| `pnpm test` | Vitest across `packages/core` and `packages/ui`. |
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
| Main | `src/renderer/index.html` | 1440×900 default, min 800×600; full app shell with routes. |
| Mini (floating timer) | `src/renderer/mini/index.html` | 360×96, min width 320, max width 600; frameless, always on top. |
| Reminder | `src/renderer/reminder/index.html` | 380×120; frameless, always on top. |
| Shield | `src/renderer/shield/index.html` | 420×340; centered horizontally, one third down the display. |
| Spotlight | `src/renderer/spotlight/index.html` | 480×140, min height 88, max width 900; top 24% of the display. |

`src/main/windows.ts` holds the window specs and `createAppWindow(kind)`; `src/main/index.ts` opens the main window and registers the `desktop:open-window` IPC channel. The preload exposes `window.superfocus` (`platform`, `versions`, `openWindow`). The Today page has buttons to open each window when running in Electron.

The main process sets `userData` to `<appData>/superfocus-clone`, so the clone never reads or writes the original app's `~/Library/Application Support/Superfocus` data. The scaffold uses appId `me.superfocus.clone` and productName `Superfocus Clone` so it can coexist with the installed original; final branding is a GTD-275 decision.

## Mobile companion scope

The mobile app is a companion to the desktop client, not the full client: Calendar (Day, 3 Days, Week, Month), My tasks, Coach, Journal, Stats, Brain dump, Start Focus, notifications, home-screen widgets, and on-phone app blocking. Full planning surfaces (season planning, coaching kickoff, calendar connections, Toolkit setup) stay on desktop/web. See `apps/mobile/README.md`.

## Design system

- **Tokens**: `packages/ui/src/styles/tokens.css` carries the light and dark oklch custom properties extracted from Superfocus 1.11.2 (`out/renderer/assets/styles-BXWEF4Ah.css`), plus layout tokens from `MECHANICS.md` / HYPE-2 (calendar hour height 72 px, time column 64 px, focus bar 44 px, window minimums, shield/spotlight/floating-timer widths). `src/styles/index.css` maps them into Tailwind v4 via `@theme inline`.
- **Fonts**: Public Sans, Geist Sans, Geist Mono, Stack Sans Headline/Text, IBM Plex Serif, Instrument Serif, and Caveat are extracted from the original app bundle into `packages/ui/src/assets/fonts/` and declared in `src/styles/fonts.css`.
- **Icons**: `lucide-react` is the placeholder icon set; the final icon inventory (Hugeicons in the original) is a follow-up.
- **Living style guide**: the `/design` route in the UI shell shows color, typography, radii, and layout tokens.

## Local data layer

`packages/core` defines the domain model with zod schemas and branded IDs: `Season`, `Goal` (season, support, inbox), `Task`, `Subtask`, `Block`, `FocusSession`, and `JournalEntry`. `StorageAdapter` is the persistence boundary (`get`, `put`, `delete`, `list`, `clear` over named collections); `MemoryStorageAdapter` is the in-memory implementation used by the UI shell and tests. `createLocalStore(adapter)` returns schema-validated collections. SQLite (desktop) and IndexedDB (web/mobile) adapters land in follow-up work.

## Verification on this Mac (2026-12-26)

Environment: macOS arm64, Node v26.15.1, pnpm 12.31.0.

```text
$ pnpm install --frozen-lockfile
✓ Lockfile passes supply-chain policies
· Lockfile is up to date, resolution step is skipped
Done in 56ms using pnpm v12.31.0

$ pnpm typecheck
$ tsc --noEmit -p tsconfig.json && pnpm -r --if-present typecheck
packages/core typecheck: Done
apps/mobile typecheck: Done
packages/ui typecheck: Done
apps/desktop typecheck: Done

$ pnpm lint
$ eslint .
(47 files linted, 0 errors, 0 warnings)

$ pnpm test
✓ |core| src/ids.test.ts (2 tests)
✓ |core| src/store.test.ts (5 tests)
✓ |ui| src/App.test.tsx (5 tests)
Test Files  3 passed (3)
Tests       12 passed (12)

$ pnpm build
$ pnpm --filter @superfocus/ui build && pnpm --filter @superfocus/desktop build
dist/web/index.html  0.76 kB │ gzip: 0.42 kB
✓ built in 179ms
out/main/index.js    4.15 kB
out/preload/index.js 0.41 kB
out/renderer/index.html + mini/ + reminder/ + shield/ + spotlight/
✓ built in 173ms
```

Additional checks:

- **Electron smoke test**: loaded the built `index.html`, `mini/index.html`, `reminder/index.html`, `shield/index.html`, and `spotlight/index.html` in Electron 45.8.2 with the built preload (hidden windows). All five rendered their expected content, `window.superfocus` was exposed (`platform: darwin`), Public Sans and the light oklch background applied, and there were no console errors.
- **Capacitor check**: `cap add android`, `cap sync android`, and `cap add ios` succeeded with Capacitor 9.2.1 and copied `packages/ui/dist/web` into the generated native projects. The generated `android/` and `ios/` folders are gitignored and were removed after the check.
- **Not run here**: native Android Gradle build (no Android SDK/JDK toolchain configured for this project), iOS `xcodebuild` (no full Xcode), electron-builder packaging (unsigned packaging runs in CI; signing needs certificates).

## CI

`.github/workflows/ci.yml` runs on push to `main`, pull requests, and manual dispatch:

| Job | Runner | What it does | Needs for release |
| --- | --- | --- | --- |
| `quality` | ubuntu-latest | `pnpm install --frozen-lockfile`, typecheck, lint, test, web build. | — |
| `desktop-macos` | macos-latest | Desktop build + unsigned `electron-builder --mac --dir`. | Apple Developer ID certificate + notarization secrets (GTD-275). |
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

## Follow-ups

- GTD-275 macOS build, GTD-276 iOS build, GTD-277 Windows build, GTD-278 Android build, GTD-279 verification.
- Install full Xcode and Android SDK/JDK on the build machine (not installed on Jerrison's Mac yet).
- Extract the remaining assets and final icon set from the original app bundle.
- Add SQLite and IndexedDB `StorageAdapter` implementations.
- Replace placeholder pages with feature screens and wire the remaining desktop windows to real state.
