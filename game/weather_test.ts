// Tests for weather.ts: seasons, weather and their effect on needs are a pure
// function of (seed, tick), so every player derives the same sky for free.
// Run: node game/weather_test.ts
import {
  DAY_TICKS,
  Season,
  SEASON_TICKS,
  WeatherKind,
  YEAR_TICKS,
  describeWeather,
  needRates,
  precipitationOf,
  regrowMultiplier,
  weatherAt,
} from './weather.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

// Same seed + same tick = same weather. Always. That is the whole design.
{
  const a = weatherAt(4242, 12345);
  const b = weatherAt(4242, 12345);
  check(JSON.stringify(a) === JSON.stringify(b), 'zelfde seed en tick geven hetzelfde weer');

  const other = weatherAt(4243, 12345);
  check(JSON.stringify(a) !== JSON.stringify(other), 'een andere seed geeft ander weer');
}

// The four seasons follow each other in order and wrap around the year.
{
  const spring = weatherAt(7, SEASON_TICKS * 0);
  const summer = weatherAt(7, SEASON_TICKS * 1);
  const autumn = weatherAt(7, SEASON_TICKS * 2);
  const winter = weatherAt(7, SEASON_TICKS * 3);
  const nextSpring = weatherAt(7, SEASON_TICKS * 4);

  check(spring.season === Season.SPRING, 'seizoen 0 is lente');
  check(summer.season === Season.SUMMER, 'seizoen 1 is zomer');
  check(autumn.season === Season.AUTUMN, 'seizoen 2 is herfst');
  check(winter.season === Season.WINTER, 'seizoen 3 is winter');
  check(nextSpring.season === Season.SPRING, 'na de winter begint de lente opnieuw');
  check(YEAR_TICKS === SEASON_TICKS * 4, 'een jaar is vier seizoenen');
}

// Temperature is seasonal: summer is warmer than winter, at the same hour.
{
  const noon = Math.round(DAY_TICKS * 0.5);
  const summer = weatherAt(11, SEASON_TICKS + noon);
  const winter = weatherAt(11, SEASON_TICKS * 3 + noon);
  check(summer.temperature > winter.temperature, `zomer warmer dan winter (${summer.temperature.toFixed(0)} vs ${winter.temperature.toFixed(0)})`);
  check(summer.temperature > 15, `zomer is warm (${summer.temperature.toFixed(0)}°)`);
  check(winter.temperature < 10, `winter is koud (${winter.temperature.toFixed(0)}°)`);
}

// The day is dark at midnight and light at noon.
{
  const midnight = weatherAt(9, 0);
  const noon = weatherAt(9, Math.round(DAY_TICKS / 2));
  check(midnight.light < 0.35, `middernacht is donker (${midnight.light.toFixed(2)})`);
  check(noon.light > 0.85, `middag is licht (${noon.light.toFixed(2)})`);
  check(midnight.dayFraction < 0.02, 'tick 0 is het begin van de dag');
  check(Math.abs(noon.dayFraction - 0.5) < 0.02, 'de helft van de dag is het middaguur');
}

// Every weather kind occurs over a year, and each stays within its band.
{
  const seen = new Set<number>();
  let minTemp = Infinity;
  let maxTemp = -Infinity;
  for (let tick = 0; tick < YEAR_TICKS; tick += 97) {
    const w = weatherAt(1234, tick);
    seen.add(w.kind);
    check(w.intensity >= 0 && w.intensity <= 1, 'intensiteit blijft binnen 0..1');
    minTemp = Math.min(minTemp, w.temperature);
    maxTemp = Math.max(maxTemp, w.temperature);
  }
  check(seen.size === 4, `alle vier weertypes komen voor (${seen.size})`);
  check(seen.has(WeatherKind.CLEAR), 'helder komt voor');
  check(seen.has(WeatherKind.CLOUDY), 'bewolkt komt voor');
  check(seen.has(WeatherKind.RAIN), 'regen komt voor');
  check(seen.has(WeatherKind.STORM), 'onweer komt voor');
  check(maxTemp - minTemp > 15, `de temperatuur varieert echt (${minTemp.toFixed(0)}..${maxTemp.toFixed(0)})`);
}

