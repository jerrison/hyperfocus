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

## Agent skills

### Issue tracker

Issues live in Linear, project Hyperfocus (team GTD), not GitHub Issues. See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels, mapped to Linear labels. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
