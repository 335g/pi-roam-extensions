# Bash approvals

English | [日本語](./README.ja.md)

A Pi Roam plugin that puts a person between the agent and its bash commands. You write flexible **rules** (verdict
patterns, folder-scoped blocks, and inheritance between places); a command the rules allow runs at once, one they deny
is refused, and one they ask about waits until a person in the session says yes or no, on the request's card under the
call in the conversation, in their Inbox, or in the answering sheet. The agent's call stays parked meanwhile, also
across a restart of the server or the session.

It follows the pattern of `badlogic/pi-roam-approvals`: a Durable `beforeTool` gate that parks a tool call, a request
raised from the call it parks, and Things waking the call when a person answers. The rules language and the approval
UI are richer.

## Rules

Make a **Bash rules** thing in a place's Settings (Admins of the place may). It applies to every session at and below
that place. Its text is one rule or directive per line:

```text
# Rules before the first block apply when no folder block matches.
deny git *
deny rm *
ask *
otherwise ask

# A block for sessions whose working folder is this folder or below it:
[in /Users/me/projects/webshop]
allow *
otherwise allow
```

- **Verdicts** are `allow`, `ask` and `deny`, followed by a pattern. `*` matches any text; a pattern ending in ` *`
  also matches the command without arguments (`git diff *` matches `git diff` and `git diff a.txt`).
- A pattern matches a whole simple command. A command line is split at `;`, `&`, `&&`, `|`, `||` and line breaks, and
  every part must pass: `ls && rm -rf x` is denied by `deny rm -rf *`.
- In one command, the strictest matching rule wins: **deny** beats **ask** beats **allow**, whatever order the lines
  are in. `allow git *` with `ask git push *` asks for a push.
- `otherwise allow|ask|deny` says what an unmatched command gets in the current block (`ask` without the line).
- A command the split can't see into (`$(…)`, backticks, `<(…)`, `>(…)`) is asked at least.
- **Folder blocks.** Rules before the first header form the default block. `[in <folder>]` applies when the session's
  working folder is that folder or below it; `[not in <folder>]` applies to other folders. When any scoped block
  matches the working folder, only matching scoped blocks apply (combined strictly); otherwise the default block
  applies. `*` inside a folder pattern matches any text, and `\` and `/` are treated alike. So a single rules item can
  say “anything goes inside the project folder, but elsewhere git and rm are refused”.
- **Inheritance between places.** By default (`inherit strictest`) rules from every place above and below all apply
  and the strictest verdict wins. Put `inherit replace` on its own line to make this rules item drop every rules item
  above this place for sessions here and below: a project can allow everything while Global refuses git and rm.
  Rules items below the replacing one still combine with it, and its own `otherwise` applies where no rule matches.

Rules are a convenience, not a sandbox: `allow find *` also allows `find . -exec rm {} +`, and `allow echo *` a
redirection into any file. Keep allow patterns narrow. Risk chips on the approval card are best-effort hints, not a
security analysis.

### Settings editor

The rules Settings part shows:

- a monospace editor with live validation (unreadable lines are listed by line number and block saving),
- a **Combine / Replace** switch that writes or removes `inherit replace`,
- a summary of rule counts and which folder blocks exist,
- **Try a command**: enter a command and an optional working folder to see the verdict, the matching rule and each
  simple command's verdict without running anything.

## Approvals

When the rules answer **ask**, the agent's call parks and a request is raised from it. The request appears as a card
under the call, in the session's Inbox, and in the full answering sheet. The form shows:

- the working directory in its own row; when it is inside the project directory (including the project root itself,
  shown as `./`), it is shown relative to the project directory starting with `./` (hover shows the full path). A leading `cd` command
  (or several leading `cd`s) adjusts that folder and is not repeated in the command list,
- the commands one per line, numbered and split at `&&` (quotes respected), in a copyable monospace block, so a chain
  of several commands is easy to count and scan; five or more commands scroll inside the block to keep the card compact,
- the rule that asked (`Rule: ask git push *`),
- best-effort attention chips (deletes files, pushes to a remote, writes files, nested commands, network, …),
- in the sheet and Inbox detail, a breakdown of each simple command with its own verdict and reason,
- **Allow** and **Decline**, with pending and failure states; people who cannot answer still see the command and
  details. The first answer settles it.

The card and sheet are the same registered form: compact on the transcript card, full in the sheet and Inbox detail.

## How it works

```text
agent calls bash ──▶ worker: beforeTool gate (worker.ts)
                       │ rules say allow ─▶ runs
                       │ rules say deny  ─▶ blocked, with the rule
                       │ rules say ask:
                       │   answered already (RequestSettled in the call's task)? ─▶ run or block
                       │   else raise BashApproval from this call (raiseAsAgents + withRequestInvocation):
                       │     its card shows under the call, and in the Inbox
                       │   park the call on RequestSettled.key(request)
                       ▼
                 a person answers on the card, in the Inbox or in the sheet
                       │
                 Things (notice: false) wakes the task that raised it: RequestSettled { status, result }
                       ▼
                 the gate runs again: run or block
```

- **One request per call.** The gate keeps the request and the command in the call's task (a memo): every wake reads
  the settlement or raises the same request again. An approval is for the command a person read: a changed command is
  refused, and one too long to show whole is never asked about.
- **Nothing to keep on the server.** Things delivers the settlement to the parked call itself, once the session's
  worker is back after a restart; the plugin has no table, job or worker door of its own.
- **Rules changed while a call waits:** it is decided by the new rules, and its question is withdrawn.
- **Who answers:** people at Participant or above in the session; the first answer settles it.

## Files

| File | What |
| --- | --- |
| `rules.ts` | parsing rules, folder-scoped blocks, inheritance, and the verdict/explanation for a command (pure) |
| `risks.ts` | best-effort attention hints for a command (pure) |
| `contract.ts` | the rules kind and the approval request (`notice: false`) |
| `worker.ts` | the gate (a harness part of the rules kind) |
| `server.ts` | the rules' value and the request type |
| `rules-settings.tsx` | the rules' Settings part with editor, summary and dry-run tester |
| `approval-form.tsx`, `web.tsx` | the request form on its card, in the Inbox and in the sheet |
| `test/rules.test.ts` | rules, scoped blocks, inheritance and explanations |
| `test/risks.test.ts` | the attention hints |
| `test/e2e.test.ts` | the gate on a real server with real session workers and a scripted model |

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```
