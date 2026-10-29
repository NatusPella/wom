// Tests for terrain.ts (the smooth heightmap world). Run with:
// node game/terrain_test.ts
import {
  MAX_HEIGHT,
  TERRAIN_CELLS,
  TERRAIN_SAMPLES,
  WATER_LEVEL,
  WORLD_SIZE,
  TerrainWorld,
} from './terrain.ts';
import type { TerrainTarget } from './terrain.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

// The heightmap stays inside the documented range and actually uses it.
{
  const world = new TerrainWorld(1337);
  let min = Infinity;
  let max = -Infinity;
  let inRange = true;
  for (let z = 0; z <= WORLD_SIZE; z += 1.5) {
    for (let x = 0; x <= WORLD_SIZE; x += 1.5) {
      const h = world.heightAt(x, z);
      if (!Number.isFinite(h) || h < 0 || h > MAX_HEIGHT) inRange = false;
      if (h < min) min = h;
      if (h > max) max = h;
    }
  }
  check(inRange, 'heightAt blijft binnen 0..MAX_HEIGHT');
  check(min < WATER_LEVEL, 'er is grond onder het waterniveau (meren)');
  check(max > WATER_LEVEL + 2, 'er zijn heuvels ruim boven het waterniveau');
  check(max <= MAX_HEIGHT, 'de hoogste top blijft onder het plafond');

  check(world.heightAt(-10, -10) === world.heightAt(0, 0), 'heightAt klemt buiten de wereld (links/boven)');
  check(
    world.heightAt(WORLD_SIZE + 50, WORLD_SIZE + 50) === world.heightAt(WORLD_SIZE, WORLD_SIZE),
    'heightAt klemt buiten de wereld (rechts/onder)',
  );

  // Same seed, same world; another seed, another world.
  const twin = new TerrainWorld(1337);
  const other = new TerrainWorld(4242);
  let sameTwin = true;
  let sameOther = true;
  for (let i = 0; i < 40; i++) {
    const x = (i * 7.3) % WORLD_SIZE;
    const z = (i * 11.7) % WORLD_SIZE;
    if (world.heightAt(x, z) !== twin.heightAt(x, z)) sameTwin = false;
    if (world.heightAt(x, z) !== other.heightAt(x, z)) sameOther = false;
  }
  check(sameTwin, 'zelfde seed geeft dezelfde hoogtes');
  check(!sameOther, 'andere seed geeft andere hoogtes');
}

// The terrain renderable carries a smooth grid with painted vertex colours.
{
  const world = new TerrainWorld(1337);
  const items = world.renderables();
  check(items.length === 2, 'twee renderables: terrein en water');

  const terrain = items[0];
  check(terrain.id === 0 && terrain.lod === 0, 'terrein is renderable id 0, lod 0');
  check(terrain.materialKey === 'terrain', 'terrein heeft materialKey terrain');

  const geometry = terrain.geometry;
  const vertexCount = TERRAIN_SAMPLES * TERRAIN_SAMPLES;
  check(geometry.positions.length === vertexCount * 3, 'terrein heeft één vertex per heightmap-punt');
  check(geometry.positions.length > 0, 'terrein heeft vertices');
  check(geometry.normals.length === geometry.positions.length, 'elke vertex heeft een normal');
  check(geometry.uvs.length === vertexCount * 2, 'elke vertex heeft een uv');
  check(
    geometry.indices.length === TERRAIN_CELLS * TERRAIN_CELLS * 6,
    'twee driehoeken per cel',
  );

  const colors = geometry.colors;
  check(colors !== undefined, 'terrein heeft vertex-colors');
  check(colors !== undefined && colors.length === geometry.positions.length, 'colors.length === positions.length');

  let colorsInRange = true;
  let normalsUp = true;
  let normalsUnit = true;
  let maxX = 0;
  let maxZ = 0;
  for (let v = 0; v < vertexCount; v++) {
    const p = v * 3;
    maxX = Math.max(maxX, geometry.positions[p]);
    maxZ = Math.max(maxZ, geometry.positions[p + 2]);
    const nx = geometry.normals[p];
    const ny = geometry.normals[p + 1];
    const nz = geometry.normals[p + 2];
    if (ny <= 0) normalsUp = false;
    if (Math.abs(Math.hypot(nx, ny, nz) - 1) > 1e-4) normalsUnit = false;
    if (colors !== undefined) {
      const r = colors[p];
      const g = colors[p + 1];
      const b = colors[p + 2];
      if (r < 0 || r > 1 || g < 0 || g > 1 || b < 0 || b > 1) colorsInRange = false;
    }
  }
  check(colorsInRange, 'alle vertex-colors liggen in 0..1');
  check(normalsUp, 'alle terrain-normals wijzen omhoog (gladde normals)');
  check(normalsUnit, 'alle terrain-normals zijn genormaliseerd');
  check(maxX === WORLD_SIZE && maxZ === WORLD_SIZE, 'het terrein loopt van 0 tot 96 in x en z');
}

// The water renderable is one flat plate at WATER_LEVEL.
{
  const world = new TerrainWorld(1337);
  const water = world.renderables().find((item) => item.materialKey === 'water');
  check(water !== undefined, 'water-renderable bestaat');
  if (water !== undefined) {
    check(water.id === 1 && water.lod === 0, 'water is renderable id 1, lod 0');
    check(water.geometry.positions.length === 4 * 3, 'water bestaat uit vier vertices');
    check(water.geometry.indices.length === 6, 'water bestaat uit twee driehoeken');
    let flat = true;
    for (let i = 1; i < water.geometry.positions.length; i += 3) {
      // Float32 holds 1.6 with a rounding error, so compare with a tolerance.
      if (Math.abs(water.geometry.positions[i] - WATER_LEVEL) > 1e-6) flat = false;
    }
    check(flat, `water ligt vlak op WATER_LEVEL (${WATER_LEVEL})`);
  }
}

