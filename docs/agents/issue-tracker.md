# Issue tracker: Linear

Issues for this repo live in Linear, project **Hyperfocus** (`P-GTD-25`, team `GTD`): https://linear.app/dev-nada/project/hyperfocus-69de3f9c9392/issues. GitHub Issues are not the issue tracker for this repo's work: the engineering skills read and write Linear, not GitHub Issues.

The full workflow — what goes in Linear, what stays in GitHub, and when to write a line — is in `docs/agents/ticket-flow.md`. Read it before creating or updating an issue.

## Conventions

- **Read an issue**: read it by identifier (for example `GTD-291`) with its description and comments. Keep the user's own words and images when adding to it.
- **Create an issue**: give it a title, an agent-ready description — goal, scope, checkable done-when, and context pointers (files, docs, related tickets) — and the right state. A session that starts with nothing but the issue must be able to carry on.
- **States**: `Triage` → `Next` → `Waiting` → `Done`; `Someday` for deferred work. `Canceled` and `Duplicate` also exist for issues closed as not planned or as duplicates.
- **Blocking**: record blocked-by relations on the ticket that waits, so a ticket is startable only when its blockers are done; when the work has a GitHub issue, its blocking edges stay there too (`docs/agents/ticket-flow.md`).
- **Comment when** a decision is made, a review is settled, or work is merged: what was decided or built, the evidence, and what is left open.
- **Decisions and rules for the whole project** go on GTD-291 (Decisions that hold for the whole project): the rule, the date, and one line of why.
- **When work stops on something only the user can give**, assign the ticket to the user with a `## What I need from you` section (one thing to do or decide, your recommendation, and what happens if they leave it), and unassign it once they have answered. `docs/agents/ticket-flow.md` has the states and due-date rules for this.

## Linear tools

Use the Linear tools (`tools.linear.*`):

- `tools.linear.SearchEntities` — find issues, projects, and other entities by plain text (pass a `queries` array and one `entityType` per call; labels and users are their own entity types). A human-readable identifier such as `GTD-291` or `P-GTD-25` resolves directly.
- `tools.linear.ListIssues` — list issues in a view (project, team, user, and so on) with filters and pagination.
- `tools.linear.RetrieveEntities` — read an issue by identifier with its description and comments (pass `selectByType` to pull the expanded fields).
- `tools.linear.CreateIssue` — create an issue in project Hyperfocus (team GTD).
- `tools.linear.UpdateIssue` — change state, assignee, labels, or relations.
- `tools.linear.PostComment` / `tools.linear.EditComment` — comment on an issue or edit a comment.

`ListIssues` and `RetrieveEntities` return formatted text, not JSON — read the text rather than parsing it as JSON. `RetrieveEntities` and `SearchEntities` accept identifiers (`GTD-291`, `P-GTD-25`); tools that take an entity reference (`ListIssues` project view, `CreateIssue` project, `UpdateIssue`, `PostComment`) need the UUID, so resolve it with `SearchEntities` first.

## When a skill says "publish to the issue tracker"

Create a Linear issue in project Hyperfocus (team GTD).

## When a skill says "fetch the relevant ticket"

Read the issue by identifier with its description and comments, as in **Read an issue** above.

## Pull requests as a triage surface

**PRs as a request surface: no.** GitHub pull requests are not triaged as requests; this repo's pull request routine is in `docs/agents/pull-requests.md`.
