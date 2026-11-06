// Rich-world decoration (#117): deterministic scatter from seed and terrain.
//
// The world is filled with rocks, grass, flowers, reeds, dead branches,
// mushroom clusters, pebbles and a few tree and bush shapes. Everything here is
// derived from the seed and the terrain sampler and nothing else: no state, no
// wire bytes, no Math.random, no clock. A host and a guest compute exactly the
// same props, and a late-joining guest sees the same filled world without a
// single byte travelling for it.
//
// The unit is a scatter *cell* of SCATTER_CELL metres. Each cell throws its own
// deterministic dice from a hash of (cellX, cellZ, seed), so the props follow
// the ground when it is terraformed (the caller rebuilds from the new heights)
// and are stable across frames, reloads and machines.
//
// Pure: no THREE, no DOM, no clock. `scatterCell` is a pure function of the
// seed, the cell coordinate and the terrain it is handed, so a test can pin the
// rules without building a mesh.

import { MAX_HEIGHT, hash2, smoothstep, WATER_LEVEL } from './terrain-data.ts';
import type { V3 } from '../contracts/world-provider.ts';

/** Size of one scatter cell, in metres. Smaller = denser but more work. */
export const SCATTER_CELL = 4;
/**
 * Hard cap on props in one cell. The densities below average a little above one
 * per cell, so the cap almost never bites; it exists so a bug or a new density
 * can never put a thousand rocks in one square metre.
 */
export const MAX_ITEMS_PER_CELL = 4;

/** Wat er in de wereld groeit en ligt (#117). */
export const ScatterKind = {
  ROCK_SMALL: 'rockSmall',
  ROCK: 'rock',
  ROCK_LARGE: 'rockLarge',
  GRASS: 'grass',
  FLOWER_WHITE: 'flowerWhite',
  FLOWER_GOLD: 'flowerGold',
  REED: 'reed',
  BRANCH: 'branch',
  MUSHROOM: 'mushroom',
  PEBBLE: 'pebble',
  TREE_BROAD: 'treeBroad',
  TREE_TALL: 'treeTall',
  TREE_CONE: 'treeCone',
  BUSH_ROUND: 'bushRound',
  BUSH_LOW: 'bushLow',
} as const;
export type ScatterKind = (typeof ScatterKind)[keyof typeof ScatterKind];

/** All kinds, in a fixed order: the palette and the counts iterate this list. */
export const SCATTER_KINDS: ReadonlyArray<ScatterKind> = [
  ScatterKind.ROCK_SMALL,
  ScatterKind.ROCK,
  ScatterKind.ROCK_LARGE,
  ScatterKind.GRASS,
  ScatterKind.FLOWER_WHITE,
  ScatterKind.FLOWER_GOLD,
  ScatterKind.REED,
  ScatterKind.BRANCH,
  ScatterKind.MUSHROOM,
  ScatterKind.PEBBLE,
  ScatterKind.TREE_BROAD,
  ScatterKind.TREE_TALL,
  ScatterKind.TREE_CONE,
  ScatterKind.BUSH_ROUND,
  ScatterKind.BUSH_LOW,
];

/**
 * The kinds a far chunk still draws. Grass, flowers, pebbles and mushroom caps
 * are smaller than a pixel at the coarse distance, so dropping them costs no
 * look and saves most of the triangles (#117 LOD).
 */
const SPARSE_KINDS: ReadonlySet<ScatterKind> = new Set<ScatterKind>([
  ScatterKind.ROCK,
  ScatterKind.ROCK_LARGE,
  ScatterKind.REED,
  ScatterKind.TREE_BROAD,
  ScatterKind.TREE_TALL,
  ScatterKind.TREE_CONE,
  ScatterKind.BUSH_ROUND,
  ScatterKind.BUSH_LOW,
]);

/** Does this kind survive the coarse (far) LOD? */
export function isSparseKind(kind: ScatterKind): boolean {
  return SPARSE_KINDS.has(kind);
}

