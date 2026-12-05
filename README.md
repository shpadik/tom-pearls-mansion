# Tom Pearl's Mansion

A co-op 3D horror escape set in Tom Pearl's mansion. Find your way out before he finds you.

Built with Three.js, TypeScript and Vite. One Node process serves the built game and the WebSocket
relay on the same origin, so a single URL is everything you need — no separate game server to point
players at.

## Controls

| Key | Action |
| --- | --- |
| `WASD` | move |
| `Shift` | run |
| `C` | crouch |
| `E` | use / hide |
| `Enter` | chat |
| `Esc` | pause |
| `F` | fullscreen |

Touch controls appear automatically on phones and tablets: the left thumb walks, and dragging
anywhere else on the screen aims the torch.

A PS5 DualSense (or any other standard-mapped controller) works without setup — press a button
on the pad and it is picked up automatically. The title screen shows a "controller ready" chip
when one is connected.

| Pad | Action |
| --- | --- |
| Left stick / D-pad | move |
| Right stick | look |
| `✕` Cross | use / confirm |
| `R2` or `R1` | run |
| `L1` (hold) | crouch |
| `○` Circle | toggle crouch |
| Options | pause / resume |
| Touchpad or Share | chat |

The game shows `✕` instead of `E` in the interaction prompt while a pad is connected, and
losing mouse pointer lock does not pause a pad player. Rumble fires when Tom Pearl catches you
and when you swing the plunger (browsers that support `vibrationActuator`).

## Co-op

Pick **Enter the mansion** to play alone, or enter a 4-letter room code to join friends. Whoever
creates a room hosts it; everyone sees the same house, the same fuse box and the same Tom Pearl.
Share the code, not a URL.

## Run locally

```bash
npm install
npm run dev          # game on http://localhost:3000, relay on :3001
npm run serve        # production build + single-origin server on :3001
```

`npm run serve` is the closest thing to production: build the bundle, then let
`server/rooms.mjs` serve `dist/` and the relay together.

## Deploy

`render.yaml` is a complete Render Blueprint:

```bash
# push this repo to GitHub, then in Render: New > Blueprint > pick the repo
```

Render runs `npm install --include=dev && npm run build`, starts `node server/rooms.mjs`, and
health-checks `/health`. The server reads `PORT` from the environment, so nothing else needs
configuring. WebSocket co-op works on the same URL because the relay shares the HTTP server.

Any host that runs a Node process with a `PORT` env var will work the same way.

## Tests and tools

```bash
node tools/coop-check.mjs                              # relay protocol checks
node tools/coop-live.mjs wss://your-host.example.com   # live two-client co-op check
```

## Credits

Audio clips belong to their creators. Built for friends; not affiliated with anyone.
