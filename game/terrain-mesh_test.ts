// The engine promised terrain geometry would not block the main loop. These
// tests prove the two paths (worker and inline) produce the same mesh, and that a
// burst of edits cannot let an old mesh win.
//
// Run: node game/terrain-mesh_test.ts

import { TERRAIN_SAMPLES, buildTerrainGeometry } from './terrain-data.ts';
import { TerrainWorld } from './terrain-world.ts';
import { inlineMesher, meshFromHeights, toGeometry, LatestWins } from './terrain-mesh.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

// LEGACY (#118): the current renderer still meshes the fixed 192 window from
// `world.heights`; this test pins that off-thread and inline meshing agree.
const world = new TerrainWorld(1337);
const heights = world.heights.slice();

// ---- the worker path is the same mesh as the direct path -------------------
// This is the whole safety argument for offloading: if the two ever diverge, the
// game looks different depending on whether a worker happened to start.
{
  const direct = buildTerrainGeometry(world);
  const meshed = toGeometry(meshFromHeights({ heights: heights.slice(), seed: world.seed }));

  check(meshed.positions.length === direct.positions.length,
    `evenveel posities (${meshed.positions.length})`);
  check(meshed.indices.length === direct.indices.length,
    `evenveel indices (${meshed.indices.length})`);

  let posDiff = 0;
  for (let i = 0; i < direct.positions.length; i++) {
    if (direct.positions[i] !== meshed.positions[i]) posDiff++;
  }
  check(posDiff === 0, `byte-identieke posities (${posDiff} verschillen)`);

  let idxDiff = 0;
  for (let i = 0; i < direct.indices.length; i++) {
    if (direct.indices[i] !== meshed.indices[i]) idxDiff++;
  }
  check(idxDiff === 0, `byte-identieke indices (${idxDiff} verschillen)`);

  let nrmDiff = 0;
  for (let i = 0; i < direct.normals.length; i++) {
    if (direct.normals[i] !== meshed.normals[i]) nrmDiff++;
  }
  check(nrmDiff === 0, `byte-identieke normals (${nrmDiff} verschillen)`);
}

// ---- edges are clamped, not read out of bounds ----------------------------
// The builder samples neighbour nodes for smooth normals; at the border that
// would read undefined and produce NaN, which renders as a hole in the world.
{
  const zero = new Float32Array(TERRAIN_SAMPLES * TERRAIN_SAMPLES);
  const flat = meshFromHeights({ heights: zero, seed: 1 });
  let nans = 0;
  for (const v of flat.normals) if (!Number.isFinite(v)) nans++;
  check(nans === 0, `geen NaN-normals op de rand (${nans})`);
  check(flat.positions.length > 0 && flat.indices.length > 0, 'een vlakke kaart levert nog steeds een mesh');
}

// ---- a wrong-sized height array is refused, not meshed --------------------
// Silently meshing a short array would produce a world with a missing corner.
{
  let threw = false;
  try {
    meshFromHeights({ heights: new Float32Array(10), seed: 1 });
  } catch (error) {
    threw = error instanceof RangeError;
  }
  check(threw, 'een verkeerd aantal hoogtes geeft een RangeError');
}

// ---- latest wins ----------------------------------------------------------
// Holding R edits the terrain repeatedly. If an older mesh could land after a
// newer one, the ground would visibly jump backwards.
{
  const wins = new LatestWins();
  const a = wins.next();
  const b = wins.next();
  check(!wins.isCurrent(a), 'een oudere aanvraag is niet meer actueel');
  check(wins.isCurrent(b), 'de nieuwste aanvraag is actueel');
  const c = wins.next();
  check(!wins.isCurrent(b) && wins.isCurrent(c), 'en dat schuift door bij elke nieuwe aanvraag');
}

// ---- the inline mesher is a real async path ------------------------------
// `?noworker` must behave like the worker one to the caller, or the fallback
// becomes a second, untested code path.
{
  const mesher = inlineMesher();
  check(mesher.offloaded === false, 'de inline mesher zegt dat hij niet offloadt');
  const result = await mesher.build({ heights: heights.slice(), seed: world.seed });
  check(result.geometry.positions.length > 0, 'de inline mesher levert een mesh');
  check(result.heights.length === heights.length, 'en geeft de hoogtes terug waarop hij bouwde');
  check(result.geometry.indices instanceof Uint32Array, 'indices zijn Uint32 voor een groot terrein');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE TERRAIN-MESH-TESTS OK');
