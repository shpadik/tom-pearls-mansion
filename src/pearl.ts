import * as THREE from "three";
import type { HideSpot, Mansion } from "./world";

export type PearlState = "patrol" | "investigate" | "hunt" | "search" | "grab" | "stunned";

export interface NoiseEvent {
  x: number;
  z: number;
  radius: number;
  weight: number;
}

export interface SensedPlayer {
  id: string;
  pos: THREE.Vector3;
  hiddenIn: HideSpot | null;
  downed: boolean;
}

export interface PearlHooks {
  onSpotted: () => void;
  onLost: () => void;
  onGrab: (playerId: string) => void;
  onFootstep: (distance: number) => void;
  onHideFound: (spot: HideSpot) => void;
}

const SPEEDS: Record<PearlState, number> = {
  patrol: 1.85,
  investigate: 2.6,
  hunt: 3.55,
  search: 2.25,
  grab: 0,
  stunned: 0,
};

export class Pearl {
  readonly pos = new THREE.Vector3();
  readonly sprite: THREE.Sprite;
  readonly aura: THREE.Sprite;
  readonly light: THREE.PointLight;
  state: PearlState = "patrol";
  stunTimer = 0;
  private path: THREE.Vector2[] = [];
  private pathIndex = 0;
  private repathIn = 0;
  private target = new THREE.Vector2();
  private lastKnown = new THREE.Vector2();
  private huntTimer = 0;
  private searchTimer = 0;
  private stateTimer = 0;
  private seenLast = false;
  private bob = 0;
  private stepTimer = 0;
  private headedToHide: HideSpot | null = null;
  private hideSearchTimer = 0;
  /** who was hiding last frame, and how long they get to slip away unseen */
  private wasHidden = new Set<string>();
  private slippedOut = new Map<string, number>();
  /** whoever she is chasing right now, so update() need not scan twice */
  private chase: SensedPlayer | null = null;
  private hunting = false;
  private world: Mansion;
  private visual: THREE.Group;
  private cardW = 2.5;
  private cardH = 3.34;

