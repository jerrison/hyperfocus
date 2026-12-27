# Integrations are local-first

## Context

The original Superfocus connects to Google and Microsoft calendars, reads the system calendar, blocks distracting apps during focus sessions, and sells subscriptions through Stripe. Each of those is a server or third-party dependency. The clone has no Superfocus servers, no login, and no payments.

## Decision

Integrations stay on the device:

- **Calendars:** the clone's own blocks are the local calendar. System calendar access (EventKit on macOS/iOS, the Windows calendar APIs, Android's calendar provider) is read-only and one-way into the clone. No OAuth calendar sync in the clone.
- **App blocking (shield):** per-platform and best effort. macOS and Windows use the OS's own focus/blocking hooks where available; Android uses accessibility services; iOS uses Screen Time. Where the OS does not allow it, the shield degrades to an in-app reminder instead of failing.
- **No payments:** there is no Stripe integration, no subscription, and no paywall. Every feature is available locally.

## Consequences

- No account, OAuth client, or server is needed to run the clone; nothing leaves the device.
- Calendar sync is one-way (system → clone); edits in the clone do not write back to the system calendar.
- Blocking depends on OS permissions the person grants; the clone must handle "permission denied" gracefully on each platform.
- Subscription and checkout screens from the original are intentionally absent.
