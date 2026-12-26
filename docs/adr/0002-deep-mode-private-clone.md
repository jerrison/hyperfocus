# Deep-mode inspection of a private clone

## Context

The clone must match Superfocus exactly, including behavior that is not visible from the UI or public documentation. Craft Anything supports lighter inspection modes and a deep mode that decompiles and traces the app.

## Decision

Use Craft Anything in deep mode to inspect the original Superfocus apps, and keep the clone private for personal use. The original app on Jerrison's Mac holds real data and is observed only, never modified.

## Consequences

- Evidence comes from the original's own code and runtime behavior, not guesses; findings live in Craft Anything's project and the crew's research reports.
- The clone is not distributed, so branding and assets are reproduced as-is for private use only.
- Inspection stays read-only with respect to the original app and its data.
