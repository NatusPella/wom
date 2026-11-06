// GameWorld: the WorldProvider on top of the survival sim. It reads the sim's
// state (heightmap, players, animals, bushes) and hands the runtime plain
// renderables. It owns no game logic and mutates nothing: the sim is the world,
// this is just the view of it.
//
// Rebuild discipline: the terrain mesh is expensive and the terrain is static
// except for terraforming, so it is rebuilt only when a heightmap node actually
// changed. Everything that moves (players, animals, bushes) is a small
// per-object geometry with a transform matrix, so a moving animal costs no
// re-meshing at all.

import type {
  GeometryData,
  RaycastHit,
  Renderable,
  V3,
  WorldProvider,
} from '../contracts/world-provider.ts';
import type { AnimalState, BlockState, BushState, FireState, PlayerState } from './state.ts';
import { PlantKind } from './state.ts';
import { LatestWins, type TerrainMesher } from './terrain-mesh.ts';
import { viewSpec } from './view-distance.ts';
import { SPECIES } from './nature.ts';
import type { TerrainSim } from './sim.ts';
import { Season, WET_MAX } from './weather.ts';
import { InterpolatedView, type ViewAnimal, type ViewBush, type ViewPlayer } from './interp-view.ts';
import {
  TERRAIN_CHUNK_CELLS,
  TERRAIN_SAMPLES,
  WORLD_SIZE,
  buildTerrainChunkGeometry,
  buildTerrainGeometry,
  buildWaterGeometry,
} from './terrain-data.ts';
// #117: de wereldvulling is puur afgeleid van seed en hoogte; deze twee modules
// maken er decoratie-renderables en ambient leven van.
import {
  AMBIENT_BIRD_COUNT,
  SCATTER_KINDS,
  ambientBirds,
  emptyScatterCounts,
  type ScatterCounts,
} from './scatter.ts';
import { buildAnimalGeometry, buildBirdGeometry, buildScatterChunk, type ScatterChunkGeometry } from './scatter-mesh.ts';

/** Renderable ids are grouped so the backend can cache them by identity. */
const TERRAIN_ID = 0;
/** Chunks krijgen elk een eigen renderable (#75); de basis ligt ver buiten de andere ids. */
const TERRAIN_CHUNK_ID_BASE = 20_000;
/** Adaptief zichtniveau (#99): 0 = vol, 1 = ver, 2 = kort. */
const WATER_ID = 1;
const BUSH_BASE_ID = 100;
const ANIMAL_BASE_ID = 500;
const PLAYER_BASE_ID = 1000;
/**
 * Fires get their own group above the players (#28). The fire id is two bytes
 * since state v4 (#29), but the other groups are far below 2000, so the base
 * still keeps the groups apart.
 */
// #153: blokken en vuren hadden bases van 3000/2000 en konden vanaf ~7.000
// blokken of ~8.000 vuren botsen met de chunk-id's (10.000/20.000). De bases
// liggen nu ver uit elkaar; een id is een render-key, geen spelgegeven.
const FIRE_BASE_ID = 200_000;
/** #39: blokken staan boven de vuren in de id-ruimte. */
const BLOCK_BASE_ID = 100_000;
/** #117: decoratie per terrein-chunk; een eigen id-groep, los van de blokken. */
const SCATTER_CHUNK_ID_BASE = 10_000;
/** #117: de ambient-vogels staan boven de decoratie in de id-ruimte. */
const AMBIENT_BIRD_ID_BASE = 15_000;

/**
 * De render-id-groepen (#153). Elke soort heeft een eigen basis ver uit elkaar,
 * zodat een blok of vuur nooit de id van een chunk of decoratie kan krijgen.
 * De test in world-game_test bewaakt dat de bereiken niet overlappen.
 */
export const RENDER_ID_BASES = {
  plant: BUSH_BASE_ID,
  animal: ANIMAL_BASE_ID,
  player: PLAYER_BASE_ID,
  scatter: SCATTER_CHUNK_ID_BASE,
  ambient: AMBIENT_BIRD_ID_BASE,
  terrain: TERRAIN_CHUNK_ID_BASE,
  block: BLOCK_BASE_ID,
  fire: FIRE_BASE_ID,
} as const;

