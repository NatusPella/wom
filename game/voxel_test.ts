// Tests for voxel.ts and world-voxel.ts. Run with: node game/voxel_test.ts
import {
  buildGeometry,
  countVisibleFaces,
  createGrid,
  generateTerrain,
  isSolid,
  setBlock,
  terrainHeightAt,
} from './voxel.ts';
import { VoxelWorld } from './world-voxel.ts';
import type { BlockTarget } from './world-voxel.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

// A single loose block shows all six faces: 24 vertices and 36 indices.
{
  const grid = createGrid(5, 5, 5);
  setBlock(grid, 2, 2, 2, true);

  const geometry = buildGeometry(grid);
  check(geometry.positions.length === 24 * 3, 'los blok: 24 vertices (72 position-floats)');
  check(geometry.normals.length === 24 * 3, 'los blok: 24 normalen');
  check(geometry.uvs.length === 24 * 2, 'los blok: 24 uv-paren');
  check(geometry.indices.length === 36, 'los blok: 36 indices');
  check(countVisibleFaces(grid) === 6, 'los blok: 6 zichtbare faces');
}

// A block fully surrounded by solids shows no faces: only the shell is meshed.
{
  const grid = createGrid(3, 3, 3);
  for (let bz = 0; bz < 3; bz++) {
    for (let by = 0; by < 3; by++) {
      for (let bx = 0; bx < 3; bx++) setBlock(grid, bx, by, bz, true);
    }
  }
  check(countVisibleFaces(grid) === 54, 'volle 3x3x3: alleen de buitenkant (54 faces)');

  // Interior culling: every vertex must lie on the outer shell (0 or 3).
  const shell = buildGeometry(grid);
  let onShell = true;
  for (let i = 0; i < shell.positions.length; i += 3) {
    const x = shell.positions[i];
    const y = shell.positions[i + 1];
    const z = shell.positions[i + 2];
    const outside = x === 0 || x === 3 || y === 0 || y === 3 || z === 0 || z === 3;
    if (!outside) onShell = false;
  }
  check(onShell, 'geen vertices in het binnenwerk: middenblok levert geen faces');

  // Carving out the center exposes exactly the six inward faces of its neighbours.
  setBlock(grid, 1, 1, 1, false);
  check(countVisibleFaces(grid) === 60, 'gat in het midden: 6 extra binnenfaces (60)');

  const geometry = buildGeometry(grid);
  check(geometry.indices.length === 60 * 6, 'indices volgen het aantal zichtbare faces');
}

// Terrain is deterministic per seed and solid below the heightmap.
{
  const a = generateTerrain(1337, 24, 12, 24);
  const b = generateTerrain(1337, 24, 12, 24);
  const c = generateTerrain(4242, 24, 12, 24);
  let sameAB = a.data.length === b.data.length;
  for (let i = 0; i < a.data.length && sameAB; i++) sameAB = a.data[i] === b.data[i];
  let sameAC = true;
  for (let i = 0; i < a.data.length && sameAC; i++) sameAC = a.data[i] === c.data[i];
  check(sameAB, 'zelfde seed geeft identiek terrain');
  check(!sameAC, 'andere seed geeft ander terrain');

  const height = terrainHeightAt(5, 9, 1337);
  check(height > 0 && height < 12, 'hoogte ligt binnen de wereld (1..11)');
  check(isSolid(a, 5, height - 1, 9), 'blok onder de hoogte is solide');
  check(!isSolid(a, 5, height, 9), 'blok op de hoogte is lucht');
  check(!isSolid(a, -1, 0, 0) && !isSolid(a, 0, 0, 24), 'buiten de wereld is lucht');
}

// The renderable carries the terrain geometry and a stable material key.
{
  const world = new VoxelWorld(1337);
  const items = world.renderables();
  check(items.length === 2, 'twee renderables (terrein + water)');
  check(items[1].materialKey === 'water', 'tweede renderable is water');
  check(items[0].id === 0 && items[0].lod === 0, 'renderable id 0, lod 0');
  check(items[0].materialKey === 'terrain', 'materialKey is terrain');
  const indices = items[0].geometry.indices;
  check(indices.length > 0 && indices.length % 6 === 0, 'terrain-geometry heeft quads');
}

