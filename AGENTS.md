## How agents work here

- **Approval** is given in chat, never by a ticket. Needs the user's own words each time: publishing, distributing or releasing the clone, spending money, or changing the original Superfocus app or its data. Approved in advance: pushing, opening and merging a change that went through `docs/agents/pull-requests.md`, without asking, as soon as Greptile's checks pass, since 2026-12-26.
- **Private:** keep keys, passwords, API tokens, and Jerrison's Superfocus account data out of every commit, ticket, comment and pull request. Name the thing and leave its value out.

### Ticket flow

Linear is the ledger: the session that talks to the user gives every decision and every piece of work a line there in the same turn, and a subagent reports its choices, findings and leftovers to that session. The ticket holds the spec; the pull request holds the evidence. Read `docs/agents/ticket-flow.md` when a request comes from Linear, and before ending a turn that decided, started, merged, released, found or put off something, or that stops on something only the user can give.

- Project: [Hyperfocus](https://linear.app/dev-nada/project/hyperfocus-69de3f9c9392/issues)
- Rules for the whole project go on: [Decisions that hold for the whole project](https://linear.app/dev-nada/issue/GTD-291/decisions-that-hold-for-the-whole-project)

### Pull requests

A change gets a branch of its own from fresh `main` and reaches `main` through one pull request, which the session that talks to the user merges once its checks and its review are settled. A subagent builds on the branch it was given and reports its tip: it pushes, opens or merges only when its brief says so. Read `docs/agents/pull-requests.md` before the first commit of a change, before each push, before a merge, and when a review comment arrives.

- Review bot: Greptile, `docs/agents/greptile.md`
- **Every Greptile issue is addressed before merging:** each one fixed test-first, or replied to in its thread with the reason the change stands; every thread resolved and Greptile's review of the tip ended or its page says to stop; never merge with an open Greptile thread.

### Rust workspace

The Rust rewrite ([ADR-0009](docs/adr/0009-rust-egui-stack.md), umbrella GTD-402) lives in `rust/`: a Cargo workspace with `sf-core` (domain model, local JSON store, seed, export/import), `sf-ui`, `sf-desktop`, and `sf-helper`. The TypeScript app stays at the root and is not changed for rewrite work until parity. Run Rust checks from `rust/` with `cargo build` and `cargo test -p sf-core` (or `cargo test --workspace`); `rustfmt` and `clippy` are not installed on the build Mac, so keep formatting tidy by hand. `sf-core` stays data-compatible with `packages/core`: `store.json` version 1, the 39 collection names, entity field names and ids, and the `superfocus-clone-export` v1 JSON export; `cargo test -p sf-core` loads the TypeScript fixtures in `rust/crates/sf-core/tests/fixtures/`. GitHub Actions is disabled, so run the checks locally and record them in the PR evidence.

## Agent skills

### Issue tracker

Issues live in Linear, project Hyperfocus (team GTD), not GitHub Issues. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels, mapped to Linear labels. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