/** One placed prop. All coordinates are metres; `y` is the ground height. */
export interface ScatterItem {
  kind: ScatterKind;
  x: number;
  y: number;
  z: number;
  /** Uniform scale multiplier applied to the kind's template. */
  scale: number;
  /** Yaw around Y, in radians. */
  rotation: number;
}

/**
 * What the scatter needs to know about the terrain. Deliberately the same three
 * questions the world already answers, so the heightmap (or, after #118, the
 * procedural terrain) can be handed in unchanged.
 */
export interface ScatterSampler {
  heightAt(x: number, z: number): number;
  normalAt(x: number, z: number, span?: number): V3;
  isUnderWater(x: number, z: number): boolean;
}

/** Counts per kind, for tests and for the dev hook. */
export type ScatterCounts = Record<ScatterKind, number>;

/** A zeroed count record with every kind present. */
export function emptyScatterCounts(): ScatterCounts {
  const counts = {} as ScatterCounts;
  for (const kind of SCATTER_KINDS) counts[kind] = 0;
  return counts;
}

/** Add the items to a count record (in place). */
export function countScatterItems(target: ScatterCounts, items: ReadonlyArray<ScatterItem>): void {
  for (const item of items) target[item.kind] += 1;
}

/** Total number of items in a count record. */
export function totalScatter(counts: ScatterCounts): number {
  let total = 0;
  for (const kind of SCATTER_KINDS) total += counts[kind];
  return total;
}

/** Count the whole scatter over a cellsX x cellsZ block of cells. */
export function scatterStats(
  seed: number,
  sampler: ScatterSampler,
  cellsX: number,
  cellsZ: number,
): ScatterCounts {
  const counts = emptyScatterCounts();
  for (let cellZ = 0; cellZ < cellsZ; cellZ++) {
    for (let cellX = 0; cellX < cellsX; cellX++) {
      countScatterItems(counts, scatterCell(seed, cellX, cellZ, sampler));
    }
  }
  return counts;
}

/**
 * A salt per kind. Each kind derives five rolls from its salt (a dice throw, two
 * position jitters, a scale and a rotation), spaced far enough apart that two
 * kinds can never read the same roll.
 */
const SALT_TREE = 500;
const SALT_BUSH = 1000;
const SALT_ROCK_LARGE = 1500;
const SALT_ROCK = 2000;
const SALT_REED = 2500;
const SALT_ROCK_SMALL = 3000;
const SALT_BRANCH = 3500;
const SALT_MUSHROOM = 4000;
const SALT_FLOWER_WHITE = 4500;
const SALT_FLOWER_GOLD = 5000;
const SALT_GRASS = 5500;
const SALT_PEBBLE = 6000;

/** One deterministic roll in [0, 1) for a kind in a cell. */
function roll(seed: number, cellX: number, cellZ: number, salt: number): number {
  return hash2(cellX, cellZ, seed + salt);
}

/** A jittered position inside the cell, never on the exact border. */
function insideCell(seed: number, cellX: number, cellZ: number, salt: number): number {
  return 0.12 + roll(seed, cellX, cellZ, salt) * 0.76;
}

/** Two octaves of smooth value noise, for forests and flower meadows. */
function fieldNoise(x: number, z: number, seed: number): number {
  const x0 = Math.floor(x);
  const z0 = Math.floor(z);
  const fx = smoothstep(x - x0);
  const fz = smoothstep(z - z0);
  const a = hash2(x0, z0, seed);
  const b = hash2(x0 + 1, z0, seed);
  const c = hash2(x0, z0 + 1, seed);
  const d = hash2(x0 + 1, z0 + 1, seed);
  const top = a + (b - a) * fx;
  const bottom = c + (d - c) * fx;
  return top + (bottom - top) * fz;
}

/**
 * All decoration of one cell.
 *
 * The rules are the look of the world, not a game mechanic: no reeds on dry
 * ground, no rocks in deep water, no grass or flowers on a steep slope, no
 * trees in the water. They are enforced on the sampled position of the prop, so
 * a prop that would break a rule is simply not there — deterministic for a
 * given seed and terrain, on every machine.
 */
