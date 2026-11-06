// Geometry for the rich-world decoration (#117).
//
// Every chunk's props are merged into one geometry with per-vertex colours, so
// the world draws one scatter renderable per chunk instead of one per pebble.
// That is what keeps the browser check fast: ~16 draw calls with a few thousand
// triangles each, instead of thousands of tiny meshes. The coarse LOD geometry
// is the same merge with the small kinds left out (see `isSparseKind`).
//
// Pure: plain typed arrays, no THREE, no DOM, no clock. The templates are built
// once from code, in the same warm flat-shaded style as the terrain and bodies.

import type { GeometryData } from '../contracts/world-provider.ts';
import {
  SCATTER_CELL,
  ScatterKind,
  countScatterItems,
  emptyScatterCounts,
  isSparseKind,
  scatterCell,
  type ScatterCounts,
  type ScatterItem,
  type ScatterSampler,
} from './scatter.ts';

type Rgb = [number, number, number];
type Point = [number, number, number];

// The warm, slightly desaturated palette of the ground (#37) and the bodies
// (#35): rocks are grey-tan, greens lean yellow, the flowers are off-white and
// gold. Nothing saturated enough to read as a UI colour.
const COLOUR = {
  rock: [0.53, 0.51, 0.47] as Rgb,
  rockLight: [0.61, 0.58, 0.51] as Rgb,
  rockDark: [0.44, 0.43, 0.41] as Rgb,
  grass: [0.30, 0.49, 0.21] as Rgb,
  stem: [0.27, 0.41, 0.19] as Rgb,
  flowerWhite: [0.94, 0.92, 0.82] as Rgb,
  flowerGold: [0.93, 0.73, 0.24] as Rgb,
  flowerHeart: [0.82, 0.68, 0.26] as Rgb,
  reed: [0.50, 0.57, 0.29] as Rgb,
  reedTip: [0.55, 0.43, 0.21] as Rgb,
  branch: [0.36, 0.27, 0.17] as Rgb,
  mushroomCap: [0.70, 0.30, 0.19] as Rgb,
  mushroomStem: [0.86, 0.81, 0.68] as Rgb,
  pebble: [0.58, 0.56, 0.51] as Rgb,
  pebbleDark: [0.47, 0.45, 0.41] as Rgb,
  trunk: [0.31, 0.22, 0.14] as Rgb,
  canopyBroad: [0.25, 0.44, 0.21] as Rgb,
  canopyTall: [0.28, 0.48, 0.24] as Rgb,
  canopyCone: [0.19, 0.37, 0.19] as Rgb,
  bushRound: [0.21, 0.39, 0.21] as Rgb,
  bushLow: [0.25, 0.37, 0.19] as Rgb,
};

// ---- small geometry kit ----------------------------------------------------

interface LocalShape {
  positions: number[];
  normals: number[];
  indices: number[];
}

interface Part {
  shape: LocalShape;
  colour: Rgb;
}

function emptyShape(): LocalShape {
  return { positions: [], normals: [], indices: [] };
}

function normalOf(a: Point, b: Point, c: Point): Point {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz);
  return length < 1e-9 ? [0, 0, 0] : [nx / length, ny / length, nz / length];
}

function addTriangle(shape: LocalShape, a: Point, b: Point, c: Point): void {
  const n = normalOf(a, b, c);
  const base = shape.positions.length / 3;
  for (const p of [a, b, c]) {
    shape.positions.push(p[0], p[1], p[2]);
    shape.normals.push(n[0], n[1], n[2]);
  }
  shape.indices.push(base, base + 1, base + 2);
}

/**
 * A triangle wound so its normal points away from `inside`. Convex primitives
 * (octahedra, cones) are built from the outside in, so the winding cannot be
 * hand-mistaken: one wrong triangle is a visible hole in the flock of rocks.
 */
