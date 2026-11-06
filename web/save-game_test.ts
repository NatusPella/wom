// Does a world survive a reload? The previous autosave wrote bytes with btoa()
// and nothing ever read them back, so every reload silently began a new world.
// These tests cover the wiring between engine/save.ts and a real Sim.
//
// #118: since ADR 0013 a save is seed + sparse deltas + entities, not a fixed
// heightmap. These tests pin that the new save stays small, that a guest gets
// the same world back, and that an old v12 fixed-map save still opens.
//
// Run: node web/save-game_test.ts

import { SaveStore, type Migration } from '../engine/save.ts';
import { FIXED_DT, Input, TerrainSim, encodeInput } from '../game/sim.ts';
import {
  SAVE_VERSION, SAVE_MIGRATIONS, base64ToBytes, bytesToBase64, loadInto, savedTick,
} from './save-game.ts';
import { STATE_VERSION, decodeState, stateTick } from '../game/state.ts';
import { MAX_HEIGHT, TERRAIN_SAMPLES, clamp, legacyBaseHeightAt } from '../game/terrain-data.ts';
import { TerrainWorld } from '../game/terrain-world.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

function memStorage(): { get(k: string): string | null; set(k: string, v: string): void; remove(k: string): void; raw: Map<string, string> } {
  const raw = new Map<string, string>();
  return {
    raw,
    get: (k) => raw.get(k) ?? null,
    set: (k, v) => void raw.set(k, v),
    remove: (k) => void raw.delete(k),
  };
}

const IDLE = encodeInput({ buttons: 0, yaw: 0, pitch: 0 });

// base64 round-trips every byte value, including ones that were never valid text.
{
  const bytes = new Uint8Array(256);
  for (let i = 0; i < 256; i++) bytes[i] = i;
  const back = base64ToBytes(bytesToBase64(bytes));
  check(back.length === 256 && back.every((v, i) => v === i), 'base64 bewaart alle 256 bytewaarden');

  // A big array must not blow the argument limit of String.fromCharCode(...).
  const big = new Uint8Array(200_000);
  for (let i = 0; i < big.length; i++) big[i] = i & 0xff;
  const backBig = base64ToBytes(bytesToBase64(big));
  check(backBig.length === big.length && backBig[199_999] === big[199_999], 'base64 werkt ook boven de chunkgrens');
}

// The actual promise: play, save, reload, and stand in the same world.
{
  const storage = memStorage();
  const saves = new SaveStore(storage, 'wom-save-v1', SAVE_VERSION);

  const before = new TerrainSim({ seed: 4242, animals: 6, bushes: 8 });
  before.ensurePlayer(0);
  // Walk and edit the terrain so the save carries more than a spawn point.
  for (let i = 0; i < 90; i++) {
    before.applyInput(0, encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 }));
    before.step(FIXED_DT);
  }
  before.terraform(48, 48, 3, 1);
  before.ensurePlayer(2);

  saves.save(bytesToBase64(before.serialize()));
  const savedBytes = before.serialize();

  const after = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  const restored = loadInto(after, saves);
  check(restored, 'de save wordt geladen');
  check(after.tick === before.tick, `de tick staat op dezelfde plek (${after.tick})`);
  check(after.seed === before.seed, 'de seed komt mee uit de save');
  check(after.heightAt(48, 48) === before.heightAt(48, 48), 'de gegraven grond komt terug');

  const p0 = before.playerAt(0)!;
  const q0 = after.playerAt(0)!;
  check(Math.abs(p0.x - q0.x) < 1 && Math.abs(p0.z - q0.z) < 1,
    `de speler staat op dezelfde plek (${(q0.x / 100).toFixed(2)}, ${(q0.z / 100).toFixed(2)})`);
  check(after.playerAt(2) !== undefined, 'een tweede speler komt ook terug');

  // Bit-identical: a restored world is the same world, not a similar one.
  const again = after.serialize();
  check(again.length === savedBytes.length && again.every((v, i) => v === savedBytes[i]),
    'serialize na herstel is byte-identiek aan de opgeslagen staat');

  const animalsBefore = before.animalStates.map((a) => `${a.species}:${a.x}:${a.z}`).join('|');
  const animalsAfter = after.animalStates.map((a) => `${a.species}:${a.x}:${a.z}`).join('|');
  check(animalsBefore === animalsAfter, 'de dieren staan op dezelfde plek');
}

