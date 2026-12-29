# Rust + egui stack

## Context

ADR-0003 built the clone as a shared TypeScript/React UI in `packages/ui`, wrapped by Electron for desktop and Capacitor for mobile, with the domain model and local store in `packages/core`. The app reached feature parity in TypeScript (about 59k non-test TS/TSX lines across core, ui, and desktop, plus about 7.7k native Swift/Java lines for the OS-mandated overlays: the macOS `sffocuswatch` helper, Android AccessibilityService, iOS WidgetKit/Live Activity/Screen Time/share extension), with unsigned builds wired for macOS, Android, and iOS (signing, notarization, and the Windows build remain follow-ups).

An earlier Rust + egui prototype ("focusday") at `/Users/jerrison/Documents/Craft Anything/superfocus/app` (about 5.7k lines, 68 tests) proved the calendar, journal, season, toolkit, shield, music, and settings surfaces can be carried in egui with a single native binary per platform. On 2026-12-29 Jerrison settled, via grill-with-docs ("agree all", "yes to all questions", "go"), to rewrite the whole clone in Rust + egui/eframe and retire the TypeScript app once the rewrite reaches parity.

## Decision

- **One Rust app in egui/eframe.** Replace `packages/core`, `packages/ui`, `apps/desktop`, and the shared Capacitor mobile shell with a single Rust codebase. Lift focusday's egui code in as the base.
- **OS-mandated pieces stay native:** Android AccessibilityService (Java/Kotlin); iOS WidgetKit, Live Activity, Screen Time, and share extension (Swift). The macOS `sffocuswatch` helper moves to Rust (`objc2`).
- **Cargo workspace at `rust/`:**
  - `sf-core` — domain model, local JSON store, seed, JSON export/import, date/id helpers, and later the feature logic.
  - `sf-ui` — egui screens, theme, and widgets.
  - `sf-desktop` — desktop windows, tray, shortcuts, blocking, and the helper bridge.
  - `sf-helper` — the Rust `sffocuswatch` helper.
  - `sf-mobile` arrives with the mobile slice (GTD-410).
- **The TypeScript app stays at the repository root until parity.** Then it is removed from `main` and the Rust workspace takes the root; the TypeScript code is kept on a tag/branch as reference.
- **Targets:** all four — macOS first, then Android and iOS (egui/eframe on both phones with the native overlays kept), Windows last. For the rewrite this replaces the macOS → Windows → Android → iOS platform order in ADR-0008; ADR-0008's build rules (unsigned builds, local macOS/Android, CI when enabled) still apply.
- **Parity bar:** full parity against `docs/verification/matrix.md`, including the gap features (GTD-328 Reality Tracking, GTD-329 integrations, GTD-333 OS integration, GTD-336 Top Thing polish, GTD-332 subtasks, GTD-367 mobile focus music).
- **Data compatibility:** the same local-first `store.json` schema (version 1, the 39 collection names, entity field names and ids) and the same `superfocus-clone-export` v1 JSON export/import, so an existing TypeScript `store.json` or export imports unchanged and round-trips.
- **Verification:** egui_kittest UI tests + wgpu snapshot renders + unit tests + a launch-and-screenshot script; Playwright is dropped.
- **Process:** one rewrite thread at a time; umbrella GTD-402 with slices GTD-403–GTD-412.

This ADR supersedes ADR-0003 (shared TypeScript stack). ADR-0001 (local-first client clone), ADR-0006 (pluggable LLM coach with local fallback), and ADR-0007 (local-first integrations) carry over unchanged.

## Consequences

- Two codebases live side by side until parity: the TypeScript app remains the shipping app at the root, while the Rust workspace grows in `rust/`. The TypeScript app is not modified for rewrite work; `sf-core` tests load checked-in TypeScript fixtures (`rust/crates/sf-core/tests/fixtures/`) to keep the data formats aligned.
- The UI is immediate-mode egui rather than React: screens, layout, and widgets are rebuilt in `sf-ui`, with egui_kittest and snapshot renders replacing Testing Library and Playwright.
- The app becomes a small native binary per platform instead of an Electron/Capacitor bundle, but the native overlays (macOS helper, Android accessibility, iOS extensions) remain separate platform code.
- OS integration, tray, global shortcuts, and window management move from Electron/Node APIs to Rust crates and platform APIs in `sf-desktop` and `sf-helper`.
- The rewrite is large: slices GTD-403 (workspace + `sf-core` foundation) through GTD-412 (Windows), one at a time; the gap tickets stay as parity scope.
- GitHub Actions is disabled for lack of minutes, so Rust checks run locally (`cargo build`, `cargo test -p sf-core`) and their results go in the pull request evidence.
