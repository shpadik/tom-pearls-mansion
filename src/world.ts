import * as THREE from "three";

/**
 * The mansion floor plan, its geometry, collision and navigation.
 *
 * The plan is authored as rectangles on a 2 m grid. Floors are filled first,
 * then wall segments are derived from any floor tile whose neighbour is not
 * floor, so every room is sealed automatically. One-tile "necks" are the
 * doorways between spaces.
 */

export const TILE = 2;
export const WALL_H = 3.15;
const WALL_T = 0.34;

export type Rect = [x0: number, z0: number, x1: number, z1: number];

export interface Space {
  id: string;
  label: string;
  tint: number;
  rects: Rect[];
}

export const SPACES: Space[] = [
  { id: "library", label: "library", tint: 0x2c1a2b, rects: [[2, 2, 9, 7]] },
  { id: "grand", label: "grand hall", tint: 0x341c3f, rects: [[11, 2, 20, 7]] },
  {
    id: "conservatory",
    label: "conservatory",
    tint: 0x1f2a26,
    rects: [[22, 2, 27, 7]],
  },
  { id: "corrA", label: "north hall", tint: 0x28182f, rects: [[2, 9, 28, 11]] },
  { id: "spine", label: "servants' stair", tint: 0x231530, rects: [[14, 12, 15, 18]] },
  { id: "east", label: "east passage", tint: 0x231530, rects: [[28, 12, 28, 18]] },
  { id: "bedroom", label: "bedroom", tint: 0x2a1a2a, rects: [[2, 13, 8, 17]] },
  { id: "bathroom", label: "bathroom", tint: 0x1c2733, rects: [[10, 13, 12, 16]] },
  { id: "kitchen", label: "kitchen", tint: 0x2b1f24, rects: [[17, 13, 22, 17]] },
  { id: "pantry", label: "pantry", tint: 0x261a20, rects: [[24, 15, 27, 17]] },
  { id: "corrB", label: "south hall", tint: 0x28182f, rects: [[2, 19, 28, 20]] },
  { id: "study", label: "study", tint: 0x2b1a26, rects: [[2, 22, 7, 24]] },
  { id: "dining", label: "dining room", tint: 0x311c2c, rects: [[9, 22, 14, 24]] },
  { id: "foyer", label: "foyer", tint: 0x351d3a, rects: [[16, 22, 22, 24]] },
  { id: "cellar", label: "cellar", tint: 0x1a1622, rects: [[24, 22, 28, 24]] },
];

const NECKS: [number, number][] = [
  [5, 8], // library → north hall
  [15, 8], // grand hall → north hall
  [25, 8], // conservatory → north hall
  [5, 12], // bedroom → north hall
  [13, 14], // bathroom → servants' stair
  [16, 15], // kitchen → servants' stair
  [23, 16], // pantry → kitchen
  [4, 21], // study → south hall
  [11, 21], // dining → south hall
  [19, 21], // foyer → south hall
  [26, 21], // cellar → south hall
];

export type PropKind =
  | "wardrobe"
  | "bed"
  | "curtain"
  | "toilet"
  | "fuseBox"
  | "table"
  | "desk"
  | "counter"
  | "shelf"
  | "sofa"
  | "plant"
  | "piano";

export interface HideSpot {
  id: string;
  kind: "wardrobe" | "bed" | "curtain";
  x: number;
  z: number;
  yaw: number;
  occupiedBy: string | null;
}

export interface Door {
  id: string;
  x: number;
  z: number;
  yaw: number;
  hinged: THREE.Group;
  open: boolean;
  timer: number;
}

export interface PropDef {
  kind: PropKind;
  x: number;
  z: number;
  yaw?: number;
  w?: number;
  d?: number;
  h?: number;
}

