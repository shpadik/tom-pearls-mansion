import * as THREE from "three";
import "./style.css";
import { Mansion, worldX, worldZ, type HideSpot } from "./world";
import { Player, TORCH } from "./player";
import { Pearl, loadPearlTexture, type NoiseEvent, type PearlState, type SensedPlayer } from "./pearl";
import { audio, type ClipId } from "./audio";
import { ACTS, TAPES, ENDINGS, CAUGHT_COPY } from "./story";
import { pickLine } from "./lines";
import { Net } from "./net";
import { Lobby } from "./lobby";
import { RemotePlayers, tintFor } from "./remotes";
import { ChatPanel } from "./chat";
import { Minimap } from "./minimap";
import { PadInput } from "./gamepad";

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const isTouch = window.matchMedia("(pointer: coarse)").matches || "ontouchstart" in window;

// ── renderer ───────────────────────────────────────────────────
const canvas = $<HTMLCanvasElement>("scene");
let renderer: THREE.WebGLRenderer;
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: "high-performance" });
} catch {
  // No WebGL: say so on the title screen instead of leaving a dead page.
  const line = $("roomLine");
  line.classList.add("is-error");
  line.textContent =
    "This browser could not start the 3D view. Close other game tabs, or turn on hardware acceleration / WebGL in your browser settings.";
  $<HTMLButtonElement>("playBtn").disabled = true;
  $<HTMLButtonElement>("joinBtn").disabled = true;
  throw new Error("WebGL unavailable");
}
// Cap the backing store: extra pixels cost fill rate in a foggy house and buy
// little, so a retina screen renders at roughly 1.3x instead of full 2x.
const baseRatio = Math.min(window.devicePixelRatio || 1, isTouch ? 1.3 : 1.6) * 0.8;
renderer.setPixelRatio(baseRatio);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.18;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x07030c);
scene.fog = new THREE.FogExp2(0x0a0410, 0.05);

const camera = new THREE.PerspectiveCamera(76, window.innerWidth / window.innerHeight, 0.05, 80);
scene.add(camera);

scene.add(new THREE.AmbientLight(0x40205a, 1.5));
scene.add(new THREE.HemisphereLight(0x59247e, 0x140a1c, 1.1));

const mansion = new Mansion();
scene.add(mansion.build());

const player = new Player(camera, mansion.playerSpawn);
player.flashlight.intensity = 0;
player.camera.position.set(worldX(19), 1.7, worldZ(23));

// ── co-op ──────────────────────────────────────────────────────
const net = new Net();
const remotes = new RemotePlayers();
scene.add(remotes.group);
const chat = new ChatPanel();
const minimap = new Minimap($<HTMLCanvasElement>("minimap"), mansion);
chat.onSend = (text) => net.sendChat(text);

/** Where each player in a room stands in the foyer. */
const COOP_SPAWNS = [
  { dx: 0, dz: 0 },
  { dx: 1.8, dz: 0 },
  { dx: -1.8, dz: 0.8 },
  { dx: 0, dz: 2 },
];

let pearl: Pearl | null = null;
const pearlReady = loadPearlTexture("img/pearl.jpg", false).then((tex) => {
  pearl = new Pearl(mansion, mansion.pearlSpawn, tex);
  scene.add(pearl.object3d);
});

// ── state ──────────────────────────────────────────────────────
type Screen = "title" | "playing" | "caught" | "escaped" | "paused";
let state: Screen = "title";
let act: "act1" | "act2" | "act3" = "act1";
let fusesHeld = 0;
let doorUnlocked = false;
let tapesFound = 0;
let plungerUses = 0;
let runSeconds = 0;
let subtitleTimer = 0;
const seenHides = new Set<string>();
let lastFlush = -99;
let flushPuddle: THREE.Mesh | null = null;

interface Pickup {
  kind: "fuse" | "tape" | "plunger";
  pos: THREE.Vector2;
  mesh: THREE.Object3D;
  taken: boolean;
  label: string;
}
let pickups: Pickup[] = [];

const keys = new Set<string>();
let usePressed = false;
let touchMove = { x: 0, y: 0 };
let touchSprint = false;
let touchCrouch = false;

// console pad (PS5 DualSense and friends) — polled every frame in the loop
const pad = new PadInput();
let lastPadConnected = false;
let lastPadName = "";
let promptKey = "E";

function syncPromptKey(padOn: boolean) {
  const next = padOn ? "✕" : "E";
  if (next === promptKey) return;
  promptKey = next;
  const kbd = $("prompt").querySelector("kbd");
  if (kbd) kbd.textContent = next;
}

// ── title camera: the mansion from the drive ───────────────────
const lobby = new Lobby();
function titleCamera(dt: number) {
  lobby.update(dt);
}

// ── UI helpers ─────────────────────────────────────────────────
// The HUD is touched several times a second, not every frame: each helper
// remembers what is already on screen and returns early when nothing changed.
let lastPrompt: string | null = null;
let lastRoomLabel = "";
let lastStamina = -1;
let rosterSig = "";

let sayToken = 0;
function say(text: string, ms = 4200) {
  const el = $("subtitles");
  el.innerHTML = text;
  el.classList.add("is-speaking");
  const token = ++sayToken;
  window.clearTimeout(subtitleTimer);
  subtitleTimer = window.setTimeout(() => {
    if (token === sayToken) el.classList.remove("is-speaking");
  }, ms);
}

function setPrompt(text: string | null) {
  if (text === lastPrompt) return;
  lastPrompt = text;
  const el = $("prompt");
  if (!text) {
    el.classList.add("hidden");
    return;
  }
  $("promptText").textContent = text;
  el.classList.remove("hidden");
}

function setObjective(text: string) {
  $("objective").textContent = text;
}

function setAct(next: "act1" | "act2" | "act3") {
  if (act === next) return;
  act = next;
  $("actName").textContent = ACTS[next].label;
  setObjective(ACTS[next].objective);
}

