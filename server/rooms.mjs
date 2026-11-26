/**
 * Room relay for Tom Pearl's Mansion co-op.
 *
 *   node server/rooms.mjs          # listens on :3001
 *
 * If a build exists (npm run build -> dist/) it is served from the same port
 * and origin as the websocket. That is what makes one public link enough when
 * the whole thing sits behind a tunnel.
 *
 * One WebSocket per player. The server keeps only presence and the shared
 * objective (fuses installed, door powered); the first player in a room is the
 * host and simulates Pearl, broadcasting her pose. Everything is best effort:
 * a dropped client is simply removed from the room.
 */
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createGzip } from "node:zlib";
import { WebSocketServer } from "ws";

const PORT = Number(process.env.COOP_PORT ?? process.env.PORT ?? 3001);
const DIST = resolve(fileURLToPath(new URL("../dist", import.meta.url)));
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
};
const TICK_MS = 80;
const MAX_PLAYERS = 4;
const CODE_ALPHABET = "ACDEFGHJKLMNPQRSTUVWXYZ23456789";

/** code -> { code, players: Map<id, player>, hostId, fuses, powered } */
const rooms = new Map();
let nextId = 1;

const clampText = (value, max) => String(value ?? "").replace(/[^\x20-\x7e]/g, "").trim().slice(0, max);
const cleanCode = (value) => clampText(value, 4).toUpperCase().replace(/[^A-Z0-9]/g, "");

function randomCode() {
  let code = "";
  for (let i = 0; i < 4; i++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return code;
}

function makeRoom(code) {
  const room = { code, players: new Map(), hostId: null, fuses: 0, powered: false };
  rooms.set(code, room);
  return room;
}

function send(ws, msg) {
  if (ws.readyState === 1) ws.send(JSON.stringify(msg));
}

function broadcast(room, msg, exceptId) {
  for (const player of room.players.values()) {
    if (player.id !== exceptId) send(player.ws, msg);
  }
}

function presence(room) {
  return {
    t: "p",
    hostId: room.hostId,
    players: [...room.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      x: p.x,
      z: p.z,
      yaw: p.yaw,
      hidden: p.hidden,
      crouch: p.crouch,
      sprint: p.sprint,
    })),
  };
}

// Text assets ship gzipped: the bundle is ~590 kB raw and ~156 kB gzipped,
// which is the difference between a fast load and a slow one on a poor link.
const COMPRESSIBLE = new Set([".html", ".js", ".css", ".json", ".svg"]);

function sendFile(res, req, file, status = 200) {
  const ext = extname(file).toLowerCase();
  // Vite hashes everything under /assets/, so those can be cached forever.
  const immutable = file.includes(`${join(DIST, "assets")}`);
  const headers = {
    "content-type": MIME[ext] ?? "application/octet-stream",
    "cache-control": file.endsWith("index.html")
      ? "no-cache"
      : immutable
        ? "public, max-age=31536000, immutable"
        : "public, max-age=3600",
    vary: "accept-encoding",
  };
  const gzip = COMPRESSIBLE.has(ext) && /\bgzip\b/.test(String(req.headers["accept-encoding"] ?? ""));
  if (gzip) headers["content-encoding"] = "gzip";
  res.writeHead(status, headers);
  const stream = createReadStream(file);
  stream.on("error", () => res.destroy());
  if (gzip) stream.pipe(createGzip()).pipe(res);
  else stream.pipe(res);
}

const http = createServer((req, res) => {
  const pathname = decodeURIComponent(new URL(req.url ?? "/", "http://relay").pathname);

  if (pathname === "/health") {
    res.writeHead(200, { "content-type": "application/json", "access-control-allow-origin": "*" });
    res.end(JSON.stringify({ ok: true, rooms: rooms.size }));
    return;
  }

  const index = join(DIST, "index.html");
  if (!existsSync(index)) {
    res.writeHead(200, { "content-type": "text/plain", "access-control-allow-origin": "*" });
    res.end(`co-op relay ok — ${rooms.size} room(s). No build yet: run npm run build to serve the game here too.\n`);
    return;
  }

  // Resolve inside dist only, then fall back to the SPA entry point.
  const file = normalize(join(DIST, pathname));
  if (!file.startsWith(DIST)) {
    res.writeHead(403, { "content-type": "text/plain" });
    res.end("forbidden\n");
    return;
  }
  if (existsSync(file) && statSync(file).isFile()) {
    sendFile(res, req, file);
    return;
  }
  sendFile(res, req, index);
});

const wss = new WebSocketServer({ server: http });

