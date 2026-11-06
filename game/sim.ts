// TerrainSim: the game world as a deterministic Sim. It owns the procedural
// terrain, the players, the berry bushes and the animals, and it advances them
// in a fixed step. Headless by contract: no THREE, no DOM, no clock, no
// Math.random — the same seed and the same input bytes always produce the same
// state, which is what makes Samen spelen work (the host runs it, guests receive
// its bytes).
//
// #118 / ADR 0013: the world is endless. `TerrainWorld` generates the base
// height from the seed and keeps the sparse deltas (terraforming); there is no
// world edge and no global heightmap. The save and the join payload carry seed +
// deltas + players, so a guest regenerates the same world itself.
//
// All state is stored in integer units (centimetres, milli-needs,
// centiradians) so that serialize -> deserialize is bit-identical and a
// reconnecting guest continues exactly where the host is.

import type { Sim } from '../contracts/sim.ts';
import { WATER_LEVEL } from './terrain-data.ts';
import { TerrainWorld } from './terrain-world.ts';
import { cellAheadCm, cellAtCm } from './terrain-cells.ts';
import { TerrainTracker } from './terrain-delta.ts';
import { AnimalAction, SPECIES, decideAction, type Needs, type Perception, type Species } from './nature.ts';
import {
  HEALTH_MAX,
  NEED_MAX,
  PlantKind,
  decodeSnapshot,
  decodeState,
  encodeSnapshot,
  encodeState,
  type AnimalState,
  type BlockState,
  type BushState,
  type FireState,
  type PlayerState,
  type Snapshot,
  type WorldState,
} from './state.ts';
import { SAPLING_GROW_MS, TREE_WOOD, plantCapacity, plantExplanation } from './plants.ts';
import { blockCostForSlot, blockKindForSlot, isBlockSlot } from './items.ts';
import { SHELTER_ROOF_LEVELS, hasRoofAt, shelterExplanation, shelterFactor } from './shelter.ts';
import {
  blockExplanation,
  canPlaceBlock,
  canStepUp,
  isLookingUp,
} from './build.ts';
import {
  AXE_WOOD_COST,
  Tool,
  canCraftAxe,
  TOOL_USES,
  canBreakKind,
  hasAxe,
  hasPick,
  canCraftPick,
  isBroken,
  toolExplanation,
  toolName,
  usesToolForPickup,
  wearDown,
  woodPerPickup,
  PICK_WOOD_COST,
} from './tools.ts';
import { Reader, Writer } from './codec.ts';
import { FIXED_DT, STEP_HZ } from './step.ts';
import {
  WET_MAX,
  chillFactor,
  drySteps,
  needRates,
  regrowMultiplier,
  slipperiness,
  soakSteps,
  tractionPerSecond,
  weatherAt,
  wetExplanation,
  type WeatherState,
} from './weather.ts';
import {
  FIRE_BURN_MS,
  FIRE_DRY_UNITS,
  FIRE_STOKE_WOOD_COST,
  FIRE_WOOD_COST,
  WOOD_MAX,
  WOOD_PER_PICKUP,
  canLightFire,
  canStoke,
  fireExplanation,
  isBurning,
  nearestBurning,
  warmthFromFires,
} from './fire.ts';

export { STEP_HZ, FIXED_DT } from './step.ts';

const SLOT_COUNT = 16;
/** Eye height above the ground, in cm. */
const EYE_CM = 170;
/** Schade per beet van een roofdier (#73) en het aantal stappen tussen twee beten. */
const BITE_DAMAGE = 8;
const BITE_EVERY_STEPS = 60;
/** Afstand waarop de speler een roofdier met gereedschap kan raken (#73), in cm. */
const FIGHT_REACH = 200;
/** Ruimte boven de ogen tot de kruin, voor de plafondregel (#68). */
const HEAD_CM = 12;
/** Walking speed in cm/s (4.6 m/s: brisk, but not a vehicle). */
export const WALK_SPEED = 460;
/**
 * Gravity in cm/s². A little over real gravity, which is what makes a jump feel
 * snappy instead of floaty.
 */
const GRAVITY = 1800;
/** Jump velocity in cm/s: an apex of v²/(2g) = 0.77 m in about 0.6 s. */
const JUMP_VELOCITY = 520;
// Needs rise in whole milli-need ticks: one point every N steps keeps the
// integers exact (deterministic) without needing a float accumulator.
// At 30 steps/s: thirst empties in 5.5 min (1000 * 11 / 30 / 60), hunger in
// 7.8 min. Long enough to explore, short enough that water is a real concern.
const THIRST_EVERY_STEPS = 11;
const HUNGER_EVERY_STEPS = 14;
/** Thirst/hunger restored per step while drinking / eating, in milli-need. */
const DRINK_STEP = 20;
const EAT_STEP = 17;
// Starving costs one health point every N steps (~1.2/s): about a minute and a
// half to react once a need bottoms out, not an instant death.
const STARVE_EVERY_STEPS = 25;
/** Reach (cm) within which a plant can be eaten from. */
const REACH = 220;
/**
 * How long one berry takes to grow back, in ms. The capacity per season lives in
 * `game/plants.ts` (#36); this is the interval, and the weather scales it.
 */
const BUSH_REGROW_MS = 2000;

export const Input = {
  FORWARD: 1,
  BACK: 2,
  LEFT: 4,
  RIGHT: 8,
  JUMP: 16,
  USE: 32,
  RAISE: 64,
  LOWER: 128,
  /**
   * Light a fire from the wood the player carries (#28). This is the ninth bit,
   * so it does not fit in the buttons byte; it travels in a trailing byte at the
   * end of the frame (see `encodeInput`).
   */
  FIRE: 256,
  /**
   * Craft the axe (#38). The tenth bit, in the same trailing byte as FIRE: the
   * frame does not grow, and an older peer reads it as "not pressed".
   */
  CRAFT: 512,
  /** Plaats een blok voor de speler (#39). Elfde bit, zelfde staartbyte. */
  PLACE: 1024,
  /** Breek het bovenste blok voor de speler (#39). Twaalfde bit. */
  BREAK: 2048,
} as const;

/** A nearby resource, as the HUD needs it: how far and in which direction. */
export interface Supply {
  /** Distance in metres. */
  distance: number;
  /** Direction in radians, world space (atan2(dz, dx)); 0 = +x. */
  bearing: number;
}

/** One decoded input frame: the buttons, the view direction and the hotbar slot. */
export interface InputFrame {
  buttons: number;
  yaw: number;
  pitch: number;
  /** Chosen hotbar slot (#70); 0 when the peer is older and sends no slot. */
  slot?: number;
  /** Wall mode (#67): place three blocks wide instead of one. */
  mode?: boolean;
}

/**
 * The buttons plus the view direction.
 *
 * A ninth button bit (#28, FIRE) does not fit in the buttons byte, so it travels
 * as one extra byte at the END of the frame. The hotbar slot (#70) rides in a
 * seventh byte after that. Appending rather than inserting keeps every earlier
 * byte exactly where it was: a reader that does not know about the extra bytes
 * reads the same buttons and view it always did and never sees the new ones.
 */
export function encodeInput(frame: InputFrame): Uint8Array {
  const w = new Writer(8);
  w.u8(frame.buttons & 0xff);
  w.i16(frame.yaw);
  w.i16(frame.pitch);
  w.u8((frame.buttons >>> 8) & 0xff);
  // Slot 0..3; the byte is written even when it is zero, so a new guest and a new
  // host always agree on the frame length.
  w.u8(((frame.slot ?? 0) & 0x03) | (frame.mode ? 0x08 : 0));
  return w.finish();
}

export function decodeInput(bytes: Uint8Array): InputFrame | null {
  try {
    const r = new Reader(bytes);
    const low = r.u8();
    const yaw = r.i16();
    const pitch = r.i16();
    // A frame from before #28 ends here; the new bit is simply absent.
    const high = r.remaining >= 1 ? r.u8() : 0;
    // A frame from before #70 ends here; slot 0 is the safe default.
    const extra = r.remaining >= 1 ? r.u8() : 0;
    const slot = extra & 0x03;
    const mode = (extra & 0x08) !== 0;
    return { buttons: low | (high << 8), yaw, pitch, slot, mode };
  } catch {
    return null;
  }
}

/** Deterministic xorshift32; the cursor is part of the save. */
function nextRandom(state: number): { value: number; state: number } {
  let s = state >>> 0 || 1;
  s ^= s << 13; s >>>= 0;
  s ^= s >>> 17;
  s ^= s << 5; s >>>= 0;
  return { value: s / 4294967296, state: s };
}

const SPECIES_ORDER = Object.keys(SPECIES);

export interface SimConfig {
  seed: number;
  /** Number of animals to spawn. */
  animals?: number;
  /** Number of berry bushes to spawn. */
  bushes?: number;
}

