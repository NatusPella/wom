// The sim's state and its two byte formats:
//
//  - snapshot: a delta sent to guests at 20 Hz (players, animals, bushes, fires,
//    blocks, and only the terrain nodes that changed since the previous
//    snapshot).
//  - serialize: the full world (seed, the sparse terrain deltas, all entities,
//    the PRNG cursor) used for the disk save AND for late join / resync. Since
//    #118 there is no heightmap in here: the terrain is regenerated from the
//    seed and the deltas, which is what makes the world endless and the save
//    proportional to what the player changed (ADR 0013).
//
// Every stored value is an integer in a fixed unit (centimetres, milli-need,
// centiradians), which makes serialize -> deserialize bit-identical and keeps
// the host and its guests in exact agreement. Pure: bytes in, bytes out.

import { Reader, Writer } from './codec.ts';
import { legacyBaseHeightAt } from './terrain-data.ts';
import { LEGACY_WORLD_CELLS } from './scale.ts';
import type { LegacyIsland } from './terrain-world.ts';
import type { TerrainDelta, TerrainNode } from './terrain-delta.ts';

export const STATE_VERSION = 14;
/**
 * Older formats stay readable. A save is a player's world; adding a field must
 * never make it vanish from the menu.
 *
 *  - v1 had no horizontal velocity (#25).
 *  - v2 had no wet clothes and no fires (#27, #28).
 *  - v3 gave a fire a one-byte count and a one-byte id, so a world with 256
 *    live fires silently lost them all. v4 gives both two bytes (#29).
 *  - v4 had only berry bushes; v5 gives a plant a kind, so autumn can grow
 *    mushrooms (#36).
 *  - v5 had no tools; v6 gives a player a carried tool (#38).
 *  - v6 had no building; v7 adds placed blocks (#39).
 *  - v7 had no hotbar; v8 gives a player a chosen hotbar slot (#70).
 *  - v8 had no tool wear; v9 adds the remaining uses of the tool (#69).
 *  - v9 had no height for animals; v10 gives a flying animal a height (#71).
 *  - v10 had no meat; v11 gives the player meat from a hunt (#72).
 *  - v11 had a 96-cell world; v12 widens it to 192 (#75), so block cells and
 *    terrain-delta nodes travel as u16 instead of u8.
 *  - v12 carried the whole 193 x 193 heightmap. v13 (#118, ADR 0013) replaces
 *    it with seed + sparse deltas, so the world is endless and a save only
 *    grows with what the player actually changed. Grid cells and world
 *    positions become unbounded (i32); an old v12 heightmap is read back as
 *    deltas against the generated base terrain, so those saves still open.
 *
 * The reader is therefore "present since vN" per field, not one branch per
 * version: a fourth field later only touches its own line.
 */
const STATE_VERSION_MIN = 1;

/** Needs run 0 (sated) .. NEED_MAX (desperate). */
export const NEED_MAX = 1000;
/** Health runs 0..100. */
export const HEALTH_MAX = 100;

export interface PlayerState {
  slot: number;
  /** Position in centimetres (x, z) and height above the ground in cm (y). */
  x: number;
  z: number;
  y: number;
  /** Vertical velocity in cm/s. */
  vy: number;
  /** Look direction in centiradians. */
  yaw: number;
  pitch: number;
  health: number;
  hunger: number;
  thirst: number;
  alive: boolean;
  onGround: boolean;
  /**
   * Horizontal velocity in cm/s. Momentum, not a position: on a wet day the
   * player keeps going for a moment after he lets go, and a guest has to be
   * able to see that, so it is state that travels (#25).
   */
  vx: number;
  vz: number;
  /**
   * Wet clothes, 0 (bone dry) .. WET_MAX (soaked through). State, not a local
   * effect: a guest has to be as wet as the host says he is, or the same rain
   * would make him drier (#27).
   */
  wetness: number;
  /** Bundled wood, 0 .. WOOD_MAX; a fire costs FIRE_WOOD_COST (#28). */
  wood: number;
  /** Carried tool, a `Tool` value (#38): none or an axe. */
  tool: number;
  /** Chosen hotbar slot (#70): which block or tool is in the hand. */
  hotbar: number;
  /** Remaining uses of the carried tool (#69); 0 when there is no tool. */
  toolWear: number;
  /** Meat carried from a hunt (#72); eaten with USE. */
  meat: number;
}