// A ray from above hits the ground with an up-facing normal and a ground target.
{
  const world = new TerrainWorld(1337);
  const hit = world.raycast({ x: 12, y: 30, z: 12 }, { x: 0, y: -1, z: 0 });
  check(hit !== null, 'raycast van boven raakt het terrein');
  if (hit !== null) {
    const surface = world.heightAt(12, 12);
    check(Math.abs(hit.point.y - surface) < 0.01, 'hitpunt ligt op de heightmap');
    check(Math.abs(hit.point.x - 12) < 1e-6 && Math.abs(hit.point.z - 12) < 1e-6, 'hitpunt houdt x en z van de ray');
    check(hit.normal.y > 0.5, 'normal wijst (ongeveer) omhoog');
    const target = hit.target as TerrainTarget;
    check(Math.abs(target.x - 12) < 1e-6 && Math.abs(target.z - 12) < 1e-6, 'target is de grond-coördinaat');
  }

  // An oblique ray also lands, and an upward ray into the sky misses.
  const oblique = world.raycast({ x: 4, y: 12, z: 4 }, { x: 1, y: -0.35, z: 0.5 });
  check(oblique !== null, 'schuine raycast raakt het terrein');
  check(world.raycast({ x: 12, y: 30, z: 12 }, { x: 0, y: 1, z: 0 }) === null, 'raycast omhoog mist');
  check(world.raycast({ x: 12, y: 30, z: 12 }, { x: 0, y: 0, z: 0 }) === null, 'nul-richting geeft null');
  check(world.raycast({ x: 12, y: 30, z: 12 }, { x: 0, y: -1, z: 0 }, 1) === null, 'te korte ray mist');
}

// Terraforming changes heights, rebuilds into a new GeometryData object and
// keeps the topology (vertex and index count) fixed.
{
  const world = new TerrainWorld(1337);

  // Pick a spot with ground well inside the clamps so the edit is not capped.
  let cx = 48;
  let cz = 48;
  let best = Infinity;
  for (let z = 12; z <= WORLD_SIZE - 12; z += 4) {
    for (let x = 12; x <= WORLD_SIZE - 12; x += 4) {
      const distance = Math.abs(world.heightAt(x, z) - 3);
      if (distance < best) {
        best = distance;
        cx = x;
        cz = z;
      }
    }
  }

  const before = world.renderables()[0].geometry;
  const beforeHeights = before.positions.slice();
  const beforeHeight = world.heightAt(cx, cz);

  world.raise(cx, cz, 6, 2.5);
  const raised = world.renderables()[0].geometry;
  check(raised !== before, 'raise geeft een nieuw GeometryData-object');
  check(raised.positions.length === before.positions.length, 'raise houdt het aantal vertices gelijk');
  check(raised.indices.length === before.indices.length, 'raise houdt de topologie (indices) gelijk');
  check(raised.colors !== before.colors, 'raise schildert de vertex-colors opnieuw');
  check(
    raised.colors !== undefined && raised.colors.length === raised.positions.length,
    'na raise geldt nog steeds colors.length === positions.length',
  );

  const afterHeight = world.heightAt(cx, cz);
  check(Math.abs(afterHeight - beforeHeight - 2.5) < 1e-3, 'raise verhoogt het middelpunt met amount');

  // Only inside the circle changed: the corner of the world is untouched.
  let changedOutside = false;
  for (let v = 0; v < before.positions.length; v += 3) {
    const x = before.positions[v];
    const z = before.positions[v + 2];
    if (Math.hypot(x - cx, z - cz) > 8) {
      if (raised.positions[v + 1] !== beforeHeights[v + 1]) changedOutside = true;
    }
  }
  check(!changedOutside, 'buiten de straal verandert er niets');

  world.lower(cx, cz, 6, 2.5);
  const lowered = world.renderables()[0].geometry;
  check(lowered !== raised, 'lower geeft weer een nieuw GeometryData-object');
  check(lowered.positions.length === before.positions.length, 'lower houdt het aantal vertices gelijk');
  check(Math.abs(world.heightAt(cx, cz) - beforeHeight) < 1e-3, 'lower draait de wijziging terug');
  check(world.renderables()[1].materialKey === 'water', 'water blijft na terraforming bestaan');

  // A raycast hits the new surface.
  const hit = world.raycast({ x: cx, y: MAX_HEIGHT + 4, z: cz }, { x: 0, y: -1, z: 0 });
  check(hit !== null, 'raycast raakt het geterravormde terrein');
  if (hit !== null) {
    check(Math.abs(hit.point.y - world.heightAt(cx, cz)) < 0.01, 'hitpunt volgt de nieuwe hoogte');
  }
}

// dispose empties the renderables and turns edits and raycasts into no-ops.
{
  const world = new TerrainWorld(1337);
  world.dispose();
  check(world.renderables().length === 0, 'dispose ruimt de renderables op');
  check(world.raycast({ x: 12, y: 30, z: 12 }, { x: 0, y: -1, z: 0 }) === null, 'raycast na dispose geeft null');
  let threw = false;
  try {
    world.raise(48, 48, 4, 1);
  } catch {
    threw = true;
  }
  check(!threw, 'raise na dispose doet niets en gooit niet');
}

console.log(failures === 0 ? 'ALLE TESTS OK' : `${failures} TEST(S) GEFAALD`);
process.exit(failures === 0 ? 0 : 1);
