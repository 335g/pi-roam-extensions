# Changelog

## [0.1.0]

### Added

- Autocommit settings thing (`g335g.autocommit.settings`) with a Settings part: Auto-commit switch, commit message
  model and language, optional path-glob scope mapping, and merge-into-a-similar-previous switch.
- Checkpoint commits after each round of tools (`wip(checkpoint): auto-commit` with a `Checkpoint-Session` trailer).
- Reorganisation of pending checkpoints into Conventional Commits at the end of a run, with a 10-checkpoint backstop,
  upstream cap, merge into a similar previous commit group, deterministic scope mapping, language auto-detection,
  subject repair and heuristic fallback.
- Commit guard on the agent's bash calls: blocks `git commit` and `git reset --hard`, reorganises before a push.
- "Organise checkpoint commits" command in the command menu and a transcript notice entry per reorganisation.
- Reorganisation log appended to `<gitdir>/pi-autocommit.log`.
