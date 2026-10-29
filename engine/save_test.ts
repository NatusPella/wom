// Tests for save.ts. Run with: node engine/save_test.ts
import { SaveStore } from './save.ts';
import type { Storage, Migration } from './save.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

// In-memory storage stub; never touches real storage.
class MemoryStorage implements Storage {
  values: Map<string, string>;
  sets: number;
  removes: number;

  constructor(initial?: Record<string, string>) {
    this.values = new Map<string, string>();
    this.sets = 0;
    this.removes = 0;
    if (initial) {
      for (const key of Object.keys(initial)) {
        this.values.set(key, initial[key]);
      }
    }
  }

  get(key: string): string | null {
    const value = this.values.get(key);
    return value === undefined ? null : value;
  }

  set(key: string, value: string): void {
    this.sets++;
    this.values.set(key, value);
  }

  remove(key: string): void {
    this.removes++;
    this.values.delete(key);
  }
}

const KEY = 'wom.save';

function readEnvelope(storage: MemoryStorage, key: string): { version?: unknown; data?: unknown } | null {
  const raw = storage.get(key);
  return raw === null ? null : JSON.parse(raw);
}

{
  // Round-trip: save then load returns the same data at the current version.
  const storage = new MemoryStorage();
  const store = new SaveStore(storage, KEY, 1);
  store.save({ seed: 42, player: { x: 1.5, z: -2 } });
  const envelope = readEnvelope(storage, KEY);
  check(envelope !== null && envelope.version === 1, 'save schrijft version = currentVersion');
  check(envelope !== null && typeof envelope.data === 'object', 'save schrijft data onder "data"');

  const loaded = store.load() as { seed: number; player: { x: number; z: number } } | null;
  check(loaded !== null && loaded.seed === 42 && loaded.player.x === 1.5 && loaded.player.z === -2,
    'round-trip: load geeft dezelfde data terug');
}
{
  // Migration chain 1 -> 3 runs two steps, in order.
  const calls: number[] = [];
  const migrations: Record<number, Migration> = {
    1: (data) => { calls.push(1); const d = data as { steps: string[] }; return { steps: [...d.steps, 'one'] }; },
    2: (data) => { calls.push(2); const d = data as { steps: string[] }; return { steps: [...d.steps, 'two'], migrated: true }; },
  };
  const storage = new MemoryStorage();
  storage.set(KEY, JSON.stringify({ version: 1, data: { steps: ['zero'] } }));
  const store = new SaveStore(storage, KEY, 3, migrations);

  const loaded = store.load() as { steps: string[]; migrated: boolean } | null;
  check(loaded !== null && loaded.steps.join(',') === 'zero,one,two', 'migratie 1->3 past beide stappen toe in volgorde');
  check(loaded !== null && loaded.migrated === true, 'migratie 1->3 levert de vorm van de laatste stap');
  check(calls.join(',') === '1,2', 'elke migratiestap wordt precies één keer aangeroepen');
  check(readEnvelope(storage, KEY)?.version === 1, 'load muteert de opgeslagen versie niet');
}
{
  // Save at a higher version can be loaded after the version was bumped.
  const storage = new MemoryStorage();
  const v1 = new SaveStore(storage, KEY, 1);
  v1.save({ hp: 3 });
  const v2 = new SaveStore(storage, KEY, 2, { 1: (data) => ({ hp: (data as { hp: number }).hp, mana: 0 }) });
  const loaded = v2.load() as { hp: number; mana: number } | null;
  check(loaded !== null && loaded.hp === 3 && loaded.mana === 0, 'nieuwe versie leest oude save via migratie');
}
{
  // Same version: no migration is applied.
  let applied = 0;
  const migrations: Record<number, Migration> = { 2: (data) => { applied++; return data; } };
  const storage = new MemoryStorage();
  storage.set(KEY, JSON.stringify({ version: 2, data: { hp: 7 } }));
  const store = new SaveStore(storage, KEY, 2, migrations);
  const loaded = store.load() as { hp: number } | null;
  check(loaded !== null && loaded.hp === 7 && applied === 0, 'gelijke versie: geen migratie');
}
{
  // Invalid JSON -> null.
  const storage = new MemoryStorage({ [KEY]: '{not json' });
  const store = new SaveStore(storage, KEY, 1);
  check(store.load() === null, 'ongeldige JSON geeft null');
}
{
  // Valid JSON but not an envelope -> null.
  const store1 = new SaveStore(new MemoryStorage({ [KEY]: 'null' }), KEY, 1);
  check(store1.load() === null, 'JSON null geeft null');
  const store2 = new SaveStore(new MemoryStorage({ [KEY]: '{"version":"1","data":{}}' }), KEY, 1);
  check(store2.load() === null, 'niet-numerieke version geeft null');
  const store3 = new SaveStore(new MemoryStorage({ [KEY]: '{"version":1}' }), KEY, 1);
  check(store3.load() === null, 'ontbrekende data geeft null');
}
{
  // Missing key -> null.
  const storage = new MemoryStorage();
  const store = new SaveStore(storage, KEY, 1);
  check(store.load() === null, 'ontbrekende key geeft null');
}
{
  // Downgrade (saved version > current) -> null, also with migrations available.
  const storage = new MemoryStorage({ [KEY]: JSON.stringify({ version: 5, data: { hp: 1 } }) });
  const store = new SaveStore(storage, KEY, 2, { 2: (d) => d, 3: (d) => d, 4: (d) => d });
  check(store.load() === null, 'downgrade (version > currentVersion) geeft null');
}
{
  // Broken chain: a missing migration step -> null.
  const storage = new MemoryStorage({ [KEY]: JSON.stringify({ version: 1, data: { hp: 1 } }) });
  const store = new SaveStore(storage, KEY, 3, { 1: (d) => d });
  check(store.load() === null, 'ontbrekende migratiestap geeft null');
}
{
  // clear removes the entry and load returns null afterwards.
  const storage = new MemoryStorage();
  const store = new SaveStore(storage, KEY, 1);
  store.save({ hp: 5 });
  check(store.load() !== null, 'save aanwezig voor clear');
  store.clear();
  check(storage.get(KEY) === null, 'clear verwijdert de key uit storage');
  check(store.load() === null, 'load geeft null na clear');
  check(storage.removes === 1, 'clear roept remove één keer aan');
}
{
  // Keys are isolated: another key is untouched.
  const storage = new MemoryStorage({ other: 'keep' });
  const store = new SaveStore(storage, KEY, 1);
  store.save({ hp: 1 });
  store.clear();
  check(storage.get('other') === 'keep', 'clear raakt andere keys niet aan');
}

{
  // invalid currentVersion throws
  let threw = false;
  try { new SaveStore(new MemoryStorage(), KEY, 1.5); } catch { threw = true; }
  check(threw, 'niet-gehele currentVersion gooit een RangeError');
  threw = false;
  try { new SaveStore(new MemoryStorage(), KEY, -1); } catch { threw = true; }
  check(threw, 'negatieve currentVersion gooit een RangeError');
}
{
  // save(undefined) is normalised to null and stays loadable
  const storage = new MemoryStorage();
  const store = new SaveStore(storage, KEY, 1);
  store.save(undefined);
  check(store.load() === null, 'save(undefined) laadt als null (geen onleesbare envelope)');
  check((storage.get(KEY) ?? '').includes('"data"'), 'envelope bevat een data-sleutel');
}

console.log(failures === 0 ? 'ALLE TESTS OK' : `${failures} TEST(S) GEFAALD`);
process.exit(failures === 0 ? 0 : 1);
