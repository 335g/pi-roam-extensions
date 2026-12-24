# pi-roam-extensions

Pi Roam plugins by 335g. Each folder under `packages/` is one plugin, built and tested with `@earendil-works/pi-roam`.

## Plugins

- [`packages/bytheway`](./packages/bytheway/README.md) — a side space to ask questions about a session without changing it, then hand what you settled back to the session.
- [`packages/answer`](./packages/answer/README.md) — extracts questions and decisions from the last AI comment, asks with recommended choices and free input, then sends the composed prompt to the main conversation.

## Develop

```sh
npm install --ignore-scripts
npm run format
npm run check
npm test
npm run test:page
```

Each script runs in every package under `packages/`.
