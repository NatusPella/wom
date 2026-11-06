// Tests for terrain-data.ts (the procedural heights, the painted mesh and the
// raycast) and terrain-world.ts (the deltas and chunks). Run:
// node game/terrain-data_test.ts
//
// #118 / ADR 0013: the height is a pure function of (seed, coordinate); there is
// no global heightmap and no world edge. These tests pin that, the look, the
// legacy render window the current renderer still uses, and the chunk meshes
// the streaming integration will use.
import {
  MAX_HEIGHT,
  TERRAIN_CELLS,
  TERRAIN_CHUNK_CELLS,
  TERRAIN_SAMPLES,
  WATER_LEVEL,
  WORLD_SIZE,
  baseHeightAt,
  buildTerrainChunkGeometry,
  buildTerrainGeometry,
  buildWaterChunkGeometry,
  buildWaterGeometry,
  buildWorldChunkGeometry,
  generateHeight,
  groundColour,
} from './terrain-data.ts';
import { TerrainWorld } from './terrain-world.ts';
import type { TerrainTarget } from './terrain-data.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

// The base height is defined for every coordinate, stays inside the documented
// range, and is quantised (the RCT look: whole levels, flat planes).
{
  let inRange = true;
  let allWhole = true;
  let min = Infinity;
  let max = -Infinity;
  for (const [ix, iz] of [[0, 0], [96, 96], [192, 192], [-1, -1], [-500, 250], [1000, 1000], [12345, -6789]]) {
    for (let o = 0; o < 200; o++) {
      const h = baseHeightAt(ix + (o % 17), iz + Math.floor(o / 17), 1337);
      if (!Number.isFinite(h) || h < 0 || h > MAX_HEIGHT) inRange = false;
      if (h !== Math.round(h)) allWhole = false;
      if (h < min) min = h;
      if (h > max) max = h;
    }
  }
  check(inRange, 'baseHeightAt blijft binnen 0..MAX_HEIGHT, ook ver weg en negatief');
  check(allWhole, 'alle hoogtes zijn gekwantiseerd (hele niveaus)');
  check(min < WATER_LEVEL, 'er is grond onder het waterniveau (meren)');
  check(max > WATER_LEVEL + 2, 'er zijn heuvels ruim boven het waterniveau');
}

// The island inside the old 192 x 192 window is the same world as before #118:
// the old heightmap was this same generateHeight() on the same grid, so the look
// and the spawns survive the change. The test pins the relation directly.
{
  let same = true;
  for (let iz = 0; iz < TERRAIN_SAMPLES; iz += 7) {
    for (let ix = 0; ix < TERRAIN_SAMPLES; ix += 7) {
      if (baseHeightAt(ix, iz, 1337) !== Math.round(generateHeight(ix, iz, 1337))) same = false;
    }
  }
  check(same, 'de gekwantiseerde hoogte is de oude generateHeight op hetzelfde raster');
}

// Seeding is deterministic: same seed = same world, another seed = another.
// There is no global array, so two worlds cannot influence each other.
{
  const a = new TerrainWorld(4242);
  const b = new TerrainWorld(4242);
  const c = new TerrainWorld(4243);
  let sameTwin = true;
  let sameOther = true;
  for (let i = 0; i < 400; i++) {
    const ix = (i % 20) * 37 - 200;
    const iz = Math.floor(i / 20) * 29 - 100;
    if (a.heightAtNode(ix, iz) !== b.heightAtNode(ix, iz)) sameTwin = false;
    if (a.heightAtNode(ix, iz) === c.heightAtNode(ix, iz)) sameOther = false;
  }
  check(sameTwin, 'zelfde seed geeft dezelfde hoogtes');
  check(!sameOther, 'andere seed geeft andere hoogtes');
}

// The terrain world interpolates between nodes for a smooth surface, also
// outside the old window and for negative coordinates.
{
  const world = new TerrainWorld(1337);
  const mid = world.heightAt(10.5, 20.25);
  const low = Math.min(world.heightAtNode(10, 20), world.heightAtNode(11, 20), world.heightAtNode(10, 21), world.heightAtNode(11, 21));
  const high = Math.max(world.heightAtNode(10, 20), world.heightAtNode(11, 20), world.heightAtNode(10, 21), world.heightAtNode(11, 21));
  check(mid >= low && mid <= high, 'heightAt interpoleert tussen de vier omliggende punten');
  check(Number.isFinite(world.heightAt(-1000.5, -2000.25)), 'heightAt werkt ook ver buiten de oude kaart en negatief');
}

