// Tests for the rich-world scatter (#117).
//
// Run: node game/scatter_test.ts
//
// The point of this module is determinism and rules: the same seed must always
// give the same props (so a host and a guest see one world without sending a
// byte for it), the look must follow the ground (no reeds on dry sand, no rocks
// in deep water, no grass on a cliff) and the amount must stay bounded so the
// browser check stays fast.

import { readFileSync } from 'node:fs';
import { TERRAIN_CELLS, WATER_LEVEL } from './terrain-data.ts';
import { TerrainWorld } from './terrain-world.ts';
import {
  AMBIENT_BIRD_COUNT,
  MAX_ITEMS_PER_CELL,
  SCATTER_CELL,
  SCATTER_KINDS,
  ScatterKind,
  ambientBirds,
  emptyScatterCounts,
  isSparseKind,
  scatterCell,
  scatterStats,
  totalScatter,
  type ScatterItem,
  type ScatterSampler,
} from './scatter.ts';
import { buildBirdGeometry, buildScatterChunk } from './scatter-mesh.ts';
import { GameWorld } from './world-game.ts';
import { FIXED_DT, TerrainSim } from './sim.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const CELLS_PER_SIDE = TERRAIN_CELLS / SCATTER_CELL;
const MAP = new TerrainWorld(1337);

/** Every prop of the whole default world, tagged with its cell. */
function allItems(seed: number, sampler: ScatterSampler): Array<{ cellX: number; cellZ: number; item: ScatterItem }> {
  const out: Array<{ cellX: number; cellZ: number; item: ScatterItem }> = [];
  for (let cellZ = 0; cellZ < CELLS_PER_SIDE; cellZ++) {
    for (let cellX = 0; cellX < CELLS_PER_SIDE; cellX++) {
      for (const item of scatterCell(seed, cellX, cellZ, sampler)) out.push({ cellX, cellZ, item });
    }
  }
  return out;
}

/** A flat, dry island: every cell has the same gentle ground. */
function flatSampler(height = 3): ScatterSampler {
  return {
    heightAt: () => height,
    normalAt: () => ({ x: 0, y: 1, z: 0 }),
    isUnderWater: () => false,
  };
}

/** A beach that slopes from deep water into dry land along +x. */
function shoreSampler(): ScatterSampler {
  // A gentle slope means several 4 m scatter cells sit on the reed band.
  const height = (x: number): number => Math.max(0.2, Math.min(3, (x - 8) * 0.18));
  return {
    heightAt: (x) => height(x),
    normalAt: () => ({ x: 0, y: 1, z: 0 }),
    isUnderWater: (x) => height(x) < WATER_LEVEL,
  };
}

const ROCKS: ReadonlySet<ScatterKind> = new Set<ScatterKind>([
  ScatterKind.ROCK_SMALL,
  ScatterKind.ROCK,
  ScatterKind.ROCK_LARGE,
]);
const SOFT: ReadonlySet<ScatterKind> = new Set<ScatterKind>([
  ScatterKind.GRASS,
  ScatterKind.FLOWER_WHITE,
  ScatterKind.FLOWER_GOLD,
  ScatterKind.TREE_BROAD,
  ScatterKind.TREE_TALL,
  ScatterKind.TREE_CONE,
  ScatterKind.BUSH_ROUND,
  ScatterKind.BUSH_LOW,
  ScatterKind.MUSHROOM,
  ScatterKind.BRANCH,
  ScatterKind.REED,
]);

// ---- determinisme ----------------------------------------------------------
// The whole multiplayer promise of this feature: seed + terrain in, the same
// props out. Nothing travels over the wire for decoration.
{
  const first = scatterStats(MAP.seed, MAP, CELLS_PER_SIDE, CELLS_PER_SIDE);
  const second = scatterStats(MAP.seed, MAP, CELLS_PER_SIDE, CELLS_PER_SIDE);
  check(JSON.stringify(first) === JSON.stringify(second), 'zelfde seed en terrein geven dezelfde tellingen');

  const cellA = JS(scatterCell(MAP.seed, 7, 11, MAP));
  const cellB = JS(scatterCell(MAP.seed, 7, 11, MAP));
  check(cellA === cellB, 'en dezelfde cell geeft exact dezelfde items');

  // A different seed must not quietly produce the same world.
  const otherMap = new TerrainWorld(4242);
  const otherCell = JS(scatterCell(otherMap.seed, 7, 11, otherMap));
  check(otherCell !== cellA, 'een andere seed geeft andere decoratie');

  // No hidden entropy: the pure modules may not read the clock or Math.random.
  for (const file of ['./scatter.ts', './scatter-mesh.ts']) {
    const source = stripComments(readFileSync(new URL(file, import.meta.url), 'utf8'));
    check(!/Math\.random/.test(source), `${file} gebruikt geen Math.random`);
    check(!/performance\.now|Date\.now|new Date/.test(source), `${file} leest geen klok`);
  }
}