export interface AnimalState {
  id: number;
  /** Index into SPECIES order, so the wire stays a byte. */
  species: number;
  x: number;
  z: number;
  /** Hoogte boven de grond in cm (#71); 0 voor dieren die lopen. */
  y: number;
  yaw: number;
  action: number;
  thirst: number;
  hunger: number;
  energy: number;
  /** Milliseconds until the next decision. */
  decideMs: number;
  /** Wander target, in centimetres; reseeded when reached. */
  targetX: number;
  targetZ: number;
  /** Steps at the current action, used to time out a futile action. */
  actionMs: number;
}

/**
 * What kind of plant stands here (#36). A wire value: 0 has to stay a berry bush
 * forever, because an older save's plants were all bushes.
 */
export const PlantKind = {
  BUSH: 0,
  MUSHROOM: 1,
  /** Een boom (#74): wereldstaat met hout. */
  TREE: 2,
  /** Een zaailing (#74) die na verloop van tijd een boom wordt. */
  SAPLING: 3,
} as const;
export type PlantKind = (typeof PlantKind)[keyof typeof PlantKind];

/**
 * A plant in the world. It is called "bush" throughout the codebase because that
 * is what it was before #36 added mushrooms; the `kind` decides what it grows and
 * what it looks like.
 */
export interface BushState {
  id: number;
  /** `PlantKind`: a berry bush or a mushroom (#36). */
  kind: number;
  x: number;
  z: number;
  berries: number;
  /** Milliseconds until the next berry regrows. */
  regrowMs: number;
}

/**
 * A fire in the world (#28). It stands somewhere and burns for a while, so it is
 * state that travels and is saved; what it looks like is the renderer's problem.
 */
export interface FireState {
  id: number;
  x: number;
  z: number;
  /** Milliseconds of burn left; 0 means out and the sim drops it. */
  remainingMs: number;
}

/**
 * A block a player put down (#39). It snaps to the terrain grid: `bx`/`bz` are
 * cell indices and `by` is the level above the ground, so no second coordinate
 * system is needed. One kind for now (ADR 0012).
 *
 * Since #118 the indices are unbounded: a block can stand anywhere the player
 * walks, not only inside the old 192-cell window.
 */
export interface BlockState {
  id: number;
  /** Cell index on the terrain grid. */
  bx: number;
  bz: number;
  /** Level above the ground: 0 is the first block on the ground. */
  by: number;
  kind: number;
}

export interface WorldState {
  seed: number;
  tick: number;
  players: PlayerState[];
  animals: AnimalState[];
  bushes: BushState[];
  fires: FireState[];
  blocks: BlockState[];
  /** The PRNG cursor, so a deserialized world continues identically. */
  rngState: number;
  /**
   * Old fixed-world region (#164, ADR 0014): saves from before the scale change
   * carry their 192 x 192 m island, where the old 0..8 m terrain rule applies.
   * New worlds have none.
   */
  legacyIsland?: LegacyIsland | null;
}

// ---- snapshot (delta) ------------------------------------------------------

/** Terrain nodes that changed since the last snapshot, plus the entity state. */
export interface Snapshot {
  tick: number;
  players: PlayerState[];
  animals: AnimalState[];
  bushes: BushState[];
  fires: FireState[];
  blocks: BlockState[];
  terrain: TerrainDelta;
}

export function encodeSnapshot(snap: Snapshot): Uint8Array {
  const w = new Writer(256);
  w.u8(STATE_VERSION);
  w.u32(snap.tick);

  w.u8(snap.players.length);
  for (const p of snap.players) writePlayer(w, p);

  w.u8(snap.animals.length);
  for (const a of snap.animals) writeAnimal(w, a);

  w.u8(snap.bushes.length);
  for (const b of snap.bushes) writeBush(w, b);

  w.u16(snap.fires.length);
  for (const f of snap.fires) writeFire(w, f);

  writeBlocks(w, snap.blocks);

  writeTerrainDelta(w, snap.terrain.nodes);
  return w.finish();
}

