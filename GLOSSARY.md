# Superfocus Clone

The domain language of the Superfocus clone: a local-first personal productivity app built around seasons, time blocking, and focus sessions. Terms describe what the product is about, not how it is built.

## Language

### Planning

**Season**:
A named period of weeks with a start date, an end date, and a **Manifesto**, during which the user pursues a small set of **Season goals**.
_Avoid_: Quarter, cycle, sprint

**Manifesto**:
The user's written commitment for a **Season**, signed at the start of the season and revisited at its wrap-up.
_Avoid_: Mission statement, pledge

**Goal**:
A color- and icon-coded area of work that **Tasks**, **Blocks**, and **Milestones** belong to. A goal is either a **Season goal** or a **Support area**.
_Avoid_: Project, category, tag

**Season goal**:
A **Goal** that moves the user toward the outcome of the current **Season**.
_Avoid_: Objective, OKR, focus area

**Support area**:
A **Goal** for work that does not move a **Season goal** forward but still needs to be done.
_Avoid_: Maintenance goal, admin area, life area

**Milestone**:
A dated checkpoint that marks progress toward a **Goal**; unfinished milestones appear in the calendar's all-day row until completed.
_Avoid_: Deliverable, checkpoint

### Work and time

**Task**:
A single piece of work with a title, optional notes, estimate, deadline, and **Goal**. A task can be planned for a day, scheduled as a **Block**, or focused on directly.
_Avoid_: To-do, item, action

**Subtask**:
A smaller checklist item inside a **Task** that can be completed on its own and, during a **Focus session**, can belong to a **Block**.
_Avoid_: Checklist item, step, child task

**Habit**:
A **Task** marked as recurring practice rather than a one-off item; it is tracked for consistency and is not counted as an unscheduled task in the **Focus score**.
_Avoid_: Routine, ritual

**Block**:
A time-boxed entry on the calendar with a start and end time, such as a task, event, habit, ritual, or **Protected time**. Blocks can repeat, be completed, and carry a **Goal**.
_Avoid_: Event, time slot, appointment

**Protected time**:
Calendar time the user reserves and shields from other work; it is drawn behind other **Blocks**, can move the blocks inside it, and can be locked by the **Shield**.
_Avoid_: Busy time, blocked time, deep work time

**Stack**:
The ordered row of **Tasks** planned for a day, used to sequence work and project it onto the calendar.
_Avoid_: Queue, backlog, task list

### Focus

**Focus session**:
A timed stretch of work on a **Block** or **Task** that can be paused and resumed, optionally follows a **Break rhythm**, and ends when the user finishes or stops it. Finishing a session marks its block done and records the time actually focused.
_Avoid_: Pomodoro, timer, work session

**Break rhythm**:
A repeating work-and-break cycle (25/5, 50/10, or 90/15 minutes) that pauses a **Focus session** when a work stretch ends and starts the break on its own.
_Avoid_: Pomodoro, interval, break schedule

**Focus score**:
A day's measure of follow-through from 0 to 100: finished minutes divided by planned minutes. Protected time, all-day entries, and excluded blocks are left out.
_Avoid_: Productivity score, completion rate

**Distraction Blocking**:
The extension that closes or hides chosen apps and websites during a **Focus session**, **Protected time**, sleep window, or **Top Thing** window, showing the **Shield** when the user tries to open one.
_Avoid_: App blocker, site blocker, focus mode

**Shield**:
The lock window shown when a blocked app or website is opened during a **Focus session**, **Protected time**, sleep window, or **Top Thing** window. It offers a short timed unlock or a longer unlock with a reason, and cannot be unlocked during a focus session.
_Avoid_: Blocker, lock screen, focus lock

**Attention Budget**:
A daily allowance of minutes for chosen distracting apps or websites. When it runs out, those apps close until the next day, with the option to add five minutes or open for the rest of today with a reason.
_Avoid_: Distraction budget, app limit, screen-time limit

**Top Thing**:
The one **Task** the user promises the **Coach** to finish on a given day; while it is unfinished, it can lock distractions through the **Shield**.
_Avoid_: Top task, priority, MIT

**Reality Tracking**:
A desktop-only record of what was actually on screen during focus sessions, shown next to planned **Blocks** as a reality lane and used to score focus quality.
_Avoid_: Screen recording, time tracking, surveillance

### Rhythm and reflection

**Daily sync**:
A short daily planning ritual, scheduled as a **Block** or held as a planning session with the **Coach**, to review the day and plan the next one.
_Avoid_: Daily review, check-in, standup

**Weekly sync**:
The weekly counterpart of the **Daily sync**: a longer planning session to review the week and plan the next one.
_Avoid_: Weekly review, weekly planning

**Journal**:
The dated log of notes, reflections, and imported entries. Entries can be attached to a day, shown on the calendar, searched, and filtered.
_Avoid_: Diary, notes app, log

**Coach**:
The in-app guide that reviews progress against the **Season**, runs **Daily syncs** and **Loops**, and proposes changes to the plan.
_Avoid_: Assistant, AI, chatbot

**Loop**:
A **Coach** routine that runs once or on a daily or weekly schedule, such as a recurring review or planning task.
_Avoid_: Automation, workflow, routine

**Toolkit**:
The collection of optional extensions the user can switch on, such as **Distraction Blocking**, **Attention Budget**, **Top Thing**, **Reality Tracking**, and **Loops**.
_Avoid_: Settings, add-ons, extensions

**Compass**:
A periodic check-in that reads the user's **Season**, ratings and time and returns goal lines, a short assessment and a few recommendations the user can apply, dismiss or reflect on.
_Avoid_: Review, check-in, report

**Coach memory**:
A durable fact, preference or correction the user tells the **Coach**, kept across conversations and syncs.
_Avoid_: Notes, profile, context

**Energy insights**:
A local reading of recent ratings that names what energizes and drains the user, with patterns and how time is spread across **Goals**.
_Avoid_: Energy report, mood tracking, analytics