const PROPS: PropDef[] = [
  // library
  { kind: "shelf", x: 8, z: 2.6, w: 1.7, d: 0.5, h: 2.4 },
  { kind: "shelf", x: 8, z: 5.2, w: 1.7, d: 0.5, h: 2.4 },
  { kind: "shelf", x: 3, z: 2.2, w: 1.7, d: 0.5, h: 2.4 },
  { kind: "desk", x: 4.4, z: 5.6, w: 1.9, d: 1, h: 0.8 },
  { kind: "wardrobe", x: 2.4, z: 3.4 },
  // grand hall
  { kind: "sofa", x: 13, z: 6.2, w: 2.6, d: 1, h: 0.9 },
  { kind: "sofa", x: 18, z: 6.2, w: 2.6, d: 1, h: 0.9 },
  { kind: "table", x: 15.5, z: 4.4, w: 2.4, d: 1.2, h: 0.8 },
  { kind: "piano", x: 12, z: 2.6, w: 2.2, d: 1.1, h: 1.1 },
  // conservatory
  { kind: "plant", x: 23, z: 7, w: 0.9, d: 0.9, h: 1.6 },
  { kind: "plant", x: 27, z: 7, w: 0.9, d: 0.9, h: 1.6 },
  { kind: "plant", x: 26.5, z: 3.4, w: 0.9, d: 0.9, h: 1.6 },
  { kind: "curtain", x: 26, z: 2.2 },
  // bedroom
  { kind: "bed", x: 4.2, z: 15.6, w: 1.9, d: 2.4, h: 0.6 },
  { kind: "wardrobe", x: 7.4, z: 13.8 },
  { kind: "shelf", x: 2.2, z: 16.4, w: 1.4, d: 0.5, h: 2 },
  // bathroom
  { kind: "toilet", x: 10.4, z: 15.2 },
  { kind: "curtain", x: 11.4, z: 13.4 },
  { kind: "plant", x: 10.2, z: 13.4, w: 0.7, d: 0.7, h: 1.2 },
  // kitchen
  { kind: "counter", x: 19, z: 13.4, w: 3.6, d: 0.9, h: 0.95 },
  { kind: "counter", x: 21, z: 15.6, w: 0.9, d: 2.2, h: 0.95 },
  { kind: "table", x: 19.2, z: 16.1, w: 1.6, d: 1, h: 0.8 },
  // pantry
  { kind: "shelf", x: 24.6, z: 15.6, w: 1.5, d: 0.5, h: 2.2 },
  { kind: "shelf", x: 26.6, z: 15.6, w: 1.5, d: 0.5, h: 2.2 },
  // study
  { kind: "desk", x: 3.2, z: 22.6, w: 2, d: 1, h: 0.8 },
  { kind: "shelf", x: 6.4, z: 22.4, w: 1.4, d: 0.5, h: 2.3 },
  { kind: "wardrobe", x: 2.4, z: 23.8 },
  // dining
  { kind: "table", x: 11.4, z: 23, w: 3.4, d: 1.3, h: 0.82 },
  { kind: "shelf", x: 13.6, z: 22.2, w: 1.2, d: 0.5, h: 1.8 },
  // foyer
  { kind: "table", x: 20.4, z: 23.4, w: 1.4, d: 1, h: 0.85 },
  { kind: "plant", x: 16.6, z: 22.4, w: 0.9, d: 0.9, h: 1.5 },
  { kind: "sofa", x: 21.2, z: 22.4, w: 1.8, d: 0.9, h: 0.9 },
  // cellar
  { kind: "shelf", x: 24.4, z: 22.4, w: 1.6, d: 0.5, h: 2.2 },
  { kind: "shelf", x: 24.4, z: 23.8, w: 1.6, d: 0.5, h: 2.2 },
  { kind: "fuseBox", x: 27.4, z: 23.2, yaw: -Math.PI / 2 },
];

const FUSE_SPOTS: [number, number][] = [
  [7, 3],
  [20.4, 15.2],
  [5.6, 23.4],
  [26, 16.2],
  [12.6, 23.4],
  [24.4, 5.2],
  [18.4, 4.6],
  [3.0, 14.6],
  [17.8, 15.6],
];

const TAPE_SPOTS: [number, number][] = [
  [12.6, 3.0],
  [10.0, 22.3],
  [6.2, 22.2],
  [25.0, 14.6],
];

export interface Interactable {
  kind: "door" | "hide" | "toilet" | "fuse" | "fusebox" | "tape" | "exit";
  x: number;
  z: number;
  label: string;
  ref?: unknown;
}

