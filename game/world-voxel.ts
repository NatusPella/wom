// VoxelWorld: the minimal VoxelWorldProvider for the game. It owns one block
// grid and one terrain renderable, and rebuilds the mesh after every edit.
//
// Pure: no THREE, no DOM, no clock, no Math.random. Edits are deterministic and
// local; multiplayer sync of placeBlock/destroyBlock happens above this layer.

import type {
  GeometryData,
  RaycastHit,
  Renderable,
  V3,
  WorldProvider,
} from '../contracts/world-provider.ts';
import {
  WORLD_SX,
  WORLD_SY,
  WORLD_SZ,
  WATER_LEVEL,
  buildGeometry,
  buildWaterGeometry,
  generateTerrain,
  inBounds,
  isSolid,
  setBlock,
} from './voxel.ts';
import type { VoxelGrid } from './voxel.ts';

/** Block coordinate handle returned as a raycast target. */
export interface BlockTarget {
  bx: number;
  by: number;
  bz: number;
}

const EMPTY_GEOMETRY: GeometryData = {
  positions: new Float32Array(0),
  normals: new Float32Array(0),
  uvs: new Float32Array(0),
  indices: new Uint32Array(0),
};

/** Normal pointing back along the dominant axis of a direction. */
function facingNormal(dx: number, dy: number, dz: number): V3 {
  const ax = Math.abs(dx);
  const ay = Math.abs(dy);
  const az = Math.abs(dz);
  if (ax >= ay && ax >= az) return { x: dx > 0 ? -1 : 1, y: 0, z: 0 };
  if (ay >= az) return { x: 0, y: dy > 0 ? -1 : 1, z: 0 };
  return { x: 0, y: 0, z: dz > 0 ? -1 : 1 };
}

export class VoxelWorld implements WorldProvider {
  readonly seed: number;
  readonly sx: number;
  readonly sy: number;
  readonly sz: number;

  private grid: VoxelGrid;
  private geometry: GeometryData;
  private water: GeometryData;
  private items: Renderable[];
  private disposed: boolean;

  constructor(
    seed: number = 1337,
    sx: number = WORLD_SX,
    sy: number = WORLD_SY,
    sz: number = WORLD_SZ,
  ) {
    this.seed = seed;
    this.sx = sx;
    this.sy = sy;
    this.sz = sz;
    this.grid = generateTerrain(seed, sx, sy, sz);
    this.geometry = buildGeometry(this.grid);
    this.water = buildWaterGeometry(sx, sz, WATER_LEVEL);
    this.items = [
      { id: 0, lod: 0, geometry: this.geometry, materialKey: 'terrain' },
      { id: 1, lod: 0, geometry: this.water, materialKey: 'water' },
    ];
    this.disposed = false;
  }

  /** Build (or rebuild) the world. Cheap for this minimal single-chunk world. */
  async load(): Promise<void> {
    if (this.disposed) return;
    this.rebuild();
  }

  /** No chunk streaming yet: the whole world is always resident. */
  update(_dt: number, _camera: V3): void {
    // Intentionally empty in this minimal version.
  }

  renderables(): ReadonlyArray<Renderable> {
    return this.items;
  }

  /** True when the block is solid; useful for spawning and collision. */
  isSolidAt(bx: number, by: number, bz: number): boolean {
    return isSolid(this.grid, bx, by, bz);
  }

  /** Place a solid block; returns false when out of bounds or already solid. */
  placeBlock(bx: number, by: number, bz: number): boolean {
    if (this.disposed || !inBounds(this.grid, bx, by, bz)) return false;
    if (!setBlock(this.grid, bx, by, bz, true)) return false;
    this.rebuild();
    return true;
  }

  /** Remove a solid block; returns false when out of bounds or already air. */
  destroyBlock(bx: number, by: number, bz: number): boolean {
    if (this.disposed || !inBounds(this.grid, bx, by, bz)) return false;
    if (!setBlock(this.grid, bx, by, bz, false)) return false;
    this.rebuild();
    return true;
  }