export class TerrainSim implements Sim {
  seed: number;
  /**
   * The procedural terrain: base height from the seed plus the sparse deltas
   * (#118). Named `map` because the current renderer reads `sim.map.heights`;
   * the streaming integration will call `map.chunkAt` instead. It is the world,
   * not a fixed heightmap.
   */
  readonly map: TerrainWorld;

  private tickCount = 0;
  private rngState: number;
  private players = new Map<number, PlayerState>();
  /** Vorige frame met de craft-toets, per speler: craften is een rand, geen hold. */
  private craftHeld = new Map<number, boolean>();
  private animals: AnimalState[] = [];
  private bushes: BushState[] = [];
  private fires: FireState[] = [];
  private blocks: BlockState[] = [];
  /** Next block id; a block keeps its id, so a renderable never swaps identity. */
  private nextBlockId = 0;
  /**
   * Next fire id; a fire keeps its id for its whole life, so it is never reused.
   * Ids wrap at 65536 because the wire and the save give them two bytes; that
   * cannot collide with a live fire, since a fire burns for five minutes.
   */
  private nextFireId = 0;
  private tracker = new TerrainTracker();
  /** Pending local inputs per slot, applied on the next step. */
  private pending = new Map<number, InputFrame>();
  /** Weather is derived from (seed, tick); cached once per tick for the step. */
  private weatherCache: { tick: number; state: WeatherState } | null = null;
  /** Deaths per slot this session, so the HUD can report them. */
  private deaths = new Map<number, number>();

  constructor(config: SimConfig) {
    this.seed = config.seed >>> 0;
    this.map = new TerrainWorld(this.seed);
    this.rngState = (this.seed ^ 0x9e3779b9) >>> 0 || 1;
    this.spawnBushes(config.bushes ?? 14);
    this.spawnAnimals(config.animals ?? 12);
  }

  // ---- Sim -----------------------------------------------------------------

  applyInput(slot: number, input: Uint8Array): void {
    if (slot < 0 || slot >= SLOT_COUNT) return;
    const frame = decodeInput(input);
    if (frame) this.pending.set(slot, frame);
  }

  step(dt: number): void {
    // The sim is a fixed-step machine: a different dt is snapped to the fixed
    // step, so a guest and the host can never integrate at different rates.
    void dt;
    this.tickCount++;

    for (const [slot, frame] of this.pending) {
      const player = this.players.get(slot);
      if (player) {
        this.stepPlayer(player, frame);
        this.stepSurvival(player, frame);
      } else {
        // Input for an unknown slot means a player joined: create it so a guest
        // that lands on a slot exists before it even presses a key.
        this.spawnPlayer(slot);
      }
    }
    // A player that sent no input still starves and recovers. A player that DID
    // send input was already stepped above: running survival twice in one tick
    // would double every need rate for whoever is actually playing.
    const stepped = new Set(this.pending.keys());
    this.pending.clear();
    for (const player of this.players.values()) {
      if (stepped.has(player.slot)) continue;
      this.stepSurvival(player, null);
    }

    this.stepAnimals();
    this.stepBushes();
    this.stepFires();
  }

  snapshot(): Uint8Array {
    const snap: Snapshot = {
      tick: this.tickCount,
      players: this.playerList(),
      animals: this.animals,
      bushes: this.bushes,
      fires: this.fires,
      blocks: this.blocks,
      terrain: this.tracker.drain(),
    };
    return encodeSnapshot(snap);
  }

  serialize(): Uint8Array {
    const state: WorldState = {
      seed: this.seed,
      tick: this.tickCount,
      players: this.playerList(),
      animals: this.animals,
      bushes: this.bushes,
      fires: this.fires,
      blocks: this.blocks,
      rngState: this.rngState,
      // #164: old saves carry their fixed-world island inside the endless world.
      legacyIsland: this.map.legacyIsland,
    };
    // #118: seed + sparse deltas, no heightmap (ADR 0013).
    return encodeState(state, this.map.deltaNodes());
  }

  deserialize(bytes: Uint8Array): void {
    const decoded = decodeState(bytes);
    if (!decoded) return;
    const { state, deltas } = decoded;
    this.seed = state.seed;
    this.map.reset(state.seed, deltas, state.legacyIsland ?? null);
    this.tickCount = state.tick;
    this.rngState = state.rngState;
    this.players = new Map(state.players.map((p) => [p.slot, p]));
    this.animals = state.animals.map(restoreAnimal);
    this.bushes = state.bushes;
    this.fires = state.fires;
    this.blocks = state.blocks;
    // A restored fire keeps its id, so the next new one must not collide with it.
    this.nextFireId = this.fires.reduce((max, f) => Math.max(max, f.id + 1), 0);
    this.nextBlockId = this.blocks.reduce((max, b) => Math.max(max, b.id + 1), 0);
    this.pending.clear();
    this.weatherCache = null;
    // A joining guest already has the full state, so only real edits travel as
    // deltas from here on.
    this.tracker = new TerrainTracker();
  }

  /** Guest-side: apply one snapshot delta (entities plus changed terrain nodes). */
  applySnapshot(bytes: Uint8Array): void {
    const snap = decodeSnapshot(bytes);
    if (!snap) return;
    this.tickCount = snap.tick;
    this.weatherCache = null;
    this.players = new Map(snap.players.map((p) => [p.slot, p]));
    this.animals = snap.animals.map(restoreAnimal);
    this.bushes = snap.bushes;
    this.fires = snap.fires;
    this.blocks = snap.blocks;
    this.nextFireId = this.fires.reduce((max, f) => Math.max(max, f.id + 1), 0);
    this.nextBlockId = this.blocks.reduce((max, b) => Math.max(max, b.id + 1), 0);
    if (snap.terrain.nodes.length > 0) this.map.applyDeltas(snap.terrain.nodes);
  }

  // ---- queries used by the renderer and the tests --------------------------

  /** Players ordered by slot, so state and wire output are reproducible. */
  playerList(): PlayerState[] {
    return [...this.players.values()].sort((a, b) => a.slot - b.slot);
  }

  get animalStates(): ReadonlyArray<AnimalState> {
    return this.animals;
  }

  get bushStates(): ReadonlyArray<BushState> {
    return this.bushes;
  }

  get tick(): number {
    return this.tickCount;
  }

  playerAt(slot: number): PlayerState | undefined {
    return this.players.get(slot);
  }

  /** Alle slots met een lichaam, voor de hostwissel-verkiezing (#101). */
  playerSlots(): number[] {
    return [...this.players.keys()].sort((a, b) => a - b);
  }

  deathsOf(slot: number): number {
    return this.deaths.get(slot) ?? 0;
  }

  /**
   * What the HUD needs to point the player at something useful: the nearest
   * drinkable water and the nearest bush that still has berries, both as a
   * world-space direction and a distance in metres. Without this a player who is
   * getting thirsty has no way to know which way to walk — the world looks the
   * same in every direction.
   */
  nearestSupplies(slot: number): { water: Supply | null; food: Supply | null } {
    const player = this.players.get(slot);
    if (!player) return { water: null, food: null };
    const x = player.x / 100;
    const z = player.z / 100;

    const water = this.nearestWater(x, z);
    const bush = this.nearestBush(x, z);

    return {
      water: water ? { distance: Math.hypot(water.x - x, water.z - z), bearing: Math.atan2(water.z - z, water.x - x) } : null,
      food: bush
        ? { distance: Math.hypot(bush.x / 100 - x, bush.z / 100 - z), bearing: Math.atan2(bush.z / 100 - z, bush.x / 100 - x) }
        : null,
    };
  }

  heightAt(x: number, z: number): number {
    return this.map.heightAt(x, z);
  }

  /** Terraform around a world position; marks the changed nodes for the delta. */
  terraform(x: number, z: number, radius: number, delta: number): boolean {
    const changed = this.map.terraform(x, z, radius, delta);
    if (changed.length === 0) return false;
    for (const node of changed) this.tracker.mark(node.ix, node.iz, node.height);
    return true;
  }

  // ---- players -------------------------------------------------------------

  /**
   * Create a player for `slot` if there is none. The host calls this when a
   * guest joins, so the guest's body exists from the first snapshot instead of
   * only appearing once the guest happens to send input.
   */
  ensurePlayer(slot: number): void {
    if (!this.players.has(slot)) this.spawnPlayer(slot);
  }

  /** Drop a body nobody drives any more (a guest the host removed). */
  removePlayer(slot: number): void {
    this.players.delete(slot);
    this.pending.delete(slot);
  }

  private spawnPlayer(slot: number): void {
    const spot = this.findLand(0.15 + slot * 0.05);
    this.players.set(slot, {
      slot,
      x: Math.round(spot.x * 100),
      z: Math.round(spot.z * 100),
      y: Math.round((this.map.heightAt(spot.x, spot.z) + EYE_CM / 100) * 100),
      vy: 0,
      yaw: 0,
      pitch: 0,
      health: HEALTH_MAX,
      hunger: 0,
      thirst: 0,
      alive: true,
      onGround: true,
      vx: 0,
      vz: 0,
      wetness: 0,
      wood: 0,
      tool: Tool.NONE,
      hotbar: 0,
      toolWear: 0,
      meat: 0,
    });
  }

