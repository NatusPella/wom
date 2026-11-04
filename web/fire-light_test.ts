// Fire light (#30): the numbers the renderer lights a fire with.
//
// The point of testing this rather than eyeballing a screenshot: the drawing
// layer is exactly where a bug hides from the suite, and "a fire glows" is a
// claim about arithmetic - intensity over time, which fires are chosen, and how
// much of it survives daylight. All of it can be checked headless.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  FIRE_LIGHT_DISTANCE,
  FIRE_LIGHT_FADE_MS,
  FIRE_LIGHT_INTENSITY,
  MAX_FIRE_LIGHTS,
  fireFlicker,
  fireLightFor,
  fireLightVisibility,
  planFireLights,
  type FireLightSource,
} from './fire-light.ts';

let checks = 0;
let failed = 0;

function check(ok: boolean, label: string): void {
  checks++;
  if (ok) {
    console.log('ok: ' + label);
    return;
  }
  failed++;
  console.error('NIET OK: ' + label);
}

function near(a: number, b: number, tolerance = 1e-9): boolean {
  return Math.abs(a - b) <= tolerance;
}

function fire(overrides: Partial<FireLightSource> = {}): FireLightSource {
  return { id: 1, x: 0, y: 0, z: 0, remainingMs: 300_000, ...overrides };
}

// ---- the fade ---------------------------------------------------------------

check(fireLightFor(0) === 0, 'een gedoofd vuur geeft geen licht');
check(fireLightFor(-500) === 0, 'een negatieve resttijd geeft geen licht');
check(fireLightFor(Number.NaN) === 0, 'NaN geeft geen licht in plaats van een kapotte lamp');
check(fireLightFor(300_000) === 1, 'een vers vuur staat vol');
check(fireLightFor(FIRE_LIGHT_FADE_MS * 2) === 1, 'een half brandend vuur staat nog vol');
check(near(fireLightFor(FIRE_LIGHT_FADE_MS / 2), 0.5), 'in de laatste minuut dooft hij lineair');
check(
  fireLightFor(10_000) < fireLightFor(30_000) && fireLightFor(30_000) < fireLightFor(50_000),
  'de helderheid daalt met de resttijd, zonder sprongen',
);
// A ramp, not a cliff: at one second left there is still light to see the fire
// by, so a fire does not vanish between two frames.
check(fireLightFor(1) > 0 && fireLightFor(1) < 0.01, 'vlak voor het doven is er nog een spoor licht');

// ---- flicker ----------------------------------------------------------------

{
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < 4000; i++) {
    const value = fireFlicker(i * 0.01);
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  check(min < 0.95 && max > 1.05, 'de flikkering beweegt echt (0.95..1.05 gehaald)');
  check(min > 0.8 && max < 1.2, 'de flikkering blijft bescheiden: geen knipperlicht');
  check(fireFlicker(Number.NaN) === 1, 'NaN-tijd geeft een rustige vlam in plaats van donker');
  check(fireFlicker(0) === fireFlicker(0), 'de flikkering is een pure functie van de tijd');
}

// ---- daylight ---------------------------------------------------------------

check(fireLightVisibility(0) === 1, 's nachts krijgt het vuur alle ruimte');
check(near(fireLightVisibility(1), 0.25), 'overdag houdt het vuur zich in: de zon houdt de scène');
check(fireLightVisibility(1) < fireLightVisibility(0.5), 'een vuur valt meer op naarmate het later wordt');
check(fireLightVisibility(-5) === 1 && near(fireLightVisibility(9), 0.25), 'waarden buiten 0..1 worden geklemd');
check(fireLightVisibility(Number.NaN) === 1, 'NaN-daglicht telt als nacht, want licht erbij is nooit schadelijk');

// ---- which fires get a lamp -------------------------------------------------