export function decodeSnapshot(bytes: Uint8Array): Snapshot | null {
  try {
    const r = new Reader(bytes);
    const version = r.u8();
    if (version < STATE_VERSION_MIN || version > STATE_VERSION) return null;
    const tick = r.u32();

    const players: PlayerState[] = [];
    const playerCount = r.u8();
    for (let i = 0; i < playerCount; i++) players.push(readPlayer(r, version));

    const animals: AnimalState[] = [];
    const animalCount = r.u8();
    for (let i = 0; i < animalCount; i++) animals.push(readAnimal(r, version));

    const bushes: BushState[] = [];
    const bushCount = r.u8();
    for (let i = 0; i < bushCount; i++) bushes.push(readBush(r, version));

    const fires: FireState[] = [];
    if (version >= 3) {
      const fireCount = readFireCount(r, version);
      for (let i = 0; i < fireCount; i++) fires.push(readFire(r, version));
    }

    const blocks = version >= 7 ? readBlocks(r, version) : [];

    const terrain = readTerrainDelta(r, version);
    if (terrain === null) return null;
    return { tick, players, animals, bushes, fires, blocks, terrain };
  } catch {
    // A truncated or corrupt snapshot must never break the frame loop: the
    // guest simply waits for the next one (20 Hz stream, best-effort).
    return null;
  }
}

// ---- serialize (full world) ------------------------------------------------

export function stateTick(bytes: Uint8Array): number | null {
  try {
    const r = new Reader(bytes);
    const version = r.u8();
    if (version < STATE_VERSION_MIN || version > STATE_VERSION) return null;
    r.u32();
    return r.u32();
  } catch {
    return null;
  }
}

/**
 * The full world as bytes: seed + the sparse terrain deltas + entities (#118).
 * No heightmap: the terrain is generated from the seed and only the nodes the
 * player changed travel, so the save is proportional to the edits.
 */
export function encodeState(state: WorldState, deltas: ReadonlyArray<TerrainNode>): Uint8Array {
  const w = new Writer(deltas.length * 9 + 512);
  w.u8(STATE_VERSION);
  w.u32(state.seed);
  w.u32(state.tick);
  w.u32(state.rngState);

  writeFullTerrainDeltas(w, deltas);
  // v14: the legacy island, if this world came from before ADR 0014.
  const legacy = state.legacyIsland ?? null;
  w.u8(legacy ? 1 : 0);
  if (legacy) {
    w.i32(legacy.x0);
    w.i32(legacy.z0);
    w.u16(legacy.size);
  }

  w.u8(state.players.length);  for (const p of state.players) writePlayer(w, p);

  w.u8(state.animals.length);
  for (const a of state.animals) writeAnimal(w, a);

  w.u8(state.bushes.length);
  for (const b of state.bushes) writeBush(w, b);

  w.u16(state.fires.length);
  for (const f of state.fires) writeFire(w, f);

  writeBlocks(w, state.blocks);

  return w.finish();
}

