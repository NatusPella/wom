// Does a world survive a reload? The previous autosave wrote bytes with btoa()
// and nothing ever read them back, so every reload silently began a new world.
// These tests cover the wiring between engine/save.ts and a real Sim.
//
// Run: node web/save-game_test.ts

import { SaveStore, type Migration } from '../engine/save.ts';
import { FIXED_DT, Input, TerrainSim, encodeInput } from '../game/sim.ts';
import { SAVE_VERSION, base64ToBytes, bytesToBase64, loadInto, savedTick } from './save-game.ts';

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
console.log('\nALLE SAVE-TESTS OK');
