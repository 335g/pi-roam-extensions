# Summary

Summarizes a session's conversation from a chosen start comment through the newest comment, keeping every speaker
(people and AI) apart.

## What it adds

- **A composer button** (a sparkle icon beside Send in the main conversation's composer) and the command menu's **Open
  summary** that open the session's **Summary** side pane.
- **A start comment set in advance**: the command **Set summary start** (`Mod+Shift+S`) marks the comment whose text
  is selected in the transcript (or the newest comment when nothing is selected) as the start. A chip under the
  composer shows the start comment's speaker and excerpt and clears it with ×. In the pane, each comment's pin button
  sets it as the start without summarizing yet, so the start never has to be decided when summarizing.
- **A comment list**: the pane lists the main conversation's recent comments — AI answers, people's messages and chat
  messages (and other senders' inputs) — newest first, with each speaker's label and an excerpt. Choosing a comment
  starts a summary from it through the newest comment; **Load older comments** walks back further.
- **A speaker-separated summary**: the summary runs in a hidden, tool-less conversation (on the session's model,
  never registered on the session's agent thing) whose prompt labels every comment with its speaker and whose
  instructions require every point to name that speaker, never merging different people (two people with the same
  name get `#1` and `#2`). The Markdown answer shows in the pane.
- **Newer comments on demand**: when the main conversation has newer comments than the summary covered, the pane
  says so and offers **Update summary** (or **Summarize again** for the same range).
- **State per session in browser storage**: the start comment and the summary conversation survive a reload.

## Rules

- The summary control (`g335g.summary.summary`) is served on the session's worker; its methods (`comments`, `find`,
  `summarize`) need Send on the session's agent thing (a Participant or above). A Viewer (Read alone) cannot open the
  pane's controls.
- The hidden summary conversations have no tools, no extensions and no session prompt sections: the summarizer's
  instructions and the labelled comments are all they read. While one runs, the session's row in the session list
  shows its working mark (spinner), then returns to the session's own state when the run ends.
- The summary reads comments from the start comment's entry through the newest entry, across compactions. Tool calls,
  results, system entries and failed entries without text are left out; a person's words are read from the entry's
  stored author and content, never parsed from the text.
- The comments given to the summarizer are capped per comment (8,000 characters) and in total (120,000 characters);
  when a range is longer, the start comment and the newest comments are kept and the omission is marked.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```