// ---- het terrein-look: kleuren per hoogte en helling (#37) ----------------
{
  const seed = 1337;
  const grass = groundColour(10, 10, 3.2, 1, seed);
  const sand = groundColour(10, 10, WATER_LEVEL + 0.05, 1, seed);
  const seabed = groundColour(10, 10, WATER_LEVEL - 1, 1, seed);
  const rock = groundColour(10, 10, MAX_HEIGHT, 1, seed);
  const dirt = groundColour(10, 10, 3.2, 0.2, seed);

  check(sand[0] > grass[0] && sand[1] > grass[1], 'strand is warmer dan gras');
  check(rock[0] > grass[0] && rock[2] > grass[2], 'de top is grauw, niet groen');
  check(dirt[1] < grass[1] && dirt[2] < grass[2], 'een steile wand is bruiner dan gras');
  check(seabed[0] < sand[0], 'onder water wordt het zand donkerder');

  // In 0..1 en deterministisch: hetzelfde punt en dezelfde seed geven dezelfde
  // kleur, ook al komt de mesh uit een worker.
  let inRange = true;
  let same = true;
  for (let i = 0; i < 200; i++) {
    const height = i % 9;
    const ny = (i % 10) / 10;
    const colour = groundColour(i, i * 3, height, ny, seed);
    for (const value of colour) if (value < 0 || value > 1) inRange = false;
    const again = groundColour(i, i * 3, height, ny, seed);
    if (colour[0] !== again[0] || colour[1] !== again[1] || colour[2] !== again[2]) same = false;
  }
  check(inRange, 'elke kleur blijft in 0..1');
  check(same, 'dezelfde plek en seed geven dezelfde kleur');

  // Grote vlaktes zijn niet één kleur: de patch-variatie is grover dan de
  // per-vertex grain, zodat een weiland geen effen blok wordt.
  const a = groundColour(5, 5, 3, 1, seed);
  const b = groundColour(45, 45, 3, 1, seed);
  check(a.some((value, i) => Math.abs(value - b[i]) > 0.002), 'grote vlaktes verschillen van elkaar');
}

// ---- de vaste render-venster-mesh (LEGACY, blijft tot de integratie) ------
{
  const world = new TerrainWorld(1337);
  const geometry = buildTerrainGeometry(world);
  const vertexCount = TERRAIN_SAMPLES * TERRAIN_SAMPLES;
  check(geometry.positions.length === vertexCount * 3, 'één vertex per heightmap-punt (x, y, z)');
  check(geometry.normals.length === geometry.positions.length, 'elke vertex heeft een normal');
  check(geometry.uvs.length === vertexCount * 2, 'elke vertex heeft een uv');
  check(geometry.indices.length === TERRAIN_CELLS * TERRAIN_CELLS * 6, 'twee driehoeken per cel');

  const colors = geometry.colors;
  check(colors !== undefined, 'terrein heeft vertex-colors');
  if (colors) {
    let inUnitRange = true;
    for (let i = 0; i < colors.length; i++) {
      if (colors[i] < 0 || colors[i] > 1) inUnitRange = false;
    }
    check(inUnitRange, 'alle vertex-colors liggen in 0..1');
  }

  let normalsUnit = true;
  for (let i = 0; i < geometry.normals.length; i += 3) {
    const length = Math.hypot(geometry.normals[i], geometry.normals[i + 1], geometry.normals[i + 2]);
    if (Math.abs(length - 1) > 1e-3) normalsUnit = false;
  }
  check(normalsUnit, 'alle normals zijn genormaliseerd');
}

// ---- de streaming-chunk-mesh (#118) --------------------------------------
{
  const world = new TerrainWorld(1337);
  const chunk = buildWorldChunkGeometry(world, -3, 5, 1);
  const nodes = TERRAIN_CHUNK_CELLS + 1;
  check(chunk.positions.length === nodes * nodes * 3, `één vertex per chunkpunt (${nodes}²)`);
  check(chunk.indices.length === TERRAIN_CHUNK_CELLS * TERRAIN_CHUNK_CELLS * 6, 'twee driehoeken per cel');
  const minX = Math.min(...Array.from(chunk.positions).filter((_, i) => i % 3 === 0));
  const maxX = Math.max(...Array.from(chunk.positions).filter((_, i) => i % 3 === 0));
  check(minX === -3 * TERRAIN_CHUNK_CELLS && maxX === (-3 + 1) * TERRAIN_CHUNK_CELLS,
    `de chunk staat op zijn wereldcoördinaten (${minX}..${maxX})`);
  // De mesh volgt de wereld exact, ook ver buiten de oude kaart.
  let follows = true;
  for (let j = 0; j < nodes; j++) {
    for (let i = 0; i < nodes; i++) {
      const v = j * nodes + i;
      if (Math.abs(chunk.positions[v * 3 + 1] - world.heightAtNode(-3 * TERRAIN_CHUNK_CELLS + i, 5 * TERRAIN_CHUNK_CELLS + j)) > 1e-4) follows = false;
    }
  }
  check(follows, 'de chunkmesh volgt de procedurele hoogtes exact');
}