function addOuterTriangle(shape: LocalShape, a: Point, b: Point, c: Point, inside: Point): void {
  const n = normalOf(a, b, c);
  if (n[0] === 0 && n[1] === 0 && n[2] === 0) return;
  const cx = (a[0] + b[0] + c[0]) / 3 - inside[0];
  const cy = (a[1] + b[1] + c[1]) / 3 - inside[1];
  const cz = (a[2] + b[2] + c[2]) / 3 - inside[2];
  if (n[0] * cx + n[1] * cy + n[2] * cz < 0) addTriangle(shape, a, c, b);
  else addTriangle(shape, a, b, c);
}

function addQuad(shape: LocalShape, a: Point, b: Point, c: Point, d: Point): void {
  addTriangle(shape, a, b, c);
  addTriangle(shape, a, c, d);
}

/** A quad plus its reverse, so a paper-thin blade is visible from both sides. */
function addDoubleSidedQuad(shape: LocalShape, a: Point, b: Point, c: Point, d: Point): void {
  addQuad(shape, a, b, c, d);
  addQuad(shape, a, d, c, b);
}

/** An axis-aligned box, base at `cy - height / 2`, in flat-shaded quads. */
function addBox(
  shape: LocalShape,
  cx: number,
  cy: number,
  cz: number,
  width: number,
  height: number,
  depth: number,
): void {
  const x0 = cx - width / 2;
  const x1 = cx + width / 2;
  const y0 = cy - height / 2;
  const y1 = cy + height / 2;
  const z0 = cz - depth / 2;
  const z1 = cz + depth / 2;
  const p = (x: number, y: number, z: number): Point => [x, y, z];
  // Each quad is counter-clockwise seen from outside, so the flat normal points
  // the right way and the face is not culled.
  addQuad(shape, p(x1, y0, z1), p(x1, y0, z0), p(x1, y1, z0), p(x1, y1, z1)); // +x
  addQuad(shape, p(x0, y0, z0), p(x0, y0, z1), p(x0, y1, z1), p(x0, y1, z0)); // -x
  addQuad(shape, p(x0, y1, z1), p(x1, y1, z1), p(x1, y1, z0), p(x0, y1, z0)); // +y
  addQuad(shape, p(x0, y0, z0), p(x1, y0, z0), p(x1, y0, z1), p(x0, y0, z1)); // -y
  addQuad(shape, p(x0, y0, z1), p(x1, y0, z1), p(x1, y1, z1), p(x0, y1, z1)); // +z
  addQuad(shape, p(x1, y0, z0), p(x0, y0, z0), p(x0, y1, z0), p(x1, y1, z0)); // -z
}

/**
 * A six-cornered diamond. Stretched on one axis it reads as a pebble, a rock or
 * a mushroom cap; stacked and squashed it reads as a leafy canopy. Eight flat
 * triangles is all the low-poly look needs.
 */
function addOctahedron(
  shape: LocalShape,
  cx: number,
  cy: number,
  cz: number,
  rx: number,
  ry: number,
  rz: number,
): void {
  const inside: Point = [cx, cy, cz];
  const top: Point = [cx, cy + ry, cz];
  const bottom: Point = [cx, cy - ry, cz];
  const east: Point = [cx + rx, cy, cz];
  const west: Point = [cx - rx, cy, cz];
  const south: Point = [cx, cy, cz + rz];
  const north: Point = [cx, cy, cz - rz];
  addOuterTriangle(shape, top, east, south, inside);
  addOuterTriangle(shape, top, south, west, inside);
  addOuterTriangle(shape, top, west, north, inside);
  addOuterTriangle(shape, top, north, east, inside);
  addOuterTriangle(shape, bottom, east, south, inside);
  addOuterTriangle(shape, bottom, south, west, inside);
  addOuterTriangle(shape, bottom, west, north, inside);
  addOuterTriangle(shape, bottom, north, east, inside);
}

