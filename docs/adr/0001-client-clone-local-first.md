# Client clone, local-first

## Context

Superfocus is a hosted product: its desktop and mobile apps read and write through Superfocus servers, and most features require an account. The goal is a private, exact clone of the client for macOS, Windows, Android, and iOS.

## Decision

Build a client clone that stores all data locally on the device. Reproduce every screen, flow, and mechanic, but replace the hosted backend with a local data layer. There are no Superfocus servers and no login.

## Consequences

- Accounts, sync, online calendar connections, Slack and meeting connectors, billing, and server-side coach features have no hosted counterpart and must be redesigned locally or left out.
- The local data layer is the source of truth; backup, export, and migration are our responsibility.
- The clone runs fully offline.