interface Box {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

/** Broadphase cell size in metres. Everything that blocks is filed by cell. */
const CELL = 4;
const cellKey = (cx: number, cz: number) => (cx + 256) * 1024 + (cz + 256);

const key = (x: number, z: number) => `${x},${z}`;
export const worldX = (tx: number) => (tx + 0.5) * TILE;
export const worldZ = (tz: number) => (tz + 0.5) * TILE;
export const toTile = (v: number) => Math.floor(v / TILE);

export class Mansion {
  readonly group = new THREE.Group();
  readonly boxes: Box[] = [];
  readonly floors = new Set<string>();
  readonly spaceOf = new Map<string, Space>();
  readonly blockedTiles = new Set<string>();
  readonly hideSpots: HideSpot[] = [];
  readonly doors: Door[] = [];
  readonly fuseCandidates: [number, number][] = FUSE_SPOTS;
  readonly tapeSpots: [number, number][] = TAPE_SPOTS;
  readonly fuseBoxPos = new THREE.Vector2(worldX(27.4), worldZ(23.2));
  readonly exitPos = new THREE.Vector2(worldX(19), 25.4);
  readonly playerSpawn = new THREE.Vector2(worldX(19), worldZ(23));
  readonly pearlSpawn = new THREE.Vector2(worldX(15), worldZ(10));
  readonly interactables: Interactable[] = [];

  private wallMesh!: THREE.InstancedMesh;
  private floorMesh!: THREE.InstancedMesh;
  /** broadphase: grid cell → the boxes overlapping it */
  private grid = new Map<number, Box[]>();
  private walkable: [number, number][] = [];
  private spaceTiles = new Map<string, [number, number][]>();

  build(): THREE.Group {
    this.carve();
    this.buildFloorAndCeiling();
    this.buildWalls();
    this.buildProps();
    this.buildDoors();
    this.buildLights();
    this.collectInteractables();
    this.indexWalkable();
    return this.group;
  }

  // ── floor plan ────────────────────────────────────────────────
  private carve() {
    for (const space of SPACES) {
      for (const [x0, z0, x1, z1] of space.rects) {
        for (let x = x0; x <= x1; x++) {
          for (let z = z0; z <= z1; z++) {
            this.floors.add(key(x, z));
            this.spaceOf.set(key(x, z), space);
          }
        }
      }
    }
    for (const [x, z] of NECKS) {
      this.floors.add(key(x, z));
      if (!this.spaceOf.has(key(x, z))) {
        this.spaceOf.set(key(x, z), { id: "neck", label: "doorway", tint: 0x2a1a33, rects: [] });
      }
    }
  }

  private buildFloorAndCeiling() {
    const mat = new THREE.MeshLambertMaterial({ vertexColors: false });
    const tileGeo = new THREE.PlaneGeometry(TILE, TILE);
    tileGeo.rotateX(-Math.PI / 2);
    const floors = [...this.floors];
    this.floorMesh = new THREE.InstancedMesh(tileGeo, mat, floors.length);
    const color = new THREE.Color();
    const m = new THREE.Matrix4();
    floors.forEach((k, i) => {
      const [x, z] = k.split(",").map(Number);
      m.makeTranslation(worldX(x), 0, worldZ(z));
      this.floorMesh.setMatrixAt(i, m);
      const space = this.spaceOf.get(k);
      const base = new THREE.Color(space?.tint ?? 0x241428);
      const v = 0.86 + ((x * 7 + z * 13) % 7) * 0.022;
      color.copy(base).multiplyScalar(v);
      this.floorMesh.setColorAt(i, color);
    });
    this.floorMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.floorMesh);

    // ceiling: one dark sheet above the whole plan
    const bounds = this.bounds();
    const ceil = new THREE.Mesh(
      new THREE.PlaneGeometry(bounds.w, bounds.h),
      new THREE.MeshLambertMaterial({ color: 0x0d0714 })
    );
    ceil.rotation.x = Math.PI / 2;
    ceil.position.set(bounds.cx, WALL_H, bounds.cz);
    this.group.add(ceil);
  }

