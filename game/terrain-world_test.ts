// #118 / ADR 0013: the endless procedural world.
//
// These tests pin the three promises the architecture makes:
//  1. the world is a pure function of seed + sparse deltas (determinism), and a
//     delta round-trip through bytes rebuilds exactly the same world;
//  2. chunks are generated on demand and the cache is bounded, so walking 1000
//     cells away cannot leak memory or lose determinism;
//  3. Samen spelen only needs seed + deltas: a guest that joins late generates
//     the same chunk on the same spot as the host, far outside the old map.
//
// Run: node game/terrain-world_test.ts

import { createLink } from '../net/memtransport.ts';
import { HostSession, GuestSession } from '../net/session.ts';
import { FIXED_DT, STEP_HZ, TerrainSim } from './sim.ts';
import {
  MAX_HEIGHT,
  TERRAIN_CHUNK_CELLS,
  baseHeightAt,
  buildWorldChunkGeometry,
} from './terrain-data.ts';
import { CHUNK_NODES, TerrainWorld } from './terrain-world.ts';
import type { TerrainNode } from './terrain-delta.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

function sameNumbers(a: ArrayLike<number>, b: ArrayLike<number>): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// ---- seed + deltas is the whole world -------------------------------------
{
  const seed = 4242;
  const world = new TerrainWorld(seed);
  check(world.deltaCount === 0, 'een verse wereld is puur seed');

  const before = world.heightAtNode(10, 10);
  const changed = world.terraform(10, 10, 4, 2);
  check(changed.length > 0, `terraform levert de gewijzigde punten (${changed.length})`);
  check(world.deltaCount === changed.length, 'de delta is precies wat er veranderde');
  check(world.terraform(10, 10, 4, -2).length > 0, 'en dezelfde bewerking terug werkt ook');
  check(world.deltaCount === 0, 'terug op de basis betekent: geen delta meer (sparse)');
  check(world.heightAtNode(10, 10) === before, 'de hoogte is weer de basis');

  // A second world built from seed + deltas is bit-identical, also far away.
  world.terraform(1000, 1000, 3, 1);
  world.terraform(-500, 250, 3, -1);
  const deltas = world.deltaNodes();
  check(deltas.length > 0, 'de deltas zijn er');
  const rebuilt = new TerrainWorld(1);
  rebuilt.reset(seed, deltas);
  let identical = true;
  for (const [ix, iz] of [[1000, 1000], [-500, 250], [0, 0], [192, 192], [-1000, 4000], [10, 10]]) {
    for (const d of deltas) {
      if (world.heightAtNode(d.ix, d.iz) !== rebuilt.heightAtNode(d.ix, d.iz)) identical = false;
    }
    if (world.heightAtNode(ix, iz) !== rebuilt.heightAtNode(ix, iz)) identical = false;
    if (world.heightAt(ix + 0.25, iz + 0.75) !== rebuilt.heightAt(ix + 0.25, iz + 0.75)) identical = false;
  }
  check(identical, 'seed + deltas bouwt exact dezelfde wereld, ook ver weg');

  // The delta list itself is deterministic and sorted, so serialize() is stable.
  const twin = new TerrainWorld(seed);
  twin.terraform(1000, 1000, 3, 1);
  twin.terraform(-500, 250, 3, -1);
  check(sameNumbers(deltas.map((n) => n.ix), twin.deltaNodes().map((n) => n.ix))
    && sameNumbers(deltas.map((n) => n.iz), twin.deltaNodes().map((n) => n.iz)),
    'de deltalijst is deterministisch en gesorteerd');
  const sorted = deltas.every((node, i) => i === 0
    || (node.iz > deltas[i - 1].iz || (node.iz === deltas[i - 1].iz && node.ix > deltas[i - 1].ix)));
  check(sorted, 'op (iz, ix) gesorteerd, zodat de bytes niet van de Map-order afhangen');

  // A node pushed back to its generated base drops out instead of lingering.
  const only = new TerrainWorld(seed);
  const base = baseHeightAt(4, 4, seed);
  only.setNodeHeight(4, 4, Math.min(MAX_HEIGHT, base + 1));
  check(only.deltaCount === 1, 'één override');
  only.setNodeHeight(4, 4, base);
  check(only.deltaCount === 0, 'terug naar de basis haalt de override weg');
}