/** Drop comments, so the prose "no Math.random" does not trip its own check. */
function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

/** Stable JSON of an item list, for byte-comparison. */
function JS(items: ReadonlyArray<ScatterItem>): string {
  return JSON.stringify(items.map((item) => [
    item.kind, item.x.toFixed(6), item.y.toFixed(6), item.z.toFixed(6),
    item.scale.toFixed(6), item.rotation.toFixed(6),
  ]));
}

// ---- dichtheid en variatie -------------------------------------------------
// The world must look filled, not sprinkled: every kind appears, the total is
// bounded by the cell cap, and props sit at a human scale.
{
  const stats = scatterStats(MAP.seed, MAP, CELLS_PER_SIDE, CELLS_PER_SIDE);
  const total = totalScatter(stats);
  const cells = CELLS_PER_SIDE * CELLS_PER_SIDE;
  // #164: een derde van de wereld is zee; de dichtheid wordt verderop per landcel gecontroleerd.
  check(total > cells * 0.6, `de wereld is gevuld (${total} props op ${cells} cellen)`);
  check(total <= cells * MAX_ITEMS_PER_CELL,
    `en blijft onder het cellenplafond (${total} <= ${cells * MAX_ITEMS_PER_CELL})`);
  // Every kind must occur in a normal world: a kind that never spawns is dead
  // code the browser check would otherwise never notice.
  const missing = SCATTER_KINDS.filter((kind) => stats[kind] === 0);
  check(missing.length === 0, `elke soort komt voor (${SCATTER_KINDS.length - missing.length}/${SCATTER_KINDS.length})`);
  check(stats[ScatterKind.GRASS] > stats[ScatterKind.TREE_BROAD],
    'gras is gewoon; bomen zijn zeldzaam');
  check(stats[ScatterKind.PEBBLE] + stats[ScatterKind.GRASS] > 0, 'de kleine props bestaan');

  const items = allItems(MAP.seed, MAP);
  check(items.length === total, 'de telling en de items komen overeen');
  let bounded = true;
  let placed = true;
  const perCell = new Map<string, number>();
  for (const { cellX, cellZ, item } of items) {
    const key = `${cellX},${cellZ}`;
    perCell.set(key, (perCell.get(key) ?? 0) + 1);
    if (!Number.isFinite(item.x) || !Number.isFinite(item.z) || !Number.isFinite(item.y)) placed = false;
    if (item.x < cellX * SCATTER_CELL || item.x >= (cellX + 1) * SCATTER_CELL) placed = false;
    if (item.z < cellZ * SCATTER_CELL || item.z >= (cellZ + 1) * SCATTER_CELL) placed = false;
    if (Math.abs(item.y - MAP.heightAt(item.x, item.z)) > 1e-6) placed = false;
    if (item.scale < 0.8 || item.scale > 1.25) placed = false;
    if (item.rotation < 0 || item.rotation >= Math.PI * 2) placed = false;
  }
  for (const count of perCell.values()) if (count > MAX_ITEMS_PER_CELL) bounded = false;
  check(bounded, `geen cel boven het maximum (${MAX_ITEMS_PER_CELL})`);
  check(placed, 'elk item staat in zijn cel, op de grond, met geldige schaal en rotatie');

  // A sensible average keeps the world filled without becoming a wall of props.
  // #164: de wereld heeft nu echte zeeën en hellingen; meet de dichtheid op
  // land, niet over het water dat per definitie leeg is.
  let dryCells = 0;
  for (let cz = 0; cz < CELLS_PER_SIDE; cz++) {
    for (let cx = 0; cx < CELLS_PER_SIDE; cx++) {
      if (!MAP.isUnderWater((cx + 0.5) * SCATTER_CELL, (cz + 0.5) * SCATTER_CELL)) dryCells++;
    }
  }
  const average = total / Math.max(1, dryCells);
  check(average > 0.9 && average < 3, `gemiddeld ${average.toFixed(2)} props per landcel (${dryCells} droog)`);
}