/** A capsule-ish body: a box is enough for the low-poly look and cheap. */
function buildBox(width: number, height: number, depth: number, colour: [number, number, number]): GeometryData {
  const hx = width / 2;
  const hz = depth / 2;
  const corners: [number, number, number][] = [
    [-hx, 0, -hz], [hx, 0, -hz], [hx, height, -hz], [-hx, height, -hz],
    [-hx, 0, hz], [hx, 0, hz], [hx, height, hz], [-hx, height, hz],
  ];
  // Six quads, counter-clockwise from outside.
  const faces: [number, number, number, number, number, number, number][] = [
    [0, 1, 2, 0, 1, 2, 3],
    [5, 4, 7, 5, 4, 7, 6],
    [1, 5, 6, 1, 5, 6, 2],
    [4, 0, 3, 4, 0, 3, 7],
    [3, 2, 6, 3, 2, 6, 7],
    [4, 5, 1, 4, 5, 1, 0],
  ];
  const positions = new Float32Array(24 * 3);
  const normals = new Float32Array(24 * 3);
  const uvs = new Float32Array(24 * 2);
  const colors = new Float32Array(24 * 3);
  const indices = new Uint32Array(36);

  let v = 0;
  let u = 0;
  let i = 0;
  for (const face of faces) {
    const quad = [face[0], face[1], face[2], face[3]];
    const ax = corners[quad[1]][0] - corners[quad[0]][0];
    const ay = corners[quad[1]][1] - corners[quad[0]][1];
    const az = corners[quad[1]][2] - corners[quad[0]][2];
    const bx = corners[quad[2]][0] - corners[quad[0]][0];
    const by = corners[quad[2]][1] - corners[quad[0]][1];
    const bz = corners[quad[2]][2] - corners[quad[0]][2];
    const nx = ay * bz - az * by;
    const ny = az * bx - ax * bz;
    const nz = ax * by - ay * bx;
    const length = Math.hypot(nx, ny, nz) || 1;

    for (const corner of quad) {
      positions[v] = corners[corner][0];
      positions[v + 1] = corners[corner][1];
      positions[v + 2] = corners[corner][2];
      normals[v] = nx / length;
      normals[v + 1] = ny / length;
      normals[v + 2] = nz / length;
      colors[v] = colour[0];
      colors[v + 1] = colour[1];
      colors[v + 2] = colour[2];
      v += 3;
      uvs[u] = 0;
      uvs[u + 1] = 1;
      u += 2;
    }
    // Two triangles: 0-1-2 and 0-2-3 of the quad just written.
    const base = v / 3 - 4;
    indices[i++] = base;
    indices[i++] = base + 1;
    indices[i++] = base + 2;
    indices[i++] = base;
    indices[i++] = base + 2;
    indices[i++] = base + 3;
  }

  return { positions, normals, uvs, indices, colors };
}

/** A column matrix for a translated (and optionally yaw-rotated) body. */
function transformAt(x: number, y: number, z: number, yaw: number, scale = 1): Float32Array {
  const cos = Math.cos(yaw) * scale;
  const sin = Math.sin(yaw) * scale;
  const out = new Float32Array(16);
  out[0] = cos;
  out[2] = -sin;
  out[5] = scale;
  out[8] = sin;
  out[10] = cos;
  out[12] = x;
  out[13] = y;
  out[14] = z;
  out[15] = 1;
  return out;
}

/**
 * How each species looks (#35): colour and body box, keyed by the name in
 * `SPECIES` so a palette entry and a geometry cannot get out of step with the
 * species list. A species without an entry still draws as the default body, which
 * the world-game test would catch as a missing palette entry.
 */
const ANIMAL_LOOKS: Record<string, { colour: [number, number, number]; size: [number, number, number] }> = {
  hert: { colour: [0.52, 0.36, 0.22], size: [0.9, 0.9, 1.5] }, // warm brown
  konijn: { colour: [0.72, 0.70, 0.66], size: [0.5, 0.5, 0.8] }, // pale grey, small
  geit: { colour: [0.80, 0.78, 0.70], size: [0.7, 0.8, 1.2] }, // off-white
  everzwijn: { colour: [0.33, 0.28, 0.24], size: [0.9, 0.7, 1.3] }, // dark, low
  reiger: { colour: [0.70, 0.72, 0.74], size: [0.4, 1.3, 0.5] }, // tall, thin
  wolf: { colour: [0.38, 0.38, 0.40], size: [0.7, 0.8, 1.3] }, // grey hunter (#72)
  vogel: { colour: [0.62, 0.58, 0.52], size: [0.4, 0.35, 0.6] }, // small flyer (#71)
};
const ANIMAL_DEFAULT_LOOK = { colour: [0.6, 0.5, 0.4] as [number, number, number], size: [0.9, 0.9, 1.5] as [number, number, number] };
const BUSH_COLOR: [number, number, number] = [0.20, 0.42, 0.24];
const BUSH_BERRY_COLOR: [number, number, number] = [0.55, 0.13, 0.20];
/** #36: a mushroom reads as a warm cap on a pale stem, not as a green bush. */
const MUSHROOM_COLOR: [number, number, number] = [0.66, 0.35, 0.22];
const MUSHROOM_BARE_COLOR: [number, number, number] = [0.52, 0.48, 0.40];
const PLAYER_COLOR: [number, number, number] = [0.24, 0.36, 0.58];
/** #28: what a fire looks like. Colour only - the shape is the same box. */
const FIRE_COLOR: [number, number, number] = [0.95, 0.55, 0.16];
/** #39: gezaagd hout, warmer dan de struik maar donkerder dan zand. */
const BLOCK_COLORS: Record<number, [number, number, number]> = {
  0: [0.56, 0.42, 0.26], // hout
  1: [0.52, 0.52, 0.54], // steen
  2: [0.62, 0.38, 0.28], // klei
};
/** #27: soaked clothes read as darker and colder than a dry jacket. */
const PLAYER_WET_COLOR: [number, number, number] = [0.16, 0.24, 0.39];