// #118: the save is seed + deltas, not the whole map. A fresh world with a few
// hundred entities must be far smaller than the old 193 x 193 heightmap
// (37 249 bytes) and a save may only grow when the player edits something.
{
  const fresh = new TerrainSim({ seed: 1337, animals: 12, bushes: 14 });
  fresh.ensurePlayer(0);
  const bytes = fresh.serialize();
  check(bytes.length < 4096, `een verse wereld is klein zonder hoogtemap (${bytes.length} bytes)`);

  const world = new TerrainWorld(1337);
  check(world.deltaCount === 0, 'een verse wereld heeft geen deltas');

  const before = bytes.length;
  fresh.terraform(120, 120, 3, 1);
  const afterEdits = fresh.serialize().length;
  check(afterEdits > before && afterEdits - before < 100, `graven voegt alleen deltas toe (${before} -> ${afterEdits})`);
  check(decodeState(fresh.serialize())!.deltas.length > 0, 'en die deltas staan in de save');
}

// No save yet is not an error: a first visit must just start a new world.
{
  const saves = new SaveStore(memStorage(), 'wom-save-v1', SAVE_VERSION);
  const sim = new TerrainSim({ seed: 7, animals: 0, bushes: 0 });
  const tickBefore = sim.tick;
  check(loadInto(sim, saves) === false, 'zonder save start het spel gewoon');
  check(sim.tick === tickBefore, 'en de sim is niet aangeraakt');
}

// A save from the old raw-btoa scheme has no envelope. It must be refused, not
// crash the start-up, and not be mistaken for a world.
{
  const storage = memStorage();
  const legacy = btoa(String.fromCharCode(1, 2, 3, 4, 5));
  storage.set('wom-save-v1', legacy);
  const saves = new SaveStore(storage, 'wom-save-v1', SAVE_VERSION);
  const sim = new TerrainSim({ seed: 8, animals: 0, bushes: 0 });
  check(loadInto(sim, saves) === false, 'een oude save zonder envelope wordt geweigerd');
}

// A newer save than this build understands is refused rather than half-read.
{
  const storage = memStorage();
  const newer = new SaveStore(storage, 'wom-save-v1', SAVE_VERSION + 1);
  newer.save('iets uit de toekomst');
  const thisBuild = new SaveStore(storage, 'wom-save-v1', SAVE_VERSION);
  check(thisBuild.load() === null, 'een save van een nieuwere versie wordt geweigerd');
}

// Migration path: a v0 save upgrades to v1 and keeps its data.
{
  const storage = memStorage();
  const v0 = new SaveStore(storage, 'wom-save-v1', 0);
  v0.save(bytesToBase64(new Uint8Array([9, 8, 7])));

  const migrations: Record<number, Migration> = { 0: (data) => `gemigreerd:${data}` };
  const v1 = new SaveStore(storage, 'wom-save-v1', 1, migrations);
  const data = v1.load();
  check(data === 'gemigreerd:' + bytesToBase64(new Uint8Array([9, 8, 7])), 'een v0-save migreert naar v1');
}

// A world saved by the build before #25 is still the player's world afterwards.
//
// The state format gained a player velocity, so the bytes changed; the envelope
// did not. Bumping SAVE_VERSION without a migration would make `SaveStore`
// return null, and the player would open the game to find his world replaced by
// a new one - the worst possible way to ship a feature.
{
  const storage = memStorage();
  const old = new SaveStore(storage, 'wom-save-v1', 1);
  const world = new TerrainSim({ seed: 5150, animals: 0, bushes: 0 });
  world.ensurePlayer(0);
  for (let i = 0; i < 600; i++) {
    world.applyInput(0, IDLE);
    world.step(FIXED_DT);
  }
  // Re-encode as v1: the same world, written by the older build.
  old.save(bytesToBase64(asV1(world.serialize())));

  const current = new SaveStore(storage, 'wom-save-v1', SAVE_VERSION, SAVE_MIGRATIONS);
  const restored = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  check(loadInto(restored, current), 'een v1-save van de vorige build wordt geladen');
  check(stateTick(asV1(world.serialize())) === stateTick(restored.serialize()),
    'op dezelfde tick (' + stateTick(asV1(world.serialize())) + ' vs ' + stateTick(restored.serialize()) + ')');
  const player = restored.playerAt(0)!;
  check(player.vx === 0 && player.vz === 0, 'met een stilstaande speler, dus geen sprong');
  check(player.health === world.playerAt(0)!.health, 'en dezelfde toestand als waar hij hem verliet');
}

