/**
 * Live co-op check against a public URL.
 *
 *   node tools/coop-live.mjs wss://your-host
 *
 * Opens two sockets to the same room, makes sure both are in the presence
 * list, that chat reaches the other player, and that a fuse event lands.
 */
import WebSocket from "ws";

const base = process.argv[2] ?? "ws://localhost:3001";
const code = "TEST";

function open(name) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(base);
    const done = (fn, arg) => {
      ws.removeEventListener("message", onMessage);
      resolve(fn(arg));
    };
    const onMessage = (ev) => {
      const msg = JSON.parse(String(ev.data));
      if (msg.t === "welcome") return done((m) => ({ ws, welcome: m, log: [] }), msg);
      if (msg.t === "full" || msg.t === "error") return reject(new Error(msg.reason));
    };
    ws.addEventListener("message", onMessage);
    ws.addEventListener("open", () => ws.send(JSON.stringify({ t: "join", room: code, name })));
    ws.addEventListener("error", (e) => reject(e));
    setTimeout(() => reject(new Error(`${name}: no welcome within 10s`)), 10_000);
  });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const a = await open("ana");
const b = await open("bo");
console.log(`room ${a.welcome.code} codes match: ${a.welcome.code === b.welcome.code}`);
console.log(`host is first player: ${a.welcome.hostId === a.welcome.id} / ${b.welcome.hostId === a.welcome.id}`);

const seen = [];
b.ws.on("message", (raw) => seen.push(JSON.parse(String(raw))));
a.ws.send(JSON.stringify({ t: "chat", text: "hello from ana" }));
a.ws.send(JSON.stringify({ t: "ev", k: "fuse", x: 12, z: 34, fuses: 1 }));
await wait(500);

const chat = seen.find((m) => m.t === "chat");
const fuse = seen.find((m) => m.t === "ev" && m.k === "fuse");
const presence = seen.filter((m) => m.t === "p").pop();
console.log(`chat relayed: ${chat?.text === "hello from ana"}`);
console.log(`fuse event relayed: ${fuse?.fuses === 1}`);
console.log(`presence sees both players: ${presence?.players.length === 2}`);

a.ws.close();
b.ws.close();
await wait(300);
process.exit(0);
