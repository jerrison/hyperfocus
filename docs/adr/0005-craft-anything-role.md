# Craft Anything studies; the Capy crew builds

## Context

Craft Anything is installed and already holds an investigation of Superfocus (mechanics, evidence, checks, and a reference Rust clone). The clone itself is built by the Capy crew in this repository.

## Decision

Use Craft Anything as the engine for study, evidence, and checks. The Capy crew builds the clone in `jerrison/hyperfocus`.

## Consequences

- Research findings flow from Craft Anything's project and the crew's research reports into the clone's docs and code.
- Craft Anything's build checks are not the clone's build pipeline; the clone uses its own pnpm scripts and CI.
- Evidence stays traceable: mechanics and rules cite the original's code or observed behavior.

Update (2026-12-27): the repository is now public and named `jerrison/hyperfocus` (renamed from `jerrison/superfocus-clone`).