function updateCarry() {
  const el = $("carry");
  el.innerHTML = "";
  if (fusesHeld > 0) {
    const chip = document.createElement("span");
    chip.className = "carry__item";
    chip.textContent = fusesHeld === 1 ? "1 fuse" : `${fusesHeld} fuses`;
    el.appendChild(chip);
  }
  if (plungerUses > 0) {
    const chip = document.createElement("span");
    chip.className = "carry__item";
    chip.textContent = "plunger";
    el.appendChild(chip);
  }
}

function updateStamina() {
  const stamina = Math.round(player.stamina * 100) / 100;
  if (stamina === lastStamina) return;
  lastStamina = stamina;
  $("staminaFill").style.transform = `scaleX(${stamina})`;
  $("staminaWrap").classList.toggle("is-empty", stamina < 0.06);
}

function setRoomLabel() {
  const label = player.hiddenIn ? "hidden" : mansion.spaceLabelAt(player.pos.x, player.pos.z);
  if (label === lastRoomLabel) return;
  lastRoomLabel = label;
  $("roomName").textContent = label;
}

// ── pickups ────────────────────────────────────────────────────
function makeFuse() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.26, 0.34, 0.2),
    new THREE.MeshBasicMaterial({ color: 0xffd9a2 })
  );
  body.position.y = 0.28;
  g.add(body);
  const band = new THREE.Mesh(
    new THREE.BoxGeometry(0.3, 0.07, 0.23),
    new THREE.MeshBasicMaterial({ color: 0x7b2cbf })
  );
  band.position.y = 0.3;
  g.add(band);
  return g;
}

function makeTape() {
  const g = new THREE.Group();
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.4, 0.12, 0.26),
    new THREE.MeshLambertMaterial({ color: 0x9b6bd6 })
  );
  body.position.y = 0.24;
  g.add(body);
  for (const dx of [-0.1, 0.1]) {
    const reel = new THREE.Mesh(
      new THREE.CylinderGeometry(0.05, 0.05, 0.03, 8),
      new THREE.MeshBasicMaterial({ color: 0x2a1038 })
    );
    reel.rotation.x = Math.PI / 2;
    reel.position.set(dx, 0.31, 0);
    g.add(reel);
  }
  return g;
}

function makePlunger() {
  const g = new THREE.Group();
  const handle = new THREE.Mesh(
    new THREE.CylinderGeometry(0.035, 0.035, 1.15, 6),
    new THREE.MeshLambertMaterial({ color: 0x6b3a24 })
  );
  handle.position.y = 0.72;
  g.add(handle);
  const cup = new THREE.Mesh(
    new THREE.ConeGeometry(0.24, 0.3, 10),
    new THREE.MeshLambertMaterial({ color: 0x8a3b2a })
  );
  cup.position.y = 0.2;
  g.add(cup);
  return g;
}

/** Seeded RNG so everyone in a room gets the same fuse layout. */
function seededRandom(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedFor(code: string) {
  let h = 2166136261;
  for (let i = 0; i < code.length; i++) h = Math.imul(h ^ code.charCodeAt(i), 16777619);
  return h >>> 0;
}

function buildPickups(random: () => number = Math.random) {
  // rebuilt on every retry and on joining a room, so give the old buffers back
  for (const p of pickups) {
    p.mesh.parent?.remove(p.mesh);
    p.mesh.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.geometry.dispose();
      const mat = mesh.material;
      if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
      else mat.dispose();
    });
  }
  pickups = [];
  const spots = [...mansion.fuseCandidates];
  for (let i = 0; i < 3; i++) {
    const pick = spots.splice(Math.floor(random() * spots.length), 1)[0];
    const mesh = makeFuse();
    mesh.position.set(worldX(pick[0]), 0, worldZ(pick[1]));
    scene.add(mesh);
    pickups.push({
      kind: "fuse",
      pos: new THREE.Vector2(worldX(pick[0]), worldZ(pick[1])),
      mesh,
      taken: false,
      label: "Take the fuse",
    });
  }
  for (const spot of mansion.tapeSpots) {
    const mesh = makeTape();
    mesh.position.set(worldX(spot[0]), 0, worldZ(spot[1]));
    mesh.rotation.y = random() * Math.PI;
    scene.add(mesh);
    pickups.push({
      kind: "tape",
      pos: new THREE.Vector2(worldX(spot[0]), worldZ(spot[1])),
      mesh,
      taken: false,
      label: "Play the tape",
    });
  }
  const plunger = makePlunger();
  plunger.position.set(worldX(11.4), 0, worldZ(13.2));
  plunger.rotation.z = 0.35;
  scene.add(plunger);
  pickups.push({
    kind: "plunger",
    pos: new THREE.Vector2(worldX(11.4), worldZ(13.2)),
    mesh: plunger,
    taken: false,
    label: "Take the plunger",
  });
}

// ── audio helpers ──────────────────────────────────────────────
function panTo(x: number, z: number) {
  const dx = x - camera.position.x;
  const dz = z - camera.position.z;
  const rightX = Math.cos(player.yaw);
  const rightZ = -Math.sin(player.yaw);
  const len = Math.hypot(dx, dz) || 1;
  return THREE.MathUtils.clamp(((dx / len) * rightX + (dz / len) * rightZ) * 0.9, -1, 1);
}

function clip(id: ClipId, gain = 1, pan = 0) {
  audio.playClip(id, { gain, pan, reverb: 1.15, echo: 0.5 });
}

function tomSays(key: string, ms = 4200) {
  const line = pickLine(key);
  if (!line) return;
  say(line.text, ms);
  if (line.clip) clip(line.clip, line.clipGain ?? 1, panTo(pearl?.pos.x ?? 0, pearl?.pos.z ?? 0));
  if (line.spoken) audio.speak(line.text.replace(/[“”]/g, ""));
}