/** An open cone with a closed base; `cy` is the base, the tip is straight up. */
function addCone(
  shape: LocalShape,
  cx: number,
  cy: number,
  cz: number,
  radius: number,
  height: number,
  sides: number,
): void {
  const apex: Point = [cx, cy + height, cz];
  const inside: Point = [cx, cy + height * 0.35, cz];
  const ring: Point[] = [];
  for (let i = 0; i < sides; i++) {
    const angle = (i / sides) * Math.PI * 2;
    ring.push([cx + Math.cos(angle) * radius, cy, cz + Math.sin(angle) * radius]);
  }
  for (let i = 0; i < sides; i++) {
    addOuterTriangle(shape, apex, ring[i]!, ring[(i + 1) % sides]!, inside);
  }
  // The base: a fan from the middle, so the canopy has no hole when seen from
  // below. Its triangles point down because `inside` is above them.
  const baseCentre: Point = [cx, cy, cz];
  for (let i = 0; i < sides; i++) {
    addOuterTriangle(shape, baseCentre, ring[i]!, ring[(i + 1) % sides]!, inside);
  }
}

/** A thin, double-sided leaf blade that may lean away from vertical. */
function addBlade(
  shape: LocalShape,
  cx: number,
  cy: number,
  cz: number,
  width: number,
  height: number,
  yaw: number,
  leanX = 0,
  leanZ = 0,
): void {
  const rightX = Math.cos(yaw) * (width / 2);
  const rightZ = -Math.sin(yaw) * (width / 2);
  const baseLeft: Point = [cx - rightX, cy, cz - rightZ];
  const baseRight: Point = [cx + rightX, cy, cz + rightZ];
  const topLeft: Point = [cx - rightX + leanX, cy + height, cz - rightZ + leanZ];
  const topRight: Point = [cx + rightX + leanX, cy + height, cz + rightZ + leanZ];
  addDoubleSidedQuad(shape, baseLeft, baseRight, topRight, topLeft);
}

// ---- the templates ---------------------------------------------------------

function partOf(shape: LocalShape, colour: Rgb): Part {
  return { shape, colour };
}

function rockTemplate(radius: number, squash: number, colour: Rgb, bump: boolean): Part[] {
  const shape = emptyShape();
  const ry = radius * squash;
  addOctahedron(shape, 0, ry, 0, radius, ry, radius * 0.85);
  if (bump) {
    addOctahedron(shape, radius * 0.6, ry * 0.5, radius * 0.25, radius * 0.55, ry * 0.5, radius * 0.5);
  }
  return [partOf(shape, colour)];
}

function grassTemplate(): Part[] {
  const shape = emptyShape();
  // A tuft is three thin leaves at different angles, tallest in the middle.
  addBlade(shape, -0.07, 0, 0.02, 0.07, 0.42, 0.4, 0.08, 0.02);
  addBlade(shape, 0.05, 0, -0.05, 0.06, 0.34, 1.5, -0.05, 0.03);
  addBlade(shape, 0.01, 0, 0.08, 0.08, 0.5, 2.6, 0.02, -0.07);
  return [partOf(shape, COLOUR.grass)];
}

function flowerTemplate(colour: Rgb, heart: Rgb): Part[] {
  const stem = emptyShape();
  addBlade(stem, 0, 0, 0, 0.025, 0.32, 0.7, 0.02, 0.01);
  addBlade(stem, 0.02, 0.01, 0.01, 0.02, 0.2, 1.9, -0.04, 0.02);
  const head = emptyShape();
  addOctahedron(head, 0, 0.35, 0, 0.075, 0.06, 0.075);
  const centre = emptyShape();
  addOctahedron(centre, 0, 0.4, 0, 0.035, 0.03, 0.035);
  return [partOf(stem, COLOUR.stem), partOf(head, colour), partOf(centre, heart)];
}

function reedTemplate(): Part[] {
  const stems = emptyShape();
  const tips = emptyShape();
  const positions: Array<[number, number, number, number]> = [
    [-0.08, 0.03, 0.95, 0.9],
    [0.07, -0.04, 0.85, 1.7],
    [0.0, 0.09, 1.05, 2.4],
  ];
  for (const [ox, oz, height, yaw] of positions) {
    addBlade(stems, ox, 0, oz, 0.035, height, yaw, -0.02, 0.05);
    addOctahedron(tips, ox - 0.02, height, oz + 0.05, 0.035, 0.09, 0.035);
  }
  return [partOf(stems, COLOUR.reed), partOf(tips, COLOUR.reedTip)];
}

