# Autocommit

English | [日本語](./README.ja.md)

Commits the agent's changes automatically as checkpoints, then reorganises them into logical Conventional Commits when
the run ends, so you never have to write a commit message.

## What it adds

- **The settings thing** (`g335g.autocommit.settings`, an override kind; Pi seeds one with Auto-commit off): a place's
  Settings shows it. Fields: Auto-commit, the commit message model (picked with the model picker; No model uses the
  session's model), the commit message language (`auto` or a code/name), an optional path-glob-to-scope mapping, and
  whether to merge into a similar previous commit group. The nearest held thing applies for sessions at and below its
  place.
- **Checkpoint commits**: while Auto-commit is on, after each round of tools any change in the working tree is staged
  and committed as `wip(checkpoint): auto-commit` with a `Checkpoint-Session` trailer.
- **Reorganisation**: when the agent's run ends, the pending checkpoints are soft-reset and split by the model into
  logical Conventional Commits. Checkpoints are a shared batch of the repository: contiguous checkpoint commits at HEAD
  are reorganised whichever session created them, so several sessions changing one repository at once never leave a
  session's checkpoints behind. A run that never ends is reorganised every 10 pending checkpoints. Pushed history is
  never rewritten. When the commits directly below the checkpoints mostly touch the same files with the same type and
  scope, that group is re-consolidated too.
- **Multiple sessions in one repository**: every autocommit git change (checkpoint, reorganisation, push handling,
  range rewrite) holds a repository-wide lock under `<gitdir>/pi-autocommit.lock`, so workers of different sessions
  never interleave index or history changes. Before a push is allowed, a short push lease pauses other sessions'
  checkpoints until the push finishes. When checkpoint runs were left behind in the history (a crash, a regular commit
  on top), they are reorganised in place at the end of a run while no other session is active; while another session is
  active, a transcript notice tells the person that they remain and how to organise them.
- **The commit guard**: while Auto-commit is on, the agent's `git commit` and `git reset --hard` are blocked; a
  `git push` reorganises the pending checkpoints first and is blocked only when that fails.
- **Organise checkpoint commits** in the command menu (⌘K): reorganises every pending checkpoint run now — the
  shared batch at HEAD, then each stranded run earlier in the history in place (the commits above it are cherry-picked
  back on top; pushed history is never rewritten; on failure the original HEAD is restored).
- **Transcript notice**: each reorganisation's outcome (disorganised counts, fallbacks, merges, errors) shows in the
  transcript, and one JSON line per reorganisation is appended to `<gitdir>/pi-autocommit.log`.

## Rules

- Outside a git repository nothing happens.
- Checkpoint commits are shared by the repository, not owned by one session: `Checkpoint-Session` is kept as a
  record only. A session ending its run reorganises the shared batch at HEAD even when another session created part of
  it.
- A merge conflict in progress skips the checkpoint.
- The agent's `git commit` guard and the push handling only act while Auto-commit is on.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
```