// ── pearl hooks ────────────────────────────────────────────────
const hooks = {
  onSpotted() {
    $("vignette").classList.add("is-hunting");
    tomSays("spotted", 2600);
  },
  onLost() {
    $("vignette").classList.remove("is-hunting");
    tomSays("lost", 3000);
  },
  onGrab(id: string) {
    if (!net.connected) {
      caught();
    } else if (id === net.id) {
      caught();
    } else {
      net.sendEvent("grab", { to: id });
    }
  },
  onFootstep(distance: number) {
    if (distance > 26) return;
    audio.noise({
      duration: 0.13,
      gain: THREE.MathUtils.clamp(0.5 - distance / 60, 0.03, 0.4),
      freq: 130,
      q: 0.8,
      pan: panTo(pearl?.pos.x ?? 0, pearl?.pos.z ?? 0),
      reverb: 0.8,
      echo: 0.3,
    });
  },
  onHideFound(spot: HideSpot) {
    audio.doorSlam(panTo(spot.x, spot.z));
    say("The wardrobe door swings open. Nothing inside. He keeps looking.", 3200);
  },
};

function noise(x: number, z: number, radius: number, weight = 1) {
  if (net.connected && !net.isHost) {
    // guests don't simulate Pearl, so they hand their noise to the host
    net.sendEvent("noise", { x, z, radius });
    return;
  }
  const event: NoiseEvent = { x, z, radius, weight };
  pearl?.hear(event);
}

// ── interactions ───────────────────────────────────────────────
interface Action {
  label: string;
  run: () => void;
}

function nearestAction(): Action | null {
  if (player.hiddenIn) {
    return {
      label: "Leave the hiding spot",
      run: () => {
        player.hide(null);
        setRoomLabel();
      },
    };
  }
  if (player.downed) return null;

  // plunger takes priority when he's close
  if (plungerUses > 0 && pearl && pearl.distanceTo(player.pos) < 2.9) {
    return {
      label: "Swing the plunger",
      run: () => {
        plungerUses--;
        updateCarry();
        if (net.connected && !net.isHost) net.sendEvent("stun");
        else pearl?.stun(4.2);
        pad.rumble(0.8, 0.5, 240);
        tomSays("stun", 2800);
        audio.noise({ duration: 0.22, gain: 1.1, freq: 300, q: 0.7, sweepTo: 90, reverb: 1, echo: 0.5 });
        noise(player.pos.x, player.pos.z, 30);
      },
    };
  }

  let best: Action | null = null;
  let bestD = 2.35;

  for (const p of pickups) {
    if (p.taken) continue;
    const d = Math.hypot(p.pos.x - player.pos.x, p.pos.y - player.pos.z);
    if (d < bestD) {
      bestD = d;
      best = { label: p.label, run: () => takePickup(p) };
    }
  }

  for (const it of mansion.interactables) {
    if (it.kind === "fusebox" && doorUnlocked) continue;
    const d = Math.hypot(it.x - player.pos.x, it.z - player.pos.z);
    if (d >= bestD) continue;
    const action = actionFor(it.kind, it.ref, it.label);
    if (!action) continue;
    bestD = d;
    best = action;
  }
  return best;
}

function actionFor(kind: string, ref: unknown, label: string): Action | null {
  if (kind === "hide") {
    const spot = ref as HideSpot;
    if (spot.occupiedBy) return null;
    return {
      label,
      run: () => {
        const seen = pearl ? pearl.distanceTo(player.pos) < 11 && pearl.state === "hunt" : false;
        player.hide(spot);
        if (seen) seenHides.add(spot.id);
        audio.noise({ duration: 0.18, gain: 0.5, freq: 240, q: 0.7, reverb: 0.6 });
        setRoomLabel();
        say(spot.kind === "curtain" ? "The curtain smells of dust." : "It's dark in here. Hold still.", 2600);
      },
    };
  }
  if (kind === "toilet") {
    if (engineSeconds - lastFlush < 24) return { label: "It won't flush again yet", run: () => say("The cistern gurgles. Empty.", 2200) };
    return {
      label,
      run: () => {
        lastFlush = engineSeconds;
        audio.flush(panTo(worldX(10.4), worldZ(15.2)));
        tomSays("toilet", 3400);
        noise(worldX(10.4), worldZ(15.2), 999);
        if (!flushPuddle) {
          flushPuddle = new THREE.Mesh(
            new THREE.CircleGeometry(0.55, 14),
            new THREE.MeshBasicMaterial({ color: 0x4a2a16 })
          );
          flushPuddle.rotation.x = -Math.PI / 2;
          flushPuddle.position.set(worldX(10.4), 0.012, worldZ(16.0));
          scene.add(flushPuddle);
        }
      },
    };
  }
  if (kind === "door") {
    const door = ref as { x: number; z: number; open: boolean; timer: number };
    return {
      label,
      run: () => {
        door.open = false;
        door.timer = 1.5;
        audio.doorSlam(panTo(door.x, door.z));
        noise(door.x, door.z, 26);
        if (Math.random() < 0.35) tomSays("door", 2400);
      },
    };
  }
  if (kind === "fusebox") {
    return {
      label: fusesHeld >= 3 ? "Power the front door" : `Fuse box — ${fusesHeld}/3 fuses`,
      run: () => {
        if (fusesHeld < 3) {
          say(`Three fuses. You have ${fusesHeld}.`, 3000);
          return;
        }
        fusesHeld = 0;
        doorUnlocked = true;
        updateCarry();
        setAct("act3");
        if (net.connected) {
          net.room.fuses = 0;
          net.room.powered = true;
          net.sendEvent("power");
        }
        say("The fuse box swallows the last fuse. Somewhere above, the front door clicks open.", 5200);
        clip("holy", 1.2, panTo(mansion.fuseBoxPos.x, mansion.fuseBoxPos.y));
        noise(mansion.fuseBoxPos.x, mansion.fuseBoxPos.y, 999);
        $("vignette").classList.add("is-hunting");
      },
    };
  }
  if (kind === "exit") {
    return {
      label: doorUnlocked ? "Open the front door and run" : label,
      run: () => {
        if (doorUnlocked) {
          escaped();
        } else {
          tomSays("locked", 3400);
          audio.doorSlam(panTo(mansion.exitPos.x, mansion.exitPos.y));
          noise(mansion.exitPos.x, mansion.exitPos.y, 40);
        }
      },
    };
  }
  return null;
}

