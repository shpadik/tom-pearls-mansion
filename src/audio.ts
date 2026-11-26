/**
 * Audio engine: every Tom Pearl clip goes through a very long convolution
 * reverb and a feedback echo, then a limiter so "very loud" stays painful
 * to the nerves and not to the ears.
 *
 * Custom audio: drop a file at public/audio/custom/<id>.mp3 and it replaces
 * that line's built-in clip automatically.
 */

export type ClipId =
  | "hi"
  | "name"
  | "holy"
  | "aura"
  | "chocolate"
  | "playing"
  | "aidengurr";

const CLIP_FILES: Record<ClipId, string> = {
  hi: "audio/hi-my-name-is-tom-pearl.mp3",
  name: "audio/tom-pearl.mp3",
  holy: "audio/holy-tom-pearl.mp3",
  aura: "audio/aura-of-letter-t.mp3",
  chocolate: "audio/tom-pearl-eating-chocolate.mp3",
  playing: "audio/tom-pearl-playing.mp3",
  aidengurr: "audio/aidengurr.mp3",
};

export interface PlayOptions {
  gain?: number;
  rate?: number;
  pan?: number;
  reverb?: number;
  echo?: number;
  loop?: boolean;
  lowpass?: number;
}

export class AudioEngine {
  ctx: AudioContext | null = null;
  private master!: GainNode;
  private limiter!: DynamicsCompressorNode;
  private convolver!: ConvolverNode;
  private wet!: GainNode;
  private delay!: DelayNode;
  private feedback!: GainNode;
  private echoWet!: GainNode;
  private buffers = new Map<string, AudioBuffer>();
  private customChecked = new Set<string>();
  private mutter: { src: AudioBufferSourceNode; filter: BiquadFilterNode; gain: GainNode; pan: StereoPannerNode } | null = null;
  /** last values pushed at the mutter nodes, so the loop only writes changes */
  private mutterAt = { gain: -1, freq: -1, pan: -2 };
  private lastHeart = 0;
  muted = false;

  async init() {
    if (this.ctx) {
      if (this.ctx.state === "suspended") await this.ctx.resume();
      return;
    }
    const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctor();
    this.ctx = ctx;

    this.master = ctx.createGain();
    this.master.gain.value = 0.85;

    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -12;
    this.limiter.knee.value = 6;
    this.limiter.ratio.value = 14;
    this.limiter.attack.value = 0.002;
    this.limiter.release.value = 0.22;

    this.master.connect(this.limiter);
    this.limiter.connect(ctx.destination);

    // an absurdly long hall tail
    this.convolver = ctx.createConvolver();
    this.convolver.buffer = this.makeImpulse(9.5, 2.6);
    this.wet = ctx.createGain();
    this.wet.gain.value = 0.62;
    this.convolver.connect(this.wet);
    this.wet.connect(this.master);

    // slap-back echo that keeps coming back
    this.delay = ctx.createDelay(2);
    this.delay.delayTime.value = 0.43;
    this.feedback = ctx.createGain();
    this.feedback.gain.value = 0.44;
    const echoFilter = ctx.createBiquadFilter();
    echoFilter.type = "lowpass";
    echoFilter.frequency.value = 2400;
    this.echoWet = ctx.createGain();
    this.echoWet.gain.value = 0.34;
    this.delay.connect(this.feedback);
    this.feedback.connect(echoFilter);
    echoFilter.connect(this.delay);
    this.delay.connect(this.echoWet);
    this.echoWet.connect(this.master);

    await Promise.all(
      (Object.keys(CLIP_FILES) as ClipId[]).map(async (id) => {
        try {
          const res = await fetch(CLIP_FILES[id]);
          const data = await res.arrayBuffer();
          this.buffers.set(id, await ctx.decodeAudioData(data));
        } catch {
          /* a missing clip should never break the game */
        }
      })
    );
    await this.loadCustom();
  }