  private buildWalls() {
    const segs: { x: number; z: number; w: number; d: number; tint: number }[] = [];
    const dirs: [number, number, number, number][] = [
      [-1, 0, -1, 0],
      [1, 0, 1, 0],
      [0, -1, 0, -1],
      [0, 1, 0, 1],
    ];
    for (const k of this.floors) {
      const [x, z] = k.split(",").map(Number);
      for (const [dx, dz] of dirs) {
        if (this.floors.has(key(x + dx, z + dz))) continue;
        const px = worldX(x) + (dx * TILE) / 2;
        const pz = worldZ(z) + (dz * TILE) / 2;
        const w = dx !== 0 ? WALL_T : TILE;
        const d = dz !== 0 ? WALL_T : TILE;
        segs.push({ x: px, z: pz, w, d, tint: this.spaceOf.get(k)?.tint ?? 0x3a2347 });
      }
    }

    const geo = new THREE.BoxGeometry(1, WALL_H, 1);
    const mat = new THREE.MeshLambertMaterial({ vertexColors: false });
    this.wallMesh = new THREE.InstancedMesh(geo, mat, segs.length);
    const color = new THREE.Color();
    const m = new THREE.Matrix4();
    segs.forEach((s, i) => {
      m.makeScale(s.w, 1, s.d);
      m.setPosition(s.x, WALL_H / 2, s.z);
      this.wallMesh.setMatrixAt(i, m);
      const v = 0.82 + ((i * 37) % 11) * 0.02;
      color.setHex(0x3a2347).multiplyScalar(v);
      this.wallMesh.setColorAt(i, color);
      this.addBox({
        minX: s.x - s.w / 2,
        maxX: s.x + s.w / 2,
        minZ: s.z - s.d / 2,
        maxZ: s.z + s.d / 2,
      });
    });
    this.wallMesh.instanceMatrix.needsUpdate = true;
    this.group.add(this.wallMesh);
  }

  private bounds() {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const k of this.floors) {
      const [x, z] = k.split(",").map(Number);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    const x0 = worldX(minX) - TILE / 2;
    const z0 = worldZ(minZ) - TILE / 2;
    return {
      x0,
      z0,
      w: worldX(maxX) + TILE / 2 - x0,
      h: worldZ(maxZ) + TILE / 2 - z0,
      cx: (worldX(minX) - TILE / 2 + worldX(maxX) + TILE / 2) / 2,
      cz: (worldZ(minZ) - TILE / 2 + worldZ(maxZ) + TILE / 2) / 2,
    };
  }

