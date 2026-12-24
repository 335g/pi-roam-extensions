# Changelog

## [0.1.0]

### Added

- Flexible bash rules thing per place: allow/ask/deny patterns, `otherwise`, folder-scoped blocks (`[in <folder>]`,
  `[not in <folder>]`), and `inherit strictest|replace` between places.
- Settings part with a monospace editor, live validation, rule/block summary, Combine/Replace switch, and a dry-run
  command tester with optional working folder.
- Approval request form shared by the transcript card, Inbox and answering sheet: copyable command block, matching
  rule, working folder, command risk hints, per-command breakdown, Allow/Decline with pending and failure states.
- Durable gate on the agent's bash calls: parks asked commands, raises `BashApproval` from the call, wakes on
  `RequestSettled`, withdraws stale questions, and survives server restarts.