/**
 * The colour of a player's clothes at a given wetness (#27).
 *
 * A pure function of the sim value, in the same spirit as `groundLook`: `0`
 * returns the palette's dry colour *exactly*, so a dry player is unchanged, and
 * the shift is monotone towards a darker blue-grey so it can never flicker as
 * the player dries. Kept here rather than in the renderer because it is the
 * world's body that changes, and because a check can prove it without a GPU.
 */
export function playerLook(wetness: number, max = WET_MAX): [number, number, number] {
  const t = Math.max(0, Math.min(1, wetness / max));
  return [
    PLAYER_COLOR[0] + (PLAYER_WET_COLOR[0] - PLAYER_COLOR[0]) * t,
    PLAYER_COLOR[1] + (PLAYER_WET_COLOR[1] - PLAYER_COLOR[1]) * t,
    PLAYER_COLOR[2] + (PLAYER_WET_COLOR[2] - PLAYER_COLOR[2]) * t,
  ];
}

/**
 * How many shades of wet a body has. The renderer caches one material per key,
 * so a per-frame colour would mean a new material per frame; three buckets give
 * a visibly gradual soak with four materials in total, and a bucket only changes
 * when the player crosses it.
 */
const WET_SHADES = 3;

/** The material key for a body: dry, dead, or one of the wet shades (#27). */
export function playerMaterialKey(alive: boolean, wetness: number): string {
  if (!alive) return 'player-dead';
  if (wetness <= 0) return 'player';
  const shade = Math.min(WET_SHADES, Math.ceil((wetness / WET_MAX) * WET_SHADES));
  return `player-wet-${shade}`;
}

/**
 * #117: wat de wereldvulling in de wereld zette en wat er nu van getekend wordt.
 * `total`/`perKind` gelden de hele wereld; `drawn` volgt dezelfde chunk-culling en
 * LOD als het terrein, dus een verre chunk telt alleen zijn grote props.
 */
export interface ScatterStats {
  total: number;
  perKind: ScatterCounts;
  /** Props in de chunks die nu getekend worden (dus na LOD). */
  drawn: number;
  /** Aantal decoratie-renderables in beeld (één per chunk). */
  drawnMeshes: number;
  /** Driehoeken van die decoratie, voor de browsercheck en de meting. */
  triangles: number;
  /** De eerste vogel van de ambient-flock, als bewijs dat hij beweegt. */
  ambient: { birds: number; x: number; y: number; z: number };
}

export interface GameWorldOptions {
  /** Player slot the local camera controls; that body is hidden. */
  localSlot?: number;
  /** Guest mode: render a blended, slightly old frame from the host's
      snapshots instead of the newest one, so 20 Hz does not look like 20 fps. */
  interpolate?: boolean;
  /**
   * Rebuild the terrain mesh off the main thread. Without one (or with null) the
   * rebuild is synchronous, which is fine for tests and small worlds but stalls
   * the frame while a player terraforms.
   */
  mesher?: TerrainMesher | null;
}

export class GameWorld implements WorldProvider {
  private sim: TerrainSim;
  private localSlot: number;
  private items: Renderable[] = [];
  /** Eén geometry per chunk en LOD-niveau (#75). */
  private viewLevel = 0;
  /** Resultaten van de mesher die nog toegepast moeten worden (#100). */
  private meshQueue: Array<{ x: number; z: number; step: number; geometry: GeometryData }> = [];
  /** Hoeveel chunk-resultaten per frame toegepast worden (#100). */
  private readonly meshApplyBudget = 4;
  private terrainChunks: Array<{
    x: number;
    z: number;
    step: number;
    geometries: Map<number, GeometryData>;
  }> = [];
  /** #117: decoratie per terrein-chunk, puur uit seed en hoogte. */
  private scatterChunks: ScatterChunkGeometry[] = [];
  private water: GeometryData;
  /** Heightmap snapshot the current terrain mesh was built from. */
  private heightsSeen: Uint8Array;
  private disposed = false;
  /** Optional off-thread mesh builder; null means "build it right here". */
  private mesher: TerrainMesher | null;
  /** How many times a new terrain mesh was actually applied. */
  private meshCount = 0;
  /** Generations of in-flight mesh requests, so a stale result cannot land. */
  private meshWins = new LatestWins();

