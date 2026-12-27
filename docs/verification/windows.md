# Windows verification (GTD-277)

Scope: the Windows desktop client built from the shared codebase — Electron shell (`apps/desktop`), shared UI (`packages/ui`), shared core (`packages/core`), the Windows native helper (`apps/desktop/native/windows-helper`, Go) and the GitHub Actions Windows runner (`.github/workflows/ci.yml`, job `desktop-windows`). No Windows machine was attached to the build thread; every Windows runtime claim below comes from the `windows-latest` runner.

## What runs on Windows

- **Helper (`sffocuswatch.exe`)**: Go module `apps/desktop/native/windows-helper`, built by `apps/desktop/scripts/build-helper.mjs` on `win32` or with `--windows` from any host (`go build`, `CGO_ENABLED=0`, `GOOS=windows`, host arch) into `apps/desktop/resources/sffocuswatch.exe`, bundled as an extra resource by `electron-builder.yml`. `package:win` passes `--windows`, so a clean macOS or Linux checkout with Go builds the helper too. The build fails if Go cannot start or the compile fails.
  - Subcommands: `installed-apps`, `list-apps`, `shield --apps <csv> [--allow <csv>] [--block-all] [--exempt <csv>] [--dry-run]`, `watch --apps <csv> [--dry-run]`, `--version`, `--help`.
  - App identity is the lower-case executable name (`slack.exe`, `chrome.exe`), matching `WINDOWS_SYSTEM.ownsApp` (`isWindowsApp` checks the `.exe` suffix) in `packages/core/src/blocking.ts`.
  - Exempt: `superfocus.exe`, `superfocus staging.exe`, `superfocus clone.exe` (the clone's own exe), `explorer.exe`, `sffocuswatch.exe`, `electron.exe`, the helper's own exe name and any `--exempt` list. The same names are filtered out of `installed-apps` and `list-apps`.
  - `installed-apps` scans Start Menu shortcuts (common + user) and the uninstall registry keys (HKLM 64/32, HKCU) through one PowerShell call (30 s timeout) and extracts 32 px PNG icons with `System.Drawing`.
  - `list-apps` enumerates visible top-level windows and maps their processes to exe names (32K UTF-16 path buffer).
  - `shield` polls every 0.3 s: a newly opened blocked app gets `WM_CLOSE` and is terminated after 1 s if it refuses (re-checking the exe name before terminating); an already-open blocked app is minimized (`SW_MINIMIZE`) and reported when it is in front; events are the same JSON lines as the macOS helper (`{blocked, name, reason?}`).
  - `watch` reports the foreground app every 1 s when it is one of the watched apps (`{front, name?}`).
  - `--dry-run` prints what it would do and exits without touching any app.
- **Main process**: helper path resolution (`sffocuswatch.exe` in packaged resources or `resources/`), Windows `.ico` tray icon (`resources/tray-win.ico`) with tooltip and click-to-open, main-window icon (`resources/icon.ico`), no application menu (`Menu.setApplicationMenu(null)`), `app.setAppUserModelId('me.superfocus.clone')`, single-instance lock (`second-instance` focuses the main window and follows a deep link), `superfocus-desktop://open?to=/route` deep links (initial argv, `second-instance`, macOS `open-url`), protocol registration when packaged, Windows permissions reported as granted (`screenPermission: 'granted'`, `accessibilityPermission: true`), Windows hosts path (`%SystemRoot%\System32\drivers\etc\hosts`; hosts controls stay macOS-only in the UI, as the original has no hosts blocking), `Alt+Shift+C` default ask-coach shortcut, `Ctrl+…` labels in the UI, `system tray` copy, and a `No extra permissions needed on Windows.` status line in Settings → Desktop app.
- **Store writes**: `store.json` is written through a temp file and rename; transient Windows locks (`EPERM`, `EACCES`, `EBUSY`) are retried up to 8 times with backoff so a Defender/indexer scan does not drop a mutation.
- **Packaging**: `electron-builder --win` builds the NSIS installer (`apps/desktop/release/*.exe`) and `win-unpacked/` with `sffocuswatch.exe`, `tray-win.ico` and `icon.ico` in `resources/` and the app icon.

## CI evidence

Run: [CI run on `ticket/gtd-277-windows-client`](https://github.com/jerrison/hyperfocus/actions/runs/52140326027) (job `desktop-windows`, `windows-latest`). The same job runs on every pull request and push to `main`.

| Step | What it proves | Result |
| --- | --- | --- |
| `go test ./...` in `apps/desktop/native/windows-helper` | Helper argument parsing, exempt list, block/allow/block-all rules, dry-run targets, JSON event shapes; Windows-only smoke tests for `installed-apps`, `list-apps` and the foreground probe | PASSED |
| `pnpm test` | All unit and component tests (core, UI, desktop main) on Windows, including the Node-script fake helper runner and the store write retry tests | PASSED |
| `pnpm test:e2e` | Builds the UI, the desktop app and `sffocuswatch.exe`, then runs the full Playwright Electron suite on Windows: shell, calendar, tasks, goals, seasons, focus, floating timer, spotlight, reminders, journal, coach, toolkit, settings, onboarding, blocking, mechanics, shortcuts, persistence, web build, deep links/single instance and the screenshot capture | PASSED |
| `electron-builder --win --publish never` | Unsigned NSIS installer and `win-unpacked/` with `sffocuswatch.exe`, `tray-win.ico` and `icon.ico` in `resources/` | PASSED |
| `node apps/desktop/scripts/verify-packaged-windows.mjs` | Launches the packaged `Superfocus Clone.exe` with an isolated `SUPERFOCUS_USER_DATA_DIR`: `app.isPackaged` true, no application menu, `sffocuswatch.exe` bundled and `--version` prints `sffocuswatch 1.0.0`, `tray-win.ico` and `icon.ico` bundled, `blocking.getStatus().helperAvailable` true with the helper path in `resources`, `getAppInfo()` reports `win32` with granted permissions and all five shortcuts, sample data seeded, default `%APPDATA%\superfocus-clone` untouched, screenshot `packaged-day.png` | PASSED |

Artifacts uploaded by the job: `desktop-windows-installer` (NSIS `.exe`), `desktop-windows-unsigned` (`win-unpacked/`), `desktop-windows-screenshots` (25 PNGs: 18 main-window screens at 1280×1049 and 7 overlay screens at their native window sizes), `desktop-windows-packaged` (`packaged-verification.json`, `packaged-day.png`), and `desktop-windows-e2e-failure` on failure.

## Screenshots and side-by-side comparison

`apps/desktop/e2e/screenshots.spec.ts` captures the same 25 desktop screens as the GTD-279 macOS renders (Day/Week/Month, Tasks, Journal, Toolkit, Season, Settings tabs, Coach, Focus page, Spotlight task/journal/coach, floating bubble/card, summary dialog, reminder, shield, shortcuts dialog, restored day, onboarding welcome) at 1280×1049 logical. On the 100%-scale Windows runner the PNGs are 1280×1049 for the 18 main-window screens and the overlay windows' native sizes (spotlight 480×239 / 480×176 / 720×176, floating timer 320×112, reminder 380×96, shield 420×446); the macOS GTD-279 renders are 2560×2098 at 2×. The Windows artifact is in `~/.capy/artifacts/captain-hyperfocus/renders/GTD-277/windows/`; the side-by-side composites against the HYPE-2 original renders are in `renders/GTD-277/side-by-side/` (the Windows side is scaled 2× to the 2560×2098 reference) with notes in `renders/GTD-277/comparison.md`.

The original Superfocus.app is macOS-only in this environment (HYPE-2 is a macOS capture); the original's Windows renderer is the same web bundle, so the reference column is the HYPE-2 macOS capture (code-derived where no original screenshot exists), and the Windows clone column shows the same UI rendered on Windows.

## Accepted differences on Windows

- **Hosts file blocking** stays macOS-only in the UI (`BlockingSettingsTab` disables the hosts buttons on Windows with a note pointing to the browser extension). The original desktop app has no hosts blocking at all; the clone's `WebsiteBlocker` still resolves the Windows hosts path (`%SystemRoot%\System32\drivers\etc\hosts`) and the browser extension works on Windows.
- **OS notification banners** are not built (in-app notices and the reminder window are used on every platform; GTD-336).
- **Reality Tracking** capture is not built (GTD-328); the Windows permission status reports granted, matching the original's "Windows always granted".
- **App icons** for `installed-apps` are extracted through PowerShell `System.Drawing` (32 px PNG); the macOS helper uses `NSWorkspace` icons.
- **Shield behavior**: already-open blocked apps are minimized (`SW_MINIMIZE`) rather than hidden with `NSRunningApplication.hide()`; newly opened blocked apps receive `WM_CLOSE` and are terminated after 1 s if they refuse. Real OS hiding/closing is not exercised by automated tests on either platform (the E2E suite uses a fake helper; the real helper's `--dry-run` and `list-apps`/`installed-apps` run on the Windows runner).
- **Signing and auto-update** are out of scope (GTD-333): the installer is unsigned and there is no update feed.

## Not proven on Windows

- Real app closing/minimizing by `sffocuswatch.exe` against a live blocked app (dry-run, `installed-apps`, `list-apps` and the packaged helper launch are exercised; the E2E suite uses a fake helper).
- The NSIS installer's interactive install/uninstall flow (the installer is built and uploaded; the unpacked app is launched and verified).
- Global shortcuts when another app already owns the chord (registration is best-effort; `getAppInfo().shortcutsRegistered` reports the result).
- Windows hosts file writes (disabled in the UI; unit-tested with a temp file).
- Audible audio output, OS notification banners, tray icon pixels, and a real browser loading the generated extension (same gaps as macOS).