function takePickup(p: Pickup) {
  p.taken = true;
  scene.remove(p.mesh);
  audio.pickup();
  if (p.kind === "fuse") {
    fusesHeld++;
    updateCarry();
    if (net.connected) {
      net.room.fuses = fusesHeld;
      net.sendEvent("fuse", { x: p.pos.x, z: p.pos.y, fuses: fusesHeld });
    }
    say(pickLine("fuseTaken")?.text ?? "A fuse.", 2400);
    if (act === "act1") {
      setAct("act2");
      say("The lights dip. Somewhere in the house, something starts moving with purpose.", 4200);
    }
  } else if (p.kind === "plunger") {
    plungerUses = 3;
    updateCarry();
    say("A plunger. It feels important. It smells worse than it looks.", 3200);
  } else {
    tapesFound++;
    playTape();
  }
}

let tapeToken = 0;
function playTape() {
  const tape = TAPES[Math.min(tapesFound - 1, TAPES.length - 1)];
  const token = ++tapeToken;
  const lines = tape.lines;
  lines.forEach((line, i) => {
    window.setTimeout(() => {
      if (token !== tapeToken || state !== "playing") return;
      say(line, Math.max(2600, line.length * 62));
      if (i === 0) clip("aura", 0.85, 0);
    }, i * 3200);
  });
}

// ── round flow ─────────────────────────────────────────────────
function resetWorld() {
  const coop = net.connected;
  // in a room the fuses and the door belong to everybody
  fusesHeld = coop ? net.room.fuses : 0;
  doorUnlocked = coop ? net.room.powered : false;
  tapesFound = 0;
  plungerUses = 0;
  runSeconds = 0;
  lastFlush = -99;
  act = "act1";
  seenHides.clear();

  const spawn = coop ? COOP_SPAWNS[net.spawn % COOP_SPAWNS.length] : { dx: 0, dz: 0 };
  player.pos.set(mansion.playerSpawn.x + spawn.dx, 0, mansion.playerSpawn.y + spawn.dz);
  mansion.resolve(player.pos, 0.36);
  player.yaw = Math.PI;
  player.pitch = 0;
  player.stamina = 1;
  player.hiddenIn = null;
  player.downed = false;
  player.flashlight.intensity = TORCH;

  // guests read Pearl's pose from the host, so only the host resets her
  if (pearl && (!coop || net.isHost)) {
    pearl.pos.set(mansion.pearlSpawn.x, 0, mansion.pearlSpawn.y);
    pearl.state = "patrol";
    pearl.stunTimer = 0;
  }
  // shared pickups are not restocked by a retry
  if (!coop || pickups.length === 0) buildPickups();

  updateCarry();
  updateStamina();
  setAct(doorUnlocked ? "act3" : fusesHeld > 0 ? "act2" : "act1");
  $("actName").textContent = ACTS[act].label;
  setObjective(ACTS[act].objective);
  $("vignette").classList.remove("is-hunting");
  setRoomLabel();
  updateRoster();
}

async function startGame(room?: { code: string; name: string }) {
  await pearlReady;
  if (room) {
    try {
      await net.connect(room.code, room.name);
    } catch (err) {
      const line = $("roomLine");
      line.classList.add("is-error");
      line.textContent = err instanceof Error ? err.message : "Could not join that room.";
      return;
    }
    // both ends of the room shuffle the fuses the same way, so a fuse one
    // player carries really is missing from the other player's house
    buildPickups(seededRandom(seedFor(room.code)));
  }
  resetWorld();
  state = "playing";
  $("title").classList.add("hidden");
  $("caught").classList.add("hidden");
  $("escaped").classList.add("hidden");
  $("pause").classList.add("hidden");
  $("hud").classList.remove("hidden");
  if (isTouch) {
    $("touch").classList.remove("hidden");
  } else {
    lockMouse();
  }
  // audio initialises behind the first frame; sound is never a gate
  void audio
    .init()
    .then(() => audio.startMutter())
    .catch(() => undefined);
  say(
    net.connected
      ? `Room ${net.code}. You are not alone in here — stay where you can hear them.`
      : "You are in the foyer. The front door is wired shut.",
    4200
  );
  window.setTimeout(() => {
    if (state === "playing") tomSays("intro", 3600);
  }, 1400);
}

function caught() {
  if (state !== "playing") return;
  state = "caught";
  document.exitPointerLock?.();
  $("hud").classList.add("hidden");
  $("touch").classList.add("hidden");
  $("caught").classList.remove("hidden");
  const lines = CAUGHT_COPY[act];
  $("caughtCopy").textContent = lines[Math.floor(Math.random() * lines.length)];
  pad.rumble(1, 0.65, 520);
  clip("holy", 1.6);
  clip("aidengurr", 0.9);
  player.flashlight.intensity = 0;
}

function escaped() {
  if (state !== "playing") return;
  state = "escaped";
  document.exitPointerLock?.();
  $("hud").classList.add("hidden");
  $("touch").classList.add("hidden");
  $("escaped").classList.remove("hidden");
  const perfect = tapesFound >= TAPES.length;
  const end = perfect ? ENDINGS.truth : ENDINGS.escape;
  $("endKicker").textContent = end.kicker;
  $("endTitle").textContent = end.title;
  $("endCopy").textContent = end.copy;
  $("endStats").textContent = `${tapesFound}/${TAPES.length} tapes found · ${formatTime(runSeconds)} inside`;
  clip(perfect ? "aura" : "name", 1.1);
}