function branchTemplate(): Part[] {
  const shape = emptyShape();
  addOctahedron(shape, 0, 0.07, 0, 0.4, 0.035, 0.04);
  addOctahedron(shape, 0.1, 0.1, 0.12, 0.035, 0.03, 0.3);
  addOctahedron(shape, -0.18, 0.05, -0.09, 0.16, 0.025, 0.03);
  return [partOf(shape, COLOUR.branch)];
}

function mushroomTemplate(): Part[] {
  const stems = emptyShape();
  const caps = emptyShape();
  addBlade(stems, -0.1, 0, 0.04, 0.05, 0.17, 0.3);
  addOctahedron(caps, -0.1, 0.2, 0.04, 0.15, 0.08, 0.15);
  addBlade(stems, 0.11, 0, -0.07, 0.04, 0.14, 1.2);
  addOctahedron(caps, 0.11, 0.17, -0.07, 0.11, 0.065, 0.11);
  addBlade(stems, 0.01, 0, 0.13, 0.03, 0.11, 2.1);
  addOctahedron(caps, 0.01, 0.14, 0.13, 0.085, 0.05, 0.085);
  return [partOf(stems, COLOUR.mushroomStem), partOf(caps, COLOUR.mushroomCap)];
}

function pebbleTemplate(): Part[] {
  const light = emptyShape();
  addOctahedron(light, 0.1, 0.05, 0.02, 0.1, 0.055, 0.08);
  const dark = emptyShape();
  addOctahedron(dark, -0.09, 0.04, -0.06, 0.07, 0.04, 0.06);
  return [partOf(light, COLOUR.pebble), partOf(dark, COLOUR.pebbleDark)];
}

function treeBroadTemplate(): Part[] {
  const trunk = emptyShape();
  addBox(trunk, 0, 0.85, 0, 0.32, 1.7, 0.32);
  const canopy = emptyShape();
  addOctahedron(canopy, 0, 2.05, 0, 1.05, 0.85, 1.0);
  addOctahedron(canopy, 0.42, 2.6, 0.2, 0.72, 0.6, 0.68);
  return [partOf(trunk, COLOUR.trunk), partOf(canopy, COLOUR.canopyBroad)];
}

function treeTallTemplate(): Part[] {
  const trunk = emptyShape();
  addBox(trunk, 0, 1.3, 0, 0.25, 2.6, 0.25);
  const canopy = emptyShape();
  addOctahedron(canopy, 0, 2.85, 0, 0.78, 0.9, 0.78);
  addOctahedron(canopy, 0.1, 3.6, 0.05, 0.58, 0.7, 0.58);
  addOctahedron(canopy, -0.06, 4.2, 0, 0.4, 0.5, 0.4);
  return [partOf(trunk, COLOUR.trunk), partOf(canopy, COLOUR.canopyTall)];
}

function treeConeTemplate(): Part[] {
  const trunk = emptyShape();
  addBox(trunk, 0, 0.65, 0, 0.28, 1.3, 0.28);
  const canopy = emptyShape();
  addCone(canopy, 0, 1.05, 0, 1.05, 2.0, 6);
  addCone(canopy, 0, 2.35, 0, 0.68, 1.5, 6);
  return [partOf(trunk, COLOUR.trunk), partOf(canopy, COLOUR.canopyCone)];
}

function bushTemplate(kind: ScatterKind): Part[] {
  const shape = emptyShape();
  if (kind === ScatterKind.BUSH_ROUND) {
    addOctahedron(shape, -0.2, 0.35, 0.05, 0.45, 0.4, 0.42);
    addOctahedron(shape, 0.24, 0.32, -0.08, 0.38, 0.34, 0.36);
    addOctahedron(shape, 0.02, 0.55, 0.16, 0.33, 0.3, 0.33);
  } else {
    addOctahedron(shape, -0.18, 0.26, 0.04, 0.48, 0.28, 0.44);
    addOctahedron(shape, 0.26, 0.22, -0.06, 0.36, 0.22, 0.34);
  }
  return [partOf(shape, kind === ScatterKind.BUSH_ROUND ? COLOUR.bushRound : COLOUR.bushLow)];
}

