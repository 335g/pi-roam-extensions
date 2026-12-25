# By the way

English | [日本語](./README.ja.md)

A side space to ask questions about the session without changing it, then shape what you settled into one message for
the main conversation.

## What it adds

- **A composer button** (a speech-bubble icon beside Send) that opens the session's **By the way** side pane.
- **The side pane**: a private conversation forked from the session's main conversation at its current state. It starts
  on the session's own model and prompt, with read-only tools only (`read`, a `bash` limited to single allowlisted
  read-only programs such as `rg`, `fd`, `grep`, `find`, `ls` and `git`'s read-only subcommands, and code mode with
  the docs, context and things lookup tools); `write` and `edit` are not given. Its questions and answers stay out of
  the main transcript. The pane shows only the side space's own questions and answers, the person's own bubbles set
  apart with the main transcript's fill: the inherited session history stays in the side conversation's context,
  hidden from the pane.
- **Live thinking while it answers**: while the side conversation works, the pane shows a working line over the turn's
  steps — its thoughts and tool calls (with each call's subject), newest in front — and below it the newest thought
  streaming as it is written, like a run in the main transcript. Its streaming answer follows under them.
- **Hand to main…** in the pane: pick a perspective (conclusion and grounds, decision and reasons, open questions,
  rejected options, or your own), add your own view if you have one, and shape the side conversation into one message.
  The draft appears in an editable box; **Send to main** sends it to the main conversation as your own message (queued
  after the current run when the main agent is working). **Use the raw log** makes the draft from the side
  conversation's own text without a model call.
- **Discard** forgets the side conversation from the pane (and stops its run if one is under way). **Start asking** opens
  a new one forked from the main conversation as it is then.

## Rules

- The side conversations are not registered on the session's agent thing: session lists, the subagents bar and the
  session's reports do not carry them. They live in the session's own store (the session's worker), invisible to the
  page and to the main agent. While a side or shaping conversation runs, the worker tells the server
  (`ByTheWayWorking`) so the session's row in lists shows the working mark, then restores the session's own state once
  it ends.
- Shaping runs in a separate, hidden conversation with no tools and no session prompt sections, so the shaping prompt
  and its answer never appear in the side conversation's transcript.
- A viewer (Read alone) cannot open a side space or ask; a Participant (Send) or above can. The pane remembers each
  session's side conversation in browser storage, so a reload returns to it.
- The side conversation reads files on the machine and folder the session works in. Like the main agent's `read`, it
  can see anything that agent could read.
- The side `bash` runs one simple command whose program is on the plugin's allowlist (`cat`, `fd`, `find`, `git`'s
  read-only subcommands, `grep`, `head`, `jq`, `ls`, `rg`, `tail`); chained commands, redirections, substitutions and
  flags that run another program or write a file are refused. It is a guardrail against accidents, not a sandbox.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```
