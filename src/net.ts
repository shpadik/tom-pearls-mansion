/**
 * The co-op link. One WebSocket to the room relay, a presence list of the
 * other players, and the shared objective counters.
 *
 * Nothing here knows about Three.js or the mansion — main.ts feeds it the
 * local player's pose and reacts to what comes back.
 */

export interface RemotePlayer {
  id: string;
  name: string;
  x: number;
  z: number;
  yaw: number;
  /** id of the hiding spot this player is inside, or null */
  hidden: string | null;
  crouch: boolean;
  sprint: boolean;
}

export interface NetHandlers {
  players?(list: RemotePlayer[], hostId: string | null, selfId: string | null): void;
  event?(kind: string, msg: Record<string, unknown>): void;
  pearl?(x: number, z: number, state: string): void;
  chat?(id: string, name: string, text: string): void;
  closed?(): void;
}

const CODE_ALPHABET = "ACDEFGHJKLMNPQRSTUVWXYZ23456789";

export function randomRoomCode() {
  let code = "";
  for (let i = 0; i < 4; i++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  return code;
}

function relayUrl() {
  const configured = import.meta.env.VITE_COOP_URL as string | undefined;
  if (configured) return configured;
  const { protocol, hostname, port, host } = window.location;
  const scheme = protocol === "https:" ? "wss" : "ws";
  // `npm run dev` serves the game on :3000 and the relay next to it on :3001.
  // A built game served by server/rooms.mjs (or behind a tunnel) shares one
  // origin with the relay, so the path stays the same and https upgrades to wss.
  if (port === "3000") return `${scheme}://${hostname}:3001`;
  return `${scheme}://${host}`;
}

const asString = (v: unknown, fallback = "") => (typeof v === "string" ? v : fallback);
const asNumber = (v: unknown, fallback = 0) => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

function parsePlayers(raw: unknown): RemotePlayer[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((entry) => {
    const p = (entry ?? {}) as Record<string, unknown>;
    return {
      id: asString(p.id),
      name: asString(p.name, "guest"),
      x: asNumber(p.x),
      z: asNumber(p.z),
      yaw: asNumber(p.yaw),
      hidden: typeof p.hidden === "string" ? p.hidden : null,
      crouch: p.crouch === true,
      sprint: p.sprint === true,
    };
  });
}

export class Net {
  socket: WebSocket | null = null;
  id: string | null = null;
  code: string | null = null;
  hostId: string | null = null;
  /** index into the client's spawn points */
  spawn = 0;
  players: RemotePlayer[] = [];
  room = { fuses: 0, powered: false };
  handlers: NetHandlers = {};

  get connected() {
    return this.id !== null && this.socket !== null && this.socket.readyState === WebSocket.OPEN;
  }

  /** The first player in the room simulates Pearl. */
  get isHost() {
    return this.connected && this.id !== null && this.hostId === this.id;
  }

  connect(code: string, name: string): Promise<void> {
    this.disconnect();
    return new Promise((resolve, reject) => {
      let settled = false;
      let timer = 0;

      const fail = (err: Error) => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        this.disconnect();
        reject(err);
      };

      let socket: WebSocket;
      try {
        socket = new WebSocket(relayUrl());
      } catch {
        reject(new Error("This browser cannot open a room connection."));
        return;
      }
      this.socket = socket;

      timer = window.setTimeout(() => fail(new Error("The room server did not answer. Is it running?")), 7000);

      socket.addEventListener("open", () => {
        socket.send(JSON.stringify({ t: "join", room: code, name }));
      });

      socket.addEventListener("message", (ev) => {
        const msg = safeParse(ev.data);
        if (!msg) return;

        if (msg.t === "welcome") {
          this.id = asString(msg.id, null as unknown as string) || null;
          this.code = asString(msg.code, null as unknown as string) || null;
          this.hostId = asString(msg.hostId, null as unknown as string) || null;
          this.spawn = asNumber(msg.spawn);
          this.room = { fuses: asNumber(msg.fuses), powered: msg.powered === true };
          this.players = parsePlayers(msg.players);
          if (!settled) {
            settled = true;
            window.clearTimeout(timer);
            resolve();
          }
          return;
        }

        if (msg.t === "full" || msg.t === "error") {
          fail(new Error(asString(msg.reason, "That room is not open.")));
          return;
        }

        this.dispatch(msg);
      });

      socket.addEventListener("error", () => {
        fail(new Error("No room server. Start it with: npm run server"));
      });

      socket.addEventListener("close", () => {
        if (this.socket !== socket) return; // we left on purpose
        if (!settled) {
          fail(new Error("The room server closed the connection."));
          return;
        }
        this.id = null;
        this.socket = null;
        this.handlers.closed?.();
      });
    });
  }

  private dispatch(msg: Record<string, unknown>) {
    if (msg.t === "p") {
      this.hostId = asString(msg.hostId) || this.hostId;
      this.players = parsePlayers(msg.players);
      this.handlers.players?.(this.players, this.hostId, this.id);
      return;
    }
    if (msg.t === "pearl") {
      this.handlers.pearl?.(asNumber(msg.x), asNumber(msg.z), asString(msg.state, "patrol"));
      return;
    }
    if (msg.t === "ev") {
      this.handlers.event?.(asString(msg.k), msg);
      return;
    }
    if (msg.t === "chat") {
      this.handlers.chat?.(asString(msg.id), asString(msg.name, "guest"), asString(msg.text));
    }
  }

  sendState(x: number, z: number, yaw: number, hidden: string | null, crouch: boolean, sprint: boolean) {
    this.send({ t: "s", x, z, yaw, hidden, crouch, sprint });
  }

  sendEvent(kind: string, extra: Record<string, unknown> = {}) {
    this.send({ t: "ev", k: kind, ...extra });
  }

  sendPearl(x: number, z: number, state: string) {
    this.send({ t: "pearl", x, z, state });
  }

  sendChat(text: string) {
    this.send({ t: "chat", text: text.slice(0, 140) });
  }

  disconnect() {
    const socket = this.socket;
    this.socket = null;
    this.id = null;
    this.code = null;
    this.hostId = null;
    this.players = [];
    this.room = { fuses: 0, powered: false };
    this.spawn = 0;
    if (socket) {
      socket.onclose = null;
      try {
        socket.close();
      } catch {
        /* already gone */
      }
    }
  }

  private send(msg: unknown) {
    if (this.socket && this.socket.readyState === WebSocket.OPEN) {
      this.socket.send(JSON.stringify(msg));
    }
  }
}

function safeParse(data: unknown): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(String(data));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