function formatTime(s: number) {
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, "0")}`;
}

function toTitle() {
  state = "title";
  document.exitPointerLock?.();
  $("hud").classList.add("hidden");
  $("touch").classList.add("hidden");
  $("caught").classList.add("hidden");
  $("escaped").classList.add("hidden");
  $("pause").classList.add("hidden");
  $("title").classList.remove("hidden");
  player.flashlight.intensity = 0;
  if (pearl) pearl.pos.set(mansion.pearlSpawn.x, 0, mansion.pearlSpawn.y);
  remotes.clear();
  chat.clear();
  net.disconnect();
  const line = $("roomLine");
  line.classList.remove("is-error");
  line.textContent = "Rooms are live — share a code and the house gets crowded.";
  titleCamera(0);
}

function pauseGame() {
  if (state !== "playing") return;
  state = "paused";
  $("pauseCopy").textContent = pad.recentlyUsed
    ? "Press ✕ or Options to go back in."
    : "Click resume to lock the mouse again.";
  $("pause").classList.remove("hidden");
  document.exitPointerLock?.();
  if (isTouch) $("touch").classList.add("hidden");
}

function resumeGame() {
  if (state !== "paused") return;
  state = "playing";
  $("pause").classList.add("hidden");
  if (isTouch) $("touch").classList.remove("hidden");
  else lockMouse();
}

function openChat() {
  if (!net.connected) {
    say("Chat only works in a room. You are alone in here.", 2600);
    return;
  }
  keys.clear();
  chat.show();
  document.exitPointerLock?.();
}

function closeChat() {
  chat.close();
  if (state === "playing") lockMouse();
}

/** Pointer lock is for mouse look only; pads and touch screens skip it. */
function lockMouse() {
  if (isTouch || pad.recentlyUsed) return;
  try {
    const request = canvas.requestPointerLock?.() as unknown;
    if (request && typeof (request as Promise<void>).catch === "function") {
      void (request as Promise<void>).catch(() => undefined);
    }
  } catch {
    /* headless and some browsers refuse the lock; keyboard still works */
  }
}

function updateRoster() {
  const sig = `${player.hiddenIn ? 1 : 0}|${net.code}|${net.connected}|${chat.isOpen}|${net.players
    .map((p) => `${p.id}:${p.name}:${p.hidden ? 1 : 0}`)
    .join(",")}`;
  if (sig === rosterSig) return;
  rosterSig = sig;
  const el = $("roster");
  el.innerHTML = "";
  const add = (text: string, hidden: boolean, you: boolean, tint?: number) => {
    const li = document.createElement("li");
    if (tint !== undefined) li.style.setProperty("--dot", `#${tint.toString(16).padStart(6, "0")}`);
    li.textContent = text;
    li.classList.toggle("is-you", you);
    li.classList.toggle("is-hidden", hidden);
    el.appendChild(li);
  };
  add(player.hiddenIn ? "you — hidden" : "you", Boolean(player.hiddenIn), true, 0xf4ecdb);
  for (const p of net.players) {
    if (p.id === net.id) continue;
    add(`${p.name}${p.hidden ? " — hidden" : ""}`, Boolean(p.hidden), false, tintFor(p.id));
  }
  $("roomCodeHud").textContent = net.code ? `room ${net.code}` : "";
  chat.setAvailable(net.connected);
}

// ── input ──────────────────────────────────────────────────────
window.addEventListener("keydown", (e) => {
  // typing in chat must never walk you into a wall
  if (chat.isOpen) {
    if (e.code === "Escape") {
      e.preventDefault();
      closeChat();
    }
    return;
  }
  if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Tab"].includes(e.code)) e.preventDefault();
  if (e.code === "Enter" && state === "playing") {
    e.preventDefault();
    openChat();
    return;
  }
  keys.add(e.code);
  if (e.code === "KeyE") usePressed = true;
  if (e.code === "KeyF" && state === "playing") void toggleFullscreen();
  if (e.code === "Escape" && state === "playing") pauseGame();
});
window.addEventListener("keyup", (e) => keys.delete(e.code));
window.addEventListener("blur", () => keys.clear());

canvas.addEventListener("click", () => {
  if (state === "playing") lockMouse();
});

document.addEventListener("mousemove", (e) => {
  if (document.pointerLockElement === canvas && state === "playing" && !chat.isOpen) {
    player.look(e.movementX * 0.0022, e.movementY * 0.0022);
  }
});

document.addEventListener("pointerlockchange", () => {
  if (chat.isOpen) return; // chat releases the mouse on purpose
  // a pad plays without the mouse, so losing the lock must not pause it
  if (document.pointerLockElement !== canvas && state === "playing" && !isTouch && !pad.recentlyUsed)
    pauseGame();
});

// ── fullscreen ─────────────────────────────────────────────────
const fsButtons = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-fs]"));
const fsSupported = Boolean(document.fullscreenEnabled);

function syncFullscreen() {
  const on = Boolean(document.fullscreenElement);
  for (const btn of fsButtons) {
    btn.textContent = on ? "exit fullscreen" : "fullscreen";
    btn.classList.toggle("is-on", on);
    btn.hidden = !fsSupported;
  }
}

async function toggleFullscreen() {
  if (!fsSupported) return;
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: "hide" });
  } catch {
    /* iPhone Safari has no element fullscreen; the button just does nothing */
  }
  syncFullscreen();
}

for (const btn of fsButtons) btn.addEventListener("click", () => void toggleFullscreen());
document.addEventListener("fullscreenchange", syncFullscreen);
syncFullscreen();

