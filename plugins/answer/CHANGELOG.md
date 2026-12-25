## [0.1.0]

### Added

- The Answer side pane: extracts the questions and decisions needing an answer from the newest assistant comment in a
  hidden conversation, shows them as a choice form with the recommended answer first and free input, and builds the
  prompt for the main conversation automatically (editable before sending).
- A composer button beside Send (main conversation only) and the command menu's **Answer from the last AI comment**
  open the pane; the extraction conversation, its target comment, answers and notes are kept per session in browser
  storage.
- Target picker for earlier assistant comments: **Choose comment…** lists up to 20 recent finished assistant comments
  (fetched only when opened) and extracts the chosen one; the newest comment stays the zero-extra-load default.
- The session list shows its working mark (spinner) on the session row while the hidden extraction runs, then restores
  the session's own state.
