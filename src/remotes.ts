import * as THREE from "three";
import type { RemotePlayer } from "./net";

/**
 * The bodies of the other players: a coat, a head, a glow so a friend is
 * findable in the fog, and their name floating over them. The tint is derived
 * from the player id, so the colour you see in the room is the same colour as
 * their dot in the roster.
 */

const TINTS = [0x7ef0d4, 0xffbc6b, 0x93c9ff, 0xffa1d8];

/** Same colour for the same person, every client. */
export function tintFor(id: string) {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  return TINTS[hash % TINTS.length];
}

const hex = (n: number) => `#${n.toString(16).padStart(6, "0")}`;

function tagTexture() {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 1, size / 2, size / 2, size / 2);
  g.addColorStop(0, "rgba(255,255,255,0.9)");
  g.addColorStop(0.45, "rgba(255,255,255,0.28)");
  g.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/** A name painted dark-backed so it stays readable against fog and torchlight. */
function nameTexture(name: string, tint: number) {
  const text = (name || "guest").slice(0, 12);
  const font = `600 26px ui-monospace, "Spline Sans Mono", monospace`;
  const pad = 12;
  const height = 42;

  const measure = document.createElement("canvas").getContext("2d")!;
  measure.font = font;
  const width = Math.max(72, Math.ceil(measure.measureText(text).width) + pad * 2);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d")!;
  ctx.font = font;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  ctx.fillStyle = "rgba(9, 5, 14, 0.62)";
  ctx.beginPath();
  ctx.roundRect(0, 3, width, height - 6, 7);
  ctx.fill();

  ctx.fillStyle = hex(tint);
  ctx.fillText(text, width / 2, height / 2 + 1);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.minFilter = THREE.LinearFilter;
  tex.magFilter = THREE.LinearFilter;
  return { tex, aspect: width / height };
}

class Figure {
  readonly group = new THREE.Group();
  readonly tint: number;
  private seen = false;
  private label: THREE.Sprite;
  private labelFor = "";
  private labelTex: THREE.Texture | null = null;

  constructor(tint: number, tag: THREE.Texture, name: string) {
    this.tint = tint;
    const coat = new THREE.MeshLambertMaterial({
      color: tint,
      emissive: tint,
      emissiveIntensity: 0.12,
    });
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.38, 1.15, 9), coat);
    body.position.y = 0.68;
    this.group.add(body);

    const shoulders = new THREE.Mesh(new THREE.SphereGeometry(0.27, 9, 7), coat);
    shoulders.position.y = 1.24;
    this.group.add(shoulders);

    const head = new THREE.Mesh(
      new THREE.SphereGeometry(0.19, 10, 8),
      new THREE.MeshLambertMaterial({ color: 0xe6d3c2, emissive: 0x3a2c3f, emissiveIntensity: 0.35 })
    );
    head.position.y = 1.5;
    this.group.add(head);

    const marker = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: tag,
        color: tint,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    marker.scale.set(0.5, 0.5, 1);
    marker.position.y = 1.92;
    this.group.add(marker);

    this.label = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false }));
    this.group.add(this.label);
    this.setName(name);
  }

  setName(name: string) {
    const next = name || "guest";
    if (next === this.labelFor) return;
    this.labelFor = next;
    const { tex, aspect } = nameTexture(next, this.tint);
    const mat = this.label.material as THREE.SpriteMaterial;
    this.labelTex?.dispose();
    mat.map = tex;
    mat.needsUpdate = true;
    this.labelTex = tex;
    const height = 0.3;
    this.label.scale.set(height * aspect, height, 1);
    this.label.position.y = 2.24;
  }

  get name() {
    return this.labelFor;
  }

  update(p: RemotePlayer, dt: number) {
    const k = this.seen ? Math.min(1, dt * 9) : 1;
    this.group.position.x += (p.x - this.group.position.x) * k;
    this.group.position.z += (p.z - this.group.position.z) * k;
    this.group.rotation.y = p.yaw;
    const crouchScale = p.crouch ? 0.74 : 1;
    this.group.scale.y += (crouchScale - this.group.scale.y) * Math.min(1, dt * 10);
    this.group.visible = !p.hidden;
    this.seen = true;
  }
}

export class RemotePlayers {
  readonly group = new THREE.Group();
  private figures = new Map<string, Figure>();
  private tag: THREE.Texture | null = null;

  get count() {
    return this.figures.size;
  }

  /** What the automated checks look at. */
  get info() {
    return [...this.figures.entries()].map(([id, f]) => ({
      id,
      name: f.name,
      tint: hex(f.tint),
      visible: f.group.visible,
    }));
  }

  sync(players: RemotePlayer[], selfId: string | null, dt: number) {
    this.tag ??= tagTexture();
    const live = new Set<string>();
    for (const p of players) {
      if (p.id === selfId) continue;
      live.add(p.id);
      let figure = this.figures.get(p.id);
      if (!figure) {
        figure = new Figure(tintFor(p.id), this.tag, p.name);
        this.figures.set(p.id, figure);
        this.group.add(figure.group);
      }
      figure.setName(p.name);
      figure.update(p, dt);
    }
    for (const [id, figure] of this.figures) {
      if (live.has(id)) continue;
      this.group.remove(figure.group);
      this.figures.delete(id);
    }
  }

  clear() {
    for (const figure of this.figures.values()) this.group.remove(figure.group);
    this.figures.clear();
  }
}