  private view: InterpolatedView | null = null;
  private clock = 0;

  private animalGeometries: GeometryData[];
  private bushGeometry: GeometryData;
  private bushBareGeometry: GeometryData;
  /** #36: an edible mushroom and the stump that is left after picking. */
  private mushroomGeometry: GeometryData;
  private mushroomBareGeometry: GeometryData;
  /** #74: een boom en een zaailing. */
  private treeGeometry: GeometryData;
  private saplingGeometry: GeometryData;
  private playerGeometry: GeometryData;
  private fireGeometry: GeometryData;
  private blockGeometry: GeometryData;
  /** #117: één geometry voor de hele ambient-flock; de vlucht is een matrix. */
  private birdGeometry: GeometryData;

  constructor(sim: TerrainSim, options: GameWorldOptions = {}) {
    this.sim = sim;
    this.localSlot = options.localSlot ?? 0;
    this.mesher = options.mesher ?? null;
    if (options.interpolate) this.view = new InterpolatedView();
    this.buildTerrainChunksSync();
    this.water = buildWaterGeometry();
    this.heightsSeen = this.heightSignature();
    // #117: de decoratie hangt aan de hoogtemap; bouw hem één keer na het terrein.
    this.rebuildScatterChunks();

    // One real body per species (#35, #165): legs, head and tail instead of one
    // box that was half sunk into the ground. The geometry is shared by every
    // animal of that species; the look table still supplies the palette colour.
    this.animalGeometries = Object.keys(SPECIES).map((name) => buildAnimalGeometry(name));
    this.bushGeometry = buildBox(1.1, 1.0, 1.1, [1, 1, 1]);
    this.bushBareGeometry = buildBox(0.7, 0.6, 0.7, [0.28, 0.30, 0.22]);
    // #36: a small dome on a short stem reads as a mushroom next to a bush.
    this.mushroomGeometry = buildBox(0.55, 0.45, 0.55, [1, 1, 1]);
    this.mushroomBareGeometry = buildBox(0.22, 0.16, 0.22, [1, 1, 1]);
    this.treeGeometry = buildBox(0.9, 3.4, 0.9, [1, 1, 1]);
    this.saplingGeometry = buildBox(0.3, 0.5, 0.3, [1, 1, 1]);
    this.playerGeometry = buildBox(0.6, 1.8, 0.6, [1, 1, 1]);
    // A low, wide pyramid of sticks: clearly not a player, clearly a fire.
    this.fireGeometry = buildBox(0.8, 0.5, 0.8, [1, 1, 1]);
    // #39: één kubus van 1 m, precies op het terrein-raster.
    this.blockGeometry = buildBox(1, 1, 1, [1, 1, 1]);
    // #117: de vogels delen één klein lichaam, net als de dieren.
    this.birdGeometry = buildBirdGeometry();

    this.rebuild();
  }

  // ---- WorldProvider -------------------------------------------------------

  /**
   * How many terrain meshes have been applied. Exposed so a check can prove the
   * off-thread mesh actually landed instead of the world silently keeping its
   * first mesh forever.
   */
  get terrainMeshCount(): number {
    return this.meshCount;
  }

  /**
   * #117: wat de wereldvulling in de wereld zette en wat er nu van getekend
   * wordt. `total` en `perKind` gelden de hele wereld; `drawn`, `drawnMeshes` en
   * `triangles` volgen dezelfde chunk-culling en LOD als het terrein. `ambient`
   * geeft de eerste vogel, zodat een check kan zien dat de vlucht echt beweegt.
   */
  scatterStats(): ScatterStats {
    const perKind = emptyScatterCounts();
    let total = 0;
    let drawn = 0;
    let drawnMeshes = 0;
    let triangles = 0;
    const spec = viewSpec(this.viewLevel);
    this.scatterChunks.forEach((chunk, index) => {
      total += chunk.detailCount;
      for (const kind of SCATTER_KINDS) perKind[kind] += chunk.perKind[kind];
      if (this.chunkDistance(chunk.x, chunk.z) > spec.maxChunkM) return;
      const sparse = (this.terrainChunks[index]?.step ?? 1) === 2;
      const count = sparse ? chunk.sparseCount : chunk.detailCount;
      // Alleen chunks met props worden getekend (#117); de teller moet daarmee
      // gelijk lopen als de renderables.
      if (count === 0) return;
      drawn += count;
      triangles += sparse ? chunk.sparseTriangles : chunk.detailTriangles;
      drawnMeshes++;
    });
    const bird = ambientBirds(
      this.sim.map.seed,
      this.clock,
      this.sim.map,
      WORLD_SIZE / 2,
      WORLD_SIZE / 2,
    )[0]!;
    return {
      total,
      perKind,
      drawn,
      drawnMeshes,
      triangles,
      ambient: { birds: AMBIENT_BIRD_COUNT, x: bird.x, y: bird.y, z: bird.z },
    };
  }

