// Precipitation as plain numbers: a box of falling points that follows the
// camera. Pure — no THREE, no DOM, no clock — so it can be tested headless and
// so the renderer has nothing to decide.
//
// ADR 0005 puts weather *effects* in the render layer: they change no game rule,
// never enter the sim, and never cross the wire. This file is the arithmetic
// half of that; `render-three.ts` is the half that uploads it to the GPU.

import type { V3 } from '../contracts/world-provider.ts';

export type PrecipitationKind = 'geen' | 'regen' | 'sneeuw';

/** How one kind behaves. Deliberately only numbers the eye can tell apart. */
export interface PrecipProfile {
  /** Downward speed in metres per second. */
  fall: number;
  /** Sideways drift in metres per second. */
  drift: number;
  /** Sway amplitude for the sideways motion, in metres (snow wanders, rain does not). */
  sway: number;
  /** Sway speed in radians per second. */
  swayRate: number;
}

export const PROFILES: Record<'regen' | 'sneeuw', PrecipProfile> = {
  regen: { fall: 18, drift: 1.2, sway: 0, swayRate: 0 },
  sneeuw: { fall: 1.6, drift: 0.5, sway: 0.9, swayRate: 1.7 },
};

/** The volume the particles live in, relative to the camera. */
export interface PrecipBox {
  /** Half-width in X and Z. */
  radius: number;
  /** How far above the camera particles start. */
  up: number;
  /** How far below the camera they are recycled. */
  down: number;
}

export const DEFAULT_BOX: PrecipBox = { radius: 14, up: 9, down: 3 };

/** Deterministic PRNG: the same seed gives the same box, so tests can compare. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class Precipitation {
  /** x,y,z per particle. Three floats per particle, ready for the GPU. */
  readonly positions: Float32Array;
  /** 0..1 phase per particle, so they do not all sway in step. */
  private readonly phase: Float32Array;
  /** Per-particle speed variation in [0.8, 1.2]: a sheet of identical drops reads as fake. */
  private readonly speed: Float32Array;
  private readonly count: number;
  private elapsed = 0;
  private kind: PrecipitationKind = 'geen';
  private intensity = 0;

  constructor(count: number, seed = 1, box: PrecipBox = DEFAULT_BOX) {
    this.count = Math.max(0, Math.floor(count));
    this.box = box;
    this.positions = new Float32Array(this.count * 3);
    this.phase = new Float32Array(this.count);
    this.speed = new Float32Array(this.count);
    const rand = mulberry32(seed);
    for (let i = 0; i < this.count; i++) {
      this.positions[i * 3] = (rand() * 2 - 1) * box.radius;
      this.positions[i * 3 + 1] = (rand() * 2 - 1) * ((box.up + box.down) / 2);
      this.positions[i * 3 + 2] = (rand() * 2 - 1) * box.radius;
      this.phase[i] = rand() * Math.PI * 2;
      this.speed[i] = 0.8 + rand() * 0.4;
    }
  }

  readonly box: PrecipBox;

  /** How many particles the current intensity shows. */
  get visible(): number {
    if (this.kind === 'geen' || this.intensity <= 0) return 0;
    return Math.min(this.count, Math.round(this.count * this.intensity));
  }

  /** What is falling right now; 'geen' parks the whole box. */
  setKind(kind: PrecipitationKind, intensity: number): void {
    this.kind = kind;
    this.intensity = Math.min(1, Math.max(0, intensity));
  }

  /**
   * Advance by `dt` and keep the box around `center`.
   *
   * Particles are addressed relative to the box, not in world space: falling
   * past the floor sends a particle back to the top instead of respawning it,
   * so a moving camera drags the whole field along with it and nothing pops in.
   */
  step(dt: number, center: V3): void {
    if (this.kind === 'geen' || dt <= 0) return;
    const profile = PROFILES[this.kind];
    const { radius, up, down } = this.box;
    const span = up + down;
    this.elapsed += dt;

    for (let i = 0; i < this.count; i++) {
      const s = this.speed[i];
      const down1 = profile.fall * s * dt;
      const i3 = i * 3;

      let y = this.positions[i3 + 1] - down1;
      if (y < -down) y += span;

      const sway = profile.sway === 0
        ? 0
        : Math.sin(this.elapsed * profile.swayRate * s + this.phase[i]) * profile.sway * dt;
      let x = this.positions[i3] + profile.drift * s * dt + sway;
      let z = this.positions[i3 + 2];

      // Wrap in the horizontal plane instead of dropping particles at the edge:
      // an invisible wall at the box border is very visible when you walk.
      if (x > radius) x -= radius * 2;
      else if (x < -radius) x += radius * 2;
      if (z > radius) z -= radius * 2;
      else if (z < -radius) z += radius * 2;

      this.positions[i3] = x;
      this.positions[i3 + 1] = y;
      this.positions[i3 + 2] = z;
    }

    this.center = { x: center.x, y: center.y, z: center.z };
  }

  /** Where the box currently sits; the renderer adds this to every particle. */
  center: V3 = { x: 0, y: 0, z: 0 };
}
