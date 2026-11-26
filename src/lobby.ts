import * as THREE from "three";
import { loadPearlTexture } from "./pearl";

/**
 * The title screen's scene: the mansion from the drive at night.
 *
 * It is its own THREE.Scene so the interior (fog density, lights, the plan)
 * stays untouched. main.ts renders this while the player is on the title
 * screen and swaps back to the mansion the moment a round starts.
 */

const NIGHT = 0x080611;

function glowTexture(inner: string, mid: string, outer: string, size = 128) {
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const g = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  g.addColorStop(0, inner);
  g.addColorStop(0.4, mid);
  g.addColorStop(1, outer);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export class Lobby {
  readonly scene = new THREE.Scene();
  readonly camera: THREE.PerspectiveCamera;

  private t = 0;
  private windows: { mat: THREE.MeshBasicMaterial; base: number; phase: number; rate: number }[] = [];
  private pearl: THREE.Sprite | null = null;
  private pearlGlow: THREE.Sprite | null = null;
  private pearlHome = new THREE.Vector3(-2.1, 0, 13.4);
  private look = new THREE.Vector3(0, 4.6, 0);

  constructor() {
    this.scene.background = new THREE.Color(NIGHT);
    this.scene.fog = new THREE.FogExp2(NIGHT, 0.0155);
    this.camera = new THREE.PerspectiveCamera(66, 16 / 9, 0.1, 260);
    this.build();
    this.resize(window.innerWidth, window.innerHeight);
    void this.loadTom();
  }

  // ── construction ───────────────────────────────────────────────
  private mat = {
    stone: new THREE.MeshStandardMaterial({ color: 0x2b2036, roughness: 0.95 }),
    stoneDark: new THREE.MeshStandardMaterial({ color: 0x1d1628, roughness: 1 }),
    roof: new THREE.MeshStandardMaterial({ color: 0x14101c, roughness: 1 }),
    ground: new THREE.MeshStandardMaterial({ color: 0x0d0a13, roughness: 1 }),
    path: new THREE.MeshStandardMaterial({ color: 0x1b1622, roughness: 1 }),
    wood: new THREE.MeshStandardMaterial({ color: 0x221721, roughness: 1 }),
    iron: new THREE.MeshStandardMaterial({ color: 0x090910, roughness: 0.65, metalness: 0.35 }),
    bark: new THREE.MeshStandardMaterial({ color: 0x151016, roughness: 1 }),
    bush: new THREE.MeshStandardMaterial({ color: 0x0d1712, roughness: 1 }),
  };

  private box(w: number, h: number, d: number, m: THREE.Material, x: number, y: number, z: number) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    return mesh;
  }

  private build() {
    // ── light ────────────────────────────────────────────────────
    this.scene.add(new THREE.AmbientLight(0x1a1430, 1.1));
    this.scene.add(new THREE.HemisphereLight(0x2b2a58, 0x08050d, 0.75));
    const moonLight = new THREE.DirectionalLight(0x9fb0ff, 1.25);
    moonLight.position.set(-26, 34, -38);
    this.scene.add(moonLight);

    // ── ground and drive ─────────────────────────────────────────
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(240, 240), this.mat.ground);
    ground.rotation.x = -Math.PI / 2;
    this.scene.add(ground);
    const drive = new THREE.Mesh(new THREE.PlaneGeometry(5.4, 30), this.mat.path);
    drive.rotation.x = -Math.PI / 2;
    drive.position.set(0, 0.012, 15);
    this.scene.add(drive);

    // ── the house ────────────────────────────────────────────────
    this.box(30, 11, 4, this.mat.stone, 0, 5.5, -2);
    this.box(10, 8, 6, this.mat.stoneDark, -20, 4, -1);
    this.box(10, 8, 6, this.mat.stoneDark, 20, 4, -1);

    // gable roof
    const roofL = this.box(18, 0.55, 26, this.mat.roof, -6.6, 14.4, -2);
    roofL.rotation.z = 0.5;
    const roofR = this.box(18, 0.55, 26, this.mat.roof, 6.6, 14.4, -2);
    roofR.rotation.z = -0.5;
    this.box(12.5, 0.6, 7.4, this.mat.roof, 0, 5.6, 3.4);

    // towers
    for (const side of [-1, 1]) {
      const tower = new THREE.Mesh(new THREE.CylinderGeometry(2.7, 2.9, 17, 12), this.mat.stoneDark);
      tower.position.set(side * 14.6, 8.5, -1);
      this.scene.add(tower);
      const cap = new THREE.Mesh(new THREE.ConeGeometry(3.6, 4.4, 12), this.mat.roof);
      cap.position.set(side * 14.6, 19.2, -1);
      this.scene.add(cap);
    }

    // porch, columns, steps
    this.box(13, 0.45, 7, this.mat.stoneDark, 0, 0.35, 3.2);
    for (const x of [-4.6, 4.6]) {
      for (const z of [1.4, 5.6]) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.38, 5.1, 8), this.mat.stone);
        col.position.set(x, 2.9, z);
        this.scene.add(col);
      }
    }
    for (let i = 0; i < 3; i++) {
      this.box(6.8 - i * 0.5, 0.22, 1.05, this.mat.stoneDark, 0, 0.1 + i * 0.04, 6.6 + i * 0.95);
    }

    // door and the warm light it spills onto the flags
    this.box(3.1, 4.7, 0.3, this.mat.wood, 0, 2.35, 0.16);
    const spill = new THREE.Mesh(
      new THREE.PlaneGeometry(2.5, 4.1),
      new THREE.MeshBasicMaterial({ color: 0xffa75c, transparent: true, opacity: 0.5, depthWrite: false })
    );
    spill.position.set(0, 2.3, 0.36);
    this.scene.add(spill);
    const porch = new THREE.PointLight(0xffa257, 30, 24, 1.9);
    porch.position.set(0, 3.1, 3.2);
    this.scene.add(porch);

    // lanterns
    for (const side of [-1, 1]) {
      const lamp = new THREE.PointLight(0xffb26a, 9, 9, 2);
      lamp.position.set(side * 1.95, 3.2, 0.7);
      this.scene.add(lamp);
      const bulb = new THREE.Mesh(
        new THREE.SphereGeometry(0.13, 8, 6),
        new THREE.MeshBasicMaterial({ color: 0xffd9a0 })
      );
      bulb.position.copy(lamp.position);
      this.scene.add(bulb);
    }

    // windows, a few of them lit
    for (const y of [4.6, 8.3]) {
      for (let i = -3; i <= 3; i++) {
        this.window(i * 4.2, y, 0.07);
      }
    }
    for (const side of [-1, 1]) {
      this.window(side * 17.6, 4.4, 2.07);
      this.window(side * 22.4, 4.4, 2.07);
    }

    // ── the grounds ──────────────────────────────────────────────
    // iron fence, with a gap for the drive
    for (let x = -22; x <= 22; x += 3) {
      if (Math.abs(x) < 3.2) continue;
      this.box(0.14, 1.9, 0.14, this.mat.iron, x, 0.95, 17.5);
      const tip = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.3, 4), this.mat.iron);
      tip.position.set(x, 2.0, 17.5);
      this.scene.add(tip);
    }
    for (const y of [0.75, 1.55]) {
      this.box(19, 0.09, 0.09, this.mat.iron, -12.6, y, 17.5);
      this.box(19, 0.09, 0.09, this.mat.iron, 12.6, y, 17.5);
    }

    // dead trees
    const trees: [number, number][] = [
      [-9.5, 12],
      [9.8, 13.5],
      [-14.5, 20.5],
      [15.5, 21],
      [-19, 8.5],
      [19.5, 6],
    ];
    for (const [x, z] of trees) this.tree(x, z);

    // hedges
    for (const [x, z, s] of [
      [-6.4, 6.4, 1.1],
      [6.6, 6.2, 1.0],
      [-8.2, 15.5, 1.3],
      [8.4, 15.8, 1.2],
    ] as [number, number, number][]) {
      const bush = new THREE.Mesh(new THREE.IcosahedronGeometry(s, 0), this.mat.bush);
      bush.position.set(x, s * 0.62, z);
      this.scene.add(bush);
    }

    // ── sky ──────────────────────────────────────────────────────
    const moon = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture("rgba(255,255,255,1)", "rgba(200,220,255,0.75)", "rgba(150,180,255,0)"),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      })
    );
    moon.position.set(-30, 65, -66);
    moon.scale.set(17, 17, 1);
    this.scene.add(moon);
    const halo = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTexture("rgba(180,200,255,0.5)", "rgba(120,150,255,0.18)", "rgba(80,110,255,0)"),
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        opacity: 0.55,
      })
    );
    halo.position.copy(moon.position);
    halo.scale.set(62, 62, 1);
    this.scene.add(halo);

    const stars = 420;
    const positions = new Float32Array(stars * 3);
    for (let i = 0; i < stars; i++) {
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.random() * Math.PI * 0.42;
      const r = 150;
      positions[i * 3] = Math.cos(theta) * Math.sin(phi) * r;
      positions[i * 3 + 1] = Math.cos(phi) * r * 0.75 + 12;
      positions[i * 3 + 2] = Math.sin(theta) * Math.sin(phi) * r - 40;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute("position", new THREE.BufferAttribute(positions, 3));
    this.scene.add(
      new THREE.Points(
        starGeo,
        new THREE.PointsMaterial({
          color: 0xc3d0ff,
          size: 0.9,
          transparent: true,
          opacity: 0.75,
          depthWrite: false,
          fog: false,
        })
      )
    );
  }

  private window(x: number, y: number, z: number) {
    const isLit = Math.random() > 0.35;
    const mat = new THREE.MeshBasicMaterial({ color: isLit ? 0xffb066 : 0x0b0810 });
    const pane = new THREE.Mesh(new THREE.PlaneGeometry(1.25, 2.0), mat);
    pane.position.set(x, y, z);
    this.scene.add(pane);
    if (isLit) {
      this.windows.push({
        mat,
        base: 0.55 + Math.random() * 0.45,
        phase: Math.random() * Math.PI * 2,
        rate: 1.4 + Math.random() * 3.4,
      });
    }
    // mullions
    this.box(1.35, 0.06, 0.05, this.mat.stone, x, y, z + 0.02);
    this.box(0.06, 2.1, 0.05, this.mat.stone, x, y, z + 0.02);
  }

  private tree(x: number, z: number) {
    const h = 5.5 + Math.random() * 3.5;
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.42, h, 7), this.mat.bark);
    trunk.position.set(x, h / 2, z);
    this.scene.add(trunk);
    for (let i = 0; i < 3; i++) {
      const len = 2 + Math.random() * 2;
      const branch = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.15, len, 5), this.mat.bark);
      const a = Math.random() * Math.PI * 2;
      branch.position.set(x + Math.cos(a) * len * 0.3, h * (0.55 + i * 0.13), z + Math.sin(a) * len * 0.3);
      branch.rotation.set(Math.cos(a) * 0.9, a, Math.sin(a) * 0.9);
      this.scene.add(branch);
    }
  }

  /** Tom, standing out on the drive, in no hurry. */
  private async loadTom() {
    try {
      const tex = await loadPearlTexture("img/pearl.jpg", true);
      const img = tex.image as { width?: number; height?: number } | undefined;
      const aspect = (img?.width ?? 3) / (img?.height ?? 4);
      const h = 3.05;
      const w = Math.min(3.4, h * aspect);

      const sprite = new THREE.Sprite(
        new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, alphaTest: 0.05, color: 0xe8d8ff })
      );
      sprite.scale.set(w, h, 1);
      sprite.position.set(this.pearlHome.x, h / 2, this.pearlHome.z);
      this.scene.add(sprite);
      this.pearl = sprite;

      const aura = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTexture("rgba(200,140,255,0.55)", "rgba(140,60,220,0.22)", "rgba(90,20,160,0)"),
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          opacity: 0.5,
        })
      );
      aura.scale.set(w * 2.6, w * 2.6, 1);
      aura.position.copy(sprite.position);
      this.scene.add(aura);
      this.pearlGlow = aura;

      const light = new THREE.PointLight(0x9a4ddb, 18, 12, 1.8);
      light.position.set(this.pearlHome.x, 2.1, this.pearlHome.z);
      this.scene.add(light);
    } catch {
      // no portrait on disk: the house still stands on its own
    }
  }

  // ── per frame ──────────────────────────────────────────────────
  update(dt: number) {
    this.t += dt;
    const t = this.t;

    // slow drift across the drive, always looking up at the house
    this.camera.position.set(
      -4.6 + Math.sin(t * 0.075) * 3.4,
      1.74 + Math.sin(t * 0.6) * 0.014,
      26.5 + Math.cos(t * 0.05) * 2.0
    );
    this.look.set(0, 4.4 + Math.sin(t * 0.11) * 0.4, 0);
    this.camera.lookAt(this.look);
    this.camera.rotation.z = Math.sin(t * 0.17) * 0.013;

    // candlelight behind the glass
    for (const w of this.windows) {
      const f = 0.74 + Math.sin(t * w.rate + w.phase) * 0.15 + Math.sin(t * w.rate * 2.9 + w.phase) * 0.09;
      const g = Math.max(0.2, Math.min(1.05, f)) * w.base;
      w.mat.color.setRGB(g, 0.63 * g, 0.31 * g);
    }

    // Tom sways in place, unhurried
    if (this.pearl) {
      const bob = Math.sin(t * 0.85) * 0.08;
      const drift = Math.sin(t * 0.21) * 0.75;
      const x = this.pearlHome.x + drift;
      const z = this.pearlHome.z + Math.cos(t * 0.17) * 0.3;
      this.pearl.position.set(x, this.pearl.scale.y / 2 + bob, z);
      if (this.pearlGlow) {
        this.pearlGlow.position.set(x, this.pearl.position.y, z);
        const mat = this.pearlGlow.material as THREE.SpriteMaterial;
        mat.opacity = 0.42 + Math.sin(t * 0.9) * 0.08;
      }
    }
  }

  resize(w: number, h: number) {
    this.camera.aspect = w / Math.max(1, h);
    this.camera.updateProjectionMatrix();
  }

  /** What the camera is actually pointed at — used by the automated checks. */
  probe() {
    this.camera.updateMatrixWorld();
    const ray = new THREE.Raycaster();
    const ndc = new THREE.Vector2();
    const solids: THREE.Object3D[] = [];
    this.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) solids.push(o);
    });
    let filled = 0;
    const names: string[] = [];
    for (let i = 0; i < 5; i++) {
      for (let j = 0; j < 5; j++) {
        ndc.set((i / 4) * 2 - 1, (j / 4) * 2 - 1);
        ray.setFromCamera(ndc, this.camera);
        const hit = ray.intersectObjects(solids, false)[0];
        if (hit) {
          filled++;
          if (names.length < 3) names.push((hit.object as THREE.Mesh).geometry?.type ?? "mesh");
        }
      }
    }
    return {
      camera: this.camera.position.toArray().map((n) => Math.round(n * 100) / 100),
      objects: this.scene.children.length,
      coverage: filled / 25,
      hitTypes: names,
      litWindows: this.windows.length,
      tom: this.pearl ? this.pearl.position.toArray().map((n) => Math.round(n * 10) / 10) : null,
    };
  }
}