export function scatterCell(
  seed: number,
  cellX: number,
  cellZ: number,
  sampler: ScatterSampler,
): ScatterItem[] {
  const items: ScatterItem[] = [];
  const originX = cellX * SCATTER_CELL;
  const originZ = cellZ * SCATTER_CELL;

  // Large-scale character, sampled once per cell: forests in patches and flower
  // meadows elsewhere. A prop inherits the patch it stands in, so the world reads
  // as fields and woods instead of evenly sprinkled noise.
  const forest = fieldNoise(originX * 0.02, originZ * 0.02, seed + 771);
  const meadow = fieldNoise(originX * 0.07, originZ * 0.07, seed + 500);

  // The cell centre decides how steep and how wet this cell roughly is; the
  // densities follow that. The exact prop position is sampled again per item, so
  // a prop that lands on a rock face is still rejected by its own rule.
  const centreX = originX + SCATTER_CELL / 2;
  const centreZ = originZ + SCATTER_CELL / 2;
  const centreGround = sampler.heightAt(centreX, centreZ);
  const centreNormal = sampler.normalAt(centreX, centreZ);
  const centreUnder = sampler.isUnderWater(centreX, centreZ);
  const slope = 1 - centreNormal.y;
  // #164: de wereld heeft nu echt reliëf, dus de drempels zijn ruimer en de
  // boomgrens volgt het reliëf in plaats van een vaste 5,8 m.
  const treeLine = MAX_HEIGHT * 0.72;
  const vegLine = MAX_HEIGHT * 0.8;
  // 0 on a slope steeper than ~60 degrees, 1 on ground flatter than ~40 degrees.
  const flat = smoothstep((centreNormal.y - 0.48) / 0.22);

  const tryPlace = (
    kind: ScatterKind,
    salt: number,
    probability: number,
    accept: (ground: number, ny: number, under: boolean) => boolean,
  ): void => {
    if (items.length >= MAX_ITEMS_PER_CELL) return;
    if (roll(seed, cellX, cellZ, salt) >= probability) return;
    const x = originX + insideCell(seed, cellX, cellZ, salt + 100) * SCATTER_CELL;
    const z = originZ + insideCell(seed, cellX, cellZ, salt + 200) * SCATTER_CELL;
    const ground = sampler.heightAt(x, z);
    const under = sampler.isUnderWater(x, z);
    const ny = sampler.normalAt(x, z).y;
    if (!accept(ground, ny, under)) return;
    items.push({
      kind,
      x,
      y: ground,
      z,
      // A little size variation is what keeps a field from looking stamped.
      scale: 0.8 + roll(seed, cellX, cellZ, salt + 300) * 0.45,
      rotation: roll(seed, cellX, cellZ, salt + 400) * Math.PI * 2,
    });
  };

  // Trees and bushes first: the big shapes claim a cell before the small stuff,
  // so a forest cell holds trees and not four grass tufts.
  const treeRoll = roll(seed, cellX, cellZ, SALT_TREE + 50);
  const treeKind = treeRoll < 0.4
    ? ScatterKind.TREE_BROAD
    : (treeRoll < 0.75 ? ScatterKind.TREE_TALL : ScatterKind.TREE_CONE);
  tryPlace(
    treeKind,
    SALT_TREE,
    (forest > 0.56 ? 0.22 : 0.006) * flat,
    (ground, ny) => ground > WATER_LEVEL + 0.45 && ny > 0.7 && ground < treeLine,
  );

  const bushRoll = roll(seed, cellX, cellZ, SALT_BUSH + 50);
  tryPlace(
    bushRoll < 0.55 ? ScatterKind.BUSH_ROUND : ScatterKind.BUSH_LOW,
    SALT_BUSH,
    (0.03 + 0.07 * (1 - forest)) * flat,
    (ground, ny) => ground > WATER_LEVEL + 0.3 && ny > 0.66 && ground < vegLine,
  );

  tryPlace(
    ScatterKind.ROCK_LARGE,
    SALT_ROCK_LARGE,
    0.006 + slope * 0.035,
    (ground) => ground > WATER_LEVEL - 0.6,
  );
  tryPlace(
    ScatterKind.ROCK,
    SALT_ROCK,
    0.03 + slope * 0.2,
    (ground) => ground > WATER_LEVEL - 0.6,
  );
  tryPlace(
    ScatterKind.REED,
    SALT_REED,
    centreUnder || centreGround > WATER_LEVEL + 1.2 ? 0 : 0.7,
    (ground, ny, under) => !under && ground <= WATER_LEVEL + 1.0 && ny > 0.6,
  );
  tryPlace(
    ScatterKind.ROCK_SMALL,
    SALT_ROCK_SMALL,
    0.06 + slope * 0.14,
    (ground) => ground > WATER_LEVEL - 0.6,
  );
  tryPlace(
    ScatterKind.BRANCH,
    SALT_BRANCH,
    (0.03 + 0.12 * forest) * flat,
    (ground, ny) => ground > WATER_LEVEL + 0.4 && ny > 0.55 && ground < vegLine,
  );
  tryPlace(
    ScatterKind.MUSHROOM,
    SALT_MUSHROOM,
    (forest > 0.42 ? 0.14 : 0.006) * flat,
    (ground, ny) => ground > WATER_LEVEL + 0.4 && ny > 0.5 && ground < vegLine,
  );
  tryPlace(
    ScatterKind.FLOWER_WHITE,
    SALT_FLOWER_WHITE,
    (0.13 + 0.3 * (1 - forest)) * (0.4 + 0.6 * meadow) * flat,
    (ground, ny, under) => !under && ny > 0.72 && ground < vegLine,
  );
  tryPlace(
    ScatterKind.FLOWER_GOLD,
    SALT_FLOWER_GOLD,
    (0.11 + 0.27 * (1 - forest)) * (0.4 + 0.6 * (1 - meadow)) * flat,
    (ground, ny, under) => !under && ny > 0.72 && ground < vegLine,
  );
  tryPlace(
    ScatterKind.GRASS,
    SALT_GRASS,
    (1.1 + 0.9 * meadow) * flat,
    (ground, ny, under) => !under && ny > 0.62 && ground < vegLine,
  );
  tryPlace(
    ScatterKind.PEBBLE,
    SALT_PEBBLE,
    0.1 + slope * 0.1,
    (ground) => ground > WATER_LEVEL - 1.2,
  );

  return items;
}