/** Lazy template cache: every item of a kind shares the same local shape. */
const templates = new Map<ScatterKind, Part[]>();

function templateFor(kind: ScatterKind): Part[] {
  let parts = templates.get(kind);
  if (parts) return parts;
  switch (kind) {
    case ScatterKind.ROCK_SMALL:
      parts = rockTemplate(0.24, 0.62, COLOUR.rockLight, true);
      break;
    case ScatterKind.ROCK:
      parts = rockTemplate(0.46, 0.68, COLOUR.rock, true);
      break;
    case ScatterKind.ROCK_LARGE:
      parts = rockTemplate(0.85, 0.7, COLOUR.rockDark, true);
      break;
    case ScatterKind.GRASS:
      parts = grassTemplate();
      break;
    case ScatterKind.FLOWER_WHITE:
      parts = flowerTemplate(COLOUR.flowerWhite, COLOUR.flowerHeart);
      break;
    case ScatterKind.FLOWER_GOLD:
      parts = flowerTemplate(COLOUR.flowerGold, COLOUR.flowerHeart);
      break;
    case ScatterKind.REED:
      parts = reedTemplate();
      break;
    case ScatterKind.BRANCH:
      parts = branchTemplate();
      break;
    case ScatterKind.MUSHROOM:
      parts = mushroomTemplate();
      break;
    case ScatterKind.PEBBLE:
      parts = pebbleTemplate();
      break;
    case ScatterKind.TREE_BROAD:
      parts = treeBroadTemplate();
      break;
    case ScatterKind.TREE_TALL:
      parts = treeTallTemplate();
      break;
    case ScatterKind.TREE_CONE:
      parts = treeConeTemplate();
      break;
    case ScatterKind.BUSH_ROUND:
    case ScatterKind.BUSH_LOW:
      parts = bushTemplate(kind);
      break;
  }
  templates.set(kind, parts);
  return parts;
}

// ---- merging one chunk -----------------------------------------------------

interface MeshTarget {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
}

/** The size of one kind's template, so a chunk's arrays can be allocated once. */
interface TemplateSize {
  vertices: number;
  indices: number;
}

const templateSizes = new Map<ScatterKind, TemplateSize>();

function sizeFor(kind: ScatterKind): TemplateSize {
  let size = templateSizes.get(kind);
  if (size) return size;
  let vertices = 0;
  let indices = 0;
  for (const part of templateFor(kind)) {
    vertices += part.shape.positions.length / 3;
    indices += part.shape.indices.length;
  }
  size = { vertices, indices };
  templateSizes.set(kind, size);
  return size;
}

/**
 * Append one prop into preallocated arrays. The caller already reserved a
 * vertex/index range, so the merge is plain writes instead of millions of
 * pushes: this is the difference between a 90 ms hitch on a terraform and a
 * few frames of nothing.
 */
function writeItem(
  target: MeshTarget,
  item: ScatterItem,
  vertexStart: number,
  indexStart: number,
): { vertices: number; indices: number } {
  const cos = Math.cos(item.rotation);
  const sin = Math.sin(item.rotation);
  const scale = item.scale;
  let vertex = vertexStart;
  let index = indexStart;
  for (const part of templateFor(item.kind)) {
    const localPositions = part.shape.positions;
    const localNormals = part.shape.normals;
    const localIndices = part.shape.indices;
    const partBase = vertex - vertexStart;
    const colour = part.colour;
    for (let i = 0; i < localPositions.length; i += 3) {
      const x = localPositions[i]!;
      const y = localPositions[i + 1]!;
      const z = localPositions[i + 2]!;
      // Rotate around Y, scale uniformly, then place on the ground.
      const worldX = item.x + (x * cos + z * sin) * scale;
      const worldZ = item.z + (-x * sin + z * cos) * scale;
      const p = vertex * 3;
      target.positions[p] = worldX;
      target.positions[p + 1] = item.y + y * scale;
      target.positions[p + 2] = worldZ;
      const nx = localNormals[i]!;
      const ny = localNormals[i + 1]!;
      const nz = localNormals[i + 2]!;
      target.normals[p] = nx * cos + nz * sin;
      target.normals[p + 1] = ny;
      target.normals[p + 2] = -nx * sin + nz * cos;
      // A UV that follows the world position gives the procedural grain some
      // variation between props instead of one flat texel per merged chunk.
      const u = vertex * 2;
      target.uvs[u] = worldX * 0.35;
      target.uvs[u + 1] = worldZ * 0.35;
      target.colors[p] = colour[0];
      target.colors[p + 1] = colour[1];
      target.colors[p + 2] = colour[2];
      vertex++;
    }
    for (let i = 0; i < localIndices.length; i++) {
      target.indices[index++] = vertexStart + partBase + localIndices[i]!;
    }
  }
  return { vertices: vertex - vertexStart, indices: index - indexStart };
}

