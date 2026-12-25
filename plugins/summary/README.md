# Summary

English | [日本語](./README.ja.md)

Summarizes a session's conversation from a chosen start comment through the newest comment, keeping every speaker
(people and AI) apart. Each person of a shared session has their own start comment and summary.

## What it adds

- **A composer button** (a sparkle icon beside Send in the main conversation's composer) and the command menu's **Open
  summary** that open the session's **Summary** side pane.
- **A start comment per person, set either way**:
  - **Tagged in advance**: the command **Set summary start** (`Mod+Shift+S`) marks the comment whose text is selected
    in the transcript (or the newest comment when nothing is selected) as the start, and each comment's pin button in
    the pane does the same. A chip under the composer shows the start comment's speaker and excerpt and clears it
    with ×. Opening the pane then summarizes from the tagged comment.
  - **Chosen when summarizing**: with no tag (or another one), the pane lists the main conversation's recent comments
    — AI answers, people's messages and chat messages (and other senders' inputs) — in the conversation's order
    (oldest first, newest last, as the transcript flows), with each speaker's label and an excerpt. Choosing a comment
    summarizes from it through the newest comment right away and keeps it as the caller's start comment. **Summarize
    from the newest comment** does the same from the newest one; **Change start comment…** picks another at any time;
    **Load older comments** loads earlier comments above the listed ones.
- **A catch-up summary in the style of `/ketchup`**: the summary runs in a hidden, tool-less conversation (on the
  session's model, never registered on the session's agent thing) whose prompt labels every comment with its speaker
  and whose instructions require every point to name that speaker, never merging different people (two people with
  the same name get `#1` and `#2`). The Markdown answer shows in the pane with the `/ketchup` command's three
  sections, headed in the conversation's language (Japanese: `### 冒頭`, `### 出来事`, `### 待っている判断`):
  - **冒頭** — one sentence saying which decision is waiting, or that none is (`待っている判断はありません`).
  - **出来事** — 2–4 short one-line bullets (never more than 5) on what changed for the reader over the range.
  - **待っている判断** — only the decisions someone still has to make, each one line with what it changes, grounds,
    risk and recommendation (`ありません` when none).
- **Newer comments on demand**: when the main conversation has newer comments than the summary covered, the pane
  says so and offers **Update summary** (or **Summarize again** for the same range).
- **Per person, kept on the session's worker**: each person's start comment and summary conversation live in the
  session's own store (`g335g.summary.state`), so they follow the person across their devices and never collide with
  another person's in a shared session.

## Rules

- The summary control (`g335g.summary.summary`) is served on the session's worker: reading the caller's own state,
  listing comments and finding one by selected text need Read on the session's agent thing (a Viewer); tagging a
  start comment and summarizing need Send (a Participant or above). A Viewer (Read alone) cannot open the pane's
  controls.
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