  /** Generate a decaying-noise impulse with a very slow tail. */
  private makeImpulse(seconds: number, decay: number) {
    const ctx = this.ctx!;
    const rate = ctx.sampleRate;
    const len = Math.floor(rate * seconds);
    const buf = ctx.createBuffer(2, len, rate);
    for (let ch = 0; ch < 2; ch++) {
      const d = buf.getChannelData(ch);
      for (let i = 0; i < len; i++) {
        const t = i / len;
        // sparse early reflections, then a long diffuse wash
        const early = i < rate * 0.09 ? 0 : 1;
        const shimmer = 0.65 + 0.35 * Math.sin(t * 37 + ch * 1.7);
        d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, decay) * shimmer * early * 0.9;
      }
      // a couple of loud slaps so the tail has shape
      for (const at of [0.11, 0.19, 0.31]) {
        const i = Math.floor(rate * at);
        if (i < len) d[i] += (ch === 0 ? 0.5 : 0.42) * (1 - at);
      }
    }
    return buf;
  }

  private async loadCustom() {
    for (const id of Object.keys(CLIP_FILES) as ClipId[]) {
      await this.tryCustom(id);
    }
  }

  private async tryCustom(id: string) {
    if (!this.ctx || this.customChecked.has(id)) return;
    this.customChecked.add(id);
    try {
      const res = await fetch(`audio/custom/${id}.mp3`);
      if (!res.ok) return;
      const buf = await this.ctx.decodeAudioData(await res.arrayBuffer());
      this.buffers.set(id, buf);
    } catch {
      /* no override for this line */
    }
  }

  private out(pan: number) {
    const ctx = this.ctx!;
    const p = ctx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, pan));
    p.connect(this.master);
    return p;
  }

  playClip(id: ClipId, opts: PlayOptions = {}) {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const buf = this.buffers.get(id);
    if (!buf) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = opts.loop ?? false;
    src.playbackRate.value = opts.rate ?? 1;

    const gain = ctx.createGain();
    gain.gain.value = opts.gain ?? 0.9;

    let node: AudioNode = src;
    if (opts.lowpass) {
      const f = ctx.createBiquadFilter();
      f.type = "lowpass";
      f.frequency.value = opts.lowpass;
      node.connect(f);
      node = f;
    }
    node.connect(gain);

    const dry = this.out(opts.pan ?? 0);
    gain.connect(dry);

    const rev = ctx.createGain();
    rev.gain.value = opts.reverb ?? 0.7;
    gain.connect(rev);
    rev.connect(this.convolver);

    const ech = ctx.createGain();
    ech.gain.value = opts.echo ?? 0.3;
    gain.connect(ech);
    ech.connect(this.delay);

    src.start();
  }

  /** Filtered noise burst, used for footsteps, slams and the flush. */
  noise(opts: {
    duration: number;
    gain: number;
    pan?: number;
    reverb?: number;
    echo?: number;
    type?: BiquadFilterType;
    freq?: number;
    q?: number;
    sweepTo?: number;
  }) {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const len = Math.floor(ctx.sampleRate * opts.duration);
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource();
    src.buffer = buf;

    const filter = ctx.createBiquadFilter();
    filter.type = opts.type ?? "bandpass";
    filter.frequency.value = opts.freq ?? 400;
    filter.Q.value = opts.q ?? 0.9;
    if (opts.sweepTo) filter.frequency.exponentialRampToValueAtTime(opts.sweepTo, ctx.currentTime + opts.duration);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(opts.gain, ctx.currentTime + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + opts.duration);

    src.connect(filter);
    filter.connect(gain);
    const dry = this.out(opts.pan ?? 0);
    gain.connect(dry);

    const rev = ctx.createGain();
    rev.gain.value = opts.reverb ?? 0.6;
    gain.connect(rev);
    rev.connect(this.convolver);

    const ech = ctx.createGain();
    ech.gain.value = opts.echo ?? 0.2;
    gain.connect(ech);
    ech.connect(this.delay);

    src.start();
    src.stop(ctx.currentTime + opts.duration + 0.05);
  }

  footstep(sprinting: boolean, pan: number) {
    this.noise({
      duration: sprinting ? 0.1 : 0.07,
      gain: sprinting ? 0.16 : 0.07,
      freq: sprinting ? 260 : 190,
      q: 1.3,
      pan,
      reverb: 0.25,
      echo: 0.05,
    });
  }

  heartbeat(intensity: number) {
    const ctx = this.ctx;
    if (!ctx || this.muted || intensity < 0.06) return;
    const now = ctx.currentTime;
    if (now - this.lastHeart < 0.62 - intensity * 0.34) return;
    this.lastHeart = now;
    for (const [i, at] of [0, 0.17].entries()) {
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(58 - i * 6, now + at);
      osc.frequency.exponentialRampToValueAtTime(34, now + at + 0.18);
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now + at);
      g.gain.exponentialRampToValueAtTime(0.5 * intensity + 0.02, now + at + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, now + at + 0.24);
      osc.connect(g);
      g.connect(this.master);
      osc.start(now + at);
      osc.stop(now + at + 0.3);
    }
  }

  doorSlam(pan: number) {
    this.noise({ duration: 0.42, gain: 1.15, freq: 220, q: 0.5, sweepTo: 90, pan, reverb: 1.1, echo: 0.5 });
    this.noise({ duration: 0.12, gain: 0.9, freq: 1400, q: 0.7, pan, reverb: 0.8, echo: 0.35 });
  }

  flush(pan: number) {
    this.noise({ duration: 3.4, gain: 0.95, freq: 700, q: 0.6, sweepTo: 240, pan, reverb: 1.25, echo: 0.55, type: "lowpass" });
    this.noise({ duration: 2.2, gain: 0.4, freq: 180, q: 1, pan, reverb: 1.1, echo: 0.4, type: "bandpass" });
  }

  pickup() {
    const ctx = this.ctx;
    if (!ctx || this.muted) return;
    const now = ctx.currentTime;
    [880, 1320].forEach((f, i) => {
      const osc = ctx.createOscillator();
      osc.type = "triangle";
      osc.frequency.value = f;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, now + i * 0.06);
      g.gain.exponentialRampToValueAtTime(0.2, now + i * 0.06 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.06 + 0.9);
      osc.connect(g);
      g.connect(this.convolver);
      g.connect(this.master);
      osc.start(now + i * 0.06);
      osc.stop(now + i * 0.06 + 1);
    });
  }

  /** Distant Pearl mutter, filtered by distance. */
  startMutter() {
    const ctx = this.ctx;
    if (!ctx || this.mutter) return;
    const buf = this.buffers.get("playing");
    if (!buf) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = "lowpass";
    filter.frequency.value = 520;
    const gain = ctx.createGain();
    gain.gain.value = 0;
    const pan = ctx.createStereoPanner();
    src.connect(filter);
    filter.connect(gain);
    gain.connect(pan);
    pan.connect(this.master);
    const rev = ctx.createGain();
    rev.gain.value = 0.5;
    gain.connect(rev);
    rev.connect(this.convolver);
    src.start();
    this.mutter = { src, filter, gain, pan };
  }

  setMutter(distance: number, pan: number) {
    if (!this.mutter) return;
    const near = Math.max(0, 1 - distance / 34);
    const g = this.muted ? 0 : near * near * 0.5;
    const freq = 300 + near * 2600;
    const p = Math.max(-1, Math.min(1, pan));
    const last = this.mutterAt;
    if (Math.abs(g - last.gain) > 0.004) {
      last.gain = g;
      this.mutter.gain.gain.value = g;
    }
    if (Math.abs(freq - last.freq) > 12) {
      last.freq = freq;
      this.mutter.filter.frequency.value = freq;
    }
    if (Math.abs(p - last.pan) > 0.01) {
      last.pan = p;
      this.mutter.pan.pan.value = p;
    }
  }

  /** Spoken fallback for lines that have no audio file. */
  speak(text: string) {
    if (this.muted || !("speechSynthesis" in window)) return;
    try {
      speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 0.92;
      u.pitch = 0.72;
      u.volume = 1;
      const voices = speechSynthesis.getVoices();
      const au = voices.find((v) => /en[-_]AU/i.test(v.lang)) ?? voices.find((v) => /en[-_]GB/i.test(v.lang));
      if (au) u.voice = au;
      speechSynthesis.speak(u);
    } catch {
      /* speech is a bonus, never a requirement */
    }
  }

  setMuted(muted: boolean) {
    this.muted = muted;
    if (this.ctx) this.master.gain.value = muted ? 0 : 0.85;
  }
}

export const audio = new AudioEngine();