  /** The slot this client controls; the camera follows it. */
  setLocalSlot(slot: number): void {
    this.localSlot = slot;
  }

  async load(): Promise<void> {
    this.rebuild();
  }

  /** The sim streams nothing: the whole 96x96 map is resident. */
  update(dt: number, _camera: V3): void {
    if (this.disposed) return;
    this.clock += dt;
    if (this.terrainChanged()) this.remeshTerrain();
    // #100: de mesher levert per chunk; pas er per frame een paar toe in plaats
    // van de hele wereld in één frame. De oude mesh blijft zichtbaar tot hij aan
    // de beurt is, dus de wereld knippert niet grijs.
    this.applyMeshQueue();
    this.rebuild();
  }

  /** Hoeveel mesh-resultaten nog wachten (#100); voor tests en de stats. */
  get terrainQueueLength(): number {
    return this.meshQueue.length;
  }

  private applyMeshQueue(): void {
    if (this.meshQueue.length === 0) return;
    const batch = this.meshQueue.splice(0, this.meshApplyBudget);
    for (const chunk of batch) {
      const target = this.terrainChunks.find((entry) => entry.x === chunk.x && entry.z === chunk.z);
      target?.geometries.set(chunk.step, chunk.geometry);
    }
  }

  /**
   * Zet het interpoleren van gast-snapshots aan of uit. Nodig na een hostwissel
   * (#101): wie host wordt, speelt de sim zelf en interpoleert niet meer.
   */
  setInterpolate(on: boolean): void {
    if (on && !this.view) this.view = new InterpolatedView();
    if (!on) this.view = null;
  }

  /** Het adaptieve zichtniveau (#99); 0 = vol detail, hoger = korter kijken. */
  setViewLevel(level: number): void {
    if (!Number.isFinite(level)) return;
    this.viewLevel = Math.max(0, Math.min(2, Math.trunc(level)));
  }

  /** Alle chunks van de wereld, in een vaste volgorde (#75). */
  private chunkCoords(): Array<{ x: number; z: number }> {
    const perSide = Math.max(1, Math.round(WORLD_SIZE / TERRAIN_CHUNK_CELLS));
    const coords: Array<{ x: number; z: number }> = [];
    for (let z = 0; z < perSide; z++) {
      for (let x = 0; x < perSide; x++) coords.push({ x, z });
    }
    return coords;
  }

  /** Bouw alle chunks op de hoofdthread, beide LOD-niveaus (#75). */
  private buildTerrainChunksSync(): void {
    this.terrainChunks = this.chunkCoords().map(({ x, z }) => {
      const geometries = new Map<number, GeometryData>();
      geometries.set(1, buildTerrainChunkGeometry(this.sim.map, x, z, 1));
      geometries.set(2, buildTerrainChunkGeometry(this.sim.map, x, z, 2));
      return { x, z, step: 1, geometries };
    });
  }

  /**
   * #117: bouw de decoratie per terrein-chunk opnieuw. De props komen puur uit
   * seed + hoogte, dus na een terreinwijziging (waar de hoogte echt verandert)
   * moeten ze mee; anders zou een rots boven de oude grond zweven.
   */
  private rebuildScatterChunks(): void {
    this.scatterChunks = this.chunkCoords().map(({ x, z }) => buildScatterChunk(
      this.sim.map.seed,
      this.sim.map,
      x,
      z,
      TERRAIN_CHUNK_CELLS,
    ));
  }

  /** Afstand van de speler tot het midden van een chunk, in meters. */
  private chunkDistance(x: number, z: number): number {
    const player = this.sim.playerAt(this.localSlot);
    const cx = (x + 0.5) * TERRAIN_CHUNK_CELLS;
    const cz = (z + 0.5) * TERRAIN_CHUNK_CELLS;
    if (!player) return Infinity;
    return Math.hypot(player.x / 100 - cx, player.z / 100 - cz);
  }

