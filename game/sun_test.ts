// Tests for sun.ts: the sky is a pure function of the weather the sim derived,
// so every player sees the same evening without anything crossing the wire.
// What is worth testing headless: the sun really moves, the sky never jumps, and
// a storm greys it out instead of doing something unrelated.
// Run: node game/sun_test.ts

import {
  MIN_LIGHT_HEIGHT,
  clarityOf,
  isDay,
  lightDirection,
  skyColour,
  skyLookAt,
  sunDirection,
  sunHeight,
  sunlightColour,
  warmth,
} from './sun.ts';
import { WeatherKind, weatherAt } from './weather.ts';

let failures = 0;
function check(cond: boolean, msg: string): void {
  if (!cond) console.error('FAIL:', msg);
  else console.log('ok:', msg);
  if (!cond) failures++;
}

function near(a: number, b: number, eps: number): boolean {
  return Math.abs(a - b) <= eps;
}

// ---- the sun is where the hour says it is --------------------------------
{
  check(near(sunHeight(0.5), 1, 1e-9), 'om 12:00 staat de zon op zijn hoogst');
  check(near(sunHeight(0), -1, 1e-9), 'om 00:00 staat hij op zijn laagst');
  check(near(sunHeight(0.25), 0, 1e-9), 'om 06:00 staat hij op de horizon');
  check(near(sunHeight(0.75), 0, 1e-9), 'om 18:00 weer op de horizon');
  check(isDay(0.5) && !isDay(0), 'overdag is het dag, middernacht niet');
  check(isDay(0.3) && !isDay(0.8), 'rond zonsopkomst dag, in de nacht niet');
}

// ---- and it really travels east -> west ----------------------------------
{
  const morning = sunDirection(0.3);
  const noon = sunDirection(0.5);
  const evening = sunDirection(0.7);
  check(morning.x > 0.5, `de ochtendzon staat in het oosten (${morning.x.toFixed(2)})`);
  check(near(noon.x, 0, 1e-9), 'om 12:00 staat hij recht boven');
  check(evening.x < -0.5, `de avondzon staat in het westen (${evening.x.toFixed(2)})`);
  check(morning.x > noon.x && noon.x > evening.x, 'de richting draait van oost naar west');
  // A unit vector, otherwise the light would change strength with the hour.
  for (const f of [0, 0.2, 0.5, 0.8]) {
    const d = sunDirection(f);
    check(near(Math.hypot(d.x, d.y, d.z), 1, 1e-9), `de richting is een eenheidsvector (${f})`);
  }
}

// ---- the light never comes from below, and stays a unit vector -----------
{
  // Every tenth of a degree matters here: the first version clamped y and then
  // normalised, which put y back at 0.0797 - under its own floor - so the
  // renderer clamped again and the vector stopped being a unit vector.
  for (let i = 0; i <= 200; i++) {
    const f = i / 200;
    const d = lightDirection(f);
    check(near(Math.hypot(d.x, d.y, d.z), 1, 1e-9),
      `de lichtrichting is een eenheidsvector over de hele dag (${f.toFixed(3)})`);
  }
  for (const f of [0, 0.02, 0.1, 0.25, 0.5, 0.75, 0.9, 0.98]) {
    const d = lightDirection(f);
    check(d.y >= MIN_LIGHT_HEIGHT - 1e-12,
      `het licht komt nooit van onderen of te laag (${f}, y=${d.y.toFixed(4)})`);
  }
  // At noon the light comes from straight above; near the horizon it still comes
  // from the east or the west, so the shadows keep swinging instead of sticking.
  check(lightDirection(0.5).x > -0.05 && lightDirection(0.5).x < 0.05, 'om 12:00 staat het licht boven');
  check(lightDirection(0.1).x > 0.5, 'rond zonsopkomst komt het licht uit het oosten');
  check(lightDirection(0.9).x < -0.5, 'en rond zonsondergang uit het westen');
}

// ---- warmth: orange at the horizon, white at noon -------------------------
{
  check(near(warmth(0.5), 0, 1e-9), 'om 12:00 is het licht niet warm');
  check(warmth(0.02) > 0.9, `rond zonsondergang is het warm (${warmth(0.02).toFixed(2)})`);
  const noon = sunlightColour(0.5, 1);
  const dusk = sunlightColour(0.01, 1);
  check(dusk[0] > dusk[2] + 0.3, 'avondlicht is roder dan blauw');
  check(noon[2] > 0.8 && near(noon[0], 1, 1e-9), 'middaglicht is vrijwel wit');
}