  private stepPlayer(player: PlayerState, frame: InputFrame): void {
    if (!player.alive) return;
    player.yaw = frame.yaw;
    player.pitch = frame.pitch;
    // De gekozen hotbar is spelerstoestand (#70): de gast stuurt zijn keuze mee.
    player.hotbar = frame.slot ?? 0;

    const forward = (frame.buttons & Input.FORWARD ? 1 : 0) - (frame.buttons & Input.BACK ? 1 : 0);
    const strafe = (frame.buttons & Input.RIGHT ? 1 : 0) - (frame.buttons & Input.LEFT ? 1 : 0);

    // Movement is momentum, not teleportation (#25). The keys decide which way
    // the player *wants* to go and how fast; the ground decides how quickly the
    // body can change what it is already doing. On dry ground both are
    // immediate, on wet or frozen ground they are not - and that difference is
    // the whole feature.
    //
    // The ground limits a change of velocity in cm/s per second, not as a
    // per-step damping factor: friction is a force, and the honest consequence is
    // that the slide is v²/(2a) - a long walk on ice and a short hop on a wet
    // pavement, from one number. A damping factor can only express "slows down",
    // never "slides far".
    //
    // It limits *change*, deliberately, and not always-on braking: braking while
    // the player holds a key would cap his walking speed in the rain, and the
    // rain is supposed to make him slide, not make him slow.
    const slip = slipperiness(this.weather);
    const change = WALK_SPEED * tractionPerSecond(slip) * FIXED_DT;

    let wantX = 0;
    let wantZ = 0;
    if (forward !== 0 || strafe !== 0) {
      const yaw = player.yaw / 100;
      const sin = Math.sin(yaw);
      const cos = Math.cos(yaw);
      const scale = WALK_SPEED / Math.hypot(forward, strafe);
      wantX = (-sin * forward + cos * strafe) * scale;
      wantZ = (-cos * forward - sin * strafe) * scale;
    }
    if (slip < 0.05) {
      // Dry ground has no gliding phase at all: the player is exactly where the
      // keys say he is, and he stops in the same step he lets go.
      player.vx = Math.round(wantX);
      player.vz = Math.round(wantZ);
    } else {
      const dx = wantX - player.vx;
      const dz = wantZ - player.vz;
      const gap = Math.hypot(dx, dz);
      if (gap <= change) {
        player.vx = Math.round(wantX);
        player.vz = Math.round(wantZ);
      } else {
        player.vx = Math.round(player.vx + (dx / gap) * change);
        player.vz = Math.round(player.vz + (dz / gap) * change);
      }
      // Below walking speed a slide is noise, not motion: drop it so a player
      // does not drift for a minute and the state stays small.
      if (Math.abs(player.vx) + Math.abs(player.vz) < 3) {
        player.vx = 0;
        player.vz = 0;
      }
    }

    // Horizontale beweging stuit op muren (#52): een cel waarvan de grond meer
    // dan één blok hoger is dan de grond onder de speler is niet beloopbaar. Per
    // as, zodat de speler langs een muur schuift in plaats van eraan te plakken.
    // In de lucht (#68) mag het wel als de voeten al boven de doelgrond staan:
    // dan land je op het blok in plaats van ertegen.
    const stepX = Math.round(player.vx * FIXED_DT);
    const stepZ = Math.round(player.vz * FIXED_DT);
    const feetGround = this.groundHeightAt(player.x / 100, player.z / 100);
    const feetY = (player.y - EYE_CM) / 100;
    const canWalkTo = (nx: number, nz: number): boolean => {
      const to = this.groundHeightAt(nx / 100, nz / 100);
      return canStepUp(feetGround, to) || (!player.onGround && feetY >= to - 0.01);
    };
    if (stepX !== 0) {
      // #118: no world bounds; the player can walk forever.
      const nx = player.x + stepX;
      if (canWalkTo(nx, player.z)) player.x = nx;
      else player.vx = 0;
    }
    if (stepZ !== 0) {
      const nz = player.z + stepZ;
      if (canWalkTo(player.x, nz)) player.z = nz;
      else player.vz = 0;
    }

    // Gravity + landing on the terrain surface (positions are in cm, vy in
    // cm/s). vy is a velocity, so it has to be scaled by the fixed step before
    // it is added to a position; adding it raw made a jump 80 m high.
    const ground = (this.groundHeightAt(player.x / 100, player.z / 100) + EYE_CM / 100) * 100;
    if (!player.onGround) player.vy -= Math.round(GRAVITY * FIXED_DT);
    player.y += Math.round(player.vy * FIXED_DT);
    if (player.y <= ground) {
      player.y = Math.round(ground);
      player.vy = 0;
      player.onGround = true;
    } else {
      player.onGround = false;
    }
    // Plafond (#68): een blok boven het hoofd stopt de sprong. Zonder deze regel
    // springt de speler met zijn hoofd door een dak heen.
    const ceiling = this.ceilingAt(player.x, player.z);
    if (ceiling !== null) {
      const maxY = Math.round((ceiling - HEAD_CM / 100) * 100);
      if (player.y > maxY) {
        player.y = maxY;
        if (player.vy > 0) player.vy = 0;
      }
    }
    if (player.onGround && (frame.buttons & Input.JUMP) !== 0) {
      player.vy = JUMP_VELOCITY;
      player.onGround = false;
    }

    const px = player.x / 100;
    const pz = player.z / 100;
    if ((frame.buttons & Input.RAISE) !== 0) this.terraform(px, pz, 3, 1);
    if ((frame.buttons & Input.LOWER) !== 0) this.terraform(px, pz, 3, -1);
  }

  private stepSurvival(player: PlayerState, frame: InputFrame | null): void {
    if (!player.alive) {
      // Death is a setback, not the end of the session: a dead player who jumps
      // comes back on a fresh spot with the needs cleared. Jump is reused on
      // purpose — a dead player cannot jump anyway, so this costs no new input
      // bit and no byte on the wire. The host owns it, so a guest asks and waits.
      if (frame !== null && (frame.buttons & Input.JUMP) !== 0) this.respawn(player);
      return;
    }

    // Weather scales the *interval*, not the amount: one whole milli-need per
    // period keeps the stored state an exact integer, so a deserialized world
    // continues identically without carrying fractional state around.
    const rates = needRates(this.weather, player.wetness);
    if (this.tickCount % scaledEvery(THIRST_EVERY_STEPS, rates.thirst) === 0) {
      player.thirst = Math.min(NEED_MAX, player.thirst + 1);
    }
    if (this.tickCount % scaledEvery(HUNGER_EVERY_STEPS, rates.hunger) === 0) {
      player.hunger = Math.min(NEED_MAX, player.hunger + 1);
    }

    const x = player.x / 100;
    const z = player.z / 100;
    if (frame !== null && (frame.buttons & Input.USE) !== 0) {
      // A fire in reach is what the player is looking at, so USE puts it out
      // (#33): eating or drinking next to a fire would otherwise make the one
      // button that can extinguish it unreachable while you are warm.
      // #73: een roofdier in bereik is het eerste doel van USE als de speler
      // gereedschap heeft; zonder gereedschap moet hij vluchten.
      const beast = this.nearestPredatorInReach(player);
      const armed = hasAxe(player.tool) || hasPick(player.tool);
      const tree = this.nearestTreeInReach(player);
      const fire = nearestBurning(this.fires, player.x, player.z);
      if (beast !== null && armed) {
        this.awardMeat(beast);
        player.toolWear = wearDown(player.tool, player.toolWear);
        if (isBroken(player.tool, player.toolWear)) player.tool = Tool.NONE;
      } else if (tree !== null) {
        // Een boom hak je om met gereedschap (#74); zonder bijl gebeurt er niets.
        if (armed) this.chopTree(player, tree);
      } else if (fire !== null) {
        this.extinguishFire(fire.id);
      } else {
        // Drinking works in the shallows; otherwise USE eats the nearest bush.
        const atWater = !this.map.isUnderWater(x, z) && this.map.heightAt(x, z) <= WATER_LEVEL + 0.3;
        if (atWater) player.thirst = Math.max(0, player.thirst - DRINK_STEP);
        // Vlees van de jacht (#72) gaat voor op bessen: het is het meeste waard.
        else if (player.meat > 0) {
          player.meat -= 1;
          player.hunger = Math.max(0, player.hunger - 300);
        } else if (!this.eatNearby(player, x, z)) this.tryPlantSapling(player);
      }
    }

    this.stepWetness(player);

    if (frame !== null && (frame.buttons & Input.FIRE) !== 0) {
      // FIRE on a burning fire tends it; on bare ground it lights a new one.
      const fire = nearestBurning(this.fires, player.x, player.z);
      if (fire !== null) this.tryStokeFire(player, fire);
      else this.tryLightFire(player, x, z);
    }

    // Craften op de rand (#38, #69): één druk maakt één gereedschap, ook als de
    // toets drie frames ingedrukt blijft.
    const craftDown = frame !== null && (frame.buttons & Input.CRAFT) !== 0;
    if (craftDown && !this.craftHeld.get(player.slot)) this.tryCraftAxe(player);
    this.craftHeld.set(player.slot, craftDown);
    if (frame !== null && (frame.buttons & Input.PLACE) !== 0) this.tryPlaceBlock(player, frame.mode === true);
    if (frame !== null && (frame.buttons & Input.BREAK) !== 0) this.tryBreakBlock(player);

    const starving = player.thirst >= NEED_MAX || player.hunger >= NEED_MAX;
    if (starving) {
      if (this.tickCount % STARVE_EVERY_STEPS === 0) {
        player.health = Math.max(0, player.health - 1);
      }
      if (player.health === 0) {
        player.alive = false;
        this.deaths.set(player.slot, (this.deaths.get(player.slot) ?? 0) + 1);
      }
    } else if (player.thirst < NEED_MAX / 2 && player.hunger < NEED_MAX / 2) {
      if (this.tickCount % STEP_HZ === 0) player.health = Math.min(HEALTH_MAX, player.health + 1);
    }
    // Een beet (#73) kan dodelijk zijn; dat is dezelfde dood als verhongeren.
    if (player.health === 0 && player.alive) {
      player.alive = false;
      this.deaths.set(player.slot, (this.deaths.get(player.slot) ?? 0) + 1);
    }
  }