  /**
   * Grid walk (Amanatides & Woo) from origin along direction, up to maxDistance.
   * Returns the first solid block with an axis-aligned normal on the entry face.
   */
  raycast(origin: V3, direction: V3, maxDistance: number = 8): RaycastHit | null {
    if (this.disposed) return null;

    const length = Math.hypot(direction.x, direction.y, direction.z);
    if (!Number.isFinite(length) || length === 0) return null;
    const dx = direction.x / length;
    const dy = direction.y / length;
    const dz = direction.z / length;

    let bx = Math.floor(origin.x);
    let by = Math.floor(origin.y);
    let bz = Math.floor(origin.z);

    // Camera may already be inside a solid block (e.g. clipped into terrain).
    if (isSolid(this.grid, bx, by, bz)) {
      return {
        point: { x: origin.x, y: origin.y, z: origin.z },
        normal: facingNormal(dx, dy, dz),
        target: { bx, by, bz } satisfies BlockTarget,
      };
    }

    const stepX = dx > 0 ? 1 : dx < 0 ? -1 : 0;
    const stepY = dy > 0 ? 1 : dy < 0 ? -1 : 0;
    const stepZ = dz > 0 ? 1 : dz < 0 ? -1 : 0;

    const tDeltaX = stepX === 0 ? Infinity : Math.abs(1 / dx);
    const tDeltaY = stepY === 0 ? Infinity : Math.abs(1 / dy);
    const tDeltaZ = stepZ === 0 ? Infinity : Math.abs(1 / dz);

    // Distance to the first boundary crossing on each axis.
    let tMaxX = stepX === 0
      ? Infinity
      : (stepX > 0 ? bx + 1 - origin.x : origin.x - bx) / Math.abs(dx);
    let tMaxY = stepY === 0
      ? Infinity
      : (stepY > 0 ? by + 1 - origin.y : origin.y - by) / Math.abs(dy);
    let tMaxZ = stepZ === 0
      ? Infinity
      : (stepZ > 0 ? bz + 1 - origin.z : origin.z - bz) / Math.abs(dz);

    let t = 0;
    let nx = 0;
    let ny = 0;
    let nz = 0;

    while (t <= maxDistance) {
      if (tMaxX <= tMaxY && tMaxX <= tMaxZ) {
        bx += stepX;
        t = tMaxX;
        tMaxX += tDeltaX;
        nx = -stepX;
        ny = 0;
        nz = 0;
      } else if (tMaxY <= tMaxZ) {
        by += stepY;
        t = tMaxY;
        tMaxY += tDeltaY;
        nx = 0;
        ny = -stepY;
        nz = 0;
      } else {
        bz += stepZ;
        t = tMaxZ;
        tMaxZ += tDeltaZ;
        nx = 0;
        ny = 0;
        nz = -stepZ;
      }

      if (t > maxDistance) break;
      if (isSolid(this.grid, bx, by, bz)) {
        return {
          point: { x: origin.x + dx * t, y: origin.y + dy * t, z: origin.z + dz * t },
          normal: { x: nx, y: ny, z: nz },
          target: { bx, by, bz } satisfies BlockTarget,
        };
      }
    }

    return null;
  }

  /** Drop the grid and geometry; later edits and raycasts become no-ops. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.grid.data.fill(0);
    this.geometry = EMPTY_GEOMETRY;
    this.items = [];
  }

  /** Rebuild the mesh into a fresh GeometryData object. */
  private rebuild(): void {
    if (this.disposed) return;
    this.geometry = buildGeometry(this.grid);
    this.items = [
      { id: 0, lod: 0, geometry: this.geometry, materialKey: 'terrain' },
      { id: 1, lod: 0, geometry: this.water, materialKey: 'water' },
    ];
  }
}