{
  const near1: FireLightSource = fire({ id: 7, x: 3, z: 0 });
  const near2: FireLightSource = fire({ id: 9, x: 0, z: 4 });
  const far: FireLightSource = fire({ id: 2, x: 40, z: 40 });
  const out: FireLightSource = fire({ id: 3, x: 0.5, z: 0.5, remainingMs: 0 });
  const plan = planFireLights([far, out, near2, near1], { x: 0, y: 0, z: 0 });
  check(plan.length === 3, 'een gedoofd vuur krijgt geen lamp');
  check(plan[0].id === 9 || plan[0].id === 7, 'de dichtstbijzijnde vuren komen eerst');
  check(plan[2].id === 2, 'het verre vuur staat achteraan');
  check(!plan.some((f) => f.id === 3), 'het gedoofde vuur staat er niet in');
}

{
  // Equal distance: the tie-break has to be the same on both clients, or two
  // players standing between two fires would light different ones.
  const left: FireLightSource = fire({ id: 4, x: -5, z: 0 });
  const right: FireLightSource = fire({ id: 2, x: 5, z: 0 });
  const plan = planFireLights([left, right], { x: 0, y: 0, z: 0 });
  check(plan[0].id === 2, 'bij gelijke afstand wint het laagste id, niet de invoervolgorde');
  const reversed = planFireLights([right, left], { x: 0, y: 0, z: 0 });
  check(reversed[0].id === 2, 'de tie-break hangt niet van de volgorde in de lijst af');
}

{
  const many: FireLightSource[] = [];
  for (let i = 0; i < MAX_FIRE_LIGHTS + 4; i++) many.push(fire({ id: i + 1, x: i * 2, z: 0 }));
  const plan = planFireLights(many, { x: 0, y: 0, z: 0 });
  check(plan.length === MAX_FIRE_LIGHTS, 'hoogstens MAX_FIRE_LIGHTS lampen, ook met veel vuren');
  check(plan[0].id === 1, 'de lampen gaan naar de vuren die er het dichtst bij staan');
  check(planFireLights(many, { x: 0, y: 0, z: 0 }, 0).length === 0, 'max 0 geeft geen lampen');
  check(planFireLights([], { x: 0, y: 0, z: 0 }).length === 0, 'geen vuren, geen lampen');
}

{
  // The camera decides which fires are near, so walking to the other side of the
  // island has to move the lamps with it. A plan that ignored the camera would
  // light a fire the player cannot see.
  const west: FireLightSource = fire({ id: 1, x: -30, z: 0 });
  const east: FireLightSource = fire({ id: 2, x: 30, z: 0 });
  check(planFireLights([west, east], { x: -28, y: 0, z: 0 })[0].id === 1, 'de lamp volgt de speler');
  check(planFireLights([west, east], { x: 28, y: 0, z: 0 })[0].id === 2, 'en aan de andere kant de andere');
}

// ---- the numbers themselves -------------------------------------------------

check(FIRE_LIGHT_DISTANCE > 0 && FIRE_LIGHT_DISTANCE < 30, 'het licht reikt verder dan de warmte maar niet over het eiland');
check(FIRE_LIGHT_INTENSITY > 1, 'een vuur is helderder dan een nachtlampje');
check(FIRE_LIGHT_FADE_MS >= 1000, 'de laatste minuut is lang genoeg om te zien aankomen');

// ---- the boundary (ADR 0005) ------------------------------------------------

{
  // The drawing layer may not import game/: a fire light that read the sim would
  // be a second place where the world is decided. `precipitation_test.ts` guards
  // the same rule for the weather; this file now draws too, so it is checked.
  const here = dirname(fileURLToPath(import.meta.url));
  const drawing = readFileSync(join(here, 'fire-light.ts'), 'utf8');
  check(!/from '\.\.\/game\//.test(drawing), 'de vuurlichtlaag importeert niets uit game/');
  check(!/from 'three'/.test(drawing), 'de vuurlichtlaag is puur: geen THREE');
}

console.log(`\n${checks} controles, ${failed} mislukt`);
if (failed > 0) process.exit(1);
console.log('ALLE VUURLICHT-TESTS OK');