export function decodeState(bytes: Uint8Array): { state: WorldState; deltas: TerrainNode[] } | null {
  try {
    const r = new Reader(bytes);
    const version = r.u8();
    if (version < STATE_VERSION_MIN || version > STATE_VERSION) return null;
    const seed = r.u32();
    const tick = r.u32();
    const rngState = r.u32();

    // v13: the deltas themselves. Older versions: the fixed heightmap, turned
    // back into deltas against the generated base so the world is exactly the
    // one that was saved (migration, ADR 0013).
    const deltas = version >= 13 ? readTerrainDeltaNodes(r, version, true) : readLegacyHeightsAsDeltas(r, seed);
    if (deltas === null) return null;
    // v14: the legacy island follows the deltas. Every older save came from the
    // fixed 192 x 192 m world (ADR 0014), so it carries that island implicitly.
    const legacyIsland: LegacyIsland | null = version >= 14
      ? (r.u8() === 1 ? { x0: r.i32(), z0: r.i32(), size: r.u16() } : null)
      : { x0: 0, z0: 0, size: LEGACY_WORLD_CELLS };

    const players: PlayerState[] = [];
    const playerCount = r.u8();
    for (let i = 0; i < playerCount; i++) players.push(readPlayer(r, version));

    const animals: AnimalState[] = [];
    const animalCount = r.u8();
    for (let i = 0; i < animalCount; i++) animals.push(readAnimal(r, version));

    const bushes: BushState[] = [];
    const bushCount = r.u8();
    for (let i = 0; i < bushCount; i++) bushes.push(readBush(r, version));

    const fires: FireState[] = [];
    if (version >= 3) {
      const fireCount = readFireCount(r, version);
      for (let i = 0; i < fireCount; i++) fires.push(readFire(r, version));
    }

    const blocks = version >= 7 ? readBlocks(r, version) : [];

    return { state: { seed, tick, players, animals, bushes, fires, blocks, rngState, legacyIsland }, deltas };
  } catch {
    return null;
  }
}

// ---- field codecs ----------------------------------------------------------

function writePlayer(w: Writer, p: PlayerState): void {
  w.u8(p.slot);
  // v13: world positions are unbounded, so centimetres need i32 (#118).
  w.i32(p.x);
  w.i32(p.z);
  w.i16(p.y);
  w.i16(clampInt(p.vy, -32768, 32767));
  w.i16(p.yaw);
  w.i16(p.pitch);
  w.u8(p.health);
  w.u16(p.hunger);
  w.u16(p.thirst);
  w.u8((p.alive ? 1 : 0) | (p.onGround ? 2 : 0));
  // v2: the momentum that makes a wet day feel wet (#25).
  w.i16(clampInt(p.vx, -32768, 32767));
  w.i16(clampInt(p.vz, -32768, 32767));
  // v3: wet clothes and carried wood (#27, #28).
  w.u16(clampInt(p.wetness, 0, 0xffff));
  w.u8(clampInt(p.wood, 0, 0xff));
  // v6: the carried tool (#38). Appended last so a v5 reader is not shifted.
  w.u8(clampInt(p.tool, 0, 0xff));
  // v8: the chosen hotbar slot (#70).
  w.u8(clampInt(p.hotbar, 0, 0xff));
  // v9: the remaining uses of the tool (#69).
  w.u8(clampInt(p.toolWear, 0, 0xff));
  // v11: meat from a hunt (#72).
  w.u8(clampInt(p.meat, 0, 0xff));
}

function readPlayer(r: Reader, version: number): PlayerState {
  const slot = r.u8();
  // v13: i32 world centimetres; before that the old 192 m window fitted i16.
  const x = version >= 13 ? r.i32() : r.i16();
  const z = version >= 13 ? r.i32() : r.i16();
  const y = r.i16();
  const vy = r.i16();
  const yaw = r.i16();
  const pitch = r.i16();
  const health = r.u8();
  const hunger = r.u16();
  const thirst = r.u16();
  const flags = r.u8();
  // A v1 save stops here for this player: it starts at rest, which is right for
  // a world that was saved before anyone was sliding.
  const vx = version >= 2 ? r.i16() : 0;
  const vz = version >= 2 ? r.i16() : 0;
  const wetness = version >= 3 ? r.u16() : 0;
  const wood = version >= 3 ? r.u8() : 0;
  // Before v6 nobody carried a tool, which is the truth for that world.
  const tool = version >= 6 ? r.u8() : 0;
  // Before v8 there was no hotbar; slot 0 is the safe default.
  const hotbar = version >= 8 ? r.u8() : 0;
  // Before v9 a tool had no wear; a carried tool reads as fresh.
  const toolWear = version >= 9 ? r.u8() : (tool === 0 ? 0 : 0x18); // 24 = TOOL_USES
  const meat = version >= 11 ? r.u8() : 0;
  return {
    slot, x, z, y, vy, yaw, pitch, health, hunger, thirst,
    alive: (flags & 1) !== 0,
    onGround: (flags & 2) !== 0,
    vx, vz, wetness, wood, tool, hotbar, toolWear, meat,
  };
}