// ---- regels: water en helling ----------------------------------------------
// These are look rules, but they are what makes the ground readable: reeds only
// at the water's edge, rocks never in deep water, nothing green on a cliff.
{
  const items = allItems(MAP.seed, MAP);

  let reedsWrong = 0;
  let grassWrong = 0;
  let flowerWrong = 0;
  let treeWrong = 0;
  let bushWrong = 0;
  let rocksDeep = 0;
  for (const { item } of items) {
    const ground = MAP.heightAt(item.x, item.z);
    const under = MAP.isUnderWater(item.x, item.z);
    const ny = MAP.normalAt(item.x, item.z).y;
    switch (item.kind) {
      case ScatterKind.REED:
        if (under || ground > WATER_LEVEL + 1.0) reedsWrong++;
        break;
      case ScatterKind.GRASS:
        if (under || ny <= 0.7) grassWrong++;
        break;
      case ScatterKind.FLOWER_WHITE:
      case ScatterKind.FLOWER_GOLD:
        if (under || ny <= 0.78) flowerWrong++;
        break;
      case ScatterKind.TREE_BROAD:
      case ScatterKind.TREE_TALL:
      case ScatterKind.TREE_CONE:
        if (under || ny <= 0.74) treeWrong++;
        break;
      case ScatterKind.BUSH_ROUND:
      case ScatterKind.BUSH_LOW:
        if (under || ny <= 0.7) bushWrong++;
        break;
      case ScatterKind.ROCK_SMALL:
      case ScatterKind.ROCK:
      case ScatterKind.ROCK_LARGE:
        if (ground < WATER_LEVEL - 0.8) rocksDeep++;
        break;
      default:
        break;
    }
  }
  check(reedsWrong === 0, `geen riet op droge grond of in het water (${reedsWrong})`);
  check(grassWrong === 0, `geen graspol op een helling of in het water (${grassWrong})`);
  check(flowerWrong === 0, `geen bloemen op een helling (${flowerWrong})`);
  check(treeWrong === 0, `geen bomen in het water of op een rotswand (${treeWrong})`);
  check(bushWrong === 0, `geen struiken in het water of op een rotswand (${bushWrong})`);
  check(rocksDeep === 0, `geen rotsen in diep water (${rocksDeep})`);

  // The shore sampler must actually produce reeds; if the rule is impossible to
  // satisfy the check above would pass for the wrong reason.
  let reeds = 0;
  let reedsUnder = 0;
  const shore = shoreSampler();
  for (let cellZ = 0; cellZ < 8; cellZ++) {
    for (let cellX = 0; cellX < 32; cellX++) {
      for (const item of scatterCell(MAP.seed, cellX, cellZ, shore)) {
        if (item.kind !== ScatterKind.REED) continue;
        reeds++;
        if (shore.isUnderWater(item.x, item.z)) reedsUnder++;
      }
    }
  }
  check(reeds > 0, `riet groeit op de oever (${reeds} pollen)`);
  check(reedsUnder === 0, 'en nooit onder water');
}

// ---- regels: geen zachte props op een steile wand ---------------------------
{
  const steep: ScatterSampler = {
    heightAt: () => 3,
    normalAt: () => ({ x: 0, y: 0.4, z: 0 }),
    isUnderWater: () => false,
  };
  let softOnCliff = 0;
  let total = 0;
  for (let cellZ = 0; cellZ < 16; cellZ++) {
    for (let cellX = 0; cellX < 16; cellX++) {
      for (const item of scatterCell(MAP.seed, cellX, cellZ, steep)) {
        total++;
        if (SOFT.has(item.kind)) softOnCliff++;
      }
    }
  }
  check(softOnCliff === 0, `geen zacht groen op een steile wand (${softOnCliff})`);
  check(total > 0, `stenen blijven wel liggen op een wand (${total})`);
}

