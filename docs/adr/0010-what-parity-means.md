# What parity means

## Context

ADR-0009 set full parity against `docs/verification/matrix.md` as the bar for the Rust rewrite, including the gap features. On 2026-12-31 the captain chose to record the rows that need an account, a hosted service, a third-party connector, telemetry or web routes as accepted differences, and to build only the local OS features.

## Decision

- Parity is measured by `docs/verification/matrix.md`: every row is built, or recorded as an accepted difference with its reason.
- Connectors, login, payments, analytics, web routes and other hosted rows stay accepted differences under ADR-0001 and ADR-0007.
- Local OS features (single-instance lock, deep links, app menu) are built. Auto-update is deferred until a signed release feed exists.
- The Windows helper (GTD-277) stays in parity scope.
- Local rows left out of the parity bar are tracked as gap work: subtask nesting (GTD-332), OS notification banners and goal-preset assignment (GTD-336).

## Considered Options

- Build connectors with keys the person supplies: more parity, but OAuth tokens and third-party credentials on the device.
- Build auto-update now against a local feed: more work before anything can ship, with no signed release to update from.

## Consequences

- GTD-329, GTD-337 and the telemetry and web-route rows close as accepted differences.
- The TypeScript app can be retired when the remaining matrix rows are built.
- Deep links use the same `superfocus://` scheme on desktop as mobile, reusing the mobile parser.
- The Coach LLM provider stays in `store.json`, redacted on export (ADR-0006).