function writeAnimal(w: Writer, a: AnimalState): void {
  w.u8(a.id);
  w.u8(a.species);
  // v13: i32 world centimetres (#118).
  w.i32(a.x);
  w.i32(a.z);
  w.i16(a.yaw);
  w.u8(a.action);
  w.u16(a.thirst);
  w.u16(a.hunger);
  w.u16(a.energy);
  w.u16(clampInt(a.actionMs, 0, 0xffff));
  w.u16(clampInt(a.decideMs, 0, 0xffff));
  w.i16(a.targetX);
  w.i16(a.targetZ);
  // v10: de hoogte boven de grond (#71).
  w.u16(clampInt(a.y, 0, 0xffff));
}

function readAnimal(r: Reader, version: number): AnimalState {
  const animal: AnimalState = {
    id: r.u8(),
    species: r.u8(),
    x: version >= 13 ? r.i32() : r.i16(),
    z: version >= 13 ? r.i32() : r.i16(),
    yaw: r.i16(),
    action: r.u8(),
    y: 0,
    thirst: r.u16(),
    hunger: r.u16(),
    energy: r.u16(),
    actionMs: r.u16(),
    decideMs: r.u16(),
    targetX: r.i16(),
    targetZ: r.i16(),
  };
  // Voor v10 liepen alle dieren over de grond.
  animal.y = version >= 10 ? r.u16() : 0;
  return animal;
}

function writeBush(w: Writer, b: BushState): void {
  w.u8(b.id);
  w.i16(b.x);
  w.i16(b.z);
  w.u8(b.berries);
  w.u16(clampInt(b.regrowMs, 0, 0xffff));
  // Since v5 (#36); appended at the end so a v4 reader is not shifted.
  w.u8(b.kind & 0xff);
}

function readBush(r: Reader, version: number): BushState {
  const id = r.u8();
  const x = r.i16();
  const z = r.i16();
  const berries = r.u8();
  const regrowMs = r.u16();
  // Before v5 every plant was a berry bush, which is the truth for that world.
  const kind = version >= 5 ? r.u8() : PlantKind.BUSH;
  return { id, kind, x, z, berries, regrowMs };
}

/**
 * How many fires follow. Two bytes since v4: the one-byte count made a world
 * with 256 live fires wrap to zero, and the reader then ate the fire bytes as
 * the terrain delta - not a crash, just a world that quietly came back wrong
 * (#29).
 */
function readFireCount(r: Reader, version: number): number {
  return version >= 4 ? r.u16() : r.u8();
}

/**
 * A fire id is two bytes since v4 (it was one, like a bush's). Ids are handed
 * out in increasing order and wrap at 65536, which is safe: a fire lives five
 * minutes, so two live fires can only share an id if 65536 fires were lit in
 * that window. `remainingMs` is five minutes at most, which is 300 000: fits
 * u32, and the u16 clamp would silently shorten a fire.
 */
function writeFire(w: Writer, f: FireState): void {
  w.u16(f.id & 0xffff);
  w.i16(f.x);
  w.i16(f.z);
  w.u32(clampInt(f.remainingMs, 0, 0xffffffff));
}

function readFire(r: Reader, version: number): FireState {
  const id = version >= 4 ? r.u16() : r.u8();
  return { id, x: r.i16(), z: r.i16(), remainingMs: r.u32() };
}

/**
 * Placed blocks (#39, v7). Count is u16 so a wall cannot wrap, and the fixed
 * six bytes per block keep the delta small. Cell indices are unbounded since
 * v13 (#118), so they travel as i32.
 */
function writeBlocks(w: Writer, blocks: ReadonlyArray<BlockState>): void {
  w.u16(blocks.length & 0xffff);
  for (const b of blocks) {
    w.u16(b.id & 0xffff);
    w.i32(b.bx);
    w.i32(b.bz);
    w.u8(b.by & 0xff);
    w.u8(b.kind & 0xff);
  }
}

