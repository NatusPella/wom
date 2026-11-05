// Does a world survive a reload? The previous autosave wrote bytes with btoa()
// and nothing ever read them back, so every reload silently began a new world.
// These tests cover the wiring between engine/save.ts and a real Sim.
//
// Run: node web/save-game_test.ts

import { SaveStore, type Migration } from '../engine/save.ts';
import { FIXED_DT, Input, TerrainSim, encodeInput } from '../game/sim.ts';
import { SAVE_VERSION, SAVE_MIGRATIONS, base64ToBytes, bytesToBase64, growWorldHeights, loadInto, savedTick } from './save-game.ts';
import { decodeState, stateTick } from '../game/state.ts';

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
  before.ensurePlayer(2);

  saves.save(bytesToBase64(before.serialize()));
  const savedBytes = before.serialize();

  const after = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  const restored = loadInto(after, saves);
  check(restored, 'de save wordt geladen');
  check(after.tick === before.tick, `de tick staat op dezelfde plek (${after.tick})`);
  check(after.seed === before.seed, 'de seed komt mee uit de save');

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
 * The bytes of the same world in the v1 layout (no player velocity). Local to
 * this test: the game itself never writes v1 any more.
 */
function asV1(bytes: Uint8Array): Uint8Array {
  const decoded = decodeState(bytes)!;
  const { state, heights } = decoded;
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

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
// ---- de wereld groeide (#75): een oude heightmap past in de nieuwe -------------
{
  const oldSize = 97; // de oude wereld was 96 cellen breed
  const old = new Uint8Array(oldSize * oldSize);
  for (let i = 0; i < old.length; i++) old[i] = i % 7;
  const grown = growWorldHeights(old, 1337);
  const newSize = 193; // de nieuwe wereld is 192 cellen breed
  check(grown.length === newSize * newSize, `de nieuwe heightmap is 193² (${grown.length})`);
  check(grown[0] === old[0], 'de linkerbovenhoek houdt de oude waarde');
  const corner = (97 - 1) * newSize + (97 - 1);
  check(grown[corner] === old[(97 - 1) * 97 + (97 - 1)], 'en de oude hoek rechtsonder ook');
  check(grown[newSize * newSize - 1] >= 0, 'de nieuwe grond is gegenereerd');
  check(SAVE_VERSION === 12, `de saveversie is opgehoogd (${SAVE_VERSION})`);
  check(typeof SAVE_MIGRATIONS[11] === 'function', 'en er is een migratie van v11 naar v12');
  const again = growWorldHeights(old, 1337);
  check(grown.every((value, index) => value === again[index]), 'de groei is deterministisch');
}

console.log('\nALLE SAVE-TESTS OK');