  /**
   * LOD met hysteresis (#75): dichtbij vol detail, ver weg grof. De drempels
   * liggen uit elkaar, zodat een speler op de grens niet elke frame wisselt.
   */
  private chunkLodFor(chunk: { x: number; z: number; step: number }): number {
    const distance = this.chunkDistance(chunk.x, chunk.z);
    const spec = viewSpec(this.viewLevel);
    if (chunk.step === 1) return distance > spec.nearM ? 2 : 1;
    return distance < spec.farM ? 1 : 2;
  }

  /**
   * Rebuild the terrain mesh, off-thread when a mesher was given.
   *
   * `heightsSeen` is updated when the *request* is made, not when the result
   * arrives: otherwise every frame during a build would queue another one. The
   * previous mesh keeps rendering until the new one is ready, so the world never
   * blinks grey while the player terraforms.
   */
  private remeshTerrain(): void {
    const heights = this.sim.map.heights;
    if (!this.mesher) {
      this.meshQueue = [];
      this.buildTerrainChunksSync();
      this.rebuildScatterChunks();
      this.heightsSeen = this.heightSignature();
      this.meshCount++;
      return;
    }

    const generation = this.meshWins.next();
    // Een nieuwe aanvraag maakt oud wachtend werk waardeloos (#100).
    this.meshQueue = [];
    const snapshot = heights.slice();
    // #117: de decoratie hangt aan de hoogtes van dit moment, niet aan de
    // mesh die later binnenkomt; bouw hem dus meteen bij de aanvraag.
    this.rebuildScatterChunks();
    this.heightsSeen = this.heightSignature();
    const coords = this.chunkCoords();
    const jobs: Array<Promise<{ x: number; z: number; step: number; geometry: GeometryData }>> = [];
    for (const { x, z } of coords) {
      for (const step of [1, 2]) {
        jobs.push(this.mesher.build({ heights: snapshot, seed: this.sim.map.seed, chunk: { x, z, step } })
          .then((built) => ({ x, z, step, geometry: built.geometry })));
      }
    }
    Promise.all(jobs).then((built) => {
      // A worker can finish after the world was thrown away, or after a newer
      // request was issued; both must be ignored.
      if (this.disposed || !this.meshWins.isCurrent(generation)) return;
      // #100: niet alles in dit ene frame toepassen; de update-lus doet een
      // paar per frame. De telling gaat wel meteen omhoog: het werk is klaar.
      this.meshQueue = built;
      this.meshCount++;
      this.rebuild();
    }).catch((error: unknown) => {
      // A failed offload must not leave the player on a stale world with no
      // explanation: fall back to meshing here and say so once.
      console.error('terrein-mesh in de worker mislukte, nu op de hoofdthread', error);
      if (this.disposed) return;
      this.buildTerrainChunksSync();
      this.meshCount++;
      this.rebuild();
    });
  }

  /** Guest side: offer a received snapshot payload for the blended view. */
  feedSnapshot(bytes: Uint8Array): void {
    this.view?.feed(bytes, this.clock);
  }

  renderables(): ReadonlyArray<Renderable> {
    return this.items;
  }

  raycast(origin: V3, direction: V3): RaycastHit | null {
    if (this.disposed) return null;
    return this.sim.map.raycast(origin, direction);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.items = [];
    // #117: de decoratie-geometrie is per chunk opgebouwd; laat hem vrij.
    this.scatterChunks = [];
    this.mesher?.dispose();
    this.mesher = null;
  }

  // ---- view ----------------------------------------------------------------

  /** The terrain mesh only changes when a heightmap node really changed. */
  private terrainChanged(): boolean {
    const heights = this.sim.map.heights;
    if (heights.length !== this.heightsSeen.length) return true;
    for (let i = 0; i < heights.length; i++) {
      if (heights[i] !== this.heightsSeen[i]) return true;
    }
    return false;
  }

  private heightSignature(): Uint8Array {
    const out = new Uint8Array(this.sim.map.heights.length);
    for (let i = 0; i < out.length; i++) out[i] = this.sim.map.heights[i];
    return out;
  }

