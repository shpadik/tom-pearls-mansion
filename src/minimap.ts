import type { Mansion } from "./world";
import { TILE } from "./world";

/**
 * A small plan of the house drawn from the same tile data the walls come from,
 * so it can never drift out of sync with the real floor plan.
 *
 * Shows the rooms, the way you are facing, your friends, the fuse box and the
 * front door — never Pearl.
 */

const CELL = 10;

function brighten(tint: number, lift: number) {
  const r = Math.min(255, ((tint >> 16) & 255) * 2.1 + lift);
  const g = Math.min(255, ((tint >> 8) & 255) * 2.1 + lift);
  const b = Math.min(255, (tint & 255) * 2.1 + lift);
  return `rgb(${r | 0} ${g | 0} ${b | 0})`;
}

interface Cell {
  x: number;
  y: number;
  fill: string;
  blocked: boolean;
}

export class Minimap {
  private ctx: CanvasRenderingContext2D;
  private cells: Cell[] = [];
  private minX = 0;
  private minZ = 0;
  private offsetX = 0;
  private offsetY = 0;
  /** what the plan ended up as; handy when the map looks wrong */
  readonly info = { planW: 0, planH: 0, tiles: 0, draws: 0 };

  constructor(
    private canvas: HTMLCanvasElement,
    mansion: Mansion
  ) {
    this.ctx = canvas.getContext("2d")!;

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const k of mansion.floors) {
      const [x, z] = k.split(",").map(Number);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    this.minX = minX;
    this.minZ = minZ;

    const w = (maxX - minX + 1) * CELL;
    const h = (maxZ - minZ + 1) * CELL;

    this.info.planW = w;
    this.info.planH = h;
    this.info.tiles = mansion.floors.size;

    for (const k of mansion.floors) {
      const [x, z] = k.split(",").map(Number);
      const space = mansion.spaceOf.get(k);
      this.cells.push({
        x: (x - minX) * CELL,
        y: (z - minZ) * CELL,
        fill: brighten(space?.tint ?? 0x2a1a33, 10),
        blocked: mansion.blockedTiles.has(k),
      });
    }

    // the canvas is square; centre the plan inside it
    this.canvas.width = Math.max(w, h) + CELL * 2;
    this.canvas.height = this.canvas.width;
    this.ctx = canvas.getContext("2d")!;
    this.offsetX = (this.canvas.width - w) / 2;
    this.offsetY = (this.canvas.height - h) / 2;
  }

  private tx(x: number) {
    return this.offsetX + (x / TILE - this.minX) * CELL;
  }

  private tz(z: number) {
    return this.offsetY + (z / TILE - this.minZ) * CELL;
  }

  draw(
    px: number,
    pz: number,
    yaw: number,
    friends: { x: number; z: number; hidden: boolean }[],
    fuseBox: { x: number; z: number },
    exit: { x: number; z: number }
  ) {
    const ctx = this.ctx;
    this.info.draws++;
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);

    for (const cell of this.cells) {
      ctx.fillStyle = cell.fill;
      ctx.fillRect(this.offsetX + cell.x, this.offsetY + cell.y, CELL, CELL);
    }
    ctx.fillStyle = "rgba(6, 2, 10, 0.42)";
    for (const cell of this.cells) {
      if (cell.blocked) ctx.fillRect(this.offsetX + cell.x, this.offsetY + cell.y, CELL, CELL);
    }

    // a soft edge so the plan reads against the dark
    ctx.strokeStyle = "rgba(199, 125, 255, 0.35)";
    ctx.lineWidth = 1;
    ctx.strokeRect(this.offsetX + 0.5, this.offsetY + 0.5, this.info.planW - 1, this.info.planH - 1);

    // the fuse box, then the front door
    ctx.fillStyle = "rgba(255, 214, 140, 0.9)";
    ctx.fillRect(this.tx(fuseBox.x) - 2, this.tz(fuseBox.z) - 2, 4, 4);
    ctx.fillStyle = "rgba(150, 255, 200, 0.85)";
    ctx.fillRect(this.tx(exit.x) - 4, this.tz(exit.z) - 2, 8, 4);

    for (const friend of friends) {
      ctx.beginPath();
      ctx.arc(this.tx(friend.x), this.tz(friend.z), 3, 0, Math.PI * 2);
      if (friend.hidden) {
        ctx.strokeStyle = "rgba(239, 230, 210, 0.55)";
        ctx.lineWidth = 1;
        ctx.stroke();
      } else {
        ctx.fillStyle = "rgba(126, 240, 212, 0.95)";
        ctx.fill();
      }
    }

    // you: a wedge pointing where you look
    const x = this.tx(px);
    const z = this.tz(pz);
    const fx = -Math.sin(yaw);
    const fz = -Math.cos(yaw);
    ctx.beginPath();
    ctx.moveTo(x + fx * 7, z + fz * 7);
    ctx.lineTo(x - fx * 4 - fz * 4, z - fz * 4 + fx * 4);
    ctx.lineTo(x - fx * 4 + fz * 4, z - fz * 4 - fx * 4);
    ctx.closePath();
    ctx.fillStyle = "#f4ecdb";
    ctx.fill();
    ctx.strokeStyle = "rgba(11, 5, 16, 0.8)";
    ctx.lineWidth = 1;
    ctx.stroke();
  }
}
