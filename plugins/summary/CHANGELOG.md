## [0.1.0]

### Added

- The Summary side pane: summarizes the session's main conversation from a chosen start comment (AI or a person's)
  through the newest comment in a hidden conversation, separating every speaker, with the comment list to pick any
  start comment.
- The answer follows the `/ketchup` command's shape: `### 冒頭` (the pending decision in one sentence, or none),
  `### 出来事` (2–4 short bullets on what changed) and `### 待っている判断` (only decisions still waiting, one line
  each), in the conversation's language.
- Each person has their own start comment and summary, kept in the session's store (a Session-scoped document), so
  they follow the person across devices and stay separate for every person of a shared session.
- Both ways to choose the start comment: tag it in advance with the command **Set summary start** (`Mod+Shift+S`,
  from the transcribed selection or the newest comment) or a comment's pin button (shown on the composer's anchor
  chip, which also clears it), or choose freely when summarizing — the pane's comment list (in the conversation's
  order, oldest first and newest last, with **Load older comments** loading earlier ones above), **Summarize from the
  newest comment**, and **Change start comment…**.
- A composer button (main conversation only) and the command menu's **Open summary** open the pane; the session list
  shows its working mark (spinner) on the session row while the hidden summary runs, then restores the session's own
  state.