// ---- de samengevoegde chunk-geometrie --------------------------------------
// One geometry per chunk (that is what keeps the draw calls low): it must be
// coherent enough for the renderer and the coarse LOD must be a real subset.
{
  const chunk = buildScatterChunk(MAP.seed, MAP, 1, 1, TERRAIN_CELLS / 4);
  check(chunk.x === 1 && chunk.z === 1, 'de chunk kent zijn eigen coordinaten');
  check(chunk.detailCount > 0, `de chunk heeft decoratie (${chunk.detailCount})`);
  check(chunk.sparseCount > 0 && chunk.sparseCount < chunk.detailCount,
    `de grove LOD laat kleine props weg (${chunk.sparseCount} van ${chunk.detailCount})`);
  check(chunk.detailTriangles > 0 && chunk.sparseTriangles > 0, 'beide LODs hebben driehoeken');
  check(chunk.sparseTriangles < chunk.detailTriangles,
    `en grof kost minder driehoeken (${chunk.sparseTriangles} < ${chunk.detailTriangles})`);

  const counts = emptyScatterCounts();
  for (const kind of SCATTER_KINDS) counts[kind] = chunk.perKind[kind];
  check(totalScatter(counts) === chunk.detailCount, 'de per-soort-telling klopt met het aantal items');
  // The sparse chunk may only hold big kinds, otherwise it is not a real LOD.
  check(chunk.sparse.indices.length / 3 <= chunk.detail.indices.length / 3, 'de grove mesh is niet groter');

  for (const [name, geometry] of [['detail', chunk.detail], ['sparse', chunk.sparse]] as const) {
    const vertices = geometry.positions.length / 3;
    check(geometry.normals.length === geometry.positions.length, `${name}: elke vertex heeft een normaal`);
    check(geometry.uvs.length === vertices * 2, `${name}: elke vertex heeft een uv`);
    check((geometry.colors?.length ?? 0) === geometry.positions.length, `${name}: elke vertex heeft een kleur`);
    let badIndex = false;
    let badNormal = false;
    for (const index of geometry.indices) if (index >= vertices) badIndex = true;
    for (const value of geometry.normals) if (!Number.isFinite(value)) badNormal = true;
    check(!badIndex, `${name}: alle indices wijzen naar een vertex`);
    check(!badNormal, `${name}: geen NaN-normals`);
  }
}

// ---- determinisme over de wereld (host en gast) ----------------------------
// The provider builds its decoration from the same seed and heights, so two
// clients must produce byte-identical geometry without any sync.
{
  const worldA = new GameWorld(new TerrainSim({ seed: 4321, animals: 0, bushes: 0 }));
  const worldB = new GameWorld(new TerrainSim({ seed: 4321, animals: 0, bushes: 0 }));
  await worldA.load();
  await worldB.load();
  const scatterA = worldA.renderables().filter((item) => item.materialKey === 'scatter');
  const scatterB = worldB.renderables().filter((item) => item.materialKey === 'scatter');
  check(scatterA.length === scatterB.length && scatterA.length > 0,
    `twee clients bouwen evenveel decoratie-renderables (${scatterA.length})`);
  let identical = true;
  for (let i = 0; i < scatterA.length; i++) {
    const pa = scatterA[i]!.geometry.positions;
    const pb = scatterB[i]!.geometry.positions;
    if (pa.length !== pb.length) { identical = false; break; }
    for (let j = 0; j < pa.length; j++) {
      if (pa[j] !== pb[j]) { identical = false; break; }
    }
  }
  check(identical, 'en byte-identieke geometrie (geen sync-bytes nodig)');
  check(GameWorld.palette().scatter !== undefined, 'het decoratie-materiaal heeft een kleur');
  check(GameWorld.palette().bird !== undefined, 'de ambient-vogels hebben een kleur');
  worldA.dispose();
  worldB.dispose();
}

