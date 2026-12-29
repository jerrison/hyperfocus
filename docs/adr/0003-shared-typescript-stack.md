# Shared TypeScript UI with Electron and Capacitor shells

**Superseded by [ADR-0009](0009-rust-egui-stack.md) (2026-12-29).** The TypeScript app stays at the repository root as the shipping app until the Rust rewrite reaches parity; this decision is kept for history.

## Context

The clone targets macOS, Windows, Android, and iOS. An earlier Rust + egui clone exists at /Users/jerrison/Documents/Craft Anything/superfocus/app and stays as a reference only. The original Superfocus apps are Electron on desktop and share a web bundle with the mobile apps.

## Decision

Build one shared TypeScript/React UI in `packages/ui`, wrapped by Electron (electron-vite) for macOS and Windows in `apps/desktop` and by Capacitor for Android and iOS in `apps/mobile`. Domain types and the local data layer live in `packages/core`.

## Consequences

- One UI codebase ships to all four platforms; platform-specific behavior lives behind thin shells and bridges.
- Desktop-only features (floating timer, tray, global shortcuts, app blocking, Reality Tracking) and mobile-only features (widgets, Live Activity, phone app blocking) need platform adapters.
- The Rust + egui clone is not built on; it remains a reference for mechanics.
