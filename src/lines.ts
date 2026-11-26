/**
 * ── YOUR LINES ─────────────────────────────────────────────────────────
 *
 * Every line Tom says lives here. Edit the strings, save, and the game uses
 * them — no rebuild needed while `npm run dev` is running.
 *
 * To use your own audio for a bark, drop a file at:
 *
 *     public/audio/custom/<id>.mp3
 *
 * where <id> is the key below (spotted, lost, grab, toilet, door, fuse,
 * plunger, locked, downed). It replaces the browser voice automatically.
 * The baked-in Myinstants clips live in public/audio/.
 *
 * `spoken: true` means the line is also read out in Tom's voice.
 * Keep those rare — silence is the scare.
 */

export interface Bark {
  text: string;
  spoken?: boolean;
  clip?: "hi" | "name" | "holy" | "aura" | "chocolate" | "playing" | "aidengurr";
  clipGain?: number;
}

export const LINES: Record<string, Bark[]> = {
  intro: [
    { text: "“Hi. My name is Tom Pearl.”", spoken: false, clip: "hi", clipGain: 0.85 },
  ],
  spotted: [
    { text: "“There he is.”", spoken: true, clip: "name", clipGain: 1 },
    { text: "“Chat — chat, look.”", spoken: false, clip: "name", clipGain: 1 },
  ],
  lost: [
    { text: "“...where'd you go, mate?”", spoken: true, clip: "playing", clipGain: 0.6 },
  ],
  grab: [
    { text: "“Gotcha.”", spoken: true, clip: "holy", clipGain: 1.35 },
  ],
  toilet: [
    { text: "“Who flushed the toilet?”", spoken: true, clip: "chocolate", clipGain: 1.1 },
    { text: "“I can smell that from here.”", spoken: true, clip: "aidengurr", clipGain: 0.9 },
  ],
  door: [
    { text: "“Shut the door. It's cold.”", spoken: false, clip: "name", clipGain: 0.7 },
  ],
  fuse: [
    { text: "“Leave the fuse box alone.”", spoken: true, clip: "holy", clipGain: 0.8 },
  ],
  plunger: [
    { text: "“What are you doing with that plunger?”", spoken: true, clip: "aidengurr", clipGain: 0.8 },
  ],
  locked: [
    { text: "The front door is locked. It rattles, and the whole house hears it." },
  ],
  downed: [{ text: "“Stay with me, chat.”", spoken: true }],
  fuseTaken: [{ text: "A fuse. It's warm." }],
  fuseIn: [{ text: "One down. The lights dip." }],
  powered: [{ text: "The front door unlocks. Something in the cellar starts breathing." }],
  stun: [{ text: "“OW. Chat, he's got a plunger.”", spoken: true, clip: "holy", clipGain: 1.1 }],
  closedRoom: [{ text: "The door swings shut behind you." }],
};

export function pickLine(key: string): Bark | null {
  const pool = LINES[key];
  if (!pool || !pool.length) return null;
  return pool[Math.floor(Math.random() * pool.length)];
}