/**
 * #118: a fixed-map v12 save (193 x 193 heightmap) migrates to seed + deltas.
 *
 * The old reader stored every node; the new reader turns a node that differs
 * from the generated base into exactly one delta. So a v12 world keeps its
 * terraformed ground, and the migrated bytes must NOT contain the 37 kB map any
 * more.
 */
{
  const seed = 4242;
  const edited = { ix: 10, iz: 10 };
  // Een v12-save komt van de oude vaste kaart (#164): de grond is de oude
  // eilandregel, niet het nieuwe reliëf.
  const heights = new TerrainWorld(seed, { legacyIsland: { x0: 0, z0: 0, size: 192 } }).heights.slice();
  const base = legacyBaseHeightAt(edited.ix, edited.iz, seed);
  heights[edited.iz * TERRAIN_SAMPLES + edited.ix] = clamp(base + 1, 0, MAX_HEIGHT);
  const v12 = writeV12({
    seed,
    tick: 123,
    rngState: 77,
    player: { slot: 0, x: 5000, z: 6000, y: 300, yaw: 0, pitch: 0 },
    heights,
  });
  check(v12.length > 37_000, `de v12-fixture draagt echt een hoogtemap (${v12.length} bytes)`);

  const storage = memStorage();
  const old = new SaveStore(storage, 'wom-save-v1', 12);
  old.save(bytesToBase64(v12));

  const current = new SaveStore(storage, 'wom-save-v1', SAVE_VERSION, SAVE_MIGRATIONS);
  const restored = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  check(loadInto(restored, current), 'een vaste-kaart v12-save wordt geladen');
  check(restored.seed === seed, 'met dezelfde seed');
  check(restored.heightAt(edited.ix, edited.iz) === heights[edited.iz * TERRAIN_SAMPLES + edited.ix],
    'de bewerkte grond staat op dezelfde hoogte');
  check(restored.map.deltaCount > 0 && restored.map.deltaCount < 10,
    `en is een sparse delta geworden (${restored.map.deltaCount} nodes)`);
  check(restored.playerAt(0)?.x === 5000 && restored.playerAt(0)?.z === 6000, 'de speler staat op dezelfde plek');
  check(restored.tick === 123, 'en de tick klopt');

  const migrated = base64ToBytes(current.load() as string);
  check(migrated.length < 4096, `de gemigreerde save heeft geen hoogtemap meer (${migrated.length} bytes)`);
  check(decodeState(migrated)!.deltas.length > 0, 'maar wel de delta van de bewerking');
}

// The versions are bumped together, and the wire version covers the state
// version (ADR 0009, asserted in game/multiplayer_test.ts).
{
  check(SAVE_VERSION === 14, `de saveversie is opgehoogd (${SAVE_VERSION})`);
  check(STATE_VERSION === 14, `de staatsversie is opgehoogd (${STATE_VERSION})`);
  check(typeof SAVE_MIGRATIONS[12] === 'function', 'en er is een migratie van v12 naar v13');
  check(typeof SAVE_MIGRATIONS[13] === 'function', 'en een van v13 naar v14');
  check(typeof SAVE_MIGRATIONS[13] === 'function', 'en een van v13 naar v14');
  for (let v = 1; v <= 12; v++) {
    check(typeof SAVE_MIGRATIONS[v] === 'function', `migratie v${v} -> v${v + 1} bestaat`);
  }
}