function setupTouch() {
  const moveStick = $("stickMove");
  const moveNub = $("stickMoveNub");

  let moveId: number | null = null;
  let lookId: number | null = null;
  let lookLast = { x: 0, y: 0 };

  const radius = 46;

  const moveAt = (e: PointerEvent) => {
    const r = moveStick.getBoundingClientRect();
    const dx = e.clientX - (r.left + r.width / 2);
    const dy = e.clientY - (r.top + r.height / 2);
    const len = Math.hypot(dx, dy) || 1;
    const clamped = Math.min(len, radius);
    const nx = (dx / len) * clamped;
    const ny = (dy / len) * clamped;
    moveNub.style.transform = `translate(${nx}px, ${ny}px)`;
    touchMove.x = nx / radius;
    touchMove.y = ny / radius;
  };

  moveStick.addEventListener("pointerdown", (e) => {
    moveId = e.pointerId;
    moveStick.setPointerCapture(e.pointerId);
    moveAt(e);
  });
  moveStick.addEventListener("pointermove", (e) => {
    if (e.pointerId === moveId) moveAt(e);
  });
  const endMove = (e: PointerEvent) => {
    if (e.pointerId !== moveId) return;
    moveId = null;
    touchMove.x = 0;
    touchMove.y = 0;
    moveNub.style.transform = "";
  };
  moveStick.addEventListener("pointerup", endMove);
  moveStick.addEventListener("pointercancel", endMove);

  // Aim with the whole finger: drag anywhere that is not a control. The left
  // thumb keeps the stick, everything else on screen turns the head.
  const noLook = "button, input, textarea, select, form, a, .stick, .tbtn, .touch__buttons, .mapwrap, .chat";
  const canLook = (target: EventTarget | null) => {
    if (state !== "playing" || chat.isOpen) return false;
    const el = target as Element | null;
    return !el?.closest?.(noLook);
  };

  window.addEventListener(
    "pointerdown",
    (e) => {
      if (e.pointerType === "mouse" || lookId !== null) return;
      if (!canLook(e.target)) return;
      lookId = e.pointerId;
      lookLast = { x: e.clientX, y: e.clientY };
    },
    { passive: true }
  );
  window.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerId !== lookId) return;
      if (state !== "playing" || chat.isOpen) {
        lookId = null;
        return;
      }
      const dx = e.clientX - lookLast.x;
      const dy = e.clientY - lookLast.y;
      lookLast = { x: e.clientX, y: e.clientY };
      player.look(dx * 0.0052, dy * 0.0052);
    },
    { passive: true }
  );
  const endLook = (e: PointerEvent) => {
    if (e.pointerId === lookId) lookId = null;
  };
  window.addEventListener("pointerup", endLook);
  window.addEventListener("pointercancel", endLook);

  document.querySelectorAll<HTMLButtonElement>(".tbtn").forEach((btn) => {
    const action = btn.dataset.action;
    btn.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      if (action === "use") usePressed = true;
      if (action === "chat") openChat();
      if (action === "run") {
        touchSprint = !touchSprint;
        btn.classList.toggle("is-on", touchSprint);
      }
      if (action === "crouch") {
        touchCrouch = !touchCrouch;
        btn.classList.toggle("is-on", touchCrouch);
      }
    });
  });
}

// ── room link ──────────────────────────────────────────────────
net.handlers = {
  players() {
    updateRoster();
  },
  chat(_id, name, text) {
    chat.message(name, text);
  },
  event(kind, msg) {
    if (kind === "fuse") {
      // the friend's fuse is gone from this client too
      const x = Number(msg.x);
      const z = Number(msg.z);
      for (const p of pickups) {
        if (p.taken || p.kind !== "fuse") continue;
        if (Math.hypot(p.pos.x - x, p.pos.y - z) < 0.8) {
          p.taken = true;
          scene.remove(p.mesh);
        }
      }
      fusesHeld = Math.max(fusesHeld, Number(msg.fuses) || 0);
      net.room.fuses = fusesHeld;
      updateCarry();
    } else if (kind === "power") {
      net.room.powered = true;
      net.room.fuses = 0;
      fusesHeld = 0;
      doorUnlocked = true;
      updateCarry();
      setAct("act3");
      say("Somewhere above, the front door clicks open.", 4200);
    } else if (kind === "grab") {
      if (state === "playing") caught();
    } else if (kind === "stun") {
      pearl?.stun(4.2);
    } else if (kind === "noise") {
      pearl?.hear({ x: Number(msg.x), z: Number(msg.z), radius: Number(msg.radius), weight: 1 });
    }
  },
  pearl(x, z, s) {
    if (!pearl || net.isHost) return;
    pearl.netTargetX = x;
    pearl.netTargetZ = z;
    pearl.netHasTarget = true;
    pearl.state = s as PearlState;
  },
  closed() {
    if (state !== "playing") return;
    remotes.clear();
    updateRoster();
    say("The room dropped. Whatever is in here with you now is not a friend.", 4600);
  },
};

// ── buttons ────────────────────────────────────────────────────
$("playBtn").addEventListener("click", () => void startGame());
$("joinForm").addEventListener("submit", (e) => {
  e.preventDefault();
  const code = $<HTMLInputElement>("roomCode").value.trim().toUpperCase().slice(0, 4);
  const name = $<HTMLInputElement>("playerName").value.trim().slice(0, 12) || "guest";
  try {
    localStorage.setItem("tp:name", name);
  } catch {
    /* private mode */
  }
  const line = $("roomLine");
  line.classList.remove("is-error");
  line.textContent = code ? `Knocking on room ${code}...` : "Finding you a room...";
  void startGame({ code, name }).then(() => {
    if (!net.connected) return;
    const inside = net.players.length - 1;
    line.textContent = `Room ${net.code} — share that code. ${inside > 0 ? `${inside} already in.` : "You are first in."}`;
  });
});
try {
  const saved = localStorage.getItem("tp:name");
  if (saved) $<HTMLInputElement>("playerName").value = saved.slice(0, 12);
} catch {
  /* private mode */
}

$("retryBtn").addEventListener("click", () => void startGame());
$("againBtn").addEventListener("click", () => void startGame());
$("resumeBtn").addEventListener("click", resumeGame);
$("quitBtn").addEventListener("click", toTitle);
$("caughtTitleBtn").addEventListener("click", toTitle);
$("endTitleBtn").addEventListener("click", toTitle);

  // touch-only pause control: bottom centre, clear of the sticks
// and of the touch buttons column on the right
if (isTouch) {
  const pauseBtn = document.createElement("button");
  pauseBtn.type = "button";
  pauseBtn.textContent = "ii";
  pauseBtn.setAttribute("aria-label", "Pause");
  pauseBtn.style.cssText =
    "position:absolute;left:50%;transform:translateX(-50%);bottom:calc(20px + env(safe-area-inset-bottom));width:44px;height:44px;border-radius:50%;background:rgba(21,10,31,.7);border:1px solid rgba(199,125,255,.3);color:#efe6d2;font-family:var(--mono);font-size:12px;pointer-events:auto;z-index:4";
  pauseBtn.addEventListener("click", pauseGame);
  $("hud").appendChild(pauseBtn);
}

