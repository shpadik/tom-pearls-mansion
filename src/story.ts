/**
 * ══════════════════════════════════════════════════════════════════════
 *  STORY — SPOILERS BELOW. THE OWNER ASKED NOT TO SEE THESE.
 *  If you're the player: close this file. Go in cold.
 * ══════════════════════════════════════════════════════════════════════
 *
 * Premise: Tom Pearl invited everyone over to "the house" for a stream.
 * The tapes are his own voice notes: the mansion is a set, the guests are
 * episodes, and the channel has been empty for a very long time. He keeps
 * streaming anyway. The front door is the only exit, and it is wired to
 * the fuse box because the house loses power "when the show starts".
 *
 * Beats:
 *  - Act I  arrival, one fuse, the first tape teaches the rules.
 *  - Act II the house wakes, lights drop, he starts searching hiding spots,
 *           the toilet tape tells you the flush is a lure you can use.
 *  - Act III the door unlatches, he stops patrolling entirely.
 *  - Two endings: get out with something missing, or find every tape and
 *    learn the door opens onto the same hallway you started in.
 */

export interface Act {
  key: "act1" | "act2" | "act3";
  label: string;
  objective: string;
}

export const ACTS: Record<"act1" | "act2" | "act3", Act> = {
  act1: {
    key: "act1",
    label: "act i — arrival",
    objective: "Find three fuses. The front door is wired shut.",
  },
  act2: {
    key: "act2",
    label: "act ii — the house wakes",
    objective: "The lights are going. Get the fuses to the cellar.",
  },
  act3: {
    key: "act3",
    label: "act iii — the front door",
    objective: "The door is open. Get out. Don't look back.",
  },
};

export interface Tape {
  id: string;
  label: string;
  lines: string[];
}

export const TAPES: Tape[] = [
  {
    id: "tape-welcome",
    label: "a cassette in a drawer",
    lines: [
      "“Welcome to the house, lads. Chat, say hi.”",
      "“The rules are simple. The door's at the front. Don't touch the fuse box.”",
      "“And if you hear me coming — that's just content.”",
    ],
  },
  {
    id: "tape-plumbing",
    label: "a cassette in the bathroom",
    lines: [
      "“Little tip for the guests: the bathroom is the loudest room in the house.”",
      "“Flush it and I'll hear it from the cellar. Do with that what you like.”",
      "“...I wouldn't, though. It's not a nice noise.”",
    ],
  },
  {
    id: "tape-cohost",
    label: "a cassette in the study",
    lines: [
      "“Everyone asks the same thing. Tom, why the mansion?”",
      "“Because a house holds a voice better than a studio. Listen to this.”",
      "*a door closes somewhere behind the tape hiss*",
      "“See? Ten seconds of tail. It sounds like I'm everywhere.”",
    ],
  },
  {
    id: "tape-empty",
    label: "a cassette behind the desk",
    lines: [
      "“This is episode four hundred and eleven.”",
      "“Zero viewers again tonight. That's alright. The house is listening.”",
      "“And at the end, the door opens onto the same hallway. It always does.”",
    ],
  },
];

export const ENDINGS = {
  escape: {
    kicker: "you got out",
    title: "Dawn, and a gate that opened.",
    copy: "Cold air. Gravel. Someone's phone torch swinging across the hedge. Behind you the house is dark and completely silent — until the porch speaker clicks on and a voice, very close, says: “thanks for watching.”",
  },
  truth: {
    kicker: "you got out — did you?",
    title: "The same hallway.",
    copy: "The front door opens onto the same hallway you started in. Same carpet. Same fuse box. Same voice, cheerfully: “Welcome back to the stream.” The tapes were never evidence. They were the show.",
  },
} as const;

export const CAUGHT_COPY: Record<"act1" | "act2" | "act3", string[]> = {
  act1: [
    "His hand closes around your wrist. He isn't angry. He's pleased.",
    "Somewhere, a recording light stops blinking.",
  ],
  act2: [
    "The door you came through is shut. He was always going to check it.",
    "The mic is warm when he leans in.",
  ],
  act3: [
    "Right at the threshold. He lets you see the door, then closes it.",
    "“Nearly. Genuinely, nearly.”",
  ],
};