function allocate(vertices: number, indices: number): MeshTarget {
  return {
    positions: new Float32Array(vertices * 3),
    normals: new Float32Array(vertices * 3),
    uvs: new Float32Array(vertices * 2),
    colors: new Float32Array(vertices * 3),
    indices: new Uint32Array(indices),
  };
}

function toGeometry(target: MeshTarget): GeometryData {
  return {
    positions: target.positions,
    normals: target.normals,
    uvs: target.uvs,
    colors: target.colors,
    indices: target.indices,
  };
}

/** Everything the world needs to draw one chunk's decoration. */
export interface ScatterChunkGeometry {
  /** Chunk index, in terrain-chunk units. */
  x: number;
  z: number;
  /** All props of this chunk (near LOD). */
  detail: GeometryData;
  /** Only the big props (far LOD); a subset of `detail`. */
  sparse: GeometryData;
  detailCount: number;
  sparseCount: number;
  detailTriangles: number;
  sparseTriangles: number;
  /** Counts per kind in the whole chunk, for the stats. */
  perKind: ScatterCounts;
}

/**
 * Build the decoration of one terrain chunk.
 *
 * `chunkCells` is the chunk side in terrain cells; it must be a multiple of
 * SCATTER_CELL so a prop belongs to exactly one chunk (48 / 4 = 12 cells).
 */
export function buildScatterChunk(
  seed: number,
  sampler: ScatterSampler,
  chunkX: number,
  chunkZ: number,
  chunkCells: number,
): ScatterChunkGeometry {
  const cells = Math.max(1, Math.round(chunkCells / SCATTER_CELL));
  const firstCellX = chunkX * cells;
  const firstCellZ = chunkZ * cells;

  const items: ScatterItem[] = [];
  for (let cellZ = 0; cellZ < cells; cellZ++) {
    for (let cellX = 0; cellX < cells; cellX++) {
      for (const item of scatterCell(seed, firstCellX + cellX, firstCellZ + cellZ, sampler)) {
        items.push(item);
      }
    }
  }
  const perKind = emptyScatterCounts();
  countScatterItems(perKind, items);

  // Reserve exactly the space the props need, then write into it.
  let detailVertices = 0;
  let detailIndices = 0;
  let sparseVertices = 0;
  let sparseIndices = 0;
  let sparseCount = 0;
  for (const item of items) {
    const size = sizeFor(item.kind);
    detailVertices += size.vertices;
    detailIndices += size.indices;
    if (isSparseKind(item.kind)) {
      sparseVertices += size.vertices;
      sparseIndices += size.indices;
      sparseCount++;
    }
  }

  const detail = allocate(detailVertices, detailIndices);
  const sparse = allocate(sparseVertices, sparseIndices);
  let detailVertex = 0;
  let detailIndex = 0;
  let sparseVertex = 0;
  let sparseIndex = 0;
  for (const item of items) {
    const size = sizeFor(item.kind);
    writeItem(detail, item, detailVertex, detailIndex);
    detailVertex += size.vertices;
    detailIndex += size.indices;
    if (!isSparseKind(item.kind)) continue;
    writeItem(sparse, item, sparseVertex, sparseIndex);
    sparseVertex += size.vertices;
    sparseIndex += size.indices;
  }

  return {
    x: chunkX,
    z: chunkZ,
    detail: toGeometry(detail),
    sparse: toGeometry(sparse),
    detailCount: items.length,
    sparseCount,
    detailTriangles: detailIndices / 3,
    sparseTriangles: sparseIndices / 3,
    perKind,
  };
}