function readBlocks(r: Reader, version: number): BlockState[] {
  const count = r.u16();
  // v13: i32 cells (endless world); v12: u16 (192-cell world); before: u8.
  const cellBytes = version >= 13 ? 4 : (version >= 12 ? 2 : 1);
  if (count > r.remaining / (4 + cellBytes * 2)) return [];
  const blocks: BlockState[] = [];
  for (let i = 0; i < count; i++) {
    const id = r.u16();
    const bx = version >= 13 ? r.i32() : (version >= 12 ? r.u16() : r.u8());
    const bz = version >= 13 ? r.i32() : (version >= 12 ? r.u16() : r.u8());
    blocks.push({ id, bx, bz, by: r.u8(), kind: r.u8() });
  }
  return blocks;
}

/**
 * Terrain nodes on the wire: i32 grid indices since v13 (#118).
 *
 * A snapshot carries at most a few dozen changed nodes, so its count stays u16
 * (the 20 Hz best-effort stream never grows). The full state uses a u32 count:
 * over a long session a player can edit more than 65535 nodes, and silently
 * dropping the extra edits would lose his world.
 */
function writeTerrainDelta(w: Writer, nodes: ReadonlyArray<TerrainNode>): void {
  const count = Math.min(nodes.length, 0xffff);
  w.u16(count);
  for (let i = 0; i < count; i++) {
    const node = nodes[i];
    w.i32(node.ix);
    w.i32(node.iz);
    w.u8(node.height);
  }
}

function writeFullTerrainDeltas(w: Writer, nodes: ReadonlyArray<TerrainNode>): void {
  w.u32(nodes.length);
  for (const node of nodes) {
    w.i32(node.ix);
    w.i32(node.iz);
    w.u8(node.height);
  }
}

function readTerrainDelta(r: Reader, version: number): TerrainDelta | null {
  const nodes = readTerrainDeltaNodes(r, version, false);
  return nodes === null ? null : { nodes };
}

function readTerrainDeltaNodes(r: Reader, version: number, fullState: boolean): TerrainNode[] | null {
  const count = fullState ? r.u32() : r.u16();
  const nodeBytes = version >= 13 ? 9 : (version >= 12 ? 5 : 3);
  if (count > r.remaining / nodeBytes) return null;
  const nodes: TerrainNode[] = [];
  for (let i = 0; i < count; i++) {
    const ix = version >= 13 ? r.i32() : (version >= 12 ? r.u16() : r.u8());
    const iz = version >= 13 ? r.i32() : (version >= 12 ? r.u16() : r.u8());
    nodes.push({ ix, iz, height: r.u8() });
  }
  return nodes;
}

/**
 * Read a pre-v13 heightmap and turn it into deltas against the generated base.
 *
 * The old save stored every quantised node of its fixed window. The base world
 * is a pure function of (seed, ix, iz), so a node only needs to travel when it
 * differs; that is exactly the sparse delta the new format stores. Old saves
 * therefore keep their terraformed ground without a format-specific migration
 * of their own (ADR 0013).
 */
function readLegacyHeightsAsDeltas(r: Reader, seed: number): TerrainNode[] | null {
  const count = r.u16();
  const heights = r.bytes(count);
  if (count === 0) return [];
  const width = Math.round(Math.sqrt(count));
  if (width <= 0 || width * width !== count) return null;
  const deltas: TerrainNode[] = [];
  for (let iz = 0; iz < width; iz++) {
    for (let ix = 0; ix < width; ix++) {
      const height = heights[iz * width + ix];
      if (height !== legacyBaseHeightAt(ix, iz, seed)) deltas.push({ ix, iz, height });
    }
  }
  return deltas;
}

function clampInt(value: number, min: number, max: number): number {
  const v = Math.round(value);
  if (!Number.isFinite(v)) return min;
  if (v < min) return min;
  if (v > max) return max;
  return v;
}