// ---- the sky: deep blue at night, warm at dusk, blue by day --------------
{
  const night = skyColour(0);
  const dusk = skyColour(0.25);
  const day = skyColour(0.5);
  check(night[2] > night[0] * 2, `nacht is diep blauw (${night.join(', ')})`);
  check(dusk[0] > night[0] + 0.3, 'de schemering is warmer dan de nacht');
  check(day[2] > day[0], 'overdag is de hemel blauw');
  check(day[0] + day[1] + day[2] > night[0] + night[1] + night[2] + 1, 'overdag is het veel lichter');
}

// ---- no jumps: the sky must not pop while the clock ticks ----------------
{
  // A whole day in one-minute steps: neighbouring minutes differ by a little,
  // never by a lot. 45 minutes per weather block means the weather itself can
  // change between two samples, so the bound is a wash-out, not a hiccup.
  let previous = skyColour(0);
  let worst = 0;
  let worstAt = 0;
  for (let minute = 1; minute <= 1440; minute++) {
    const next = skyColour(minute / 1440);
    const d = Math.abs(next[0] - previous[0]) + Math.abs(next[1] - previous[1]) + Math.abs(next[2] - previous[2]);
    if (d > worst) { worst = d; worstAt = minute; }
    previous = next;
  }
  check(worst < 0.06, `de hemelkleur springt nergens (grootste stap ${worst.toFixed(4)} om minuut ${worstAt})`);
}

// ---- weather greys the sky out and dims the light ------------------------
{
  check(near(clarityOf(WeatherKind.CLEAR, 1), 1, 1e-9), 'bij helder weer komt al het licht door');
  check(clarityOf(WeatherKind.STORM, 1) < clarityOf(WeatherKind.RAIN, 1), 'onweer is donkerder dan regen');
  check(clarityOf(WeatherKind.RAIN, 1) < clarityOf(WeatherKind.CLOUDY, 1), 'regen is donkerder dan bewolkt');
  // Monotone in intensity: harder weather is never brighter.
  for (const kind of [WeatherKind.CLOUDY, WeatherKind.RAIN, WeatherKind.STORM]) {
    let previous = 2;
    for (let i = 0; i <= 10; i++) {
      const c = clarityOf(kind, i / 10);
      check(c <= previous + 1e-9, `meer ${kind} is nooit helderder (${i / 10})`);
      previous = c;
    }
  }
}

// ---- the whole look is derived, and stays usable all day -----------------
{
  // Every minute of a day: the colour must stay in range and the sky must never
  // get *brighter* than the clear sky at the same hour, whatever the weather is
  // doing (a raincloud that lightens the world is the bug this caught).
  for (let minute = 0; minute <= 1440; minute += 5) {
    const tick = minute * 60;
    const weather = weatherAt(1337, tick);
    const look = skyLookAt(weather);
    const clear = skyLookAt({ ...weather, kind: WeatherKind.CLEAR, intensity: 1 });
    check(look.sky.every((v) => v >= 0 && v <= 1), `hemelkleur blijft in bereik (minuut ${minute})`);
    check(look.colour.every((v) => v >= 0 && v <= 1), `zonkleur blijft in bereik (minuut ${minute})`);
    if (weather.kind !== WeatherKind.CLEAR) {
      const wet = (look.sky[0] + look.sky[1] + look.sky[2]) / 3;
      const dry = (clear.sky[0] + clear.sky[1] + clear.sky[2]) / 3;
      check(wet <= dry + 0.02, `${weather.kind} maakt de hemel niet helderder (minuut ${minute})`);
    }
  }
}

// ---- a storm at noon is grey, not blue -----------------------------------
{
  // Same hour, so only the weather differs: any difference is the weather's.
  const noon = { ...weatherAt(4242, 0), dayFraction: 0.5 };
  const stormLook = skyLookAt({ ...noon, kind: WeatherKind.STORM, intensity: 1 });
  const clearLook = skyLookAt({ ...noon, kind: WeatherKind.CLEAR, intensity: 1 });
  const grey = stormLook.sky;
  const blue = clearLook.sky;
  check(Math.abs(grey[0] - grey[2]) < Math.abs(blue[0] - blue[2]), 'onweer trekt de kleur naar grijs');
  check(stormLook.clarity < clearLook.clarity, 'en laat minder licht door');
  check(grey[2] < blue[2] - 0.1, `een onweershemel is minder blauw (${grey[2].toFixed(2)} vs ${blue[2].toFixed(2)})`);
  // Never brighter: a grey wash must not add light.
  check(
    (grey[0] + grey[1] + grey[2]) / 3 < (blue[0] + blue[1] + blue[2]) / 3,
    'een onweershemel is gemiddeld donkerder dan een heldere',
  );
}

if (failures > 0) {
  console.error(`${failures} controle(s) gefaald`);
  process.exit(1);
}
console.log('alle zon-controles ok');