/** One bird in the ambient flock, in metres. */
export interface AmbientBird {
  x: number;
  y: number;
  z: number;
  /** Yaw around Y so the bird faces the direction it flies. */
  yaw: number;
}

/** How many birds circle above the world (#117 ambient). */
export const AMBIENT_BIRD_COUNT = 5;

/**
 * The ambient flock: a handful of birds circling a fixed point in the sky.
 *
 * Presentation only. It is a pure function of seed, time, the place they circle
 * and the ground under them, so it never touches the sim and never sends a
 * byte; host and guest each animate their own sky, which is allowed because the
 * birds are scenery and not world state. The caller passes the time (the render
 * clock), never the other way round.
 */
export function ambientBirds(
  seed: number,
  time: number,
  sampler: ScatterSampler,
  centreX: number,
  centreZ: number,
): AmbientBird[] {
  const birds: AmbientBird[] = [];
  for (let i = 0; i < AMBIENT_BIRD_COUNT; i++) {
    const phase = hash2(i, 17, seed + 900) * Math.PI * 2;
    const radius = 14 + hash2(i, 23, seed + 901) * 14;
    const height = 10 + hash2(i, 29, seed + 902) * 8;
    const speed = 0.16 + hash2(i, 31, seed + 903) * 0.1;
    const angle = phase + time * speed;
    const x = centreX + Math.cos(angle) * radius;
    const z = centreZ + Math.sin(angle) * radius;
    birds.push({
      x,
      // Follow the terrain under the bird, so a circle over a hill rises with it.
      y: sampler.heightAt(x, z) + height,
      z,
      // Local +Z is the nose; the tangent of the circle is (-sin, cos), which
      // a yaw of -angle maps onto +Z.
      yaw: -angle,
    });
  }
  return birds;
}


