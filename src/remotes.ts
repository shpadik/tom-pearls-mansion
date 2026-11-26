import * as THREE from "three";
import type { RemotePlayer } from "./net";

/**
 * The bodies of the other players. Nothing fancy: a coat, a head and a small
 * glow so a friend is findable in the fog. They are lit by your torch, so
 * rounding a corner into one still lands.
 */

const TINTS = [0x7ef0d4, 0xffbc6b, 0x93c9ff, 0xffa1d8];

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

class Figure {
  readonly group = new THREE.Group();
  private seen = false;

  constructor(tint: number, tag: THREE.Texture) {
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
        opacity: 0.5,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    marker.scale.set(0.6, 0.6, 1);
    marker.position.y = 1.98;
    this.group.add(marker);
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

  sync(players: RemotePlayer[], selfId: string | null, dt: number) {
    this.tag ??= tagTexture();
    const live = new Set<string>();
    let index = 0;
    for (const p of players) {
      if (p.id === selfId) continue;
      live.add(p.id);
      let figure = this.figures.get(p.id);
      if (!figure) {
        figure = new Figure(TINTS[index % TINTS.length], this.tag);
        this.figures.set(p.id, figure);
        this.group.add(figure.group);
      }
      figure.update(p, dt);
      index++;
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
