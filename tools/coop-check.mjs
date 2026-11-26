/**
 * Protocol check for the co-op relay, no browser needed.
 *
 *   node tools/coop-check.mjs
 *
 * Starts its own relay on :3102 unless COOP_URL points at a running one.
 */
import { spawn } from "node:child_process";
import WebSocket from "ws";

const PORT = 3102;
const URL = process.env.COOP_URL ?? `ws://127.0.0.1:${PORT}`;
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? `  — ${detail}` : ""}`);
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let relay = null;
if (!process.env.COOP_URL) {
  relay = spawn(process.execPath, ["server/rooms.mjs"], {
    env: { ...process.env, COOP_PORT: String(PORT) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("relay did not start")), 8000);
    relay.stdout.on("data", (chunk) => {
      if (String(chunk).includes("listening")) {
        clearTimeout(timer);
        resolve();
      }
    });
    relay.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`relay exited early (${code})`));
    });
  });
}

function client() {
  const ws = new WebSocket(URL);
  const inbox = [];
  const waiters = [];
  ws.on("message", (raw) => {
    const msg = JSON.parse(String(raw));
    inbox.push(msg);
    for (const w of [...waiters]) {
      if (w.match(msg)) {
        waiters.splice(waiters.indexOf(w), 1);
        w.resolve(msg);
      }
    }
  });
  const send = (msg) => ws.send(JSON.stringify(msg));
  const waitFor = (match, ms = 2500) =>
    new Promise((resolve) => {
      const found = inbox.find(match);
      if (found) return resolve(found);
      const w = { match, resolve };
      waiters.push(w);
      setTimeout(() => {
        if (waiters.includes(w)) {
          waiters.splice(waiters.indexOf(w), 1);
          resolve(null);
        }
      }, ms);
    });
  return { ws, inbox, send, waitFor };
}

try {
  const a = client();
  const b = client();
  await Promise.all([
    new Promise((r) => a.ws.on("open", r)),
    new Promise((r) => b.ws.on("open", r)),
  ]);

  const code = "TEST";
  a.send({ t: "join", room: code, name: "ash" });
  const welcomeA = await a.waitFor((m) => m.t === "welcome");
  check("first player is welcomed", welcomeA?.code === code, `code=${welcomeA?.code}`);
  check("first player hosts", welcomeA?.hostId === welcomeA?.id, `host=${welcomeA?.hostId}`);

  b.send({ t: "join", room: code, name: "bo" });
  const welcomeB = await b.waitFor((m) => m.t === "welcome");
  check("second player joins the same room", welcomeB?.hostId === welcomeA?.id, `host=${welcomeB?.hostId}`);
  check("second player gets its own spawn slot", welcomeB?.spawn === 1, `spawn=${welcomeB?.spawn}`);

  b.send({ t: "s", x: 12.5, z: 30, yaw: 1.2, hidden: null, crouch: false, sprint: true });
  const seen = await a.waitFor(
    (m) => m.t === "p" && m.players?.some((p) => p.id === welcomeB?.id && p.x === 12.5)
  );
  check(
    "positions reach the other player",
    Boolean(seen),
    seen ? `x=${seen.players.find((p) => p.id === welcomeB.id).x}` : "no presence"
  );

  a.send({ t: "chat", text: "  behind you  " });
  const chatMsg = await b.waitFor((m) => m.t === "chat");
  check(
    "chat from the other player arrives",
    chatMsg?.text === "behind you" && chatMsg?.name === "ash" && chatMsg?.id === welcomeA?.id,
    `${chatMsg?.name}: ${chatMsg?.text}`
  );
  a.send({ t: "chat", text: "   " });
  await sleep(400);
  check(
    "blank chat is dropped",
    !b.inbox.some((m) => m.t === "chat" && !String(m.text ?? "").trim()),
    `${b.inbox.filter((m) => m.t === "chat").length} message(s)`
  );

  a.send({ t: "ev", k: "fuse", x: 20, z: 40, fuses: 1 });
  const fuseEvent = await b.waitFor((m) => m.t === "ev" && m.k === "fuse");
  check("a found fuse reaches the room", fuseEvent?.fuses === 1 && fuseEvent?.x === 20, `fuses=${fuseEvent?.fuses}`);

  a.send({ t: "ev", k: "power" });
  check("powering the door reaches the room", Boolean(await b.waitFor((m) => m.t === "ev" && m.k === "power")));

  b.send({ t: "pearl", x: 1, z: 1, state: "hunt" });
  check("non-host cannot drive Pearl", !(await a.waitFor((m) => m.t === "pearl", 500)));

  a.send({ t: "pearl", x: 8, z: 9, state: "hunt" });
  const pearl = await b.waitFor((m) => m.t === "pearl");
  check("host pose reaches the room", pearl?.x === 8 && pearl?.state === "hunt", `${pearl?.x},${pearl?.z} ${pearl?.state}`);

  b.send({ t: "ev", k: "grab", to: welcomeA.id });
  check("non-host cannot rule a catch", !(await a.waitFor((m) => m.t === "ev" && m.k === "grab", 400)));

  a.send({ t: "ev", k: "grab", to: welcomeB.id });
  check("host can rule a catch on a guest", Boolean(await b.waitFor((m) => m.t === "ev" && m.k === "grab")));

  a.ws.close();
  check("host migrates when the host leaves", Boolean(await b.waitFor((m) => m.t === "ev" && m.k === "host")));
  const presence = await b.waitFor((m) => m.t === "p" && m.players?.length === 1);
  check("room list shrinks to one", Boolean(presence), `${presence?.players?.length ?? "?"} player(s)`);

  b.ws.close();
  await sleep(200);
} finally {
  relay?.kill();
}

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) process.exitCode = 1;