// ---- de dev-hook-stats in de wereld ----------------------------------------
{
  const sim = new TerrainSim({ seed: 2026, animals: 0, bushes: 0 });
  sim.ensurePlayer(0);
  const world = new GameWorld(sim);
  await world.load();
  const stats = world.scatterStats();
  check(stats.total > 1000, `de wereldvulling telt veel props (${stats.total})`);
  check(stats.drawn > 0 && stats.drawn <= stats.total,
    `en tekent er nu ${stats.drawn} van ${stats.total} (LOD/culling)`);
  check(stats.drawnMeshes > 0 && stats.drawnMeshes <= 16,
    `met ${stats.drawnMeshes} decoratie-renderables (één per chunk)`);
  check(stats.triangles > 0 && stats.triangles < 250_000,
    `binnen een gezond driehoekenbudget (${stats.triangles})`);
  const sum = totalScatter(stats.perKind);
  check(sum === stats.total, 'de per-soort-telling telt op tot het totaal');
  const expected = Object.keys(stats.perKind).length;
  check(expected === SCATTER_KINDS.length, `elke soort zit in de telling (${expected})`);

  const scatterMeshes = world.renderables().filter((item) => item.materialKey === 'scatter');
  check(scatterMeshes.length === stats.drawnMeshes, 'de stats en de renderables tellen hetzelfde');
  let coloured = true;
  for (const mesh of scatterMeshes) {
    if (!mesh.geometry.colors || mesh.geometry.positions.length === 0) coloured = false;
  }
  check(coloured, 'elke decoratie-mesh heeft vertexkleuren en vertices');
  const lods = new Set(scatterMeshes.map((mesh) => mesh.lod));
  check(lods.size >= 1, `de decoratie heeft LOD-niveaus (${[...lods].join(', ')})`);

  // A terraform changes the ground, so the props must follow it: the geometry
  // of the affected chunks is rebuilt instead of floating above the old ground.
  const first = scatterMeshes[0]!;
  const before = first.geometry;
  sim.terraform(48, 48, 3, 1);
  world.update(FIXED_DT, { x: 48, y: 10, z: 48 });
  const after = world.renderables().find((item) => item.id === first.id);
  check(after !== undefined && after.geometry !== before,
    'na een terreinwijziging wordt de decoratie opnieuw opgebouwd');
  world.dispose();
}

// ---- ambient leven ---------------------------------------------------------
// Birds are presentation only, but they must be a pure function of seed and
// time and must actually move, or the "living world" is a still image.
{
  const first = ambientBirds(1337, 12.5, MAP, 96, 96);
  const again = ambientBirds(1337, 12.5, MAP, 96, 96);
  check(first.length === AMBIENT_BIRD_COUNT, `de zwerm heeft ${AMBIENT_BIRD_COUNT} vogels`);
  check(JSON.stringify(first) === JSON.stringify(again), 'zelfde seed en tijd geven dezelfde zwerm');
  const later = ambientBirds(1337, 13.5, MAP, 96, 96);
  let moved = 0;
  for (let i = 0; i < first.length; i++) {
    if (Math.hypot(later[i]!.x - first[i]!.x, later[i]!.z - first[i]!.z) > 0.1) moved++;
  }
  check(moved === first.length, `elke vogel beweegt in een seconde (${moved}/${first.length})`);
  check(first.every((bird) => Number.isFinite(bird.y)), 'de vogels hebben een geldige hoogte');

  // In the world the flock is drawn with one shared body; the matrices move with
  // the presentation clock, which is what the browser check can observe.
  const sim = new TerrainSim({ seed: 777, animals: 0, bushes: 0 });
  sim.ensurePlayer(0);
  const world = new GameWorld(sim);
  await world.load();
  const birdsBefore = world.renderables()
    .filter((item) => item.materialKey === 'bird')
    .map((item) => item.matrix![12]!);
  check(birdsBefore.length === AMBIENT_BIRD_COUNT, `de vogels zijn renderables (${birdsBefore.length})`);
  world.update(FIXED_DT, { x: 0, y: 0, z: 0 });
  const birdsAfter = world.renderables()
    .filter((item) => item.materialKey === 'bird')
    .map((item) => item.matrix![12]!);
  let matrixMoved = false;
  for (let i = 0; i < birdsBefore.length; i++) {
    if (birdsAfter[i] !== birdsBefore[i]) matrixMoved = true;
  }
  check(matrixMoved, 'en hun transform beweegt per frame');
  const birdGeometries = new Set(
    world.renderables().filter((item) => item.materialKey === 'bird').map((item) => item.geometry),
  );
  check(birdGeometries.size === 1, `alle vogels delen één lichaam (${birdGeometries.size})`);
  world.dispose();

  const bird = buildBirdGeometry();
  check(bird.positions.length > 0 && bird.indices.length > 0, 'het vogellichaam heeft geometrie');
  check(bird.uvs.length === (bird.positions.length / 3) * 2, 'en een uv per vertex');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE SCATTER-TESTS OK');