  private rebuild(): void {
    // #75: elke chunk is een eigen renderable met zijn eigen LOD. Verre chunks
    // gebruiken de grove mesh (step 2); de renderer kan ze daardoor ook los
    // cullen in plaats van de hele wereld te tekenen.
    // #99: het adaptieve niveau bepaalt hoe ver een chunk nog getekend wordt.
    const spec = viewSpec(this.viewLevel);
    const terrainItems: Renderable[] = [];
    this.terrainChunks.forEach((chunk, index) => {
      if (this.chunkDistance(chunk.x, chunk.z) > spec.maxChunkM) return;
      const step = this.chunkLodFor(chunk);
      chunk.step = step;
      const geometry = chunk.geometries.get(step) ?? chunk.geometries.get(1);
      terrainItems.push({
        id: TERRAIN_CHUNK_ID_BASE + index,
        lod: step - 1,
        geometry: geometry!,
        materialKey: 'terrain',
      });
    });
    const items: Renderable[] = [
      ...terrainItems,
      { id: WATER_ID, lod: 0, geometry: this.water, materialKey: 'water' },
    ];

    // #117: de decoratie volgt dezelfde chunks, culling en LOD als het terrein.
    // De LOD komt van de terrein-chunk (met zijn hysteresis), zodat decoratie en
    // grond samen omschakelen en een verre chunk alleen zijn grote props toont.
    this.scatterChunks.forEach((chunk, index) => {
      if (this.chunkDistance(chunk.x, chunk.z) > spec.maxChunkM) return;
      const step = this.terrainChunks[index]?.step ?? 1;
      const geometry = step === 1 ? chunk.detail : chunk.sparse;
      // Een chunk zonder props (diep water, rotswand) levert geen mesh op;
      // een lege renderable zou alleen tekenwerk en verwarring kosten.
      if (geometry.positions.length === 0) return;
      items.push({
        id: SCATTER_CHUNK_ID_BASE + index,
        lod: step - 1,
        geometry,
        materialKey: 'scatter',
      });
    });

    // A guest draws the blended frame; a host (or solo player) draws the sim's
    // own state, which is already exact.
    // #36: mushrooms only exist in autumn, so the rest of the year they are not
    // drawn at all. The season comes from `(seed, tick)`, so a guest hides the
    // same ones without anything travelling the wire.
    const mushroomsOut = this.sim.weather.season !== Season.AUTUMN;
    const blended = this.view?.sample(this.clock);
    if (blended) {
      for (const bush of blended.bushes) {
        if (mushroomsOut && bush.kind === PlantKind.MUSHROOM) continue;
        items.push(this.bushRenderable(bush));
      }
      for (const animal of blended.animals) items.push(this.animalRenderable(animal));
      for (const player of blended.players) {
        if (player.slot === this.localSlot) continue;
        items.push(this.playerRenderable(player));
      }
    } else {
      for (const bush of this.sim.bushStates) {
        if (mushroomsOut && bush.kind === PlantKind.MUSHROOM) continue;
        items.push(this.bushRenderable(bush));
      }
      for (const animal of this.sim.animalStates) items.push(this.animalRenderable(animal));
      for (const player of this.sim.playerList()) {
        if (player.slot === this.localSlot) continue;
        items.push(this.playerRenderable(player));
      }
    }
    // Fires are the same on host and guest: they are a world object, not an
    // interpolation target, and a guest must see exactly the fire the host lit
    // (#28). No blending, so a fire never appears a frame late.
    for (const fire of this.sim.fireStates) items.push(this.fireRenderable(fire));
    // #39: blokken zijn wereldstaat, dus host en gast tekenen dezelfde.
    for (const block of this.sim.blockStates) items.push(this.blockRenderable(block));
    // #117: ambient leven is presentatie, geen wereldstaat. De vogels cirkelen op
    // de presentatieklok, dus host en gast mogen ze op hun eigen frame zien; hun
    // baan is wel een pure functie van seed en tijd (zie scatter.ts).
    const birds = ambientBirds(
      this.sim.map.seed,
      this.clock,
      this.sim.map,
      WORLD_SIZE / 2,
      WORLD_SIZE / 2,
    );
    birds.forEach((bird, index) => {
      items.push({
        id: AMBIENT_BIRD_ID_BASE + index,
        lod: 0,
        geometry: this.birdGeometry,
        materialKey: 'bird',
        matrix: transformAt(bird.x, bird.y, bird.z, bird.yaw),
      });
    });
    this.items = items;
  }

  private fireRenderable(fire: FireState): Renderable {
    const x = fire.x / 100;
    const z = fire.z / 100;
    const y = this.sim.heightAt(x, z);
    return {
      id: FIRE_BASE_ID + fire.id,
      lod: 0,
      geometry: this.fireGeometry,
      materialKey: 'fire',
      matrix: transformAt(x, y, z, 0),
    };
  }

