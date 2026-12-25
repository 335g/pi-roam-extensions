## [Unreleased]

### Added

- Live thinking while the side conversation answers: a working line over the turn's thoughts and tool calls, with the
  newest thought streaming below it, as a run in the main transcript shows itself.
- The session row shows the working mark in session lists while a side or shaping conversation runs, then restores the
  session's own state once it ends.

### Changed

- The composer button uses the medium icon-button density, so its hover fill matches the buttons beside it (Chat
  mode, Send).
- The person's own bubbles in the side pane use the main transcript's secondary fill, set apart from the assistant's
  answers.
- The question input starts taller and resizes from the handle above it (drag up to grow, or arrow keys), keeping
  the chosen height in browser storage.

## [0.1.0]

### Added

- The By the way side pane: a composer button opens a private conversation forked from the session's main conversation,
  with read-only tools (including a `bash` limited to allowlisted read-only programs) and no trace in the main
  transcript. The pane shows only the side space's own questions and answers; the inherited history stays in the
  conversation's context, hidden from the pane.
- Hand to main: shape the side conversation into one message in a separate hidden conversation (perspectives, your own
  view, editable draft), send it to the main conversation as your own message, or use the raw log as the draft.