// A downward ray hits the terrain top with an up-facing normal.
{
  const world = new VoxelWorld(1337);
  const top = terrainHeightAt(12, 12, 1337);
  const hit = world.raycast({ x: 12.5, y: top + 4, z: 12.5 }, { x: 0, y: -1, z: 0 });
  check(hit !== null, 'raycast omlaag raakt een blok');
  if (hit !== null) {
    const target = hit.target as BlockTarget;
    check(target.bx === 12 && target.bz === 12, 'target heeft de juiste kolom');
    check(target.by === top - 1, 'target is het bovenste solide blok');
    check(hit.normal.x === 0 && hit.normal.y === 1 && hit.normal.z === 0, 'normal wijst omhoog');
    check(Math.abs(hit.point.y - top) < 1e-9, 'hitpunt ligt op het blokvlak (y = hoogte)');
    check(Math.abs(hit.point.x - 12.5) < 1e-9, 'hitpunt houdt de x van de ray');
  }

  check(world.raycast({ x: 12.5, y: top + 2, z: 12.5 }, { x: 0, y: 1, z: 0 }) === null, 'raycast omhoog mist');
  check(world.raycast({ x: 0.5, y: 11.5, z: 0.5 }, { x: 1, y: 0, z: 0 }) === null, 'raycast op 8 eenheden mist boven de grond');
  check(world.raycast({ x: 12.5, y: top + 1, z: 12.5 }, { x: 0, y: 0, z: 0 }) === null, 'nul-richting geeft null');
}

// A horizontal ray hits the side of a floating block with an axis-aligned normal.
{
  const world = new VoxelWorld(1337);
  // Above the tallest terrain column (max ~8), so only this block is in the way.
  check(world.placeBlock(4, 10, 4), 'blok in de lucht plaatsen lukt');
  const hit = world.raycast({ x: 4.5, y: 10.5, z: 0.5 }, { x: 0, y: 0, z: 1 });
  check(hit !== null, 'raycast horizontaal raakt het geplaatste blok');
  if (hit !== null) {
    const target = hit.target as BlockTarget;
    check(target.bx === 4 && target.by === 10 && target.bz === 4, 'target is het geplaatste blok');
    check(hit.normal.z === -1 && hit.normal.x === 0 && hit.normal.y === 0, 'normal wijst naar de ray toe (-z)');
    check(Math.abs(hit.point.z - 4) < 1e-9, 'hitpunt ligt op het zijvlak (z = 4)');
  }
}

// Editing rebuilds into a fresh GeometryData object and updates the mesh.
{
  const world = new VoxelWorld(1337);
  const original = world.renderables()[0].geometry;
  const baseFaces = original.indices.length / 6;

  // A block floating in the air at the world corner is fully exposed: +6 faces.
  check(world.placeBlock(0, 11, 0), 'placeBlock zet een los blok in de lucht');
  const placed = world.renderables()[0].geometry;
  check(placed !== original, 'placeBlock geeft een nieuw GeometryData-object');
  check(placed.indices.length / 6 === baseFaces + 6, 'los blok voegt 6 faces toe');

  check(world.destroyBlock(0, 11, 0), 'destroyBlock haalt het losse blok weg');
  const removed = world.renderables()[0].geometry;
  check(removed !== placed, 'destroyBlock geeft een nieuw GeometryData-object');
  check(removed.indices.length / 6 === baseFaces, 'destroyBlock haalt de 6 faces weer weg');

  // Destroying a terrain block changes the mesh too (flat ground can even add
  // faces: the four neighbours expose their inward sides).
  const top = terrainHeightAt(12, 12, 1337);
  check(world.destroyBlock(12, top - 1, 12), 'destroyBlock verwijdert het bovenste terrainblok');
  const carved = world.renderables()[0].geometry;
  check(carved !== removed, 'terrain-edit geeft een nieuw GeometryData-object');
  check(carved.indices.length !== removed.indices.length, 'terrain-edit verandert het aantal faces');
  check(!world.isSolidAt(12, top - 1, 12), 'blok is lucht na destroyBlock');
  check(world.renderables()[0].geometry === carved, 'renderable wijst naar de nieuwe geometry');

  check(world.placeBlock(12, top - 1, 12), 'placeBlock zet het terrainblok terug');
  const restored = world.renderables()[0].geometry;
  check(restored !== carved, 'placeBlock op terrain geeft weer een nieuw GeometryData-object');
  check(world.isSolidAt(12, top - 1, 12), 'blok is solide na placeBlock');
  check(restored.indices.length / 6 === baseFaces, 'terugzetten herstelt de oorspronkelijke mesh');

  check(world.placeBlock(-1, 0, 0) === false && world.placeBlock(0, 0, 0) === false, 'placeBlock weigert buiten de wereld en bestaande blokken');
  check(world.destroyBlock(12, 11, 12) === false, 'destroyBlock weigert lucht');
}

// dispose clears the renderables and makes edits and raycasts no-ops.
{
  const world = new VoxelWorld(1337);
  world.dispose();
  check(world.renderables().length === 0, 'dispose ruimt de renderables op');
  check(world.placeBlock(0, 11, 0) === false, 'placeBlock na dispose doet niets');
  check(world.raycast({ x: 0.5, y: 5, z: 0.5 }, { x: 0, y: -1, z: 0 }) === null, 'raycast na dispose geeft null');
}

console.log(failures === 0 ? 'ALLE TESTS OK' : `${failures} TEST(S) GEFAALD`);
process.exit(failures === 0 ? 0 : 1);
