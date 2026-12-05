/**
 * Controller support for the mansion.
 *
 * Browsers expose a DualSense (and every other modern pad) through the
 * Gamepad API's "standard" mapping, so the PS5 layout is:
 *
 *   left stick   walk          right stick  look
 *   R2 / R1      run           L1           crouch (hold)
 *   Circle       crouch toggle Cross        use / confirm
 *   Options      pause         touchpad     chat
 *
 * Pads only show up after a button press in most browsers; gamepadconnected
 * takes care of that, and polling keeps working when no event ever fires.
 */

const DEADZONE = 0.18;
/** radians per second at full stick deflection */
const LOOK_SPEED = 3.1;
/** >1 gives finer control near the centre of the stick */
const LOOK_CURVE = 1.4;

function deadzone(value: number) {
  const abs = Math.abs(value);
  if (abs <= DEADZONE) return 0;
  return Math.sign(value) * Math.min(1, (abs - DEADZONE) / (1 - DEADZONE));
}

function curve(value: number) {
  return Math.sign(value) * Math.pow(Math.abs(value), LOOK_CURVE);
}

function friendlyName(id: string) {
  const short = id.split("(")[0].trim();
  return short || "Controller";
}

function padLabel(id: string) {
  const lower = id.toLowerCase();
  if (lower.includes("dualsense") || lower.includes("0ce6") || lower.includes("ps5")) return "PS5";
  if (lower.includes("dualshock") || lower.includes("054c") || lower.includes("playstation")) return "PS";
  if (lower.includes("xbox") || lower.includes("045e")) return "Xbox";
  return "pad";
}

export interface PadFrame {
  connected: boolean;
  /** the player touched any stick or button this frame */
  active: boolean;
  /** -1..1, positive is forward */
  forward: number;
  /** -1..1, positive is right */
  right: number;
  /** radians to turn this frame */
  lookX: number;
  lookY: number;
  sprint: boolean;
  crouch: boolean;
  /** edge-triggered: true on the frame Cross is pressed */
  use: boolean;
  /** edge-triggered: true on the frame Options is pressed */
  pause: boolean;
  /** edge-triggered: true on the frame touchpad / share is pressed */
  chat: boolean;
}

interface RumbleActuator {
  playEffect(type: string, params: Record<string, number>): unknown;
}

const NEUTRAL: PadFrame = {
  connected: false,
  active: false,
  forward: 0,
  right: 0,
  lookX: 0,
  lookY: 0,
  sprint: false,
  crouch: false,
  use: false,
  pause: false,
  chat: false,
};

export class PadInput {
  connected = false;
  label = "pad";
  name = "";
  /** true while the pad was used in the last second, for prompt hints */
  recentlyUsed = false;
  private index: number | null = null;
  private pad: Gamepad | null = null;
  private down = new Set<number>();
  private crouchToggled = false;
  private usedAt = -Infinity;

  constructor() {
    window.addEventListener("gamepadconnected", (event) => {
      const pad = (event as GamepadEvent).gamepad;
      if (!pad) return;
      this.pad = pad;
      this.index = pad.index;
      this.connected = true;
      this.name = friendlyName(pad.id);
      this.label = padLabel(pad.id);
    });
    window.addEventListener("gamepaddisconnected", (event) => {
      if (this.index !== null && (event as GamepadEvent).gamepad?.index !== this.index) return;
      this.reset();
    });
  }

  /** Called once per frame. dt is the frame time in seconds. */
  read(dt: number): PadFrame {
    const pad = this.findPad();
    if (!pad) {
      this.reset();
      return { ...NEUTRAL };
    }

    this.pad = pad;
    this.index = pad.index;
    this.connected = true;
    const name = friendlyName(pad.id);
    if (name !== this.name) {
      this.name = name;
      this.label = padLabel(pad.id);
    }

    const nowDown = new Set<number>();
    pad.buttons.forEach((button, i) => {
      if (button?.pressed || (button?.value ?? 0) > 0.5) nowDown.add(i);
    });
    const edge = (i: number) => nowDown.has(i) && !this.down.has(i);
    this.down = nowDown;

    // PS5: axes 0/1 = left stick, 2/3 = right stick (up is negative)
    const lx = deadzone(pad.axes[0] ?? 0);
    const ly = deadzone(pad.axes[1] ?? 0);
    const rx = deadzone(pad.axes[2] ?? 0);
    const ry = deadzone(pad.axes[3] ?? 0);

    const dpadX = (nowDown.has(15) ? 1 : 0) - (nowDown.has(14) ? 1 : 0);
    const dpadY = (nowDown.has(13) ? 1 : 0) - (nowDown.has(12) ? 1 : 0);

    const forward = Math.max(-1, Math.min(1, -ly - dpadY));
    const right = Math.max(-1, Math.min(1, lx + dpadX));

    if (edge(1)) this.crouchToggled = !this.crouchToggled;

    const use = edge(0);
    const pause = edge(9);
    const chat = edge(17) || edge(8);
    const active = use || pause || chat || forward !== 0 || right !== 0 || rx !== 0 || ry !== 0;
    if (active) this.usedAt = performance.now();
    this.recentlyUsed = performance.now() - this.usedAt < 1000;

    return {
      connected: true,
      active,
      forward,
      right,
      lookX: curve(rx) * LOOK_SPEED * dt,
      lookY: curve(ry) * LOOK_SPEED * dt,
      sprint: nowDown.has(7) || nowDown.has(5),
      crouch: nowDown.has(4) || this.crouchToggled,
      use,
      pause,
      chat,
    };
  }

  /** Rumble the pad, if the browser and controller support it. */
  rumble(strong = 0.6, weak = 0.4, ms = 200) {
    const actuator = (this.pad as unknown as { vibrationActuator?: RumbleActuator } | null)
      ?.vibrationActuator;
    if (!actuator?.playEffect) return;
    try {
      const result = actuator.playEffect("dual-rumble", {
        startDelay: 0,
        duration: ms,
        strongMagnitude: Math.max(0, Math.min(1, strong)),
        weakMagnitude: Math.max(0, Math.min(1, weak)),
      });
      if (result && typeof (result as Promise<unknown>).catch === "function") {
        void (result as Promise<unknown>).catch(() => undefined);
      }
    } catch {
      /* rumble is a bonus, never a requirement */
    }
  }

  private findPad(): Gamepad | null {
    const pads = navigator.getGamepads?.() ?? [];
    if (this.index !== null) {
      const cached = pads[this.index];
      if (cached && cached.connected) return cached;
    }
    for (const pad of pads) {
      if (pad && pad.connected) return pad;
    }
    return null;
  }

  private reset() {
    this.connected = false;
    this.name = "";
    this.label = "pad";
    this.index = null;
    this.pad = null;
    this.down.clear();
    this.crouchToggled = false;
    this.recentlyUsed = false;
  }
}