  private bushRenderable(bush: BushState | ViewBush): Renderable {
    const x = bush.x / 100;
    const z = bush.z / 100;
    const y = this.sim.heightAt(x, z);
    const bare = bush.berries <= 0;
    const mushroom = bush.kind === PlantKind.MUSHROOM;
    if (bush.kind === PlantKind.TREE) {
      return {
        id: BUSH_BASE_ID + bush.id,
        lod: 0,
        geometry: this.treeGeometry,
        materialKey: 'tree',
        matrix: transformAt(x, y, z, 0),
      };
    }
    if (bush.kind === PlantKind.SAPLING) {
      return {
        id: BUSH_BASE_ID + bush.id,
        lod: 0,
        geometry: this.saplingGeometry,
        materialKey: 'sapling',
        matrix: transformAt(x, y, z, 0),
      };
    }
    return {
      id: BUSH_BASE_ID + bush.id,
      lod: 0,
      geometry: mushroom
        ? (bare ? this.mushroomBareGeometry : this.mushroomGeometry)
        : (bare ? this.bushBareGeometry : this.bushGeometry),
      materialKey: mushroom
        ? (bare ? 'mushroom-bare' : 'mushroom')
        : (bare ? 'bush-bare' : 'bush'),
      matrix: transformAt(x, y, z, 0),
    };
  }

  /** #39: een blok staat op zijn cel, op de stapel boven de grond. */
  private blockRenderable(block: BlockState): Renderable {
    const x = block.bx + 0.5;
    const z = block.bz + 0.5;
    const y = this.sim.heightAt(x, z) + block.by;
    return {
      id: BLOCK_BASE_ID + block.id,
      lod: 0,
      geometry: this.blockGeometry,
      materialKey: `block-${block.kind}`,
      matrix: transformAt(x, y, z, 0),
    };
  }

  private animalRenderable(animal: AnimalState | ViewAnimal): Renderable {
    const x = animal.x / 100;
    const z = animal.z / 100;
    // Een vogel hangt op zijn hoogte boven de grond (#71).
    const y = this.sim.heightAt(x, z) + animal.y / 100;
    return {
      id: ANIMAL_BASE_ID + animal.id,
      lod: 0,
      geometry: this.animalGeometries[animal.species % this.animalGeometries.length],
      materialKey: `animal-${animal.species}`,
      matrix: transformAt(x, y, z, animal.yaw / 100),
    };
  }

  private playerRenderable(player: PlayerState | ViewPlayer): Renderable {
    const x = player.x / 100;
    const z = player.z / 100;
    // The sim stores the eye position; the body stands on the ground.
    const y = (player.y - 170) / 100;
    return {
      id: PLAYER_BASE_ID + player.slot,
      lod: 0,
      geometry: this.playerGeometry,
      materialKey: playerMaterialKey(player.alive, player.wetness),
      matrix: transformAt(x, y, z, player.yaw / 100),
    };
  }

  /** Colours the backend uses for the material keys above. */
  static palette(): Record<string, [number, number, number]> {
    const palette: Record<string, [number, number, number]> = {
      bush: BUSH_COLOR,
      'bush-bare': [0.30, 0.26, 0.18],
      mushroom: MUSHROOM_COLOR,
      tree: [0.34, 0.24, 0.15],
      sapling: [0.42, 0.55, 0.28],
      'mushroom-bare': MUSHROOM_BARE_COLOR,
      player: PLAYER_COLOR,
      'player-dead': [0.35, 0.20, 0.20],
      fire: FIRE_COLOR,
      // #117: decoratie draagt zijn kleur per vertex, dus het palet is wit. Het
      // staat iets boven 1 omdat de engine zijn grijze korreltextuur (basis 0.82)
      // met de vertexkleur vermenigvuldigt; zo houdt de decoratie de warme kleur.
      scatter: [1.22, 1.22, 1.22],
      // #117: de ambient-vogels: donker tegen de lucht, net als echte vogels.
      bird: [0.17, 0.17, 0.21],
      ...Object.fromEntries(Object.entries(BLOCK_COLORS).map(([kind, colour]) => [`block-${kind}`, colour])),
    };
    // Animal colours come from the same species list the renderable indexes, so a
    // new species cannot ship without a colour (#35).
    Object.keys(SPECIES).forEach((name, index) => {
      palette[`animal-${index}`] = (ANIMAL_LOOKS[name] ?? ANIMAL_DEFAULT_LOOK).colour;
    });
    // The wet shades come from the same function the renderable asks, so a key
    // can never exist without a colour (#27).
    for (let shade = 1; shade <= WET_SHADES; shade++) {
      palette[`player-wet-${shade}`] = playerLook((shade / WET_SHADES) * WET_MAX);
    }
    return palette;
  }
}

export const WORLD_GRID = { samples: TERRAIN_SAMPLES, size: WORLD_SIZE };
export const BERRY_COLOR = BUSH_BERRY_COLOR;















