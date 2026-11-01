// The wet ground is a presentation value with a memory, which is why it is worth
// testing: the old `wet` boolean was never even read, so rain could not show on
// the ground at all (#16). What is testable headless is the timing (soak fast,
// dry slow), the bounds, and that a dry ground keeps the old look exactly.
// Run: node web/wet-ground_test.ts

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DRY_SECONDS, SOAK_SECONDS, WetGround, groundLook } from './wet-ground.ts';

let failures = 0;
function check(cond: boolean, msg: string): void {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else console.log('ok:', msg);
}

function near(a: number, b: number, eps = 1e-9): boolean {
  return Math.abs(a - b) <= eps;
}

const FRAME = 1 / 60;

/** Run the clock for `seconds` of rain or dry weather, at 60 fps. */
function advance(w: WetGround, seconds: number, raining: boolean, intensity = 1): void {
  const frames = Math.round(seconds / FRAME);
  for (let i = 0; i < frames; i++) w.step(FRAME, raining, intensity);
}

// ---- bone dry by default ------------------------------------------------
{
  const w = new WetGround();
  check(w.wetness === 0, 'een nieuwe wereld is droog');
  check(!w.isWet, 'en wordt niet als nat gerapporteerd');
  // A dry world must not change at all: step() with no rain keeps it at zero.
  advance(w, 2, false);
  check(w.wetness === 0, 'droog blijven houdt het droog');
}

// ---- rain soaks, and fast: a downpour darkens while you watch -----------
{
  const w = new WetGround();
  advance(w, SOAK_SECONDS, true, 1);
  check(near(w.wetness, 1, 0.02), `na ${SOAK_SECONDS}s regen is de grond nat (${w.wetness.toFixed(3)})`);
  check(w.isWet, 'en dat is zichtbaar');
  // Mid-shower, not just at the end.
  const half = new WetGround();
  advance(half, SOAK_SECONDS / 2, true, 1);
  check(half.wetness > 0.4 && half.wetness < 0.6, `halverwege is hij half nat (${half.wetness.toFixed(2)})`);
}

// ---- and dries out slowly ----------------------------------------------
{
  const w = new WetGround();
  advance(w, SOAK_SECONDS, true, 1);
  advance(w, DRY_SECONDS / 2, false);
  check(w.wetness > 0.35 && w.wetness < 0.65, `na de helft van de droogtijd is hij half droog (${w.wetness.toFixed(2)})`);
  advance(w, DRY_SECONDS / 2 + 0.1, false);
  check(w.wetness === 0, 'en daarna weer kurkdroog');
  // The asymmetry is the point: a shower must leave a wet world behind.
  const shower = new WetGround();
  advance(shower, SOAK_SECONDS, true, 1);
  advance(shower, 1, false);
  check(shower.wetness > 0.8, `een minuut na de bui is de grond nog nat (${shower.wetness.toFixed(2)})`);
}

// ---- intensity changes the pace, never the destination -----------------
{
  const light = new WetGround();
  const heavy = new WetGround();
  advance(light, SOAK_SECONDS / 2, true, 0.3);
  advance(heavy, SOAK_SECONDS / 2, true, 1);
  check(heavy.wetness > light.wetness, 'hardere regen maakt sneller nat');
  advance(light, 10, true, 0.3);
  advance(heavy, 10, true, 1);
  check(light.wetness === 1 && heavy.wetness === 1, 'maar beide worden uiteindelijk kletsnat');
  // Zero intensity still counts as "it is falling": damp, not dry.
  const drizzle = new WetGround();
  advance(drizzle, 5, true, 0);
  check(drizzle.wetness > 0, 'motregen maakt toch nat');
}

// ---- never outside 0..1, whatever the input ----------------------------
{
  const w = new WetGround();
  for (const dt of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 1e9]) {
    w.step(dt, true, 1);
    check(w.wetness >= 0 && w.wetness <= 1, `dt ${dt} blijft binnen bereik`);
  }
  w.set(5);
  check(w.wetness === 1, 'set klemt boven op 1');
  w.set(-5);
  check(w.wetness === 0, 'en onder op 0');
  w.set(Number.NaN);
  check(w.wetness === 0, 'en een onzinwaarde wordt droog');
}

// ---- the material: dry is exactly the old look --------------------------
{
  const dry = groundLook(0);
  check(dry.shininess === 0, 'droog heeft shininess 0, net als Lambert');
  check(dry.specular.every((v) => v === 0), 'en een zwarte specular');
  check(dry.tint.every((v) => v === 1), 'en de eigen kleur, dus pixelgelijk aan vroeger');
  const wet = groundLook(1);
  check(wet.shininess > 0, 'nat heeft een glans');
  check(wet.specular.some((v) => v > 0), 'en een zichtbare highlight');
  check(wet.tint.every((v) => v < 1), 'en de grond wordt donkerder');
  // Monotone: wetter is never lighter, so the change can never flicker.
  let previous = groundLook(0);
  for (let i = 1; i <= 20; i++) {
    const look = groundLook(i / 20);
    check(look.shininess >= previous.shininess, `glans neemt toe met natheid (${i / 20})`);
    check(look.tint[0] <= previous.tint[0] + 1e-9, `kleur wordt donkerder met natheid (${i / 20})`);
    previous = look;
  }
  // Out-of-range input cannot produce an out-of-range material.
  check(groundLook(5).shininess === groundLook(1).shininess, 'boven 1 verandert er niets meer');
  check(groundLook(-5).tint[0] === 1, 'onder 0 ook niet');
}

// ---- the drawing layer may not know about the world (ADR 0005) ---------
{
  const here = dirname(fileURLToPath(import.meta.url));
  const source = readFileSync(join(here, 'wet-ground.ts'), 'utf8');
  check(!/from '\.\.\/game\//.test(source), 'wet-ground.ts importeert niets uit game/');
  check(!/Math\.random/.test(source), 'en gebruikt geen Math.random');
}

if (failures > 0) {
  console.error(`${failures} controle(s) gefaald`);
  process.exit(1);
}
console.log('alle natte-grond-controles ok');
