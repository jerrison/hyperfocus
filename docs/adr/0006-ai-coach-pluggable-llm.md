# AI coach: pluggable LLM with a local rule fallback

## Context

Superfocus ships a coach (chat, daily sync, loops, season read) that runs on Superfocus's own servers and account. The clone is local-first: no Superfocus servers, no login, and every piece of data stays on the device. A coach that only works with a cloud key would leave the offline clone without one of its main surfaces; a coach that hard-codes one vendor would tie the clone to that vendor's pricing and terms.

## Decision

The coach sits behind a provider interface with two implementations:

- A **local rule-based fallback** that runs on-device with no network and no key. It is the default and always available.
- A **pluggable LLM provider** the person can configure with their own endpoint and key. The key is stored locally on the device, never committed, and never sent anywhere except the configured endpoint.

Coach prompts and responses stay local. The coach surfaces (Coach bar, daily sync, loops) land in GTD-283.

## Consequences

- The clone works offline with deterministic, testable coach behavior; tests exercise the rule fallback.
- LLM quality is opt-in and depends on the provider the person chooses; there is no Superfocus account or server in the loop.
- The provider interface is the seam: adding a provider does not touch coach UI or storage.
- Anything that needs a network call is clearly marked in the UI and can be turned off.