  // ── props ─────────────────────────────────────────────────────
  private buildProps() {
    const wood = new THREE.MeshLambertMaterial({ color: 0x3d2436 });
    const dark = new THREE.MeshLambertMaterial({ color: 0x241428 });
    const cloth = new THREE.MeshLambertMaterial({ color: 0x4a2350 });
    const bone = new THREE.MeshLambertMaterial({ color: 0xb9a894 });
    const porcelain = new THREE.MeshLambertMaterial({ color: 0xc9c2c6 });

    for (const p of PROPS) {
      const px = worldX(p.x);
      const pz = worldZ(p.z);
      const g = new THREE.Group();
      g.position.set(px, 0, pz);
      g.rotation.y = p.yaw ?? 0;

      if (p.kind === "wardrobe") {
        const body = new THREE.Mesh(new THREE.BoxGeometry(1.5, 2.3, 0.8), wood);
        body.position.y = 1.15;
        g.add(body);
        const split = new THREE.Mesh(new THREE.BoxGeometry(0.03, 2.05, 0.02), dark);
        split.position.set(0, 1.15, 0.41);
        g.add(split);
        this.addCollider(px, pz, 1.5, 0.8);
        this.hideSpots.push({
          id: `wardrobe-${p.x}-${p.z}`,
          kind: "wardrobe",
          x: px,
          z: pz,
          yaw: 0,
          occupiedBy: null,
        });
        this.blockedTiles.add(key(p.x, p.z));
      } else if (p.kind === "bed") {
        const frame = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.45, 2.4), wood);
        frame.position.y = 0.32;
        g.add(frame);
        const mattress = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.28, 2.2), bone);
        mattress.position.y = 0.62;
        g.add(mattress);
        const pillow = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.16, 0.42), cloth);
        pillow.position.set(0, 0.8, -0.78);
        g.add(pillow);
        this.addCollider(px, pz, 1.9, 2.4);
        this.hideSpots.push({
          id: `bed-${p.x}-${p.z}`,
          kind: "bed",
          x: px,
          z: pz,
          yaw: 0,
          occupiedBy: null,
        });
        this.blockedTiles.add(key(p.x, p.z));
      } else if (p.kind === "curtain") {
        const c = new THREE.Mesh(new THREE.BoxGeometry(1.4, 2.35, 0.16), cloth);
        c.position.y = 1.2;
        g.add(c);
        this.hideSpots.push({
          id: `curtain-${p.x}-${p.z}`,
          kind: "curtain",
          x: px,
          z: pz,
          yaw: 0,
          occupiedBy: null,
        });
        this.blockedTiles.add(key(p.x, p.z));
      } else if (p.kind === "toilet") {
        const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.28, 0.42, 10), porcelain);
        bowl.position.y = 0.24;
        g.add(bowl);
        const tank = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.5, 0.26), porcelain);
        tank.position.set(0, 0.62, -0.42);
        g.add(tank);
        const seat = new THREE.Mesh(new THREE.TorusGeometry(0.28, 0.06, 6, 12), porcelain);
        seat.rotation.x = Math.PI / 2;
        seat.position.y = 0.47;
        g.add(seat);
        this.addCollider(px, pz, 0.8, 0.9);
        this.blockedTiles.add(key(p.x, p.z));
      } else if (p.kind === "fuseBox") {
        const box = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.72, 0.22), dark);
        box.position.y = 1.55;
        g.add(box);
        const glow = new THREE.Mesh(
          new THREE.PlaneGeometry(0.62, 0.42),
          new THREE.MeshBasicMaterial({ color: 0x521b78 })
        );
        glow.position.set(0, 1.56, 0.12);
        g.add(glow);
      } else if (p.kind === "shelf") {
        const body = new THREE.Mesh(new THREE.BoxGeometry(p.w ?? 1.6, p.h ?? 2.2, p.d ?? 0.5), wood);
        body.position.y = (p.h ?? 2.2) / 2;
        g.add(body);
        const slats = new THREE.Mesh(new THREE.BoxGeometry((p.w ?? 1.6) - 0.12, 0.04, 0.04), dark);
        for (let i = 0; i < 4; i++) {
          const slat = slats.clone();
          slat.position.set(0, 0.45 + i * 0.45, (p.d ?? 0.5) / 2);
          g.add(slat);
        }
        this.addCollider(px, pz, p.w ?? 1.6, p.d ?? 0.5);
        this.blockedTiles.add(key(p.x, p.z));
      } else if (p.kind === "piano") {
        const body = new THREE.Mesh(new THREE.BoxGeometry(p.w ?? 2.2, p.h ?? 1.1, p.d ?? 1.1), dark);
        body.position.y = (p.h ?? 1.1) / 2;
        g.add(body);
        const keys = new THREE.Mesh(new THREE.BoxGeometry((p.w ?? 2.2) - 0.2, 0.06, 0.3), bone);
        keys.position.set(0, (p.h ?? 1.1) + 0.02, 0.34);
        g.add(keys);
        this.addCollider(px, pz, p.w ?? 2.2, p.d ?? 1.1);
        this.blockedTiles.add(key(p.x, p.z));
      } else if (p.kind === "plant") {
        const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.24, 0.44, 8), wood);
        pot.position.y = 0.22;
        g.add(pot);
        const leaves = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.3, 6), new THREE.MeshLambertMaterial({ color: 0x233c33 }));
        leaves.position.y = 1.05;
        g.add(leaves);
        this.addCollider(px, pz, 0.7, 0.7);
        this.blockedTiles.add(key(p.x, p.z));
      } else {
        const w = p.w ?? 1.6;
        const d = p.d ?? 1;
        const h = p.h ?? 0.85;
        const body = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), p.kind === "sofa" ? cloth : wood);
        body.position.y = h / 2;
        g.add(body);
        if (p.kind === "sofa") {
          const back = new THREE.Mesh(new THREE.BoxGeometry(w, h * 0.8, 0.24), cloth);
          back.position.set(0, h * 0.9, -d / 2 + 0.1);
          g.add(back);
        }
        if (p.kind === "counter" || p.kind === "table" || p.kind === "desk") {
          const top = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.06, d + 0.08), bone);
          top.position.y = h + 0.02;
          g.add(top);
        }
        this.addCollider(px, pz, w, d);
        this.blockedTiles.add(key(p.x, p.z));
      }
      this.group.add(g);
    }
  }

  private addCollider(x: number, z: number, w: number, d: number) {
    this.addBox({ minX: x - w / 2, maxX: x + w / 2, minZ: z - d / 2, maxZ: z + d / 2 });
  }

  /** File a collider by the grid cells it touches, so lookups stay local. */
  private addBox(b: Box) {
    this.boxes.push(b);
    const cx0 = Math.floor(b.minX / CELL);
    const cx1 = Math.floor(b.maxX / CELL);
    const cz0 = Math.floor(b.minZ / CELL);
    const cz1 = Math.floor(b.maxZ / CELL);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const k = cellKey(cx, cz);
        const list = this.grid.get(k);
        if (list) list.push(b);
        else this.grid.set(k, [b]);
      }
    }
  }

  private boxesAt(x: number, z: number) {
    return this.grid.get(cellKey(Math.floor(x / CELL), Math.floor(z / CELL)));
  }

  // ── doors at every neck ───────────────────────────────────────
  private buildDoors() {
    const frameMat = new THREE.MeshLambertMaterial({ color: 0x4a2a52 });
    const slabMat = new THREE.MeshLambertMaterial({ color: 0x5a3160 });
    for (const [x, z] of NECKS) {
      const horizontal = this.floors.has(key(x - 1, z)) && this.floors.has(key(x + 1, z));
      const px = worldX(x);
      const pz = worldZ(z);
      const g = new THREE.Group();
      g.position.set(px, 0, pz);
      g.rotation.y = horizontal ? 0 : Math.PI / 2;

      const jambA = new THREE.Mesh(new THREE.BoxGeometry(0.14, WALL_H, 0.5), frameMat);
      jambA.position.set(-TILE / 2 + 0.07, WALL_H / 2, 0);
      const jambB = jambA.clone();
      jambB.position.x = TILE / 2 - 0.07;
      const lintel = new THREE.Mesh(new THREE.BoxGeometry(TILE, 0.24, 0.5), frameMat);
      lintel.position.y = WALL_H - 0.12;
      g.add(jambA, jambB, lintel);

      const hinged = new THREE.Group();
      hinged.position.x = -TILE / 2 + 0.1;
      const slab = new THREE.Mesh(new THREE.BoxGeometry(TILE - 0.24, WALL_H - 0.3, 0.12), slabMat);
      slab.position.x = (TILE - 0.24) / 2;
      slab.position.y = (WALL_H - 0.3) / 2;
      hinged.add(slab);
      g.add(hinged);
      this.group.add(g);

      this.doors.push({
        id: `door-${x}-${z}`,
        x: px,
        z: pz,
        yaw: g.rotation.y,
        hinged,
        open: true,
        timer: 0,
      });
      hinged.rotation.y = -Math.PI / 2.1;
    }
  }

  // ── light fixtures ────────────────────────────────────────────
  // Every point light costs a per-fragment loop in the forward renderer, so
  // the house keeps a handful of dim ones and leaves the rest to the torch.
  private buildLights() {
    const spots: [number, number, number, number][] = [
      [15.5, 5, 0x8a4fd0, 34], // grand hall
      [15, 10, 0x6f3aa8, 22], // north hall
      [19, 23, 0x9a6ad8, 20], // foyer
      [8, 19.5, 0x6f3aa8, 13], // south hall
      [10, 22, 0x8a4fd0, 18], // dining
      [19.5, 15, 0x7b2cbf, 16], // kitchen
      [4.5, 15, 0x8a4fd0, 14], // bedroom
      [26, 23, 0x5b2a80, 16], // cellar
    ];
    const bulbGeo = new THREE.SphereGeometry(0.11, 6, 5);
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xe6ccff });
    const bulbs = new THREE.InstancedMesh(bulbGeo, bulbMat, spots.length);
    const m = new THREE.Matrix4();
    spots.forEach(([tx, tz, color, power], i) => {
      const light = new THREE.PointLight(color, power, 19, 2);
      light.position.set(worldX(tx), WALL_H - 0.5, worldZ(tz));
      this.group.add(light);
      bulbs.setMatrixAt(i, m.makeTranslation(light.position.x, light.position.y, light.position.z));
    });
    bulbs.instanceMatrix.needsUpdate = true;
    this.group.add(bulbs);
  }

  private collectInteractables() {
    for (const spot of this.hideSpots) {
      this.interactables.push({
        kind: "hide",
        x: spot.x,
        z: spot.z,
        label: spot.kind === "curtain" ? "Hide behind the curtain" : spot.kind === "bed" ? "Hide under the bed" : "Hide in the wardrobe",
        ref: spot,
      });
    }
    for (const [x, z] of PROPS.filter((p) => p.kind === "toilet").map((p) => [p.x, p.z] as [number, number])) {
      this.interactables.push({
        kind: "toilet",
        x: worldX(x),
        z: worldZ(z),
        label: "Flush the toilet",
      });
    }
    for (const door of this.doors) {
      this.interactables.push({ kind: "door", x: door.x, z: door.z, label: "Slam the door", ref: door });
    }
    this.interactables.push({
      kind: "fusebox",
      x: this.fuseBoxPos.x,
      z: this.fuseBoxPos.y,
      label: "Open the fuse box",
    });
    this.interactables.push({
      kind: "exit",
      x: this.exitPos.x,
      z: this.exitPos.y,
      label: "The front door",
    });
  }

  // ── queries ───────────────────────────────────────────────────
  spaceLabelAt(x: number, z: number) {
    const s = this.spaceOf.get(key(toTile(x), toTile(z)));
    return s?.label ?? "the dark";
  }

  walkableTile(x: number, z: number) {
    return this.floors.has(key(x, z)) && !this.blockedTiles.has(key(x, z));
  }

  walkableWorld(x: number, z: number) {
    return this.walkableTile(toTile(x), toTile(z));
  }

  /** Push a circle out of every wall and prop it overlaps. */
  resolve(pos: THREE.Vector3, radius: number) {
    const r2 = radius * radius;
    for (let pass = 0; pass < 2; pass++) {
      const cx = Math.floor(pos.x / CELL);
      const cz = Math.floor(pos.z / CELL);
      let hit = false;
      // a circle this small can only touch boxes filed in this cell or beside
      // it; duplicate boxes across cells are harmless, the second push is a no-op
      for (let ox = -1; ox <= 1; ox++) {
        for (let oz = -1; oz <= 1; oz++) {
          const boxes = this.grid.get(cellKey(cx + ox, cz + oz));
          if (!boxes) continue;
          for (const b of boxes) {
            const bx = THREE.MathUtils.clamp(pos.x, b.minX, b.maxX);
            const bz = THREE.MathUtils.clamp(pos.z, b.minZ, b.maxZ);
            const dx = pos.x - bx;
            const dz = pos.z - bz;
            const d2 = dx * dx + dz * dz;
            if (d2 >= r2) continue;
            hit = true;
            if (d2 > 1e-6) {
              const d = Math.sqrt(d2);
              pos.x = bx + (dx / d) * radius;
              pos.z = bz + (dz / d) * radius;
            } else {
              // centre inside the box: eject on the shallowest face
              const left = Math.abs(pos.x - b.minX);
              const right = Math.abs(b.maxX - pos.x);
              const near = Math.abs(pos.z - b.minZ);
              const far = Math.abs(b.maxZ - pos.z);
              const m = Math.min(left, right, near, far);
              if (m === left) pos.x = b.minX - radius;
              else if (m === right) pos.x = b.maxX + radius;
              else if (m === near) pos.z = b.minZ - radius;
              else pos.z = b.maxZ + radius;
            }
          }
        }
      }
      if (!hit) return;
    }
  }

  /** Line of sight between two world points, blocked by wall boxes. */
  lineOfSight(ax: number, az: number, bx: number, bz: number) {
    const steps = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.25);
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const x = ax + (bx - ax) * t;
      const z = az + (bz - az) * t;
      const boxes = this.boxesAt(x, z);
      if (!boxes) continue;
      for (const b of boxes) {
        if (x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ) return false;
      }
    }
    return true;
  }

  /** A* over the tile grid, on a flat id array and a binary heap. */
  findPath(fromX: number, fromZ: number, toX: number, toZ: number): THREE.Vector2[] {
    const sx = toTile(fromX);
    const sz = toTile(fromZ);
    const tx = toTile(toX);
    const tz = toTile(toZ);
    if (!this.floors.has(key(tx, tz))) return [];

    const N = 64 * 32;
    const id = (x: number, z: number) => (z << 6) | x;
    const start = id(sx, sz);
    const goal = id(tx, tz);
    const g = new Float32Array(N).fill(Infinity);
    const f = new Float32Array(N).fill(Infinity);
    const came = new Int32Array(N).fill(-1);
    const closed = new Uint8Array(N);
    const heap: number[] = [start];
    g[start] = 0;
    f[start] = Math.abs(tx - sx) + Math.abs(tz - sz);

    // binary heap ordered by f; no string keys, no linear scans
    const up = (i: number) => {
      while (i > 0) {
        const parent = (i - 1) >> 1;
        if (f[heap[parent]] <= f[heap[i]]) break;
        [heap[parent], heap[i]] = [heap[i], heap[parent]];
        i = parent;
      }
    };
    const down = (i: number) => {
      for (;;) {
        const l = i * 2 + 1;
        const r = l + 1;
        let best = i;
        if (l < heap.length && f[heap[l]] < f[heap[best]]) best = l;
        if (r < heap.length && f[heap[r]] < f[heap[best]]) best = r;
        if (best === i) return;
        [heap[best], heap[i]] = [heap[i], heap[best]];
        i = best;
      }
    };

    while (heap.length) {
      const current = heap[0];
      heap[0] = heap[heap.length - 1];
      heap.pop();
      down(0);
      if (current === goal) {
        const path: THREE.Vector2[] = [];
        for (let cur = current; cur !== -1; cur = came[cur]) {
          path.push(new THREE.Vector2(worldX(cur & 63), worldZ(cur >> 6)));
        }
        return path.reverse();
      }
      if (closed[current]) continue;
      closed[current] = 1;
      const cx = current & 63;
      const cz = current >> 6;
      for (const [dx, dz] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const nx = cx + dx;
        const nz = cz + dz;
        const nk = id(nx, nz);
        if (closed[nk]) continue;
        const k = key(nx, nz);
        if (!this.floors.has(k)) continue;
        if (this.blockedTiles.has(k) && nk !== goal) continue;
        const tentative = g[current] + 1;
        if (tentative >= g[nk]) continue;
        came[nk] = current;
        g[nk] = tentative;
        f[nk] = tentative + Math.abs(tx - nx) + Math.abs(tz - nz);
        heap.push(nk);
        up(heap.length - 1);
      }
    }
    return [];
  }

  /** Floor tiles Pearl may wander to, indexed once at build time. */
  private indexWalkable() {
    for (const k of this.floors) {
      if (this.blockedTiles.has(k)) continue;
      const [x, z] = k.split(",").map(Number);
      const tile: [number, number] = [x, z];
      this.walkable.push(tile);
      const space = this.spaceOf.get(k)?.id;
      if (!space) continue;
      const list = this.spaceTiles.get(space);
      if (list) list.push(tile);
      else this.spaceTiles.set(space, [tile]);
    }
  }

  randomFloorTile(spaceId?: string): [number, number] {
    const list = (spaceId ? this.spaceTiles.get(spaceId) : this.walkable) ?? this.walkable;
    if (!list.length) return [toTile(this.playerSpawn.x), toTile(this.playerSpawn.y)];
    return list[Math.floor(Math.random() * list.length)];
  }

  roomCenter(spaceId: string): THREE.Vector2 {
    const space = SPACES.find((s) => s.id === spaceId)!;
    const [x0, z0, x1, z1] = space.rects[0];
    return new THREE.Vector2(worldX((x0 + x1) / 2), worldZ((z0 + z1) / 2));
  }
}
