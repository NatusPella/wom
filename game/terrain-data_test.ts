// Tests for terrain-data.ts (the heightmap, its mesh and the raycast).
// Run: node game/terrain-data_test.ts
import {
  Heightmap,
  MAX_HEIGHT,
  TERRAIN_CELLS,
  TERRAIN_SAMPLES,
  WATER_LEVEL,
  WORLD_SIZE,
  buildTerrainGeometry,
  buildWaterGeometry,
} from './terrain-data.ts';
import type { TerrainTarget } from './terrain-data.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

// The heightmap stays inside the documented range, uses it, and is quantised
// (the RCT look: whole levels, so every cell reads as a flat plane).
{
  const map = new Heightmap(1337);
  let min = Infinity;
  let max = -Infinity;
  let inRange = true;
  let allWhole = true;
  for (let iz = 0; iz < TERRAIN_SAMPLES; iz++) {
    for (let ix = 0; ix < TERRAIN_SAMPLES; ix++) {
      const h = map.heightAtNode(ix, iz);
      if (!Number.isFinite(h) || h < 0 || h > MAX_HEIGHT) inRange = false;
      if (h !== Math.round(h)) allWhole = false;
      if (h < min) min = h;
      if (h > max) max = h;
    }
  }
  check(inRange, 'heightAt blijft binnen 0..MAX_HEIGHT');
  check(allWhole, 'alle hoogtes zijn gekwantiseerd (hele niveaus)');
  check(min < WATER_LEVEL, 'er is grond onder het waterniveau (meren)');
  check(max > WATER_LEVEL + 2, 'er zijn heuvels ruim boven het waterniveau');
  check(map.heightAt(-10, -10) === map.heightAt(0, 0), 'heightAt klemt buiten de wereld (links/boven)');
  check(map.heightAt(WORLD_SIZE + 10, WORLD_SIZE + 10) === map.heightAt(WORLD_SIZE, WORLD_SIZE),
    'heightAt klemt buiten de wereld (rechts/onder)');
}

// Seeding is deterministic: same seed = same world, another seed = another.
{
  const a = new Heightmap(4242);
  const b = new Heightmap(4242);
  const c = new Heightmap(4243);
  let sameTwin = true;
  let sameOther = true;
  for (let i = 0; i < a.heights.length; i++) {
    if (a.heights[i] !== b.heights[i]) sameTwin = false;
    if (a.heights[i] === c.heights[i]) sameOther = false;
  }
  check(sameTwin, 'zelfde seed geeft dezelfde hoogtes');
  check(!sameOther, 'andere seed geeft andere hoogtes');
}

// The mesh is one smooth grid with painted per-vertex colours.
{
  const map = new Heightmap(1337);
  const geometry = buildTerrainGeometry(map);
  const vertexCount = TERRAIN_SAMPLES * TERRAIN_SAMPLES;
  check(geometry.positions.length === vertexCount * 3, 'één vertex per heightmap-punt (x, y, z)');
  check(geometry.normals.length === geometry.positions.length, 'elke vertex heeft een normal');
  check(geometry.uvs.length === vertexCount * 2, 'elke vertex heeft een uv');
  check(geometry.indices.length === TERRAIN_CELLS * TERRAIN_CELLS * 6, 'twee driehoeken per cel');

  const colors = geometry.colors;
  check(colors !== undefined, 'terrein heeft vertex-colors');
  if (colors) {
    let inUnitRange = true;
    let refersToHeightmap = true;
    for (let i = 0; i < colors.length; i++) {
      if (colors[i] < 0 || colors[i] > 1) inUnitRange = false;
    }
    for (let v = 0; v < vertexCount; v++) {
      const y = geometry.positions[v * 3 + 1];
      const ix = v % TERRAIN_SAMPLES;
      const iz = (v - ix) / TERRAIN_SAMPLES;
      if (Math.abs(y - map.heightAtNode(ix, iz)) > 1e-4) refersToHeightmap = false;
    }
    check(inUnitRange, 'alle vertex-colors liggen in 0..1');
    check(refersToHeightmap, 'de mesh volgt de heightmap exact');
  }

  let normalsUnit = true;
  for (let i = 0; i < geometry.normals.length; i += 3) {
    const length = Math.hypot(geometry.normals[i], geometry.normals[i + 1], geometry.normals[i + 2]);
    if (Math.abs(length - 1) > 1e-3) normalsUnit = false;
  }
  check(normalsUnit, 'alle normals zijn genormaliseerd');
}

// The water plate is four vertices at the waterline.
{
  const water = buildWaterGeometry();
  check(water.positions.length === 4 * 3, 'water bestaat uit vier vertices');
  check(water.indices.length === 6, 'water bestaat uit twee driehoeken');
  let flat = true;
  for (let i = 1; i < water.positions.length; i += 3) {
    if (Math.abs(water.positions[i] - WATER_LEVEL) > 1e-6) flat = false;
  }
  check(flat, `water ligt vlak op WATER_LEVEL (${WATER_LEVEL})`);
}

// A ray from above hits the ground with an up-facing normal and a ground target.
{
  const map = new Heightmap(1337);
  const hit = map.raycast({ x: 12, y: 30, z: 12 }, { x: 0, y: -1, z: 0 });
  check(hit !== null, 'raycast van boven raakt het terrein');
  if (hit !== null) {
    const surface = map.heightAt(12, 12);
    check(Math.abs(hit.point.y - surface) < 0.01, 'hitpunt ligt op de heightmap');
    check(Math.abs(hit.point.x - 12) < 1e-6 && Math.abs(hit.point.z - 12) < 1e-6, 'hitpunt houdt x en z');
    check(hit.normal.y > 0.5, 'normal wijst (ongeveer) omhoog');
    const target = hit.target as TerrainTarget;
    check(Math.abs(target.x - 12) < 1e-6 && Math.abs(target.z - 12) < 1e-6, 'target is de grond-coördinaat');
  }
  const oblique = map.raycast({ x: 4, y: 12, z: 4 }, { x: 1, y: -0.35, z: 0.5 });
  check(oblique !== null, 'schuine raycast raakt het terrein');
  check(map.raycast({ x: 12, y: 30, z: 12 }, { x: 0, y: 1, z: 0 }) === null, 'raycast omhoog mist');
  check(map.raycast({ x: 12, y: 30, z: 12 }, { x: 0, y: 0, z: 0 }) === null, 'nul-richting geeft null');
  check(map.raycast({ x: 12, y: 30, z: 12 }, { x: 0, y: -1, z: 0 }, 1) === null, 'te korte ray mist');
}

// Terraforming raises the ground, reports the change and is undoable; touching
// a spot that is already at its limit reports "nothing changed".
{
  const map = new Heightmap(1337);
  const before = map.heightAt(20, 20);
  const changed = map.terraform(20, 20, 3, 1);
  check(changed, 'terraform meldt een wijziging');
  check(Math.abs(map.heightAt(20, 20) - before - 1) < 1e-3, 'terraform verhoogt het middelpunt met 1');
  map.terraform(20, 20, 3, -1);
  check(Math.abs(map.heightAt(20, 20) - before) < 1e-3, 'terraform draait de wijziging terug');
  check(!map.terraform(20, 20, 3, 0), 'een delta van 0 wijzigt niets');
  check(!map.terraform(Number.NaN, 20, 3, 1), 'een ongeldige positie wijzigt niets');
  check(!map.terraform(20, 20, -1, 1), 'een ongeldige straal wijzigt niets');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE TERREIN-DATA-TESTS OK');
