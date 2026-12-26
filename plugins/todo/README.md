# Todo

[日本語](./README.ja.md)

Tasks that live where the work is. A task is a thing (`g335g.todo.task`) in a place — a session, a project, or
Global — so its scope is its place, its access is the place's roles, and its detail stays with the work: the minimal
session pane shows a status mark and a title, while the agent gets the tools, a prompt section and mentions for the
same things.

## What it adds

- **The task kind `g335g.todo.task`** — a task's name is its title. Its state is a status (`todo`, `doing`,
  `blocked`, `done`) and notes. A note has a local id, an optional parent note id (`under`) and text; any note can
  have children, so a task's notes form a tree of any depth. Write a background once as a top-level note and put
  details, findings, blockers and results under it (up to 4000 characters a note and 50 notes a task). Notes live in
  the task's value, so they move, archive and obey access with the task.
- **The Tasks side pane in every session** — open tasks visible here (this session and the places above it, project
  backlogs included), in sections Blocked, Doing and Todo. A row is only its status mark and its title; the mark
  steps the status for someone who may work the task (todo → doing → done → todo; blocked → doing), and the title
  opens the task's view. **Show done** (off each time the pane opens) brings Done rows at the bottom. A one-line
  field adds a task in the session where you may make one. Rows drag into the composer as mentions.
- **The session header chip** — the counts of open tasks visible in the session (blocked, doing, todo: e.g. `!1 ◐1 ○3`),
  only when there is at least one open task; pressing it opens the Tasks pane.
- **The task view** — the four status buttons for a worker (a reader sees the status alone), and the notes as a tree:
  add a top-level note, add a detail under any note, edit a note. A note's children stay indented under it.
- **Agent tools** — in the code-mode namespace `g335g__todo__task` (`api("g335g__todo__task")` describes them):
  - `add` — a task in the session, or in a workspace you may make one in; `background` becomes its first note.
  - `show` — a task's title, status and notes (everything needed for the work is here).
  - `list` — the tasks visible here, open only unless `status` is given.
  - `set` — a task's status.
  - `note` — add a note (top-level, or under `under`) or edit one (`note`).
- **A prompt section** — active tasks visible here, nearest place first, then Blocked, Doing, Todo, one line each as
  `[status] title (task id)`, at most 20 (the rest counted, with `list` named). Done tasks are left out. Notes are
  not in the prompt: `show` reads them. With no open task the one line says so and names `add`, so the agent knows the
  tools exist.
- **Mentions** — tasks join the composer's "Things here" (`@`), and a mention expands to the task's status, title and
  notes' outline within the mention's budget (cut with a pointer to `show`).
- **English and Japanese texts**.

## Roles and ticks

- **Read** (Viewer): see the status and notes; the row, mention and prompt section.
- **Work** (Participant): set the status, add and edit notes. **Make** (Participant): make a task in that place.
- Renaming, moving and removing are the things layer's own (Editor of the place). A session's agents are Editor of
  their own session and at most Participant on what comes from above: they can add and work a project's tasks, not
  rename, move or remove them. A Viewer of a project sees its tasks in sessions below without changing them.

## The model in a sentence

- Put a task **in a session** for that session's plan (it archives with the session).
- Put it **in a project** for the shared backlog: every session below sees it, and the session's agent can work it.
- **Moving** a task from a session to a project promotes it; no links are kept (Pi Roam's things have their one
  place).
- Do **not** share notes across tasks: a task is a self-contained unit of work, and context common to many tasks
  belongs to the place (a project's documents or instructions), which already reaches everything below.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```
