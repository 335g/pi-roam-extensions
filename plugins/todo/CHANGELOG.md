## [0.1.0]

### Added

- The task kind `g335g.todo.task`: a task lives in its place (session, project, or Global), with a status
  (todo, doing, blocked, done) and notes forming a tree of any depth (up to 50 notes, 4,000 characters each).
- The Tasks side pane in every session: open tasks visible here by section (Blocked, Doing, Todo), the Show done
  switch, a row that is only a status mark and a title, one-line adding, status stepping, opening the task's view,
  and dragging a row as a mention. The session header chip shows open counts and opens the pane.
- The task view: status buttons, notes as a tree, adding a top-level note or a detail under any note, and editing a
  note.
- Agent tools in `g335g__todo__task` (`add`, `show`, `list`, `set`, `note`), a live prompt section of
  open tasks (nearest place first, capped at 20, with a hint when none are open), and task mentions that expand to the
  status, title and notes' outline.
- English and Japanese texts.
