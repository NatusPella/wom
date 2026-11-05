// Interpolated view for guests: the host sends 20 snapshots per second, the
// screen refreshes 60 times. Rendering the newest snapshot as-is makes every
// moving thing jerk, so the guest buffers snapshots and renders slightly in the
// past, blended between the two that bracket that moment.
//
// The kernel already provides SnapshotBuffer<T> (net/interp.ts); this module
// supplies the game part the kernel stays ignorant of: what is in a snapshot
// and how to blend two of them.
//
// Nothing here simulates: it is a read-only projection of what the host said.

import { SnapshotBuffer } from '../net/interp.ts';
import { decodeSnapshot, type AnimalState, type BushState, type PlayerState, type Snapshot } from './state.ts';

/** Angles are stored in centiradians; the shortest way round is what matters. */
const TURN = Math.PI * 200;

export interface ViewPlayer {
  slot: number;
  x: number;
  z: number;
  y: number;
  yaw: number;
  pitch: number;
  health: number;
  hunger: number;
  thirst: number;
  alive: boolean;
  /** 0..WET_MAX; a guest draws another player's wet clothes too (#27). */
  wetness: number;
}

export interface ViewAnimal {
  id: number;
  species: number;
  x: number;
  z: number;
  /** Hoogte boven de grond in cm (#71); 0 voor dieren die lopen. */
  y: number;
  yaw: number;
  action: number;
}

export interface ViewBush {
  id: number;
  /** PlantKind: a berry bush or a mushroom (#36). */
  kind: number;
  x: number;
  z: number;
  berries: number;
}

export interface ViewFrame {
  players: ViewPlayer[];
  animals: ViewAnimal[];
  bushes: ViewBush[];
}

function blendAngle(a: number, b: number, t: number): number {
  let diff = (b - a) % TURN;
  if (diff > TURN / 2) diff -= TURN;
  if (diff < -TURN / 2) diff += TURN;
  return a + diff * t;
}

function blendPlayer(a: PlayerState, b: PlayerState, t: number): ViewPlayer {
  return {
    slot: b.slot,
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    y: a.y + (b.y - a.y) * t,
    yaw: blendAngle(a.yaw, b.yaw, t),
    pitch: blendAngle(a.pitch, b.pitch, t),
    // Needs and health change slowly: the newest value is the truthful one.
    health: b.health,
    hunger: b.hunger,
    thirst: b.thirst,
    alive: b.alive,
    // Wetness jumps rather than blends: it is a slow state (seconds), so a
    // straight copy cannot flicker, and blending it would invent a value the sim
    // never produced.
    wetness: b.wetness,
  };
}

function blendAnimal(a: AnimalState, b: AnimalState, t: number): ViewAnimal {
  return {
    id: b.id,
    species: b.species,
    x: a.x + (b.x - a.x) * t,
    z: a.z + (b.z - a.z) * t,
    y: a.y + (b.y - a.y) * t,
    yaw: blendAngle(a.yaw, b.yaw, t),
    // Actions are discrete; taking the newer one keeps the pose in step with
    // the position rather than one snapshot behind.
    action: b.action,
  };
}

/** Entities keyed by id, so a snapshot that appears mid-stream still blends. */
function byId<T extends { id: number }>(list: T[]): Map<number, T> {
  const map = new Map<number, T>();
  for (const item of list) map.set(item.id, item);
  return map;
}

function buildFrame(a: Snapshot, b: Snapshot, t: number): ViewFrame {
  const playersA = new Map(a.players.map((p) => [p.slot, p]));
  const animalsA = byId(a.animals);

  const players: ViewPlayer[] = [];
  for (const player of b.players) {
    const before = playersA.get(player.slot);
    players.push(before ? blendPlayer(before, player, t) : toViewPlayer(player));
  }

  const animals: ViewAnimal[] = [];
  for (const animal of b.animals) {
    const before = animalsA.get(animal.id);
    animals.push(before ? blendAnimal(before, animal, t) : toViewAnimal(animal));
  }

  // A berry count is not a position: no blending, just the newest truth.
  const bushes: ViewBush[] = b.bushes.map((bush) => ({
    id: bush.id,
    kind: bush.kind,
    x: bush.x,
    z: bush.z,
    berries: bush.berries,
  }));

  return { players, animals, bushes };
}

function toViewPlayer(p: PlayerState): ViewPlayer {
  return { slot: p.slot, x: p.x, z: p.z, y: p.y, yaw: p.yaw, pitch: p.pitch, health: p.health, hunger: p.hunger, thirst: p.thirst, alive: p.alive, wetness: p.wetness };
}

function toViewAnimal(a: AnimalState): ViewAnimal {
  return { id: a.id, species: a.species, x: a.x, z: a.z, y: a.y, yaw: a.yaw, action: a.action };
}

export class InterpolatedView {
  /** How far behind the newest snapshot we render: one snapshot interval plus
      jitter headroom. 20 Hz means 50 ms per snapshot. */
  readonly delay: number;
  private buffer = new SnapshotBuffer<Snapshot>();
  private last: ViewFrame | null = null;

  constructor(delay = 0.1) {
    this.delay = delay;
  }

  /** Feed a received snapshot payload; `at` is the local clock when it landed. */
  feed(bytes: Uint8Array, at: number): boolean {
    const snap = decodeSnapshot(bytes);
    if (!snap) return false;
    this.buffer.feed(snap.tick, at, snap);
    return true;
  }

  /** The frame to render at local time `now`, or null while still filling up. */
  sample(now: number): ViewFrame | null {
    const pair = this.buffer.sample(now, this.delay);
    if (!pair) {
      // Before the first blend is possible, falling back to the newest frame
      // beats a frozen or empty world; after a stall, the same holds.
      return this.last ?? this.newestFrame();
    }
    const frame = buildFrame(pair.a, pair.b, pair.t);
    this.last = frame;
    return frame;
  }

  get size(): number {
    return this.buffer.size;
  }

  private newestFrame(): ViewFrame | null {
    const snap = this.buffer.newest;
    return snap ? buildFrame(snap, snap, 0) : null;
  }
}