// The legacy water plate is four vertices at the waterline; the streaming water
// chunk covers its own chunk.
{
  const water = buildWaterGeometry();
  check(water.positions.length === 4 * 3, 'water bestaat uit vier vertices');
  check(water.indices.length === 6, 'water bestaat uit twee driehoeken');
  let flat = true;
  for (let i = 1; i < water.positions.length; i += 3) {
    if (Math.abs(water.positions[i] - WATER_LEVEL) > 1e-6) flat = false;
  }
  check(flat, `water ligt vlak op WATER_LEVEL (${WATER_LEVEL})`);

  const chunkWater = buildWaterChunkGeometry(2, -1);
  check(chunkWater.positions.length === 12, 'water-chunk heeft vier vertices');
  check(chunkWater.positions[0] === 2 * TERRAIN_CHUNK_CELLS
    && chunkWater.positions[2] === -1 * TERRAIN_CHUNK_CELLS,
    'en ligt op de chunkcoördinaten, ook negatief');
}

// A ray from above hits the ground with an up-facing normal and a ground target.
{
  const world = new TerrainWorld(1337);
  const hit = world.raycast({ x: 12, y: 30, z: 12 }, { x: 0, y: -1, z: 0 });
  check(hit !== null, 'raycast van boven raakt het terrein');
  if (hit !== null) {
    const surface = world.heightAt(12, 12);
    check(Math.abs(hit.point.y - surface) < 0.01, 'hitpunt ligt op de hoogte');
    check(Math.abs(hit.point.x - 12) < 1e-6 && Math.abs(hit.point.z - 12) < 1e-6, 'hitpunt houdt x en z');
    check(hit.normal.y > 0.5, 'normal wijst (ongeveer) omhoog');
    const target = hit.target as TerrainTarget;
    check(Math.abs(target.x - 12) < 1e-6 && Math.abs(target.z - 12) < 1e-6, 'target is de grond-coördinaat');
  }
  const oblique = world.raycast({ x: 4, y: 12, z: 4 }, { x: 1, y: -0.35, z: 0.5 });
  check(oblique !== null, 'schuine raycast raakt het terrein');
  check(world.raycast({ x: 12, y: 30, z: 12 }, { x: 0, y: 1, z: 0 }) === null, 'raycast omhoog mist');
  check(world.raycast({ x: 12, y: 30, z: 12 }, { x: 0, y: 0, z: 0 }) === null, 'nul-richting geeft null');
  check(world.raycast({ x: 12, y: 30, z: 12 }, { x: 0, y: -1, z: 0 }, 1) === null, 'te korte ray mist');
}

// Terraforming raises the ground, reports the change and is undoable; touching
// a spot that is already at its limit reports "nothing changed".
{
  const world = new TerrainWorld(1337);
  const before = world.heightAt(20, 20);
  const changed = world.terraform(20, 20, 3, 1);
  check(changed.length > 0, 'terraform meldt gewijzigde punten');
  check(Math.abs(world.heightAt(20, 20) - before - 1) < 1e-3, 'terraform verhoogt het middelpunt met 1');
  world.terraform(20, 20, 3, -1);
  check(Math.abs(world.heightAt(20, 20) - before) < 1e-3, 'terraform draait de wijziging terug');
  check(world.terraform(20, 20, 3, 0).length === 0, 'een delta van 0 wijzigt niets');
  check(world.terraform(Number.NaN, 20, 3, 1).length === 0, 'een ongeldige positie wijzigt niets');
  check(world.terraform(20, 20, -1, 1).length === 0, 'een ongeldige straal wijzigt niets');
}

// The old world size constants are legacy render-window constants only: the
// sim no longer has a world edge, which this test pins for the record.
{
  check(WORLD_SIZE === 192 && TERRAIN_CELLS === 192 && TERRAIN_SAMPLES === 193,
    'de vaste render-vensterconstanten zijn ongewijzigd (LEGACY)');
  check(TERRAIN_CHUNK_CELLS === 48, 'chunks zijn 48 cellen (ADR 0013)');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE TERREIN-DATA-TESTS OK');