/** Copy a local shape into plain geometry arrays. UVs are zero: flat colour. */
function shapeToGeometry(shape: LocalShape): GeometryData {
  const vertices = shape.positions.length / 3;
  return {
    positions: new Float32Array(shape.positions),
    normals: new Float32Array(shape.normals),
    uvs: new Float32Array(vertices * 2),
    indices: new Uint32Array(shape.indices),
  };
}

/**
 * The bird body for the ambient flock (#117): a small dark box with two
 * outspread wings. Presentation only; the renderer animates it with a matrix,
 * so all birds share this one geometry.
 */
export function buildBirdGeometry(): GeometryData {
  const shape = emptyShape();
  // Body and tail, nose towards +Z (the direction the ambient yaw points).
  addBox(shape, 0, 0, 0, 0.18, 0.16, 0.62);
  addOctahedron(shape, 0, -0.02, -0.34, 0.1, 0.05, 0.16);
  // Wings: one double-sided quad each side, visible from above and below.
  addDoubleSidedQuad(
    shape,
    [0, 0.02, 0.2],
    [0, 0.02, -0.16],
    [-0.85, 0.16, -0.06],
    [-0.85, 0.1, 0.02],
  );
  addDoubleSidedQuad(
    shape,
    [0, 0.02, 0.2],
    [0, 0.02, -0.16],
    [0.85, 0.16, -0.06],
    [0.85, 0.1, 0.02],
  );
  return shapeToGeometry(shape);
}

/**
 * The body of a land species (#165), built from a few boxes: four legs, a body,
 * a neck and head with ears/horns/antlers, and a tail. Feet start at y = 0 and
 * the nose points towards +Z, the same convention as the bird body and the
 * renderer's yaw, so one matrix places the whole animal on the ground.
 *
 * Before this the renderer drew every species as ONE box centred on the ground:
 * half of it sank into the terrain and a deer, a wolf and a heron all looked the
 * same. The sizes follow ADR 0014 (a deer is 1.5 m long, a rabbit 0.35 m tall,
 * a heron 1.3 m), so the world reads at a human scale.
 */
