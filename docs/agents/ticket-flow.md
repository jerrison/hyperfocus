# Ticket flow

**Linear is the ledger.** Every decision and every piece of work has a dated line there, so the user can follow all of it in one place. GitHub is the workshop: specs, tickets, blocking edges and evidence, in full. A chat ends and a context gets compacted, but a ticket stays.

| From → to | Where | What the ticket carries |
| --- | --- | --- |
| User → agent | Linear, project [Hyperfocus](https://linear.app/dev-nada/project/hyperfocus-69de3f9c9392/issues) | What the user wants, often one line |
| Agent → user | The same project | The ledger, and tickets assigned to the user for what only they can decide or do |
| Agent → agent | GitHub Issues | Specs, tickets, blocking edges, review findings, evidence |

## The ledger

Write the line in the same turn as the event:

| When | The line | Where in Linear |
| --- | --- | --- |
| The user settles something in chat: an answer, an approval, a "not now", a correction | The decision in the user's terms, the date, and what it replaces | A comment on the feature's ticket |
| The user sets a rule for the whole of the Superfocus clone or for how agents work | The rule, the date, one line of why | [Decisions that hold for the whole app](https://linear.app/dev-nada/issue/GTD-291/decisions-that-hold-for-the-whole-app) |
| A builder or reviewer settles what the spec left open, or turns a finding down | What the user will see or can no longer rely on | A comment on the feature's ticket, grouped by feature |
| A spec is published | A checklist of its tickets, each linked | The body of the feature's ticket |
| A ticket is merged to `main` | Its box ticked, with the pull request | The same checklist |
| Work is found, or put off | What is wrong or wanted, and where it was found | A ticket of its own; under "Left open" on the feature's ticket if it is a detail of that feature |

**A turn that decided, started, merged, found or put off something is finished when each of those has its line.** Before ending it, name each one and the ticket that holds it. One with no ticket gets one.

**One ticket per feature, fix, or thing the user must do.** A feature too large for one ticket gets sub-issues, one for each part that reaches the user by itself. GitHub's tickets are lines in the checklist: linked, with a few words on what each does.

Write for the user: the owner, who doesn't read the code. Plain words, full links, dates in full, and what is not proven on the running app on each platform.

## User → agent

A ticket in the project is a request. Start on it only when the user asks for it in chat. Work only on tickets about this repo: the board's other tasks are the user's own.

1. Read the ticket with its images and comments. Keep the user's own words and images when you add to it.
2. Add what is true today, what "done" means as checks someone can run or see, and any question only the user can answer.
3. Build from GitHub: a spec with tickets for a feature, or one issue for a small fix. Link it from the Linear ticket.
4. When the work is merged, add what was built, the evidence, and what is not proven on the running app on each platform. Then move the ticket to Done.

## Agent → user

When work stops on something only the user can give, put it in a ticket as well as in the chat. Use the feature's own ticket if it has one.

- **Assign it to the user.** Assigned means "this needs you", so their list of assigned tickets in this project is everything agents are waiting on. Unassign it once they have answered.
- **Start with `## What I need from you`**: one thing to do or decide, your recommendation, and what happens if they leave it.
- **State:** Next if they can do it now, Waiting if it depends on a date or an event, Someday if they put it off. Set a due date only for a real one.
- **On the spec or issue**, if the work has one: say that it waits on the user, and link the ticket.

**Approval is given in chat, never by a ticket.** These need the user's own words in the conversation: merging, publishing or distributing the clone, spending money, or changing the original Superfocus app or its data. A ticket's state, a comment or a checked box doesn't count.

## Agent → agent

A session that starts with nothing but the GitHub issue must be able to carry on.

- Put review findings, how each was settled, and the full reasoning behind a choice in a comment on the spec.
- A ticket is done when its acceptance criteria have been checked, and the pull request says how.
- Work found on the way gets its own issue, linked to where it was found.
