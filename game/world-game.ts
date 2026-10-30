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
import type { AnimalState, BushState, PlayerState } from './state.ts';
import { LatestWins, type TerrainMesher } from '../engine/worker/terrain-mesh.ts';
import type { TerrainSim } from './sim.ts';
import { InterpolatedView, type ViewAnimal, type ViewBush, type ViewPlayer } from './interp-view.ts';
import {
  TERRAIN_SAMPLES,
  WORLD_SIZE,
  buildTerrainGeometry,
  buildWaterGeometry,
} from './terrain-data.ts';

/** Renderable ids are grouped so the backend can cache them by identity. */
const TERRAIN_ID = 0;
const WATER_ID = 1;
const BUSH_BASE_ID = 100;
const ANIMAL_BASE_ID = 500;
const PLAYER_BASE_ID = 1000;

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

const ANIMAL_COLORS: Record<number, [number, number, number]> = {
  0: [0.52, 0.36, 0.22], // hert: warm brown
  1: [0.72, 0.70, 0.66], // konijn: pale grey
  2: [0.80, 0.78, 0.70], // geit: off-white
};
const BUSH_COLOR: [number, number, number] = [0.20, 0.42, 0.24];
const BUSH_BERRY_COLOR: [number, number, number] = [0.55, 0.13, 0.20];
const PLAYER_COLOR: [number, number, number] = [0.24, 0.36, 0.58];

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
  private terrain: GeometryData;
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

  private animalGeometry: GeometryData;
  private bushGeometry: GeometryData;
  private bushBareGeometry: GeometryData;
  private playerGeometry: GeometryData;

  constructor(sim: TerrainSim, options: GameWorldOptions = {}) {
    this.sim = sim;
    this.localSlot = options.localSlot ?? 0;
    this.mesher = options.mesher ?? null;
    if (options.interpolate) this.view = new InterpolatedView();
    this.terrain = buildTerrainGeometry(sim.map);
    this.water = buildWaterGeometry();
    this.heightsSeen = this.heightSignature();

    this.animalGeometry = buildBox(0.9, 0.9, 1.5, [1, 1, 1]);
    this.bushGeometry = buildBox(1.1, 1.0, 1.1, [1, 1, 1]);
    this.bushBareGeometry = buildBox(0.7, 0.6, 0.7, [0.28, 0.30, 0.22]);
    this.playerGeometry = buildBox(0.6, 1.8, 0.6, [1, 1, 1]);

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
    this.rebuild();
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
      this.terrain = buildTerrainGeometry(this.sim.map);
      this.heightsSeen = this.heightSignature();
      this.meshCount++;
      return;
    }

    const generation = this.meshWins.next();
    const snapshot = heights.slice();
    this.heightsSeen = this.heightSignature();
    this.mesher.build({ heights: snapshot, seed: this.sim.map.seed }).then((built) => {
      // A worker can finish after the world was thrown away, or after a newer
      // request was issued; both must be ignored.
      if (this.disposed || !this.meshWins.isCurrent(generation)) return;
      this.terrain = built.geometry;
      this.meshCount++;
      this.rebuild();
    }).catch((error: unknown) => {
      // A failed offload must not leave the player on a stale world with no
      // explanation: fall back to meshing here and say so once.
      console.error('terrein-mesh in de worker mislukte, nu op de hoofdthread', error);
      if (this.disposed) return;
      this.terrain = buildTerrainGeometry(this.sim.map);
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
    const items: Renderable[] = [
      { id: TERRAIN_ID, lod: 0, geometry: this.terrain, materialKey: 'terrain' },
      { id: WATER_ID, lod: 0, geometry: this.water, materialKey: 'water' },
    ];

    // A guest draws the blended frame; a host (or solo player) draws the sim's
    // own state, which is already exact.
    const blended = this.view?.sample(this.clock);
    if (blended) {
      for (const bush of blended.bushes) items.push(this.bushRenderable(bush));
      for (const animal of blended.animals) items.push(this.animalRenderable(animal));
      for (const player of blended.players) {
        if (player.slot === this.localSlot) continue;
        items.push(this.playerRenderable(player));
      }
    } else {
      for (const bush of this.sim.bushStates) items.push(this.bushRenderable(bush));
      for (const animal of this.sim.animalStates) items.push(this.animalRenderable(animal));
      for (const player of this.sim.playerList()) {
        if (player.slot === this.localSlot) continue;
        items.push(this.playerRenderable(player));
      }
    }
    this.items = items;
  }

  private bushRenderable(bush: BushState | ViewBush): Renderable {
    const x = bush.x / 100;
    const z = bush.z / 100;
    const y = this.sim.heightAt(x, z);
    const bare = bush.berries <= 0;
    return {
      id: BUSH_BASE_ID + bush.id,
      lod: 0,
      geometry: bare ? this.bushBareGeometry : this.bushGeometry,
      materialKey: bare ? 'bush-bare' : 'bush',
      matrix: transformAt(x, y, z, 0),
    };
  }

  private animalRenderable(animal: AnimalState | ViewAnimal): Renderable {
    const x = animal.x / 100;
    const z = animal.z / 100;
    const y = this.sim.heightAt(x, z);
    return {
      id: ANIMAL_BASE_ID + animal.id,
      lod: 0,
      geometry: this.animalGeometry,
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
      materialKey: player.alive ? 'player' : 'player-dead',
      matrix: transformAt(x, y, z, player.yaw / 100),
    };
  }

  /** Colours the backend uses for the material keys above. */
  static palette(): Record<string, [number, number, number]> {
    return {
      bush: BUSH_COLOR,
      'bush-bare': [0.30, 0.26, 0.18],
      'animal-0': ANIMAL_COLORS[0],
      'animal-1': ANIMAL_COLORS[1],
      'animal-2': ANIMAL_COLORS[2],
      player: PLAYER_COLOR,
      'player-dead': [0.35, 0.20, 0.20],
    };
  }
}

export const WORLD_GRID = { samples: TERRAIN_SAMPLES, size: WORLD_SIZE };
export const BERRY_COLOR = BUSH_BERRY_COLOR;