export function buildAnimalGeometry(species: string): GeometryData {
  const shape = emptyShape();
  const box = (cx: number, cy: number, cz: number, w: number, h: number, d: number): void =>
    addBox(shape, cx, cy, cz, w, h, d);

  switch (species) {
    case 'hert': {
      // Legs, body, neck, head, ears and antlers; a red deer stands ~1.35 m.
      for (const side of [-1, 1]) {
        box(side * 0.18, 0.32, 0.42, 0.1, 0.64, 0.1);
        box(side * 0.18, 0.32, -0.42, 0.1, 0.64, 0.1);
      }
      box(0, 0.85, 0, 0.55, 0.45, 1.2);
      box(0, 1.08, 0.5, 0.24, 0.38, 0.3);
      box(0, 1.3, 0.68, 0.24, 0.24, 0.36);
      for (const side of [-1, 1]) {
        box(side * 0.09, 1.47, 0.62, 0.07, 0.18, 0.06);
        box(side * 0.1, 1.62, 0.71, 0.05, 0.3, 0.05);
        box(side * 0.16, 1.72, 0.71, 0.16, 0.05, 0.05);
      }
      box(0, 0.98, -0.66, 0.12, 0.28, 0.12);
      break;
    }
    case 'konijn': {
      for (const side of [-1, 1]) box(side * 0.07, 0.06, 0.1, 0.05, 0.12, 0.05);
      box(0, 0.18, 0, 0.22, 0.22, 0.34);
      box(0, 0.28, 0.18, 0.17, 0.16, 0.18);
      for (const side of [-1, 1]) box(side * 0.06, 0.44, 0.16, 0.05, 0.24, 0.05);
      box(0, 0.2, -0.2, 0.09, 0.09, 0.09);
      break;
    }
    case 'geit': {
      for (const side of [-1, 1]) {
        box(side * 0.14, 0.24, 0.3, 0.08, 0.48, 0.08);
        box(side * 0.14, 0.24, -0.3, 0.08, 0.48, 0.08);
      }
      box(0, 0.62, 0, 0.4, 0.36, 0.85);
      box(0, 0.82, 0.42, 0.2, 0.28, 0.24);
      box(0, 0.92, 0.55, 0.2, 0.2, 0.26);
      for (const side of [-1, 1]) {
        box(side * 0.07, 1.06, 0.48, 0.06, 0.16, 0.06);
        box(side * 0.09, 1.08, 0.4, 0.05, 0.2, 0.05);
      }
      box(0, 0.72, -0.5, 0.1, 0.16, 0.1);
      break;
    }
    case 'everzwijn': {
      for (const side of [-1, 1]) {
        box(side * 0.16, 0.16, 0.32, 0.09, 0.32, 0.09);
        box(side * 0.16, 0.16, -0.32, 0.09, 0.32, 0.09);
      }
      box(0, 0.42, 0, 0.52, 0.4, 1.0);
      box(0, 0.4, 0.6, 0.34, 0.3, 0.32);
      box(0, 0.42, 0.78, 0.16, 0.12, 0.12);
      for (const side of [-1, 1]) {
        box(side * 0.08, 0.52, 0.52, 0.04, 0.14, 0.04);
        box(side * 0.12, 0.5, 0.72, 0.04, 0.04, 0.12);
      }
      box(0, 0.5, -0.55, 0.08, 0.16, 0.08);
      break;
    }
    case 'wolf': {
      for (const side of [-1, 1]) {
        box(side * 0.12, 0.2, 0.3, 0.07, 0.4, 0.07);
        box(side * 0.12, 0.2, -0.3, 0.07, 0.4, 0.07);
      }
      box(0, 0.52, 0, 0.34, 0.3, 0.9);
      box(0, 0.68, 0.52, 0.26, 0.26, 0.3);
      box(0, 0.62, 0.72, 0.14, 0.12, 0.18);
      for (const side of [-1, 1]) box(side * 0.09, 0.84, 0.5, 0.06, 0.16, 0.05);
      box(0, 0.66, -0.55, 0.09, 0.3, 0.09);
      break;
    }
    case 'reiger': {
      // Long thin legs, a small body and a long neck with a pointed beak.
      for (const side of [-1, 1]) {
        box(side * 0.06, 0.28, 0.05, 0.04, 0.56, 0.04);
        box(side * 0.06, 0.02, 0.09, 0.12, 0.04, 0.16);
      }
      box(0, 0.72, 0, 0.24, 0.26, 0.42);
      box(0, 0.98, 0.12, 0.1, 0.34, 0.1);
      box(0, 1.2, 0.18, 0.14, 0.14, 0.16);
      box(0, 1.18, 0.38, 0.06, 0.06, 0.3);
      box(0, 0.7, -0.28, 0.12, 0.16, 0.16);
      break;
    }
    case 'vogel': {
      // The flying species: a compact body, tail and two wings; feet at y = 0.
      box(0, 0.07, 0, 0.16, 0.14, 0.34);
      box(0, 0.09, 0.22, 0.1, 0.1, 0.12);
      box(0, 0.05, -0.22, 0.08, 0.05, 0.16);
      addDoubleSidedQuad(shape,
        [0, 0.09, 0.1], [0, 0.09, -0.1], [-0.34, 0.13, -0.05], [-0.34, 0.09, 0.02]);
      addDoubleSidedQuad(shape,
        [0, 0.09, 0.1], [0, 0.09, -0.1], [0.34, 0.13, -0.05], [0.34, 0.09, 0.02]);
      break;
    }
    default:
      // An unknown species still gets a body instead of nothing.
      box(0, 0.35, 0, 0.5, 0.4, 0.9);
      for (const side of [-1, 1]) box(side * 0.15, 0.14, 0.25, 0.08, 0.28, 0.08);
      break;
  }
  return shapeToGeometry(shape);
}