  /** The weather right now; recomputed at most once per tick. */
  get weather(): WeatherState {
    if (this.weatherCache && this.weatherCache.tick === this.tickCount) return this.weatherCache.state;
    const state = weatherAt(this.seed, this.tickCount);
    this.weatherCache = { tick: this.tickCount, state };
    return state;
  }

  /**
   * Bring a dead player back. The spawn point is derived from the slot and the
   * current tick, so it is deterministic and never lands on the same spot as
   * the last life.
   */
  private respawn(player: PlayerState): void {
    const spot = this.findLand(0.15 + player.slot * 0.05 + ((this.tickCount % 97) / 97) * 0.1);
    player.x = Math.round(spot.x * 100);
    player.z = Math.round(spot.z * 100);
    player.y = Math.round((this.map.heightAt(spot.x, spot.z) + EYE_CM / 100) * 100);
    player.vy = 0;
    player.vx = 0;
    player.vz = 0;
    player.health = HEALTH_MAX;
    player.hunger = 0;
    player.thirst = 0;
    // A fresh body starts dry and empty-handed: the wood that was in the old
    // one is gone with it, which is the cost of dying (#28). The axe stays: it is
    // equipment, not consumables (#38).
    player.wetness = 0;
    player.wood = 0;
    player.alive = true;
    player.onGround = true;
    this.deaths.delete(player.slot);
  }

  private eatNearby(player: PlayerState, x: number, z: number): boolean {
    const weather = this.weather;
    let best: BushState | null = null;
    let bestDistance = Infinity;
    for (const plant of this.bushes) {
      // Only what the season actually puts there is food (#36): a berry left in
      // the state after the season turned is not a meal.
      if (plant.berries <= 0 || plantCapacity(plant.kind, weather) === 0) continue;
      const distance = Math.hypot(plant.x / 100 - x, plant.z / 100 - z) * 100;
      if (distance <= REACH && distance < bestDistance) {
        best = plant;
        bestDistance = distance;
      }
    }
    if (!best) {
      // A bush that has been picked bare still has branches. Without this the
      // only way to get wood would be to wait for berries, which turns "make a
      // fire before you freeze" into a waiting game (#28).
      return this.pickUpWood(player, x, z);
    }
    player.hunger = Math.max(0, player.hunger - EAT_STEP);
    if (this.tickCount % STEP_HZ === 0) best.berries = Math.max(0, best.berries - 1);
    return true;
  }

  private pickUpWood(player: PlayerState, x: number, z: number): boolean {
    if (player.wood >= WOOD_MAX) return false;
    let near = false;
    for (const plant of this.bushes) {
      // Branches come from bushes, not from mushrooms (#36).
      if (plant.kind !== PlantKind.BUSH) continue;
      if (Math.hypot(plant.x / 100 - x, plant.z / 100 - z) * 100 <= REACH) {
        near = true;
        break;
      }
    }
    if (!near) return false;
    // An axe turns branches into a bundle: three wood instead of one (#38).
    player.wood = Math.min(WOOD_MAX, player.wood + woodPerPickup(player.tool));
    // #69: elke oogst slijt het gereedschap; op is op.
    if (usesToolForPickup(player.tool)) {
      player.toolWear = wearDown(player.tool, player.toolWear);
      if (isBroken(player.tool, player.toolWear)) player.tool = Tool.NONE;
    }
    return true;
  }

  // ---- nat en vuur (#27, #28) ----------------------------------------------

  /**
   * Wet clothes: rain soaks them, a fire dries them, and a dry sky does the rest.
   *
   * Integer arithmetic throughout: the state has to survive a round trip through
   * the save byte for byte, and a float accumulator would drift away from it.
   */
  private stepWetness(player: PlayerState): void {
    const weather = this.weather;
    // How much of the fire's heat actually arrives, not merely "is one near"
    // (#34). Rounding to whole units keeps the stored wetness an exact integer.
    const drying = Math.round(FIRE_DRY_UNITS * this.warmthAt(player.slot));
    if (drying > 0) {
      // A fire does not stop the rain, but it stops the rain from winning: while
      // the player can feel enough heat, he is drying, not soaking. Without this
      // a fire in a downpour would be useless exactly when it matters most.
      player.wetness = Math.max(0, player.wetness - drying);
      return;
    }
    const soak = soakSteps(weather);
    if (soak !== null) {
      // Een muur naast de speler houdt de regen tegen (#40): vol beschut betekent
      // niet nat worden en dus gewoon doorgaan met drogen; half beschut betekent
      // dat er twee keer zoveel tijd tussen twee eenheden natheid zit.
      const shelter = this.shelterAt(player.slot);
      if (shelter < 1) {
        const interval = Math.max(1, Math.round(soak / (1 - shelter)));
        if (this.tickCount % interval === 0) {
          player.wetness = Math.min(WET_MAX, player.wetness + 1);
        }
        return;
      }
    }
    if (this.tickCount % drySteps(weather) === 0) {
      player.wetness = Math.max(0, player.wetness - 1);
    }
  }

  /**
   * Light a fire where the player stands, from the wood he carries.
   *
   * No fire on top of a fire: a player who holds the button down would otherwise
   * burn his whole stack on one spot in a second, and the second fire would be
   * invisible under the first. And no fire at or below the waterline: a fire has
   * to stand on dry land.
   */
  private tryLightFire(player: PlayerState, x: number, z: number): void {
    if (!canLightFire(player.wood)) return;
    if (this.map.heightAt(x, z) <= WATER_LEVEL) return;
    const px = Math.round(player.x);
    const pz = Math.round(player.z);
    if (nearestBurning(this.fires, px, pz) !== null) return;
    player.wood -= FIRE_WOOD_COST;
    this.fires.push({ id: this.nextFireId, x: px, z: pz, remainingMs: FIRE_BURN_MS });
    this.nextFireId = (this.nextFireId + 1) & 0xffff;
  }

  /** Burn every fire down by one step; an extinguished fire leaves the world. */
  private stepFires(): void {
    const stepMs = 1000 / STEP_HZ;
    for (const fire of this.fires) {
      fire.remainingMs = Math.max(0, fire.remainingMs - stepMs);
    }
    this.fires = this.fires.filter((fire) => isBurning(fire.remainingMs));
  }

  /**
   * Put a fire out (#33). The id comes from `nearestBurning`, so this is the same
   * fire the HUD is talking about; removing by id rather than by index keeps a
   * stale index from deleting a neighbour after the array shrank.
   */
  private extinguishFire(id: number): void {
    const index = this.fires.findIndex((fire) => fire.id === id);
    if (index >= 0) this.fires.splice(index, 1);
  }

  /**
   * Feed a fire that is burning low (#33). `canStoke` is the single rule the HUD
   * and the test use too, so "nothing happened" always has the same cause.
   */
  private tryStokeFire(player: PlayerState, fire: FireState): void {
    if (!canStoke(player.wood, fire.remainingMs)) return;
    player.wood -= FIRE_STOKE_WOOD_COST;
    // Back to a full burn: stoking is "make this fire last", not "add sixty
    // seconds". A single bundle buying five minutes is also what makes the
    // threshold safe: the next stoke is minutes away, never the next frame.
    fire.remainingMs = FIRE_BURN_MS;
  }

