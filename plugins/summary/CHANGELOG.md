## [0.1.0]

### Added

- The Summary side pane: summarizes the session's main conversation from a chosen start comment (AI or a person's)
  through the newest comment in a hidden conversation, separating every speaker, with the comment list to pick any
  start comment.
- A composer button (main conversation only) and the command menu's **Open summary** open the pane; a start comment
  can be set in advance with the command **Set summary start** (`Mod+Shift+S`), from the selected text in a comment or
  the newest comment, with the composer's anchor chip showing and clearing it, or with a comment's pin button in the
  pane.
- The start comment and the summary conversation are kept per session in browser storage, so a reload resumes them;
  the session list shows its working mark (spinner) on the session row while the hidden summary runs, then restores
  the session's own state.