// ── loop ───────────────────────────────────────────────────────
const clock = new THREE.Clock();
let engineSeconds = 0;
let hudAccum = 0;
let netAccum = 0;
let hudHidden = "";

function frame() {
  const dt = Math.min(clock.getDelta(), 0.05);
  engineSeconds += dt;

  const padFrame = pad.read(dt);
  if (padFrame.connected !== lastPadConnected || pad.name !== lastPadName) {
    const justConnected = padFrame.connected && !lastPadConnected;
    lastPadConnected = padFrame.connected;
    lastPadName = pad.name;
    syncPromptKey(padFrame.connected);
    const status = document.getElementById("padStatus");
    if (status) {
      status.hidden = !padFrame.connected;
      status.innerHTML = padFrame.connected ? `<kbd>${pad.label}</kbd> ${pad.name} ready` : "";
    }
    if (justConnected && state === "playing") say(`${pad.name} connected.`, 2200);
  }

  // Pad menu controls. Cross in game is handled by the interaction prompt below.
  if (padFrame.pause) {
    if (chat.isOpen) closeChat();
    else if (state === "playing") pauseGame();
    else if (state === "paused") resumeGame();
  }
  if (padFrame.chat && state === "playing") {
    if (chat.isOpen) closeChat();
    else openChat();
  }
  if (padFrame.use && !chat.isOpen) {
    if (state === "title" || state === "caught" || state === "escaped") void startGame();
    else if (state === "paused") resumeGame();
  }

  if (state === "playing" && !chat.isOpen) {
    if (padFrame.lookX !== 0 || padFrame.lookY !== 0) player.look(padFrame.lookX, padFrame.lookY);
  }

  if (state === "title") {
    titleCamera(dt);
    if (pearl) pearl.object3d.visible = true;
  }

  if (state === "playing") {
    runSeconds += dt;

    const padForward = chat.isOpen ? 0 : padFrame.forward;
    const padRight = chat.isOpen ? 0 : padFrame.right;
    const padSprint = !chat.isOpen && padFrame.sprint;
    const padCrouch = !chat.isOpen && padFrame.crouch;

    const forward = THREE.MathUtils.clamp(
      (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) -
        (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0) -
        touchMove.y +
        padForward,
      -1,
      1
    );
    const right = THREE.MathUtils.clamp(
      (keys.has("KeyD") || keys.has("ArrowRight") ? 1 : 0) -
        (keys.has("KeyA") || keys.has("ArrowLeft") ? 1 : 0) +
        touchMove.x +
        padRight,
      -1,
      1
    );
    const sprint = keys.has("ShiftLeft") || keys.has("ShiftRight") || touchSprint || padSprint;
    const crouch = keys.has("KeyC") || keys.has("ControlLeft") || touchCrouch || padCrouch;

    player.update(dt, { forward, right, sprint, crouch, lookX: 0, lookY: 0 }, mansion);

    if (player.consumeStep()) {
      audio.footstep(player.sprinting, 0);
      if (player.sprinting) noise(player.pos.x, player.pos.z, 13);
      else if (!player.crouching) noise(player.pos.x, player.pos.z, 4.5);
    }

    if (pearl) {
      if (net.connected && !net.isHost) {
        // guests only follow the host's Pearl
        pearl.syncRemote(dt);
      } else {
        pearl.distanceToCam = pearl.distanceTo(player.pos);
        const sensed: SensedPlayer[] = [
          { id: net.id ?? "you", pos: player.pos, hiddenIn: player.hiddenIn, downed: player.downed },
        ];
        for (const p of net.players) {
          if (p.id === net.id) continue;
          sensed.push({
            id: p.id,
            pos: new THREE.Vector3(p.x, 0, p.z),
            hiddenIn: p.hidden ? mansion.hideSpots.find((s) => s.id === p.hidden) ?? null : null,
            downed: false,
          });
        }
        pearl.update(dt, sensed, hooks, seenHides);
      }

      const dist = pearl.distanceTo(player.pos);
      const intensity = THREE.MathUtils.clamp(1 - dist / 17, 0, 1);
      audio.heartbeat(intensity * (player.hiddenIn ? 1.15 : 1));
      audio.setMutter(dist, panTo(pearl.pos.x, pearl.pos.z));
      if (dist < 9 && pearl.state !== "hunt" && !player.hiddenIn) {
        $("vignette").classList.add("is-hunting");
      } else if (dist > 13 && pearl.state !== "hunt") {
        $("vignette").classList.remove("is-hunting");
      }
      if (pearl.state === "hunt") $("vignette").classList.add("is-hunting");
    }

    // tell the room where you are, and where Pearl is if you host her
    if (net.connected) {
      remotes.sync(net.players, net.id, dt);
      netAccum += dt;
      if (netAccum > 0.08) {
        netAccum = 0;
        net.sendState(
          player.pos.x,
          player.pos.z,
          player.yaw,
          player.hiddenIn?.id ?? null,
          player.crouching,
          player.sprinting
        );
        if (net.isHost && pearl) net.sendPearl(pearl.pos.x, pearl.pos.z, pearl.state);
      }
    }

    // one proximity search per frame: reuse its label for the prompt, and only
    // search again after using something because that changes the world
    let action = nearestAction();
    if (usePressed || (!chat.isOpen && padFrame.use)) {
      usePressed = false;
      action?.run();
      action = nearestAction();
    }
    setPrompt(action ? action.label : null);

    hudAccum += dt;
    if (hudAccum > 0.12) {
      hudAccum = 0;
      updateStamina();
      setRoomLabel();
      updateRoster();
      minimap.draw(
        player.pos.x,
        player.pos.z,
        player.yaw,
        net.players
          .filter((p) => p.id !== net.id)
          .map((p) => ({ x: p.x, z: p.z, hidden: Boolean(p.hidden) })),
        { x: mansion.fuseBoxPos.x, z: mansion.fuseBoxPos.y },
        { x: mansion.exitPos.x, z: mansion.exitPos.y }
      );
    }

    // door slabs swing back open after a slam
    for (const door of mansion.doors) {
      const targetRot = door.open ? -Math.PI / 2.1 : 0;
      door.hinged.rotation.y += (targetRot - door.hinged.rotation.y) * Math.min(1, dt * 9);
      if (!door.open) {
        door.timer -= dt;
        if (door.timer <= 0) door.open = true;
      }
    }

    // pickups hover so they read in the fog
    for (const p of pickups) {
      if (p.taken) continue;
      p.mesh.position.y = Math.sin(engineSeconds * 2.1 + p.pos.x) * 0.04;
      p.mesh.rotation.y += dt * 0.6;
    }

    remotes.group.visible = remotes.count > 0;

    const hidden = player.hiddenIn ? "yes" : "no";
    if (hudHidden !== hidden) {
      hudHidden = hidden;
      $("hud").dataset.hidden = hidden;
    }
  }

  if (state === "title") renderer.render(lobby.scene, lobby.camera);
  else renderer.render(scene, camera);
  requestAnimationFrame(frame);
}