  /**
   * Make the axe from carried wood (#38). `canCraftAxe` is the same predicate the
   * HUD uses, and holding the key cannot craft twice: once there is an axe, the
   * answer is no.
   */
  private tryCraftAxe(player: PlayerState): void {
    // #69: eerst een bijl, daarna een pikhouweel; elk kost twee hout.
    if (canCraftAxe(player.tool, player.wood)) {
      player.wood -= AXE_WOOD_COST;
      player.tool = Tool.AXE;
      player.toolWear = TOOL_USES;
      return;
    }
    if (canCraftPick(player.tool, player.wood)) {
      player.wood -= PICK_WOOD_COST;
      player.tool = Tool.PICK;
      player.toolWear = TOOL_USES;
    }
  }

  // ---- bouwen (#39) --------------------------------------------------------

  /** Ligt er op dit niveau een blok in deze cel? */
  private blockAt(bx: number, bz: number, by: number): boolean {
    for (const block of this.blocks) {
      if (block.bx === bx && block.bz === bz && block.by === by) return true;
    }
    return false;
  }

  /**
   * De hoogte van de aaneengesloten stapel vanaf de grond (#51).
   *
   * Alleen blokken op niveau 0, 1, 2, ... tellen: een dak dat boven de speler
   * hangt tilt hem dus niet op, en een gat in de stapel is geen vloer.
   */
  /**
   * De onderkant van het laagste blok boven de aaneengesloten stapel (#68), in
   * meters, of null als er niets boven hangt. Een dak op dakhoogte telt dus mee.
   */
  private ceilingAt(x: number, z: number): number | null {
    const cell = cellAtCm(x, z);
    const terrain = this.map.heightAt(cell.bx + 0.5, cell.bz + 0.5);
    for (let level = this.blockLevelAt(cell.bx, cell.bz); level < 0xff; level++) {
      if (this.blockAt(cell.bx, cell.bz, level)) return terrain + level;
    }
    return null;
  }

  private blockLevelAt(bx: number, bz: number): number {
    let level = 0;
    while (level < 0xff && this.blockAt(bx, bz, level)) level++;
    return level;
  }

  /**
   * De grond onder een positie: het terrein plus de aaneengesloten stapel (#39).
   * Eén regel, zodat de speler op zijn bouwwerk staat en er niet doorheen zakt.
   */
  groundHeightAt(x: number, z: number): number {
    const cell = cellAtCm(x * 100, z * 100);
    return this.map.heightAt(x, z) + this.blockLevelAt(cell.bx, cell.bz);
  }

