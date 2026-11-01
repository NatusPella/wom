// The precipitation box is presentation, so most of it is "does it look sane".
// What *is* testable headless, and what broke first in a real browser, is the
// recycling: particles must wrap instead of running out of the box, and a moving
// camera must not leave the field behind.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { FIXED_DT, TerrainSim, encodeInput } from '../game/sim.ts';
import { DEFAULT_BOX, Precipitation, PROFILES } from './precipitation.ts';

const IDLE = encodeInput({ buttons: 0, yaw: 0, pitch: 0 });

let failures = 0;
function check(cond: boolean, msg: string): void {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const ORIGIN = { x: 0, y: 0, z: 0 };

// ---- nothing falls when nothing is falling ------------------------------
{
  const p = new Precipitation(100, 7);
  p.step(1, ORIGIN);
  check(p.visible === 0, 'zonder neerslag is er niets zichtbaar');
  check(p.positions.every((v) => Number.isFinite(v)), 'en de buffer blijft geldig');
}

// ---- intensity decides how much of the buffer is drawn -------------------
{
  const p = new Precipitation(1000, 7);
  p.setKind('regen', 0.25);
  check(p.visible === 250, `een kwart intensiteit toont een kwart (${p.visible})`);
  p.setKind('regen', 2);
  check(p.visible === 1000, 'intensiteit boven 1 wordt afgekapt');
  p.setKind('regen', -1);
  check(p.visible === 0, 'negatieve intensiteit toont niets');
}

// ---- determinisme: dezelfde seed geeft dezelfde box ----------------------
{
  const a = new Precipitation(50, 42);
  const b = new Precipitation(50, 42);
  check(a.positions.every((v, i) => v === b.positions[i]), 'dezelfde seed vult de box identiek');
  const c = new Precipitation(50, 43);
  check(a.positions.some((v, i) => v !== c.positions[i]), 'een andere seed vult hem anders');
}

// ---- deeltjes blijven binnen de box --------------------------------------
{
  const p = new Precipitation(500, 3, { radius: 10, up: 6, down: 2 });
  p.setKind('regen', 1);
  let escaped = 0;
  let lowest = Infinity;
  for (let i = 0; i < 600; i++) {
    p.step(1 / 60, ORIGIN);
    for (let j = 0; j < p.positions.length; j += 3) {
      const x = p.positions[j];
      const y = p.positions[j + 1];
      const z = p.positions[j + 2];
      if (Math.abs(x) > 10.0001 || Math.abs(z) > 10.0001) escaped++;
      if (y < -2.0001 || y > 6.0001) escaped++;
      if (y < lowest) lowest = y;
    }
  }
  check(escaped === 0, `geen deeltje ontsnapt in 10 s regen (${escaped} ontsnapt)`);
  check(lowest < 0, 'en ze vallen echt naar beneden');
}

// ---- regen valt sneller dan sneeuw ---------------------------------------
{
  const rain = new Precipitation(1, 5, { radius: 1, up: 1000, down: 0 });
  const snow = new Precipitation(1, 5, { radius: 1, up: 1000, down: 0 });
  rain.setKind('regen', 1);
  snow.setKind('sneeuw', 1);
  const startRain = rain.positions[1];
  const startSnow = snow.positions[1];
  rain.step(0.5, ORIGIN);
  snow.step(0.5, ORIGIN);
  const fellRain = startRain - rain.positions[1];
  const fellSnow = startSnow - snow.positions[1];
  check(fellRain > fellSnow * 3, `regen valt duidelijk sneller dan sneeuw (${fellRain.toFixed(1)} vs ${fellSnow.toFixed(2)} m)`);
  check(Math.abs(fellRain - PROFILES.regen.fall * 0.5) < PROFILES.regen.fall * 0.5 * 0.25,
    'en ongeveer met de snelheid uit het profiel');
}

// ---- sneeuw waait, regen niet -------------------------------------------
{
  const snow = new Precipitation(200, 11);
  snow.setKind('sneeuw', 1);
  const before = snow.positions.slice();
  for (let i = 0; i < 60; i++) snow.step(1 / 60, ORIGIN);
  let sidewaysSnow = 0;
  for (let j = 0; j < before.length; j += 3) sidewaysSnow += Math.abs(snow.positions[j] - before[j]);
  check(sidewaysSnow > 0, `sneeuw wijkt zijwaarts af (${sidewaysSnow.toFixed(2)} m totaal)`);

  // Rain has drift but no sway, so one particle's sideways step is the same
  // every frame; snow's changes from frame to frame. Per-particle speed
  // variation is deliberate, so compare a single particle over time.
  const rain = new Precipitation(1, 11, { radius: 1000, up: 1000, down: 0 });
  rain.setKind('regen', 1);
  const steps: number[] = [];
  for (let i = 0; i < 20; i++) {
    const beforeX = rain.positions[0];
    rain.step(1 / 60, ORIGIN);
    steps.push(rain.positions[0] - beforeX);
  }
  const spread = Math.max(...steps) - Math.min(...steps);
  check(spread < 1e-6, `regen drijft met een vaste stap, zonder zwaai (${spread.toExponential(1)} spreiding)`);
}

// ---- de box volgt de camera ---------------------------------------------
{
  const p = new Precipitation(100, 9);
  p.setKind('regen', 1);
  p.step(1 / 60, { x: 100, y: 40, z: -50 });
  check(p.center.x === 100 && p.center.y === 40 && p.center.z === -50,
    'de box staat waar de camera staat');
}

// ---- een stilstaande klok verandert niets --------------------------------
{
  const p = new Precipitation(100, 13);
  p.setKind('regen', 1);
  const before = p.positions.slice();
  p.step(0, ORIGIN);
  check(p.positions.every((v, i) => v === before[i]), 'dt = 0 laat de box met rust');
}

// ---- geen NaN, ook niet bij een enorme stap ------------------------------
{
  const p = new Precipitation(100, 17);
  p.setKind('sneeuw', 1);
  p.step(30, { x: 1e6, y: -1e6, z: 0 });
  check(p.positions.every((v) => Number.isFinite(v)), 'een absurde dt geeft geen NaN of oneindig');
}

// ---- de deeltjeslaag raakt de sim niet -----------------------------------
// The whole point of ADR 0005 is that rain is presentation: the sim must be
// bit-identical whether or not anybody is drawing drops. Run the same world
// twice, step a precipitation box along the second one's camera, and compare the
// serialized bytes.
{
  const a = new TerrainSim({ seed: 77, animals: 0, bushes: 0 });
  const b = new TerrainSim({ seed: 77, animals: 0, bushes: 0 });
  const rain = new Precipitation(500, 5);
  for (let i = 0; i < 400; i++) {
    a.applyInput(0, IDLE);
    b.applyInput(0, IDLE);
    a.step(FIXED_DT);
    b.step(FIXED_DT);
    rain.setKind('regen', 1);
    rain.step(FIXED_DT, { x: i * 0.1, y: 20, z: 0 });
  }
  check(a.serialize().every((v, i) => v === b.serialize()[i]),
    'dezelfde wereld met en zonder vallende deeltjes geeft dezelfde bytes');
  check(rain.visible > 0, 'en er vielen echt deeltjes tijdens die run');
}

// The boundary itself: the two files that draw weather may not import game/ at
// all. That is the rule ADR 0005 exists for, and it is checked here rather than
// only in the ADR text because a rule that is not a test slides back.
{
  const here = dirname(fileURLToPath(import.meta.url));
  const drawLayer = readFileSync(join(here, 'precipitation.ts'), 'utf8')
    + readFileSync(join(here, 'render-three.ts'), 'utf8');
  check(!/from '\.\.\/game\//.test(drawLayer),
    'de deeltjeslaag importeert niets uit game/');
}

console.log(failures === 0 ? 'ALLE NEERSLAG-TESTS OK' : `${failures} controle(s) gefaald`);
if (failures > 0) process.exit(1);
