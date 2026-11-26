import * as THREE from "three";
import type { Mansion, HideSpot } from "./world";

export interface MoveInput {
  forward: number;
  right: number;
  sprint: boolean;
  crouch: boolean;
  lookX: number;
  lookY: number;
}

const WALK = 2.75;
const RUN = 4.35;
const CROUCH = 1.5;
const EYE = 1.66;
const CROUCH_EYE = 1.02;
const RADIUS = 0.36;
/** torch strength; high values bleach every wall the beam touches */
export const TORCH = 42;
export const TORCH_HIDDEN = 8;
export const TORCH_DOWNED = 4;

export class Player {
  readonly pos = new THREE.Vector3();
  readonly camera: THREE.PerspectiveCamera;
  readonly flashlight: THREE.SpotLight;
  yaw = 0;
  pitch = 0;
  stamina = 1;
  sprinting = false;
  crouching = false;
  hiddenIn: HideSpot | null = null;
  downed = false;
  downTimer = 0;
  private bob = 0;
  private stepAccum = 0;
  private wasHidden = false;
  private flashTarget: THREE.Object3D;

  constructor(camera: THREE.PerspectiveCamera, spawn: THREE.Vector2) {
    this.camera = camera;
    this.pos.set(spawn.x, 0, spawn.y);
    this.yaw = Math.PI;
    this.flashTarget = new THREE.Object3D();
    this.flashlight = new THREE.SpotLight(0xe8dcff, TORCH, 26, 0.62, 0.55, 1.15);
    this.flashlight.castShadow = false;
    this.flashlight.target = this.flashTarget;
    camera.add(this.flashlight);
    camera.add(this.flashTarget);
    this.flashTarget.position.set(0, -0.15, -6);
  }

  look(dx: number, dy: number) {
    this.yaw -= dx;
    this.pitch = THREE.MathUtils.clamp(this.pitch - dy, -1.32, 1.32);
  }

  hide(spot: HideSpot | null) {
    this.hiddenIn = spot;
    if (spot) {
      this.pos.x = spot.x;
      this.pos.z = spot.z;
    }
  }

  update(dt: number, input: MoveInput, world: Mansion) {
    const wantSprint = input.sprint && !input.crouch && this.stamina > 0.02 && !this.downed;
    const moveMag = Math.hypot(input.forward, input.right);
    this.sprinting = wantSprint && moveMag > 0.1;

    if (this.sprinting) {
      this.stamina = Math.max(0, this.stamina - dt / 5.4);
    } else {
      this.stamina = Math.min(1, this.stamina + dt / 3.9);
    }
    this.crouching = input.crouch && !this.sprinting;

    if (!this.hiddenIn && !this.downed && moveMag > 0.001) {
      const speed = this.sprinting ? RUN : this.crouching ? CROUCH : WALK;
      const sin = Math.sin(this.yaw);
      const cos = Math.cos(this.yaw);
      const dx = input.forward * -sin + input.right * cos;
      const dz = input.forward * -cos - input.right * sin;
      const len = Math.hypot(dx, dz) || 1;
      this.pos.x += (dx / len) * speed * dt;
      this.pos.z += (dz / len) * speed * dt;
      world.resolve(this.pos, RADIUS);

      this.bob += dt * (this.sprinting ? 13 : this.crouching ? 5 : 8);
      this.stepAccum += dt * (this.sprinting ? 2.5 : this.crouching ? 0.9 : 1.6);
    } else {
      this.bob += dt * 1.1;
    }

    const eye = this.crouching ? CROUCH_EYE : EYE;
    const bobY = Math.sin(this.bob) * (this.sprinting ? 0.05 : 0.022);
    const bobX = Math.cos(this.bob * 0.5) * (this.sprinting ? 0.022 : 0.01);
    this.camera.position.set(this.pos.x + bobX * 0.2, eye + bobY, this.pos.z);
    this.camera.rotation.set(this.pitch, this.yaw, this.sprinting ? Math.sin(this.bob * 0.5) * 0.012 : 0, "YXZ");

    // hiding pulls the camera into the furniture and dims the torch
    if (this.hiddenIn) {
      this.camera.position.y = eye - 0.28;
      this.flashlight.intensity = TORCH_HIDDEN;
    } else {
      this.flashlight.intensity = this.downed ? TORCH_DOWNED : TORCH;
    }
    this.wasHidden = Boolean(this.hiddenIn);
  }

  consumeStep(): boolean {
    if (this.stepAccum >= 1) {
      this.stepAccum = 0;
      return true;
    }
    return false;
  }

  get isMoving() {
    return true;
  }

  wasHiding() {
    return this.wasHidden;
  }
}