// ── resize / boot ──────────────────────────────────────────────
window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  lobby.resize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(baseRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ── debug hook (used by the automated playtest) ────────────────
Object.defineProperty(window, "__tp", {
  value: {
    get state() {
      return state;
    },
    get act() {
      return act;
    },
    get fuses() {
      return fusesHeld;
    },
    get unlocked() {
      return doorUnlocked;
    },
    get tapes() {
      return tapesFound;
    },
    get player() {
      return {
        x: player.pos.x,
        z: player.pos.z,
        yaw: player.yaw,
        hidden: player.hiddenIn?.id ?? null,
        stamina: player.stamina,
        crouching: player.crouching,
        sprinting: player.sprinting,
      };
    },
    get pearl() {
      return pearl ? { x: pearl.pos.x, z: pearl.pos.z, state: pearl.state } : null;
    },
    get room() {
      return mansion.spaceLabelAt(player.pos.x, player.pos.z);
    },
    get pickups() {
      return pickups.map((p) => ({ kind: p.kind, x: p.pos.x, z: p.pos.y, taken: p.taken }));
    },
    get hiddenSpots() {
      return mansion.hideSpots.map((h) => ({ id: h.id, x: h.x, z: h.z }));
    },
    get fuseBox() {
      return { x: mansion.fuseBoxPos.x, z: mansion.fuseBoxPos.y };
    },
    get exit() {
      return { x: mansion.exitPos.x, z: mansion.exitPos.y };
    },
    get objective() {
      return $("objective").textContent;
    },
    get prompt() {
      return $("prompt").classList.contains("hidden") ? null : $("promptText").textContent;
    },
    get carrying() {
      return { fuses: fusesHeld, plunger: plungerUses };
    },
    get remotes() {
      return { figures: remotes.count, visible: remotes.group.visible, players: remotes.info };
    },
    torch(n?: number) {
      if (n !== undefined) player.flashlight.intensity = n;
      return player.flashlight.intensity;
    },
    exposure(n?: number) {
      if (n !== undefined) renderer.toneMappingExposure = n;
      return renderer.toneMappingExposure;
    },
    get perf() {
      return {
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        geometries: renderer.info.memory.geometries,
        textures: renderer.info.memory.textures,
        programs: renderer.info.programs?.length ?? 0,
      };
    },
    get chat() {
      return {
        open: chat.isOpen,
        lines: [...document.querySelectorAll("#chatLog li")].map((li) => li.textContent ?? ""),
      };
    },
    get map() {
      const el = $<HTMLCanvasElement>("minimap");
      return {
        width: el.width,
        height: el.height,
        visible: !el.closest(".hud")?.classList.contains("hidden"),
        info: { ...minimap.info },
      };
    },
    get coop() {
      return {
        connected: net.connected,
        id: net.id,
        code: net.code,
        host: net.isHost,
        players: net.players.map((p) => ({ ...p })),
        room: { ...net.room },
      };
    },
    join(code: string, name: string) {
      return startGame({ code, name }).then(() => net.code);
    },
    lobby() {
      return lobby.probe();
    },
    teleport(x: number, z: number) {
      player.pos.set(x, 0, z);
      mansion.resolve(player.pos, 0.36);
    },
    face(yaw: number) {
      player.yaw = yaw;
    },
    giveFuses(n: number) {
      fusesHeld = n;
      updateCarry();
    },
    pearlTo(x: number, z: number) {
      pearl?.pos.set(x, 0, z);
    },
    /** put Pearl back on patrol at her spawn; keeps the playtest repeatable */
    calmPearl() {
      if (!pearl) return;
      pearl.pos.set(mansion.pearlSpawn.x, 0, mansion.pearlSpawn.y);
      pearl.state = "patrol";
      pearl.stunTimer = 0;
    },
    takeAll() {
      pickups.forEach((p) => {
        if (!p.taken && p.kind === "fuse") takePickup(p);
      });
    },
    get rendererInfo() {
      return {
        calls: renderer.info.render.calls,
        triangles: renderer.info.render.triangles,
        lights: scene.children.filter((c) => c instanceof THREE.Light).length,
      };
    },
  },
  configurable: true,
});

async function boot() {
  $("bootFill").style.width = "35%";
  buildPickups();
  await pearlReady;
  $("bootFill").style.width = "100%";
  $("boot").classList.add("is-done");
  setupTouch();
  if (!isTouch) $("touch").classList.add("hidden");
  toTitle();
  requestAnimationFrame(frame);

  // timecode on the title card
  const start = Date.now();
  window.setInterval(() => {
    const s = Math.floor((Date.now() - start) / 1000);
    const hh = String(Math.floor(s / 3600)).padStart(2, "0");
    const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
    const ss = String(s % 60).padStart(2, "0");
    $("titleTime").textContent = `${hh}:${mm}:${ss}`;
  }, 1000);
}

void boot();
