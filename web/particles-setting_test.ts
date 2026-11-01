// Tests for the precipitation level setting (#20). The point of the knob is
// that it survives a reload and that it never gets read as anything else than
// one of the three known levels - the value ends up in the renderer's maths.
//
// Run: node web/particles-setting_test.ts

import {
  DEFAULT_PARTICLES, PARTICLES_KEY, PARTICLE_LEVELS, loadParticles, particleScale, saveParticles,
} from './particles-setting.ts';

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

// ---- round trip ---------------------------------------------------------

for (const level of PARTICLE_LEVELS) {
  const storage = memStorage();
  check(saveParticles(storage, level) === true, `"${level}" opslaan lukt`);
  check(loadParticles(storage) === level, `en komt er als "${level}" weer uit`);
}

// ---- the three levels mean something different --------------------------

{
  check(particleScale('uit') === 0, 'uit tekent niets');
  check(particleScale('minder') > 0 && particleScale('minder') < 1, `minder tekent een deel (${particleScale('minder')})`);
  check(particleScale('vol') === 1, 'vol tekent alles');
  check(particleScale('uit') < particleScale('minder') && particleScale('minder') < particleScale('vol'),
    'de standen lopen op van uit naar vol');
  check(new Set(PARTICLE_LEVELS.map(particleScale)).size === PARTICLE_LEVELS.length,
    'elke stand heeft een eigen uitwerking');
}

// Every level the menu offers is a level the renderer understands. The engine
// presets stay out of this on purpose: the runtime may not know this world's
// weather (ADR 0005), so the levels live in web/ and the type system keeps
// `QualityPreset` free of them.
check(PARTICLE_LEVELS.length === 3, 'drie standen, geen vierde');

// ---- bad input never reaches the renderer -------------------------------

{
  const cases: Array<[string, string]> = [
    ['geen json', 'niet-json'],
    ['een leeg object', '{}'],
    ['een onbekende stand', JSON.stringify({ level: 'extreem' })],
    ['een nummer', JSON.stringify({ level: 3 })],
    ['null', JSON.stringify({ level: null })],
    ['een array', JSON.stringify(['vol'])],
  ];
  for (const [what, value] of cases) {
    const storage = memStorage();
    storage.set(PARTICLES_KEY, value);
    check(loadParticles(storage) === DEFAULT_PARTICLES, `${what} valt terug op "${DEFAULT_PARTICLES}"`);
  }
}

// ---- storage that refuses ------------------------------------------------

{
  const refusing = {
    get: () => null,
    set: () => { throw new Error('quota'); },
    remove: () => {},
  };
  check(saveParticles(refusing, 'uit') === false, 'een weigerende opslag geeft false, geen crash');
  check(loadParticles(refusing) === DEFAULT_PARTICLES, 'en lezen valt terug op de standaard');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE DEELTJES-INSTELLING-TESTS OK');