// ---- chunks: on demand, deterministic, and bounded in memory --------------
{
  const seed = 99;
  const world = new TerrainWorld(seed);
  world.terraform(1000, 1000, 3, 1);

  const cx = Math.floor(1000 / TERRAIN_CHUNK_CELLS);
  const cz = Math.floor(1000 / TERRAIN_CHUNK_CELLS);
  const chunk = world.chunkAt(cx, cz);
  check(chunk.heights.length === CHUNK_NODES * CHUNK_NODES, 'een chunk heeft (48+1)² punten');
  check(chunk.heights[10 * CHUNK_NODES + 10] !== undefined, 'en is gevuld');

  // Releasing and regenerating gives exactly the same bytes: a chunk is a
  // cache, never state. That is what makes "release outside the radius" safe.
  const original = Array.from(chunk.heights);
  world.releaseChunk(cx, cz);
  check(world.chunkCount === 0, 'releasen laat de cache leeg');
  const again = world.chunkAt(cx, cz);
  check(sameNumbers(original, again.heights), 'opnieuw genereren geeft dezelfde chunk');

  // The same seed + deltas in another world gives the same chunk byte for byte.
  const other = new TerrainWorld(1);
  other.reset(seed, world.deltaNodes());
  check(sameNumbers(again.heights, other.chunkAt(cx, cz).heights),
    'twee werelden met dezelfde seed en deltas hebben dezelfde chunk');

  // A bounded cache drops the oldest chunks; the world stays correct because a
  // dropped chunk is rebuilt from the seed.
  const small = new TerrainWorld(seed, { maxCachedChunks: 8 });
  for (let i = 0; i < 100; i++) small.chunkAt(i, -i);
  check(small.chunkCount <= 8, `de cache blijft begrensd (${small.chunkCount} <= 8)`);
  check(small.chunkAt(50, -50).heights.length > 0, 'een weggegooide chunk komt gewoon terug');

  // pruneChunks keeps exactly the streaming radius around the player.
  const streamed = new TerrainWorld(seed, { maxCachedChunks: 1024 });
  for (let dx = -4; dx <= 4; dx++) {
    for (let dz = -4; dz <= 4; dz++) streamed.chunkAt(dx, dz);
  }
  check(streamed.chunkCount === 81, 'de ring rond de speler is geladen');
  streamed.pruneChunks(0, 0, 1);
  check(streamed.chunkCount === 9, `buiten de streaming-radius valt weg (${streamed.chunkCount})`);
}

// ---- far away: no edge, no crash, no drift -------------------------------
{
  const seed = 1337;
  const a = new TerrainWorld(seed);
  const b = new TerrainWorld(seed);
  let deterministic = true;
  for (const [ix, iz] of [[-100000, 100000], [12345, -67890], [1000, 1000], [500, -1500]]) {
    if (a.heightAtNode(ix, iz) !== b.heightAtNode(ix, iz)) deterministic = false;
    if (!Number.isFinite(a.heightAt(ix + 0.5, iz + 0.5))) deterministic = false;
  }
  check(deterministic, 'de wereld is ook 100 km verderop deterministisch en gedefinieerd');

  // Walk a long way: only the chunks around the path may stay resident.
  const walker = new TerrainWorld(seed, { maxCachedChunks: 64 });
  for (let step = 0; step < 60; step++) {
    const cx = step * 7 - 200;
    const cz = -step * 5 + 100;
    walker.chunkAt(cx, cz);
    walker.nearestWater(cx * TERRAIN_CHUNK_CELLS, cz * TERRAIN_CHUNK_CELLS);
    walker.pruneChunks(cx, cz, 2);
  }
  check(walker.chunkCount <= 64, `na een lange tocht is de cache nog steeds begrensd (${walker.chunkCount})`);
  check(walker.heightAtNode(1000, 1000) === a.heightAtNode(1000, 1000),
    'en de wereld is onderweg niet veranderd');
}