  constructor(world: Mansion, spawn: THREE.Vector2, texture: THREE.Texture) {
    this.world = world;
    this.pos.set(spawn.x, 0, spawn.y);

    this.visual = new THREE.Group();
    this.visual.position.copy(this.pos);

    const mat = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthWrite: false,
      alphaTest: 0.06,
      color: 0xdcc8f4,
    });
    this.sprite = new THREE.Sprite(mat);
    const img = texture.image as { width?: number; height?: number } | undefined;
    const aspect = (img?.width ?? 3) / (img?.height ?? 4);
    this.cardH = 3.06;
    this.cardW = Math.min(3.3, this.cardH * aspect);
    this.sprite.scale.set(this.cardW, this.cardH, 1);
    this.sprite.position.y = this.cardH / 2;
    this.visual.add(this.sprite);

    const auraTex = makeAuraTexture();
    this.aura = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: auraTex,
        color: 0x8b2ce0,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0.5,
      })
    );
    this.aura.scale.set(this.cardW * 2.5, this.cardW * 2.5, 1);
    this.aura.position.y = this.cardH * 0.5;
    this.visual.add(this.aura);

    this.light = new THREE.PointLight(0x9a4ddb, 26, 13, 1.7);
    this.light.position.set(0, 1.9, 0);
    this.visual.add(this.light);

    this.target.set(spawn.x, spawn.y);
    this.lastKnown.copy(this.target);
  }

  get object3d() {
    return this.visual;
  }

  distanceTo(p: THREE.Vector3) {
    return Math.hypot(this.pos.x - p.x, this.pos.z - p.z);
  }

  /** Is this player currently visible to Pearl? */
  canSee(player: SensedPlayer) {
    if (player.hiddenIn || player.downed) return false;
    if ((this.slippedOut.get(player.id) ?? 0) > 0) return false;
    const dx = player.pos.x - this.pos.x;
    const dz = player.pos.z - this.pos.z;
    const dist = Math.hypot(dx, dz);
    if (dist > 24) return false;
    if (!this.world.lineOfSight(this.pos.x, this.pos.z, player.pos.x, player.pos.z)) return false;
    if (dist < 4.6) return true;
    const facingX = -Math.sin(this.yawFacing);
    const facingZ = -Math.cos(this.yawFacing);
    const dot = (dx / dist) * facingX + (dz / dist) * facingZ;
    return dot > 0.2;
  }

  yawFacing = 0;

  hear(noise: NoiseEvent) {
    if (this.state === "hunt" || this.state === "grab") return;
    const dist = Math.hypot(noise.x - this.pos.x, noise.z - this.pos.z);
    if (dist > noise.radius) return;
    const reach = noise.radius - dist;
    if (this.state === "investigate" && reach < 6) return;
    this.state = "investigate";
    this.target.set(noise.x, noise.z);
    this.repathIn = 0;
    this.stateTimer = 0;
  }

  stun(seconds: number) {
    this.state = "stunned";
    this.stunTimer = seconds;
    this.path = [];
  }

  update(
    dt: number,
    players: SensedPlayer[],
    hooks: PearlHooks,
    seenHides: Set<string>
  ) {
    this.stateTimer += dt;
    this.trackSlippingOut(dt, players);

    if (this.state === "stunned") {
      this.stunTimer -= dt;
      if (this.stunTimer <= 0) {
        this.state = "patrol";
        this.pickPatrolTarget();
      }
    } else if (this.state === "grab") {
      // held pose while the catch plays out; the game loop resets us
    } else {
      this.think(dt, players, hooks, seenHides);
    }

    if (this.state !== "grab" && this.state !== "stunned") this.moveAlongPath(dt);

    this.updateVisuals(dt);

    if (this.state === "hunt" && this.chase) {
      const p = this.chase.pos;
      this.yawFacing = Math.atan2(-(p.x - this.pos.x), -(p.z - this.pos.z));
    } else if (this.path.length > 1) {
      const next = this.path[Math.min(this.pathIndex, this.path.length - 1)];
      this.yawFacing = Math.atan2(-(next.x - this.pos.x), -(next.y - this.pos.z));
    }

    this.stepTimer += dt * (this.state === "hunt" ? 4.2 : 2.1);
    if (this.stepTimer > 1) {
      this.stepTimer = 0;
      hooks.onFootstep(this.distanceToCam);
    }
  }

  /** the main loop sets this each frame for audio falloff */
  distanceToCam = 0;

  /** Where the host says Pearl is, for guests that do not simulate her. */
  netTargetX = 0;
  netTargetZ = 0;
  netHasTarget = false;

  /** Guests follow the host's pose instead of thinking for themselves. */
  syncRemote(dt: number) {
    if (this.netHasTarget) {
      const k = Math.min(1, dt * 7);
      this.pos.x += (this.netTargetX - this.pos.x) * k;
      this.pos.z += (this.netTargetZ - this.pos.z) * k;
    }
    this.updateVisuals(dt);
  }

  private updateVisuals(dt: number) {
    // hover, bob, and pulse harder while hunting
    const hunting = this.state === "hunt";
    this.bob += dt * (hunting ? 9 : 3.6);
    this.sprite.position.y = this.cardH / 2 + Math.sin(this.bob) * (hunting ? 0.09 : 0.045);
    this.sprite.scale.set(this.cardW, this.cardH + Math.sin(this.bob * 1.7) * 0.04, 1);
    if (hunting !== this.hunting) {
      this.hunting = hunting;
      (this.sprite.material as THREE.SpriteMaterial).color.setHex(hunting ? 0xffe9f2 : 0xdcc8f4);
      this.light.intensity = hunting ? 44 : 26;
    }
    const auraMat = this.aura.material as THREE.SpriteMaterial;
    auraMat.opacity = hunting ? 0.82 : 0.42 + Math.sin(this.bob * 0.7) * 0.06;
    this.visual.position.set(this.pos.x, 0, this.pos.z);
  }

  /** Leaving a hiding spot should not end in an instant grab at the wardrobe door. */
  private trackSlippingOut(dt: number, players: SensedPlayer[]) {
    for (const p of players) {
      if (p.hiddenIn) {
        this.wasHidden.add(p.id);
      } else if (this.wasHidden.delete(p.id)) {
        this.slippedOut.set(p.id, 2.4);
      }
    }
    for (const [id, left] of this.slippedOut) {
      const next = left - dt;
      if (next <= 0) this.slippedOut.delete(id);
      else this.slippedOut.set(id, next);
    }
  }

  private think(dt: number, players: SensedPlayer[], hooks: PearlHooks, seenHides: Set<string>) {
    const visible = this.nearestVisible(players);

    if (visible) {
      if (!this.seenLast) hooks.onSpotted();
      this.seenLast = true;
      this.chase = visible;
      this.state = "hunt";
      this.huntTimer = 0;
      this.lastKnown.set(visible.pos.x, visible.pos.z);
      this.target.copy(this.lastKnown);
      this.repathIn = Math.min(this.repathIn, 0.12);
    } else if (this.state === "hunt") {
      this.seenLast = false;
      this.chase = null;
      this.huntTimer += dt;
      if (this.huntTimer > 5.6) {
        this.state = "search";
        this.searchTimer = 0;
        this.path = [];
        this.target.copy(this.lastKnown);
        hooks.onLost();
      }
    }

    if (this.state === "hunt") {
      const victim = this.nearestPlayer(players);
      if (victim && this.distanceTo(victim.pos) < 1.5) {
        this.state = "grab";
        this.path = [];
        hooks.onGrab(victim.id);
        return;
      }
    }

    if (this.state === "search") {
      this.searchTimer += dt;
      // check wardrobes / beds / curtains near the last known spot
      if (!this.headedToHide) {
        const spot = this.nearestUncheckedHide(seenHides);
        if (spot && Math.hypot(spot.x - this.pos.x, spot.z - this.pos.z) < 7.5) {
          this.headedToHide = spot;
          this.hideSearchTimer = 0;
          this.target.set(spot.x, spot.z);
          this.repathIn = 0;
        }
      } else {
        const d = Math.hypot(this.headedToHide.x - this.pos.x, this.headedToHide.z - this.pos.z);
        if (d < 1.9) {
          this.hideSearchTimer += dt;
          if (this.hideSearchTimer > 1.35) {
            seenHides.add(this.headedToHide.id);
            hooks.onHideFound(this.headedToHide);
            const occupant = players.find((p) => p.hiddenIn?.id === this.headedToHide?.id);
            if (occupant) {
              this.state = "grab";
              hooks.onGrab(occupant.id);
              return;
            }
            // nothing in this one, so stop hovering by the furniture
            this.leaveTheArea();
          }
        }
      }
      if (this.searchTimer > 7 || (this.path.length === 0 && this.searchTimer > 2.5)) {
        this.leaveTheArea();
      }
    }

    if (this.state === "investigate") {
      const d = Math.hypot(this.target.x - this.pos.x, this.target.y - this.pos.z);
      if (d < 1.6 || this.stateTimer > 22) {
        this.state = "search";
        this.searchTimer = 4;
        this.lastKnown.copy(this.target);
      }
    }

    if (this.state === "patrol") {
      const d = Math.hypot(this.target.x - this.pos.x, this.target.y - this.pos.z);
      if (d < 2 || this.stateTimer > 26) this.pickPatrolTarget();
    }

    this.repathIn -= dt;
    if (this.repathIn <= 0) {
      this.repathIn = this.state === "hunt" ? 0.45 : 0.9;
      this.buildPath();
    }
  }

  private buildPath() {
    const goal = this.state === "hunt" ? this.lastKnown : this.target;
    if (!this.world.floors.size) return;
    const path = this.world.findPath(this.pos.x, this.pos.z, goal.x, goal.y);
    if (path.length) {
      this.path = path;
      this.pathIndex = path.length > 1 ? 1 : 0;
    }
  }

  private moveAlongPath(dt: number) {
    if (!this.path.length) return;
    const speed = SPEEDS[this.state];
    const wp = this.path[this.pathIndex];
    let dx = wp.x - this.pos.x;
    let dz = wp.y - this.pos.z;
    let dist = Math.hypot(dx, dz);
    if (dist < 0.28) {
      this.pathIndex++;
      if (this.pathIndex >= this.path.length) {
        this.path = [];
        return;
      }
      const next = this.path[this.pathIndex];
      dx = next.x - this.pos.x;
      dz = next.y - this.pos.z;
      dist = Math.hypot(dx, dz);
    }
    if (dist > 0.001) {
      const step = Math.min(speed * dt, dist);
      this.pos.x += (dx / dist) * step;
      this.pos.z += (dz / dist) * step;
      this.world.resolve(this.pos, 0.44);
    }
  }

  /** Give up on this corner and walk somewhere clearly elsewhere. */
  private leaveTheArea() {
    this.headedToHide = null;
    this.hideSearchTimer = 0;
    this.searchTimer = 0;
    this.state = "patrol";
    this.pickPatrolTarget(this.lastKnown);
  }

  private pickPatrolTarget(awayFrom?: THREE.Vector2) {
    let bestX = 0;
    let bestZ = 0;
    let bestD = -1;
    // a few candidates, keep the one furthest from where the trail went cold
    const tries = awayFrom ? 7 : 1;
    for (let i = 0; i < tries; i++) {
      const [tx, tz] = this.world.randomFloorTile();
      const x = (tx + 0.5) * 2;
      const z = (tz + 0.5) * 2;
      const d = awayFrom ? Math.hypot(x - awayFrom.x, z - awayFrom.y) : 0;
      if (d > bestD) {
        bestD = d;
        bestX = x;
        bestZ = z;
      }
      if (d > 13) break;
    }
    this.target.set(bestX, bestZ);
    this.state = "patrol";
    this.stateTimer = 0;
    this.repathIn = 0;
  }

  private nearestVisible(players: SensedPlayer[]) {
    let best: SensedPlayer | null = null;
    let bestD = Infinity;
    for (const p of players) {
      if (!this.canSee(p)) continue;
      const d = this.distanceTo(p.pos);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  private nearestPlayer(players: SensedPlayer[]) {
    let best: SensedPlayer | null = null;
    let bestD = Infinity;
    for (const p of players) {
      if (p.downed || p.hiddenIn) continue;
      if ((this.slippedOut.get(p.id) ?? 0) > 0) continue;
      const d = this.distanceTo(p.pos);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  private nearestUncheckedHide(seenHides: Set<string>): HideSpot | null {
    let best: HideSpot | null = null;
    let bestD = Infinity;
    for (const spot of this.world.hideSpots) {
      if (seenHides.has(spot.id)) continue;
      const d = Math.hypot(spot.x - this.pos.x, spot.z - this.pos.z);
      if (d < bestD) {
        bestD = d;
        best = spot;
      }
    }
    return bestD < 12 ? best : null;
  }
}

/** Load Tom's picture and knock the black background out with a flood fill. */
export async function loadPearlTexture(url: string, cutout = true): Promise<THREE.Texture> {
  const img = new Image();
  img.src = url;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(img, 0, 0);
  if (!cutout) {
    const whole = new THREE.CanvasTexture(canvas);
    whole.colorSpace = THREE.SRGBColorSpace;
    whole.magFilter = THREE.LinearFilter;
    whole.minFilter = THREE.LinearMipmapLinearFilter;
    whole.needsUpdate = true;
    return whole;
  }
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const px = data.data;
  const w = canvas.width;
  const h = canvas.height;
  const lum = (i: number) => px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
  const seen = new Uint8Array(w * h);
  const queue: number[] = [];
  for (let x = 0; x < w; x++) {
    queue.push(x, (h - 1) * w + x);
  }
  for (let y = 0; y < h; y++) {
    queue.push(y * w, y * w + w - 1);
  }
  while (queue.length) {
    const i = queue.pop()!;
    if (seen[i]) continue;
    seen[i] = 1;
    const o = i * 4;
    if (lum(o) > 52) continue;
    px[o + 3] = 0;
    const x = i % w;
    if (x > 0) queue.push(i - 1);
    if (x < w - 1) queue.push(i + 1);
    if (i - w >= 0) queue.push(i - w);
    if (i + w < w * h) queue.push(i + w);
  }
  ctx.putImageData(data, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return tex;
}

function makeAuraTexture() {
  const size = 128;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,0.85)");
  g.addColorStop(0.35, "rgba(190,110,255,0.4)");
  g.addColorStop(1, "rgba(120,30,200,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}
