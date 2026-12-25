# Answer

English | [日本語](./README.ja.md)

Extract the questions and decisions that need your answer from the last AI comment, answer them with recommended
choices or free input, and send the automatically composed prompt to the main conversation.

## What it adds

- **A composer button** (a checklist icon beside Send in the main conversation's composer) and the command menu's
  **Answer from the last AI comment** that open the session's **Answer** side pane.
- **Extraction from the newest AI comment by default**: the pane reads the newest finished assistant answer of the
  main conversation and asks a hidden, no-tools conversation (running on the session's model) for the questions,
  confirmations and decisions that need a person's answer, as JSON. The hidden conversation is not registered on the
  session's agent thing: session lists, reports and the main transcript never carry it. While the hidden extraction
  runs, the session's row in the session list shows its working mark (spinner), then returns to the session's own
  state when extraction ends.
- **Older AI comments on demand**: **Choose comment…** opens a picker of up to 20 recent finished assistant comments
  (excerpts, newest labeled as the last comment) and extracts the chosen one. The list is fetched only when the
  picker opens, so the common newest-comment path adds no round trip and no extra wait; the chosen comment's excerpt
  is kept with the pane's saved state.
- **A choice form with free input**: each extracted question shows its context and its candidate answers, with the
  first option marked as the recommended answer. Picking an option selects it; typing in the free-input field selects
  your own answer. Questions can be left unanswered (they are omitted from the prompt, so gaps in the `Q` numbering
  mean skipped) or cleared. A final field takes optional notes.
- **An automatically composed prompt**: the prompt for the main conversation is rebuilt from your answers and notes
  as you go, in the person's language; it is editable before sending. **Send to main** sends it to the main
  conversation as your own message, queued after the current run when the main agent is working. After sending, the
  pane offers to extract again from a newer AI comment.
- **State per session in browser storage**: the extraction conversation, its target comment, your answers and notes
  survive a reload.

## Rules

- The extraction control (`g335g.answer.extraction`) is served on the session's worker; its `extract` method needs Send
  on the session's agent thing (a Participant or above). A Viewer (Read alone) cannot open the pane's controls.
- Sending to the main conversation needs Send on the session's agent thing as well. When the main agent is working,
  the send is queued with `whenBusy: "followUp"`.
- Extraction runs once per opening when there is nothing to resume, from the newest assistant comment (index 0,
  the default). **Choose comment…** fetches the recent comments and lets you pick an earlier one. **Extract again**
  discards the current form and starts a fresh extraction from the same target (or the newest again after sending).
- The hidden extraction conversation has no tools, no session prompt sections and only the extraction instructions.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```
