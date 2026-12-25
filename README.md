# pi-roam-plugins

Pi Roam plugins by 335g. Each folder under `plugins/` is one plugin, built and tested with `@earendil-works/pi-roam`.

## Plugins

- [`plugins/bytheway`](./plugins/bytheway/README.md) — a side space to ask questions about a session without changing it, then hand what you settled back to the session.
- [`plugins/answer`](./plugins/answer/README.md) — extracts questions and decisions from the last AI comment, asks with recommended choices and free input, then sends the composed prompt to the main conversation.
- [`plugins/approvals`](./plugins/approvals/README.md) — flexible bash rules (patterns, folder-scoped blocks, inheritance between places) with a clear approval card, Inbox and answering sheet.
- [`plugins/autocommit`](./plugins/autocommit/README.md) — commits the agent's changes as checkpoints, then reorganises them into logical Conventional Commits when the run ends.
- [`plugins/summary`](./plugins/summary/README.md) — summarizes a session's comments from a chosen start comment through the newest one, keeping every speaker (people and AI) apart.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

Each script runs in every package under `plugins/`.