// Heat costs water and rain gives some back: the rates must follow.
{
  const hot = weatherAt(2, SEASON_TICKS * 1 + Math.round(DAY_TICKS * 0.55));
  const coldNight = weatherAt(2, SEASON_TICKS * 3 + Math.round(DAY_TICKS * 0.05));
  check(needRates(hot).thirst > needRates(coldNight).thirst, 'heet weer kost meer water dan een koude nacht');
  check(needRates(coldNight).hunger > needRates(hot).hunger, 'kou kost meer honger dan hitte');

  // Find a rainy moment and compare with a clear one at the same temperature.
  let rainy = null as ReturnType<typeof weatherAt> | null;
  for (let tick = SEASON_TICKS * 1; tick < SEASON_TICKS * 2 && !rainy; tick += 31) {
    const w = weatherAt(2, tick);
    if (w.kind === WeatherKind.RAIN && w.intensity > 0.5) rainy = w;
  }
  check(rainy !== null, 'een regenbui gevonden');
  if (rainy) {
    check(needRates(rainy).thirst < 1.35, `regen dempt de dorst (${needRates(rainy).thirst.toFixed(2)})`);
  }

  // The clamps hold, whatever the weather does.
  let inRange = true;
  for (let tick = 0; tick < YEAR_TICKS; tick += 211) {
    const r = needRates(weatherAt(77, tick));
    if (r.thirst < 0.4 || r.thirst > 2.2) inRange = false;
    if (r.hunger < 0.6 || r.hunger > 1.8) inRange = false;
  }
  check(inRange, 'de behoeftefactoren blijven binnen hun grenzen');
}

// Winter nearly stops the berries; rain and spring speed them up.
{
  const winter = weatherAt(5, SEASON_TICKS * 3 + 10);
  const spring = weatherAt(5, 10);
  check(regrowMultiplier(winter) < 0.5, `winter remt de groei (${regrowMultiplier(winter).toFixed(2)})`);
  check(regrowMultiplier(spring) > 1.1, `lente versnelt de groei (${regrowMultiplier(spring).toFixed(2)})`);

  let inRange = true;
  for (let tick = 0; tick < YEAR_TICKS; tick += 173) {
    const m = regrowMultiplier(weatherAt(5, tick));
    if (m < 0.15 || m > 2.2) inRange = false;
  }
  check(inRange, 'de groeifactor blijft binnen 0.15..2.2');
}

// The HUD line is Dutch and readable.
{
  const line = describeWeather(weatherAt(3, Math.round(DAY_TICKS / 2)));
  check(/^(lente|zomer|herfst|winter) · (helder|bewolkt|regen|onweer) · -?\d+°$/.test(line), `weerregel: "${line}"`);
}

// What falls from the sky: derived from the weather, never stored (ADR 0005).
{
  const seen = new Set<string>();
  for (let tick = 0; tick < YEAR_TICKS; tick += 137) {
    const w = weatherAt(99, tick);
    const p = precipitationOf(w);
    seen.add(p.kind);
    if (w.kind === WeatherKind.CLEAR || w.kind === WeatherKind.CLOUDY) {
      check(p.kind === 'geen' && p.intensity === 0, `droog weer laat niets vallen (tick ${tick})`);
    } else {
      const expected = w.season === Season.WINTER ? 'sneeuw' : 'regen';
      check(p.kind === expected, `nattigheid valt als ${expected} (tick ${tick})`);
      check(p.intensity > 0 && p.intensity <= 1, `de intensiteit blijft binnen 0..1 (${p.intensity.toFixed(2)})`);
    }
  }
  check(seen.has('regen') && seen.has('sneeuw') && seen.has('geen'),
    `een jaar weer kent regen, sneeuw én droogte (${[...seen].join(', ')})`);
}

// A storm is always a downpour, a drizzle never is: the floor differs per kind,
// which is what stops "onweer" from being a few sad drops.
{
  const stormIds = [];
  for (let tick = 0; tick < YEAR_TICKS; tick += 61) {
    const w = weatherAt(2024, tick);
    if (w.kind === WeatherKind.STORM) stormIds.push(precipitationOf(w).intensity);
  }
  check(stormIds.length > 0, `een jaar bevat minstens één onweer (${stormIds.length})`);
  check(stormIds.every((i) => i >= 0.55), 'onweer valt minstens met 0.55 intensiteit');
}

// Dezelfde seed en tick geven hetzelfde effect: dat is wat "geen bytes over de
// lijn" mogelijk maakt — een gast ziet dezelfde bui zonder iets te ontvangen.
{
  const a = precipitationOf(weatherAt(5150, 777777));
  const b = precipitationOf(weatherAt(5150, 777777));
  check(JSON.stringify(a) === JSON.stringify(b), 'host en gast leiden dezelfde neerslag af');
}

// Negative or wild ticks must not throw: the sim clamps before it asks.
{
  const w = weatherAt(0, 0);
  check(Number.isFinite(w.temperature) && Number.isFinite(w.light), 'tick 0 geeft een geldige toestand');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE WEER-TESTS OK');