// savedTick: the menu has to name the right moment before any Sim exists (#19).
{
  const storage = memStorage();
  const saves = new SaveStore(storage, 'wom-save-v1', SAVE_VERSION);
  check(savedTick(saves) === null, 'zonder save weet het menu niets, en dat is "nieuwe wereld"');

  const world = new TerrainSim({ seed: 31, animals: 0, bushes: 0 });
  for (let i = 0; i < 900; i++) {
    world.applyInput(0, IDLE);
    world.step(FIXED_DT);
  }
  saves.save(bytesToBase64(world.serialize()));

  const tick = savedTick(saves);
  check(tick === world.tick, `savedTick leest de tick van de bewaarde wereld (${tick} vs ${world.tick})`);

  // And it is the same tick the load path restores, so the menu cannot promise a
  // different moment than the one the player enters.
  const restored = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  check(loadInto(restored, saves) === true, 'de save laadt');
  check(restored.tick === tick, 'en de geladen wereld staat op de tick die het menu toonde');

  // Garbage in the storage is "no save", not a crash on the start screen.
  storage.set('wom-save-v1', bytesToBase64(new Uint8Array([1, 2, 3])));
  check(savedTick(saves) === null, 'onleesbare bytes geven null in plaats van een fout');
}

/**
 * The bytes of the same world in the v1 layout (no player velocity). Local to
 * this test: the game itself never writes v1 any more.
 *
 * #118: `legacyHeights` is built from the current seed + deltas, because the
 * old format needed the whole fixed window and the new save does not carry it.
 */
function asV1(bytes: Uint8Array): Uint8Array {
  const decoded = decodeState(bytes)!;
  const { state } = decoded;
  const world = new TerrainWorld(state.seed);
  world.applyDeltas(decoded.deltas);
  return writeV1(state, Uint8Array.from(world.heights));
}

function writeV1(state: ReturnType<typeof decodeState> extends null ? never : NonNullable<ReturnType<typeof decodeState>>['state'], heights: Uint8Array): Uint8Array {
  const out: number[] = [];
  const u8 = (v: number): void => void out.push(v & 0xff);
  const u16 = (v: number): void => { u8(v); u8(v >> 8); };
  const u32 = (v: number): void => { u16(v); u16(v >>> 16); };
  const i16 = (v: number): void => u16(v & 0xffff);
  u8(1);
  u32(state.seed);
  u32(state.tick);
  u32(state.rngState);
  u16(heights.length);
  for (const b of heights) u8(b);
  u8(state.players.length);
  for (const p of state.players) {
    u8(p.slot); i16(p.x); i16(p.z); i16(p.y); i16(p.vy); i16(p.yaw); i16(p.pitch);
    u8(p.health); u16(p.hunger); u16(p.thirst);
    u8((p.alive ? 1 : 0) | (p.onGround ? 2 : 0));
  }
  u8(state.animals.length);
  u8(state.bushes.length);
  return new Uint8Array(out);
}

/**
 * A hand-built v12 save: version 12, the full 193 x 193 heightmap and one
 * player. Only the fields this test cares about are filled; the rest of the
 * world is empty, which is a valid old save.
 */
function writeV12(world: {
  seed: number;
  tick: number;
  rngState: number;
  player: { slot: number; x: number; z: number; y: number; yaw: number; pitch: number };
  heights: Float32Array;
}): Uint8Array {
  const out: number[] = [];
  const u8 = (v: number): void => void out.push(v & 0xff);
  const u16 = (v: number): void => { u8(v); u8(v >> 8); };
  const u32 = (v: number): void => { u16(v); u16(v >>> 16); };
  const i16 = (v: number): void => u16(v & 0xffff);
  u8(12);
  u32(world.seed);
  u32(world.tick);
  u32(world.rngState);
  u16(world.heights.length);
  for (const h of world.heights) u8(h);
  // one player, in the v12 layout (i16 positions)
  u8(1);
  const p = world.player;
  u8(p.slot); i16(p.x); i16(p.z); i16(p.y); i16(0); i16(p.yaw); i16(p.pitch);
  u8(100); u16(0); u16(0); u8(3);
  i16(0); i16(0); u16(0); u8(0); u8(0); u8(0); u8(0); u8(0);
  u8(0); // geen dieren
  u8(0); // geen struiken
  u16(0); // geen vuren
  u16(0); // geen blokken
  return new Uint8Array(out);
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE SAVE-TESTS OK');