// ---- Samen spelen: seed + deltas is genoeg voor host en gast -------------
{
  const link = createLink({ latency: 0.02, jitter: 0.01, seed: 4242 });
  const hostSim = new TerrainSim({ seed: 2024, animals: 0, bushes: 0 });
  const host = new HostSession(hostSim);
  host.accept(link.a);

  // The host explores far outside the old 192-cell map and builds something
  // there before anyone joins.
  const farX = 1000;
  const farZ = 1000;
  for (let i = 0; i < 10; i++) host.tick(FIXED_DT);
  hostSim.terraform(farX, farZ, 4, 2);
  check(hostSim.map.deltaCount > 0, 'de host heeft ver weg gegraven');

  const guestSim = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  const guest = new GuestSession(link.b, () => 0.5, 'farworld0001', guestSim);
  for (let i = 0; i < STEP_HZ * 2; i++) {
    host.tick(FIXED_DT);
    guest.tick(FIXED_DT);
    link.advance(FIXED_DT);
  }
  check(guest.joined, 'de gast is binnen');
  check(guestSim.seed === hostSim.seed, 'de gast krijgt de seed, geen hoogtemap');
  check(guestSim.heightAt(farX, farZ) === hostSim.heightAt(farX, farZ),
    'de gast ziet de gegraven grond 1000 cellen verderop');

  const cx = Math.floor(farX / TERRAIN_CHUNK_CELLS);
  const cz = Math.floor(farZ / TERRAIN_CHUNK_CELLS);
  const hostChunk = hostSim.map.chunkAt(cx, cz);
  const guestChunk = guestSim.map.chunkAt(cx, cz);
  check(sameNumbers(hostChunk.heights, guestChunk.heights),
    'host en gast genereren dezelfde chunk op dezelfde plek');

  const hostMesh = buildWorldChunkGeometry(hostSim.map, cx, cz, 1);
  const guestMesh = buildWorldChunkGeometry(guestSim.map, cx, cz, 1);
  check(sameNumbers(hostMesh.positions, guestMesh.positions)
    && sameNumbers(hostMesh.colors ?? new Float32Array(0), guestMesh.colors ?? new Float32Array(0)),
    'en dus ook dezelfde mesh (posities en kleuren)');

  // An edit after join travels as a delta, far away from the old map.
  hostSim.terraform(1500, -800, 3, 1);
  for (let i = 0; i < STEP_HZ; i++) {
    host.tick(FIXED_DT);
    guest.tick(FIXED_DT);
    link.advance(FIXED_DT);
  }
  check(guestSim.heightAt(1500, -800) === hostSim.heightAt(1500, -800),
    'een bewerking ver weg komt als delta aan bij de gast');
  const editCx = Math.floor(1500 / TERRAIN_CHUNK_CELLS);
  const editCz = Math.floor(-800 / TERRAIN_CHUNK_CELLS);
  check(sameNumbers(hostSim.map.chunkAt(editCx, editCz).heights, guestSim.map.chunkAt(editCx, editCz).heights),
    'de chunk met de nieuwe bewerking is op beide kanten gelijk');

  // A save with only seed + deltas rebuilds the far world on a third machine.
  const hostEditChunk = hostSim.map.chunkAt(editCx, editCz);
  const third = new TerrainSim({ seed: 7, animals: 0, bushes: 0 });
  third.deserialize(hostSim.serialize());
  const thirdChunk = third.map.chunkAt(editCx, editCz);
  check(sameNumbers(thirdChunk.heights, hostEditChunk.heights),
    'seed + deltas herbouwt de verre chunk byte-identiek op een derde machine');
  check(third.heightAt(1500, -800) === hostSim.heightAt(1500, -800),
    'seed + deltas is genoeg om de verre wereld te herbouwen');
}

// A delta type guard: the wire delta and the sparse map describe the same node.
{
  const node: TerrainNode = { ix: -3, iz: 7, height: 4 };
  const world = new TerrainWorld(1);
  world.setNodeHeight(node.ix, node.iz, node.height);
  check(world.heightAtNode(node.ix, node.iz) === node.height || baseHeightAt(-3, 7, 1) === node.height,
    'een losse delta past op negatieve coördinaten');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE EINDELOZE-WERELD-TESTS OK');
