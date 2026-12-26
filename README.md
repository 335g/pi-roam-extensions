# pi-roam-plugins

English | [日本語](./README.ja.md)

Pi Roam plugins by 335g. Each folder under `plugins/` is one plugin, built and tested with
`@earendil-works/pi-roam`.

## Plugins

| Plugin | Plugin id | What it does |
| --- | --- | --- |
| [By the way](./plugins/bytheway/README.md) | `g335g.bytheway` | A side space to ask questions about a session without changing it, then hand what you settled back to the session. |
| [Answer](./plugins/answer/README.md) | `g335g.answer` | Extracts questions and decisions from the last AI comment, asks with recommended choices and free input, then sends the composed prompt to the main conversation. |
| [Bash approvals](./plugins/approvals/README.md) | `g335g.approvals` | Flexible bash rules (patterns, folder-scoped blocks, inheritance between places) with a clear approval card, Inbox and answering sheet: allowed commands run at once, asked ones wait for a person, denied ones never run. |
| [Autocommit](./plugins/autocommit/README.md) | `g335g.autocommit` | Commits the agent's changes as checkpoints, then reorganises them into logical Conventional Commits when the run ends. |
| [Summary](./plugins/summary/README.md) | `g335g.summary` | Summarizes a session's comments from a chosen start comment through the newest one, keeping every speaker (people and AI) apart. |
| [Todo](./plugins/todo/README.md) | `g335g.todo` | Tasks that live where the work is: a task kind with a status and notes in a tree, agent tools and a live prompt section, mentions, and a minimal task pane in every session. |

Each plugin's own README covers what it adds, its controls and its rules.

## Requirements

- Node.js `>=26.15.1` (each plugin's `engines`)
- `@earendil-works/pi-roam` (peer dependency `^1.10.0`; this repository develops against `1.11.0`)

## Layout

- `package.json` — npm workspaces (`plugins/*`) and the `chord.plugins` list that points Pi Roam at them
- `plugins/<name>/` — one workspace package `@335g/pi-roam-<name>` with:
  - `plugin.json` — the plugin manifest (id, title, description, `requires`)
  - `contract.ts` — the kinds, controls and requests the plugin defines
  - `worker.ts` / `server.ts` — the plugin's session worker and server parts
  - `web.tsx`, `pane.tsx`, `*.tsx` — the page parts (panes, forms, settings)
  - `test/` — `node:test` tests (`*.test.ts`, and `*.test.tsx` run by `test:page`)
- `.gitignore` keeps only sources, settings and docs under `plugins/` (`.ts`, `.tsx`, `.css`, `.json`, `.md`)

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

Each script runs in every workspace package under `plugins/`. `format` runs Biome, `check` runs `tsc`,
`biome check` and `pi-roam plugin check`, `test` runs the worker-side tests, and `test:page` runs the page tests
(jsdom).

## License

[MIT](./LICENSE)