wss.on("connection", (ws) => {
  ws.roomCode = null;
  ws.playerId = null;

  ws.on("message", (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!msg || typeof msg !== "object") return;

    if (msg.t === "join") {
      if (ws.playerId) return; // already in a room
      let code = cleanCode(msg.room);
      if (!code) {
        do code = randomCode();
        while (rooms.has(code));
      }
      const room = rooms.get(code) ?? makeRoom(code);
      if (room.players.size >= MAX_PLAYERS) {
        send(ws, { t: "full", reason: `Room ${code} is full (${MAX_PLAYERS} players).` });
        return;
      }
      const id = `p${nextId++}`;
      const spawn = room.players.size;
      const player = {
        id,
        name: clampText(msg.name, 12) || "guest",
        ws,
        spawn,
        x: 38,
        z: 47,
        yaw: Math.PI,
        hidden: null,
        crouch: false,
        sprint: false,
        lastChat: 0,
      };
      room.players.set(id, player);
      if (!room.hostId) room.hostId = id;
      ws.roomCode = code;
      ws.playerId = id;
      send(ws, {
        t: "welcome",
        id,
        code,
        spawn,
        hostId: room.hostId,
        fuses: room.fuses,
        powered: room.powered,
        players: presence(room).players,
      });
      broadcast(room, presence(room));
      console.log(`[${code}] ${player.name} joined (${room.players.size}/${MAX_PLAYERS})`);
      return;
    }

    const room = ws.roomCode ? rooms.get(ws.roomCode) : null;
    const player = room?.players.get(ws.playerId);
    if (!room || !player) return;

    if (msg.t === "s") {
      const x = Number(msg.x);
      const z = Number(msg.z);
      if (Number.isFinite(x) && Number.isFinite(z) && Math.abs(x) < 500 && Math.abs(z) < 500) {
        player.x = Math.round(x * 100) / 100;
        player.z = Math.round(z * 100) / 100;
      }
      const yaw = Number(msg.yaw);
      if (Number.isFinite(yaw)) player.yaw = Math.round(yaw * 100) / 100;
      player.hidden = typeof msg.hidden === "string" ? msg.hidden.slice(0, 40) : null;
      player.crouch = msg.crouch === true;
      player.sprint = msg.sprint === true;
      return;
    }

    if (msg.t === "chat") {
      const text = clampText(msg.text, 140);
      const now = Date.now();
      if (!text || now - player.lastChat < 250) return; // no flooding the room
      player.lastChat = now;
      broadcast(room, { t: "chat", id: player.id, name: player.name, text });
      return;
    }

    if (msg.t === "pearl") {
      // only the host drives Pearl
      if (room.hostId !== player.id) return;
      const x = Number(msg.x);
      const z = Number(msg.z);
      if (!Number.isFinite(x) || !Number.isFinite(z)) return;
      broadcast(room, { t: "pearl", x, z, state: clampText(msg.state, 16) }, player.id);
      return;
    }

    if (msg.t === "ev") {
      const kind = String(msg.k ?? "");
      if (kind === "fuse") {
        room.fuses = Math.max(room.fuses + 1, Number(msg.fuses) || 0);
        broadcast(
          room,
          { t: "ev", k: "fuse", x: Number(msg.x) || 0, z: Number(msg.z) || 0, fuses: room.fuses },
          player.id
        );
      } else if (kind === "power") {
        room.powered = true;
        room.fuses = 0;
        broadcast(room, { t: "ev", k: "power" }, player.id);
      } else if (kind === "grab") {
        // host-only ruling: send the catch to the player it happened to
        if (room.hostId !== player.id) return;
        const target = room.players.get(String(msg.to ?? ""));
        if (target) send(target.ws, { t: "ev", k: "grab" });
      } else if (kind === "stun" || kind === "noise") {
        broadcast(room, { t: "ev", k: kind, x: Number(msg.x), z: Number(msg.z), radius: Number(msg.radius) }, player.id);
      }
    }
  });

  ws.on("close", () => {
    const room = ws.roomCode ? rooms.get(ws.roomCode) : null;
    if (!room) return;
    const player = room.players.get(ws.playerId);
    room.players.delete(ws.playerId);
    if (!room.players.size) {
      rooms.delete(room.code);
      console.log(`[${room.code}] empty, closed`);
      return;
    }
    if (room.hostId === ws.playerId) {
      room.hostId = [...room.players.keys()][0] ?? null;
      if (room.hostId) room.players.get(room.hostId).ws.send(JSON.stringify({ t: "ev", k: "host" }));
    }
    broadcast(room, presence(room));
    console.log(`[${room.code}] ${player?.name ?? "someone"} left (${room.players.size}/${MAX_PLAYERS})`);
  });
});

// Presence goes out on a fixed tick so fast movers never flood the room.
setInterval(() => {
  for (const room of rooms.values()) {
    if (room.players.size) broadcast(room, presence(room));
  }
}, TICK_MS).unref?.();

http.listen(PORT, "0.0.0.0", () => {
  console.log(`co-op relay listening on ws://0.0.0.0:${PORT}`);
  console.log(existsSync(join(DIST, "index.html")) ? `serving the game on http://0.0.0.0:${PORT}` : "no dist/ build found — relay only");
});