  /**
   * Hoe beschut deze speler staat, 0..1 (#40, #51): een dak boven zijn hoofd, of
   * anders de blokhoogte van de vier buren. Afgeleid uit de wereldstaat, dus een
   * gast rekent hetzelfde uit en er gaat niets extra over de lijn.
   */
  shelterAt(slot: number): number {
    const player = this.players.get(slot);
    if (!player) return 0;
    const cell = cellAtCm(player.x, player.z);
    const feetLevel = this.blockLevelAt(cell.bx, cell.bz);
    // De niveaus van de blokken in de eigen cel: een dak hangt daar boven.
    const ownLevels: number[] = [];
    for (const block of this.blocks) {
      if (block.bx === cell.bx && block.bz === cell.bz) ownLevels.push(block.by);
    }
    const roof = hasRoofAt(ownLevels, feetLevel);
    // #118: er is geen wereldrand meer, dus de buren bestaan altijd; een lege
    // buurcel levert gewoon niveau 0.
    const heights: number[] = [];
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
      heights.push(this.blockLevelAt(cell.bx + dx, cell.bz + dz));
    }
    return shelterFactor(roof, heights);
  }

  /**
   * Plaats een blok (#39): 1,5 m vooruit op de stapel, of boven je hoofd als je
   * omhoog kijkt (#51). Een dak hangt twee niveaus boven je voeten, zodat het
   * boven je hoofd zit en niet waar je hoofd in zit.
   */
  private tryPlaceBlock(player: PlayerState, wallMode: boolean): void {
    // Welk vak in de hand is, bepaalt wat er komt en wat het kost (#70, #66).
    if (!isBlockSlot(player.hotbar)) return;
    const kind = blockKindForSlot(player.hotbar);
    const cost = blockCostForSlot(player.hotbar);
    const lookingUp = isLookingUp(player.pitch);
    const base = lookingUp ? cellAtCm(player.x, player.z) : cellAheadCm(player.x, player.z, player.yaw);

    // Een muur van drie breed (#67): de doelcel plus de cellen links en rechts,
    // loodrecht op de kijkrichting. Kijken omhoog blijft één dakblok: een rij
    // dakblokken is een eigen ontwerpvraag.
    let cells = [base];
    if (wallMode && !lookingUp) {
      const rightX = Math.cos(player.yaw / 100);
      const rightZ = -Math.sin(player.yaw / 100);
      const cx = (base.bx + 0.5) * 100;
      const cz = (base.bz + 0.5) * 100;
      cells = [
        cellAtCm(cx - rightX * 100, cz - rightZ * 100),
        base,
        cellAtCm(cx + rightX * 100, cz + rightZ * 100),
      ];
    }

    // Elk blok staat op zijn eigen aaneengesloten stapel, dus een muur volgt het
    // terrein. Het dak hangt op dakhoogte boven de eigen cel.
    const targets = cells.map((cell) => ({
      cell,
      level: lookingUp
        ? this.blockLevelAt(cell.bx, cell.bz) + SHELTER_ROOF_LEVELS
        : this.blockLevelAt(cell.bx, cell.bz),
    }));
    const total = cost * targets.length;
    const highest = Math.max(...targets.map((target) => target.level));
    if (!canPlaceBlock(player.wood, highest, total)) return;
    for (const target of targets) {
      // Geen blok in het water: een blok hoort op de grond te staan.
      if (this.map.heightAt(target.cell.bx + 0.5, target.cell.bz + 0.5) <= WATER_LEVEL) return;
      // Op dat niveau staat er al iets (een dak plaats je maar één keer).
      if (this.blockAt(target.cell.bx, target.cell.bz, target.level)) return;
    }
    player.wood -= total;
    for (const target of targets) {
      this.blocks.push({
        id: this.nextBlockId, bx: target.cell.bx, bz: target.cell.bz, by: target.level, kind,
      });
      this.nextBlockId = (this.nextBlockId + 1) & 0xffff;
    }
  }

  /** Breek het bovenste blok in de cel 1,5 m voor de speler. Geen teruggave. */
  private tryBreakBlock(player: PlayerState): void {
    const cell = cellAheadCm(player.x, player.z, player.yaw);
    let topIndex = -1;
    let top = -1;
    for (let i = 0; i < this.blocks.length; i++) {
      const block = this.blocks[i];
      if (block.bx !== cell.bx || block.bz !== cell.bz) continue;
      if (block.by > top) {
        top = block.by;
        topIndex = i;
      }
    }
    if (topIndex < 0) return;
    const block = this.blocks[topIndex]!;
    // #69: steen breekt alleen met een pikhouweel.
    if (!canBreakKind(player.tool, block.kind)) return;
    this.blocks.splice(topIndex, 1);
    // Een pikhouweel slijt op steen; hout en klei breek je met de hand.
    if (block.kind === 1 && player.tool === Tool.PICK) {
      player.toolWear = wearDown(player.tool, player.toolWear);
      if (isBroken(player.tool, player.toolWear)) player.tool = Tool.NONE;
    }
  }

  /**
   * How much of a fire's heat this player feels, 0..1 (#34). The HUD and the
   * drying rule both read this, so the number on screen and the number the sim
   * uses cannot drift. Derived from the fires and the weather the client already
   * has: it never travels the wire.
   */
  warmthAt(slot: number): number {
    const player = this.players.get(slot);
    if (!player) return 0;
    return warmthFromFires(this.fires, player.x, player.z, this.weather);
  }

  /** The fires as the renderer and the tests want them (read-only). */
  get fireStates(): ReadonlyArray<FireState> {
    return this.fires;
  }

  /** The placed blocks as the renderer and the tests want them (read-only). */
  get blockStates(): ReadonlyArray<BlockState> {
    return this.blocks;
  }

  /** How much the cold bites this player right now, for the HUD explanation. */
  chillFor(slot: number): number {
    const player = this.players.get(slot);
    if (!player) return 1;
    const base = chillFactor(this.weather, player.wetness);
    // Heat takes the edge off instead of switching the cold off (#34): full
    // warmth eats all of the extra hunger, half warmth only half of it.
    return 1 + (base - 1) * (1 - this.warmthAt(slot));
  }

  /**
   * The one line that explains what is happening to this player's body (#27,
   * #28): wet clothes, a fire, or the need for a fire.
   *
   * Built here rather than in web/main.ts because it needs the weather, the
   * fires and the player at once; the HUD only has to print it. Order matters:
   * something that is hurting the player comes before advice about what he could
   * do, or the warning is buried under a hint.
   */
  statusLine(slot: number): string {
    const player = this.players.get(slot);
    if (!player) return '';
    const fire = nearestBurning(this.fires, Math.round(player.x), Math.round(player.z));
    // #142: een roofdier dichtbij is urgenter dan de natheidsmelding. De
    // waarschuwing stond achter de natheidsregel en was bij natte kleren dus
    // onbereikbaar, terwijl een beet geen uitleg nodig heeft.
    const beast = this.nearestPredatorInReach(player);
    if (beast !== null) {
      return hasAxe(player.tool) || hasPick(player.tool)
        ? 'wolf: hij jaagt op je - sla met E'
        : 'wolf: vlucht, of maak eerst een bijl';
    }
    const wet = wetExplanation(this.weather, player.wetness, this.warmthAt(slot));
    if (wet !== null) return wet;
    // Near a burning fire the fire advice comes first: that is where the player
    // is standing, and "make an axe" would be advice for somewhere else.
    if (fire !== null) {
      const stokable = canStoke(player.wood, fire.remainingMs);
      const near = fireExplanation(player.wood, true, stokable);
      if (near !== null) return near;
    }
    // Beschutting (#40, #51): een dak of muur is een toestand van het lichaam,
    // geen advies, dus die komt voor de hints over wat je met hout kunt doen.
    const shelter = shelterExplanation(this.shelterAt(slot));
    if (shelter !== null) return shelter;
    // Vlees (#72): de speler draagt het en eet het met USE.
    // Een boom in de buurt (#74): hakken met gereedschap, anders niets.
    const tree = this.nearestTreeInReach(player);
    if (tree !== null) {
      return hasAxe(player.tool) || hasPick(player.tool)
        ? 'boom: E hakt hem om'
        : 'boom: je hebt een bijl nodig';
    }
    if (player.meat > 0) return 'vlees: E eet het op';
    // Gereedschap (#38): alleen als de bijl nog gemaakt kan worden.
    const tool = toolExplanation(player.tool, player.wood, player.toolWear);
    if (tool !== null) return tool;
    // Vuur en bouwen (#28, #39) zijn twee bestedingen van hetzelfde hout, dus ze
    // staan samen op de regel: eerst het vuur (overleven), dan de bouw-hint.
    const hints = [
      fireExplanation(player.wood, false, false),
      blockExplanation(player.wood),
    ].filter((hint): hint is string => hint !== null);
    if (hints.length > 0) return hints.join(' - ');
    // Last hint: what is actually edible here, from the same seasonal rule the
    // eating uses (#36). Nothing else to say means there is room for it.
    const food = this.nearestEdiblePlant(player.x, player.z);
    return food !== null ? plantExplanation(food.kind) : '';
  }

  /** The closest plant with something to eat on it, within reach (cm inputs). */
  private nearestEdiblePlant(x: number, z: number): BushState | null {
    const weather = this.weather;
    let best: BushState | null = null;
    let bestDistance = Infinity;
    for (const plant of this.bushes) {
      if (plant.berries <= 0 || plantCapacity(plant.kind, weather) === 0) continue;
      const distance = Math.hypot(plant.x - x, plant.z - z);
      if (distance <= REACH && distance < bestDistance) {
        best = plant;
        bestDistance = distance;
      }
    }
    return best;
  }

  // ---- animals -------------------------------------------------------------

  private stepAnimals(): void {
    const stepMs = Math.round(1000 / STEP_HZ);
    // Een prooi die deze stap sterft, wordt na de lus uit de lijst gehaald: tijdens
    // de lus verwijderen zou de iteratie overslaan (#72).
    const killed: AnimalState[] = [];
    for (const animal of this.animals) {
      const species = speciesOf(animal);
      const needs: Needs = {
        thirst: animal.thirst / NEED_MAX,
        hunger: animal.hunger / NEED_MAX,
        energy: animal.energy / NEED_MAX,
      };
      const x = animal.x / 100;
      const z = animal.z / 100;
      const threat = this.nearestPlayer(x, z);
      const playerDistance = threat ? Math.hypot(threat.x - x, threat.z - z) : Infinity;
      // #72: een prooi ziet een roofdier als gevaar, en een roofdier ziet een prooi.
      const predatorDistance = species.predator ? Infinity : this.nearestPredatorDistance(animal);
      const threatDistance = Math.min(playerDistance, predatorDistance);
      const perception = this.perceive(x, z, threatDistance, species);
      if (species.predator) perception.preyDistance = this.nearestPreyDistance(animal, species);

      animal.actionMs += stepMs;
      animal.decideMs -= stepMs;
      // Re-decide on the species interval, or when an idle action has dragged on:
      // a wander that cannot reach its target and a heron that has been waiting
      // long enough both need a fresh look at the world (#35).
      const wandering = animal.action === AnimalAction.WANDER && animal.actionMs > 4000;
      const waiting = animal.action === AnimalAction.WAK && animal.actionMs > 8000;
      if (animal.decideMs <= 0 || wandering || waiting) {
        const decision = decideAction(needs, perception, species);
        animal.action = decision.action;
        animal.actionMs = 0;
        animal.decideMs = Math.round(species.decisionInterval * 1000);
        animal.targetX = 0;
        animal.targetZ = 0;
      }

      let speed = species.walkSpeed;
      let dirX = 0;
      let dirZ = 0;

      switch (animal.action) {
        case AnimalAction.DRINK: {
          const water = this.nearestWater(x, z);
          if (!water || needs.thirst < 0.05) {
            animal.action = AnimalAction.WANDER;
            break;
          }
          const d = Math.hypot(water.x - x, water.z - z);
          if (d < 1.5) {
            animal.thirst = Math.max(0, animal.thirst - NEED_MAX * 0.3);
            speed = 0;
          } else {
            dirX = (water.x - x) / d;
            dirZ = (water.z - z) / d;
          }
          break;
        }
        case AnimalAction.GRAZE: {
          const bush = this.nearestBush(x, z);
          if (!bush || needs.hunger < 0.05) {
            animal.action = AnimalAction.WANDER;
            break;
          }
          const d = Math.hypot(bush.x / 100 - x, bush.z / 100 - z);
          if (d < 1.5) {
            animal.hunger = Math.max(0, animal.hunger - NEED_MAX * 0.25);
            if (this.tickCount % STEP_HZ === 0 && bush.berries > 0) bush.berries -= 1;
            speed = 0;
          } else {
            dirX = (bush.x / 100 - x) / d;
            dirZ = (bush.z / 100 - z) / d;
          }
          break;
        }
        case AnimalAction.WROET: {
          // A boar turns the ground over where it stands, so unlike GRAZE it
          // needs no bush (#35). Slower than grazing a bush: the food is leaner.
          if (needs.hunger < 0.05) {
            animal.action = AnimalAction.WANDER;
            break;
          }
          animal.hunger = Math.max(0, animal.hunger - NEED_MAX * 0.15);
          speed = 0;
          break;
        }
        case AnimalAction.WAK: {
          // A heron waits at the water's edge (#35): it recovers energy standing
          // still, but stays alert instead of lying down like REST.
          const water = this.nearestWater(x, z);
          const d = water ? Math.hypot(water.x - x, water.z - z) : Infinity;
          if (d > 8) {
            animal.action = AnimalAction.WANDER;
            break;
          }
          animal.energy = Math.min(NEED_MAX, animal.energy + species.restRate * NEED_MAX * 0.4);
          speed = 0;
          break;
        }
        case AnimalAction.FLEE: {
          // Vluchten kan van de speler zijn of van een roofdier (#72, #164: een
          // vogel die voor een wolf vlucht moet ook echt wegvliegen, niet
          // meteen "niets aan de hand" worden).
          let fleeX: number;
          let fleeZ: number;
          if (threat) {
            fleeX = threat.x;
            fleeZ = threat.z;
          } else {
            const predator = this.nearestPredator(animal);
            if (!predator) {
              animal.action = AnimalAction.WANDER;
              break;
            }
            fleeX = predator.x / 100;
            fleeZ = predator.z / 100;
          }
          const d = Math.hypot(fleeX - x, fleeZ - z) || 1;
          dirX = (x - fleeX) / d;
          dirZ = (z - fleeZ) / d;
          speed = species.fleeSpeed;
          break;
        }
        case AnimalAction.REST: {
          animal.energy = Math.min(NEED_MAX, animal.energy + species.restRate * NEED_MAX);
          speed = 0;
          break;
        }
        case AnimalAction.HUNT: {
          // Jagen (#72) en aanvallen (#73): het roofdier kiest de dichtstbijzijnde
          // prooi of de speler, jaagt erop af en bijt binnen 2,2 m.
          const prey = this.nearestPrey(animal, species);
          const preyX = prey ? prey.x / 100 : Infinity;
          const preyZ = prey ? prey.z / 100 : Infinity;
          const preyDistance = prey ? Math.hypot(preyX - x, preyZ - z) : Infinity;
          const playerDistance = threat ? Math.hypot(threat.x - x, threat.z - z) : Infinity;
          const chasingPlayer = threat !== null && playerDistance <= (species.huntRange ?? 12)
            && playerDistance < preyDistance;
          if (chasingPlayer && threat) {
            if (playerDistance < 2.2) {
              // Eén beet per BITE_EVERY_STEPS: geen schade per frame.
              if (this.tickCount % BITE_EVERY_STEPS === 0) {
                const victim = this.nearestPlayerState(x, z);
                if (victim && victim.alive) {
                  victim.health = Math.max(0, victim.health - BITE_DAMAGE);
                  if (victim.health === 0) {
                    victim.alive = false;
                    this.deaths.set(victim.slot, (this.deaths.get(victim.slot) ?? 0) + 1);
                  }
                }
              }
              speed = 0;
            } else {
              dirX = (threat.x - x) / playerDistance;
              dirZ = (threat.z - z) / playerDistance;
              speed = species.huntSpeed ?? species.fleeSpeed;
            }
          } else if (!prey) {
            animal.action = AnimalAction.WANDER;
            break;
          } else {
            const d = preyDistance;
            if (d < 1.2) {
              if (!killed.some((dead) => dead.id === prey.id)) killed.push(prey);
              speed = 0;
            } else {
              dirX = (preyX - x) / d;
              dirZ = (preyZ - z) / d;
              speed = species.huntSpeed ?? species.fleeSpeed;
            }
          }
          break;
        }
        case AnimalAction.FLY:
        default: {
          speed = animal.action === AnimalAction.FLY
            ? (species.flySpeed ?? species.walkSpeed)
            : species.walkSpeed;
          if (animal.targetX === 0 && animal.targetZ === 0) {
            const spot = this.randomSpot(x, z, 10);
            animal.targetX = Math.round(spot.x * 100);
            animal.targetZ = Math.round(spot.z * 100);
          }
          const tx = animal.targetX / 100;
          const tz = animal.targetZ / 100;
          const d = Math.hypot(tx - x, tz - z);
          if (d < 0.8) {
            animal.targetX = 0;
            animal.targetZ = 0;
            speed = 0;
          } else {
            dirX = (tx - x) / d;
            dirZ = (tz - z) / d;
          }
          break;
        }
      }

      // Hoogte (#71): een vogel klimt naar zijn kruishoogte en zakt naar de grond
      // voor drinken, grazen en rusten.
      if (species.canFly) {
        // Een vogel die vlucht, stijgt ook op: rennen op de grond ziet er
        // kapot uit en een roofdier haalt hem dan altijd in.
        const airborne = animal.action === AnimalAction.FLY || animal.action === AnimalAction.FLEE;
        const targetY = airborne ? Math.round((species.cruiseHeight ?? 0) * 100) : 0;
        const climb = Math.round(((species.flySpeed ?? species.walkSpeed) * 100) / STEP_HZ);
        if (animal.y < targetY) animal.y = Math.min(targetY, animal.y + climb);
        else if (animal.y > targetY) animal.y = Math.max(targetY, animal.y - climb);
      } else if (animal.y !== 0) {
        animal.y = 0;
      }

      if (speed > 0) {
        const perStep = speed / STEP_HZ;
        // #118: geen wereldrand; dieren kunnen overal heen lopen.
        animal.x = Math.round(animal.x + dirX * perStep * 100);
        animal.z = Math.round(animal.z + dirZ * perStep * 100);
        animal.yaw = Math.round(Math.atan2(-dirX, -dirZ) * 100);
        animal.energy = Math.max(0, animal.energy - species.walkCost * NEED_MAX);
      }

      // Needs always drift up, even while the animal is busy acting on them.
      const rates = needRates(this.weather);
      animal.thirst = Math.min(NEED_MAX, animal.thirst + species.thirstRate * NEED_MAX * rates.thirst);
      animal.hunger = Math.min(NEED_MAX, animal.hunger + species.hungerRate * NEED_MAX * rates.hunger);
    }
    for (const dead of killed) this.awardMeat(dead);
  }

  /** Na de dierenlus: de prooi verdwijnt en de speler in de buurt krijgt vlees (#72). */
  private awardMeat(dead: AnimalState): void {
    const index = this.animals.indexOf(dead);
    if (index >= 0) this.animals.splice(index, 1);
    let best: PlayerState | null = null;
    let bestDistance = Infinity;
    for (const player of this.players.values()) {
      if (!player.alive) continue;
      const d = Math.hypot(player.x / 100 - dead.x / 100, player.z / 100 - dead.z / 100);
      if (d < bestDistance) {
        bestDistance = d;
        best = player;
      }
    }
    // Binnen 25 m: je ziet de jacht, dus je raapt het vlees op (#72).
    if (best && bestDistance <= 25) best.meat = Math.min(0xff, best.meat + 1);
  }

  private perceive(x: number, z: number, threatDistance: number, species: Species): Perception {
    const water = this.nearestWater(x, z);
    const bush = this.nearestBush(x, z);
    return {
      waterDistance: water ? Math.hypot(water.x - x, water.z - z) : Infinity,
      foodDistance: bush ? Math.hypot(bush.x / 100 - x, bush.z / 100 - z) : Infinity,
      threatDistance: threatDistance <= species.alertRange ? threatDistance : Infinity,
    };
  }

  /** The closest bush that still carries berries, or null when all are bare. */
  private nearestBush(x: number, z: number): BushState | null {
    let best: BushState | null = null;
    let bestDistance = Infinity;
    for (const bush of this.bushes) {
      if (bush.berries <= 0) continue;
      const d = Math.hypot(bush.x / 100 - x, bush.z / 100 - z);
      if (d < bestDistance) {
        bestDistance = d;
        best = bush;
      }
    }
    return best;
  }

  /** The closest flooded node; the terrain world finds it around the position. */
  private nearestWater(x: number, z: number): { x: number; z: number } | null {
    return this.map.nearestWater(x, z);
  }


  private nearestPlayer(x: number, z: number): { x: number; z: number } | null {
    let best: { x: number; z: number } | null = null;
    let bestDistance = Infinity;
    for (const player of this.players.values()) {
      if (!player.alive) continue;
      const d = Math.hypot(player.x / 100 - x, player.z / 100 - z);
      if (d < bestDistance) {
        bestDistance = d;
        best = { x: player.x / 100, z: player.z / 100 };
      }
    }
    return best;
  }

  /** Een boom binnen bereik, om om te hakken (#74). */
  private nearestTreeInReach(player: PlayerState): BushState | null {
    let best: BushState | null = null;
    let bestDistance = Infinity;
    for (const plant of this.bushes) {
      if (plant.kind !== PlantKind.TREE) continue;
      const d = Math.hypot(plant.x / 100 - player.x / 100, plant.z / 100 - player.z / 100);
      if (d * 100 <= REACH && d < bestDistance) {
        bestDistance = d;
        best = plant;
      }
    }
    return best;
  }

  /** Hak de boom om: hout erbij, de boom verdwijnt, het gereedschap slijt (#74). */
  private chopTree(player: PlayerState, tree: BushState): void {
    player.wood = Math.min(WOOD_MAX, player.wood + TREE_WOOD);
    const index = this.bushes.indexOf(tree);
    if (index >= 0) this.bushes.splice(index, 1);
    player.toolWear = wearDown(player.tool, player.toolWear);
    if (isBroken(player.tool, player.toolWear)) player.tool = Tool.NONE;
  }

  /**
   * Plant een zaailing op de cel voor de speler (#74): alleen op droge, lege
   * grond en voor één hout. Geeft terug of er iets geplant is.
   */
  private tryPlantSapling(player: PlayerState): boolean {
    if (player.wood < 1) return false;
    const cell = cellAheadCm(player.x, player.z, player.yaw);
    if (this.map.heightAt(cell.bx + 0.5, cell.bz + 0.5) <= WATER_LEVEL) return false;
    for (const plant of this.bushes) {
      if (Math.floor(plant.x / 100) === cell.bx && Math.floor(plant.z / 100) === cell.bz) return false;
    }
    let nextId = 0;
    for (const plant of this.bushes) nextId = Math.max(nextId, plant.id + 1);
    player.wood -= 1;
    this.bushes.push({
      id: nextId, kind: PlantKind.SAPLING,
      x: Math.round((cell.bx + 0.5) * 100), z: Math.round((cell.bz + 0.5) * 100),
      berries: 0, regrowMs: 0,
    });
    return true;
  }

  /** Een roofdier binnen slaanbereik, voor de tegenaanval met gereedschap (#73). */
  private nearestPredatorInReach(player: PlayerState): AnimalState | null {
    let best: AnimalState | null = null;
    let bestDistance = Infinity;
    for (const animal of this.animals) {
      if (!speciesOf(animal).predator) continue;
      const d = Math.hypot(animal.x / 100 - player.x / 100, animal.z / 100 - player.z / 100);
      if (d * 100 <= FIGHT_REACH && d < bestDistance) {
        bestDistance = d;
        best = animal;
      }
    }
    return best;
  }

  /** De dichtstbijzijnde levende speler zelf, voor de beet van een roofdier (#73). */
  private nearestPlayerState(x: number, z: number): PlayerState | null {
    let best: PlayerState | null = null;
    let bestDistance = Infinity;
    for (const player of this.players.values()) {
      if (!player.alive) continue;
      const d = Math.hypot(player.x / 100 - x, player.z / 100 - z);
      if (d < bestDistance) {
        bestDistance = d;
        best = player;
      }
    }
    return best;
  }

  /** Afstand tot het dichtstbijzijnde roofdier, voor de vlucht van een prooi (#72). */
  private nearestPredatorDistance(animal: AnimalState): number {
    let best = Infinity;
    for (const other of this.animals) {
      if (other.id === animal.id) continue;
      const species = speciesOf(other);
      if (!species.predator) continue;
      const d = Math.hypot(other.x / 100 - animal.x / 100, other.z / 100 - animal.z / 100);
      if (d < best) best = d;
    }
    return best;
  }

  /** Het dichtstbijzijnde roofdier, voor een prooi die vlucht (ook zonder speler in de buurt). */
  private nearestPredator(animal: AnimalState): AnimalState | null {
    let best: AnimalState | null = null;
    let bestDistance = Infinity;
    for (const other of this.animals) {
      if (other.id === animal.id) continue;
      if (!speciesOf(other).predator) continue;
      const d = Math.hypot(other.x / 100 - animal.x / 100, other.z / 100 - animal.z / 100);
      if (d < bestDistance) {
        bestDistance = d;
        best = other;
      }
    }
    return best;
  }

  /** Afstand tot de dichtstbijzijnde prooi binnen het jachtbereik (#72). */
  private nearestPreyDistance(animal: AnimalState, species: Species): number {
    const range = species.huntRange ?? 12;
    let best = Infinity;
    for (const other of this.animals) {
      if (other.id === animal.id) continue;
      if (speciesOf(other).predator) continue;
      const d = Math.hypot(other.x / 100 - animal.x / 100, other.z / 100 - animal.z / 100);
      if (d < best && d <= range) best = d;
    }
    return best;
  }

  /** De dichtstbijzijnde prooi zelf, voor de jacht (#72). */
  private nearestPrey(animal: AnimalState, species: Species): AnimalState | null {
    const range = species.huntRange ?? 12;
    let best: AnimalState | null = null;
    let bestDistance = Infinity;
    for (const other of this.animals) {
      if (other.id === animal.id) continue;
      if (speciesOf(other).predator) continue;
      const d = Math.hypot(other.x / 100 - animal.x / 100, other.z / 100 - animal.z / 100);
      if (d < bestDistance && d <= range) {
        bestDistance = d;
        best = other;
      }
    }
    return best;
  }

  private stepBushes(): void {
    // Wet weather and spring speed growth up; winter nearly stops it. The
    // counter stays an integer by adding a rounded step instead of a float.
    const weather = this.weather;
    const speed = regrowMultiplier(weather);
    const stepMs = Math.max(1, Math.round((1000 / STEP_HZ) * speed));
    for (const plant of this.bushes) {
      // Een zaailing groeit na verloop van tijd uit tot een boom (#74).
      if (plant.kind === PlantKind.SAPLING) {
        plant.regrowMs += stepMs;
        if (plant.regrowMs >= SAPLING_GROW_MS) {
          plant.kind = PlantKind.TREE;
          plant.berries = TREE_WOOD;
          plant.regrowMs = 0;
        }
        continue;
      }
      if (plant.kind === PlantKind.TREE) continue;
      // How much this plant can carry is a rule of the season (#36): a bush is
      // bare in winter, a mushroom only exists in autumn. Picking it is state.
      const capacity = plantCapacity(plant.kind, weather);
      if (capacity === 0) {
        plant.berries = 0;
        plant.regrowMs = 0;
        continue;
      }
      if (plant.berries > capacity) plant.berries = capacity;
      if (plant.berries >= capacity) {
        plant.regrowMs = 0;
        continue;
      }
      plant.regrowMs += stepMs;
      if (plant.regrowMs >= BUSH_REGROW_MS) {
        plant.regrowMs = 0;
        plant.berries += 1;
      }
    }
  }

  // ---- spawning ------------------------------------------------------------

  private spawnBushes(count: number): void {
    for (let i = 0; i < count; i++) {
      const spot = this.findLand(0.05 + i * 0.07);
      // Every fourth plant is a mushroom (#36), every fifth a tree (#74). The
      // kind is state, so a guest sees the same plant; the season decides
      // whether it is edible.
      const kind = i % 5 === 4
        ? PlantKind.TREE
        : (i % 4 === 3 ? PlantKind.MUSHROOM : PlantKind.BUSH);
      this.bushes.push({
        id: i,
        kind,
        x: Math.round(spot.x * 100),
        z: Math.round(spot.z * 100),
        berries: kind === PlantKind.TREE ? TREE_WOOD : plantCapacity(kind, this.weather),
        regrowMs: 0,
      });
    }
  }

  private spawnAnimals(count: number): void {
    for (let i = 0; i < count; i++) {
      const spot = this.findLand(0.55 + i * 0.031);
      this.animals.push({
        id: i,
        species: i % SPECIES_ORDER.length,
        x: Math.round(spot.x * 100),
        z: Math.round(spot.z * 100),
        y: 0,
        yaw: 0,
        action: AnimalAction.WANDER,
        thirst: 200 + (i * 37) % 300,
        hunger: 200 + (i * 53) % 300,
        energy: 600,
        decideMs: 0,
        targetX: 0,
        targetZ: 0,
        actionMs: 0,
      });
    }
  }

  /**
   * Deterministic land spot: walk a low-discrepancy path until a sample sits
   * comfortably above the waterline. `offset` shifts the walk per entity.
   *
   * #118: the starting island is still the old 192-cell window, so spawns stay
   * exactly where they were and the world the player knows is unchanged. The
   * fallback keeps walking outward in case that area is all water, because there
   * is no longer a "buiten de kaart" to fall back to.
   */
  private findLand(offset: number): { x: number; z: number } {
    const span = 192 - 16;
    for (let i = 0; i < 4096; i++) {
      const t = (offset + i * 0.017) % 1;
      const x = 8 + Math.floor(t * span * 7) % span;
      const z = 8 + Math.floor(t * span * 11) % span;
      if (this.map.heightAt(x, z) > WATER_LEVEL + 0.6) return { x, z };
    }
    // The old window had no dry land for this offset: search outward from its
    // centre in deterministic rings. There is always land somewhere.
    const centre = Math.floor(span / 2) + 8;
    for (let radius = 1; radius < 4096; radius++) {
      for (let dz = -radius; dz <= radius; dz++) {
        for (let dx = -radius; dx <= radius; dx++) {
          if (Math.max(Math.abs(dx), Math.abs(dz)) !== radius) continue;
          const x = centre + dx;
          const z = centre + dz;
          if (this.map.heightAt(x, z) > WATER_LEVEL + 0.6) return { x, z };
        }
      }
    }
    return { x: centre, z: centre };
  }

  /** Local random spot for wandering, in world units. */
  private randomSpot(x: number, z: number, radius: number): { x: number; z: number } {
    const a = nextRandom(this.rngState);
    this.rngState = a.state;
    const b = nextRandom(this.rngState);
    this.rngState = b.state;
    const angle = a.value * Math.PI * 2;
    const distance = 2 + b.value * radius;
    // #118: no world clamp; a wander target may be anywhere the animal stands.
    return {
      x: x + Math.cos(angle) * distance,
      z: z + Math.sin(angle) * distance,
    };
  }
}

/**
 * A need period stretched by a weather multiplier: rate 2 means twice as often,
 * rate 0.5 half as often. Clamped to at least one step so the modulo stays
 * meaningful, and rounded to an integer so the tick arithmetic stays exact.
 */
function scaledEvery(baseSteps: number, rate: number): number {
  if (!Number.isFinite(rate) || rate <= 0) return baseSteps;
  return Math.max(1, Math.round(baseSteps / rate));
}

function speciesOf(animal: AnimalState): Species {
  return SPECIES[SPECIES_ORDER[animal.species % SPECIES_ORDER.length]];
}

/** Animals travel as-is: they carry nothing that only exists locally. */
function restoreAnimal(a: AnimalState): AnimalState {
  return a;
}






































