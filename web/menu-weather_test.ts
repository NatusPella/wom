// Tests for menu-weather.ts: the start menu shows the sky of the world that is
// about to load, and it shows it with the HUD's own words (#19).
// Run: node web/menu-weather_test.ts
import { TerrainSim } from '../game/sim.ts';
import {
  SEASON_NAMES, WEATHER_NAMES, describeWeather, needExplanation, weatherAt,
} from '../game/weather.ts';
import { GUEST_WEATHER_NOTE, liveSky, ownerSky } from './menu-weather.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const SEED = 1337;
const SEASON_WORDS = Object.values(SEASON_NAMES);
const WEATHER_WORDS = Object.values(WEATHER_NAMES);

// ---- no second source of truth ------------------------------------------

// The menu line is literally the HUD's line for the same moment.
{
  let mismatches = 0;
  for (let tick = 0; tick < 400000; tick += 7919) {
    const sky = ownerSky(SEED, tick, 'nieuw');
    if (sky.line !== describeWeather(weatherAt(SEED, tick))) mismatches++;
    if (sky.why !== needExplanation(weatherAt(SEED, tick))) mismatches++;
  }
  check(mismatches === 0, `menu en HUD zeggen hetzelfde op elk moment (${mismatches} verschillen)`);
}

// After loading a save, the HUD line equals the menu line for the saved tick.
// This is the one that would break if the menu grew its own weather model.
{
  const world = new TerrainSim({ seed: SEED, animals: 0, bushes: 0 });
  for (let i = 0; i < 3000; i++) world.step(1 / 30);
  const restored = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  restored.deserialize(world.serialize());

  const sky = ownerSky(SEED, restored.tick, 'save');
  check(sky.line === describeWeather(restored.weather),
    `na het laden toont het menu het weer dat de HUD toont ("${sky.line}")`);
  check(sky.why === needExplanation(restored.weather), 'en dezelfde uitleg');
}

// ---- Dutch words, from the existing lists -------------------------------

{
  const sky = ownerSky(SEED, 0, 'nieuw');
  const hasSeason = SEASON_WORDS.some((name) => sky.line.includes(name));
  const hasWeather = WEATHER_WORDS.some((name) => sky.line.includes(name));
  check(hasSeason, `de regel noemt een seizoen uit SEASON_NAMES ("${sky.line}")`);
  check(hasWeather, 'en een weertype uit WEATHER_NAMES');
  check(sky.line.endsWith('\u00b0'), 'en eindigt met de temperatuur in graden');
  check(!/[a-z]+\.\s/.test(sky.line), 'de regel is geen Engels zinssnede');
}

// A world that is already running: the menu must speak about that world, not
// about the save on disk (which lags by an autosave) and not about this page's
// seed (a guest would then describe a world it is not standing in).
{
  const world = new TerrainSim({ seed: SEED, animals: 0, bushes: 0 });
  for (let i = 0; i < 5000; i++) world.step(1 / 30);

  const live = liveSky(world.weather);
  check(live.source === 'nu', `een lopende wereld draagt zijn eigen bron (${live.source})`);
  check(live.line === describeWeather(world.weather), `en de regel van de HUD ("${live.line}")`);
  check(live.why === needExplanation(world.weather), 'en dezelfde uitleg');
  check(live.line === ownerSky(SEED, world.tick, 'nu').line,
    'en voor de eigen wereld komt dat op hetzelfde neer als de tick zelf');
}

// ---- which world is being previewed -------------------------------------

{
  const fresh = ownerSky(SEED, 0, 'nieuw');
  const continued = ownerSky(SEED, 300000, 'save');
  check(fresh.note !== continued.note, 'een nieuwe wereld en een hervatte wereld zeggen iets anders');
  check(/nieuwe wereld/.test(fresh.note), `nieuw: "${fresh.note}"`);
  check(/verder/.test(continued.note), `hervat: "${continued.note}"`);

  // The menu can also be opened over a world that is already running (Escape).
  // That moment has its own words: "je gaat verder waar je was" would be a lie
  // when the world never stopped.
  const live = ownerSky(SEED, 300000, 'nu');
  check(live.note !== continued.note, 'een lopende wereld zegt iets anders dan een opgeslagen wereld');
  check(/nu/.test(live.note), `nu: "${live.note}"`);
  check(live.line === continued.line, 'maar dezelfde tick geeft dezelfde regel');

  // A negative or fractional tick is something the sim never produces, but the
  // menu runs before the world exists, so it must not throw or drift.
  check(ownerSky(SEED, -50, 'nieuw').line === ownerSky(SEED, 0, 'nieuw').line,
    'een negatieve tick valt terug op het begin');
  check(ownerSky(SEED, 1234.7, 'nieuw').line === ownerSky(SEED, 1234, 'nieuw').line,
    'een gebroken tick wordt naar beneden afgerond');
}

// ---- the guest note promises nothing it cannot know ---------------------

{
  check(/host/.test(GUEST_WEATHER_NOTE), 'de gastregel noemt de host als bron');
  const claimsAWeather = SEASON_WORDS.some((name) => GUEST_WEATHER_NOTE.includes(name))
    || WEATHER_WORDS.some((name) => GUEST_WEATHER_NOTE.includes(name));
  check(!claimsAWeather, 'maar voorspelt geen seizoen of weer dat de host nog niet gestuurd heeft');
  check(GUEST_WEATHER_NOTE.length < 200, `de regel blijft kort genoeg om te lezen (${GUEST_WEATHER_NOTE.length})`);
}

// ---- one sentence for assistive tech ------------------------------------

// The two lines the menu shows are read as two sentences by a screen reader,
// which is the same information menuSkyText used to glue together. What matters
// is that the explanation never contradicts the line above it.
{
  const withWhy = ownerSky(SEED, 129641, 'nieuw');
  check(withWhy.why === null || !withWhy.line.includes(withWhy.why!),
    'de uitleg herhaalt de regel niet (hij staat op zijn eigen regel)');
  check(withWhy.line.length > 0, 'en de regel zelf is nooit leeg');
}

// ---- determinism --------------------------------------------------------

{
  const a = ownerSky(SEED, 424242, 'nieuw');
  const b = ownerSky(SEED, 424242, 'nieuw');
  check(JSON.stringify(a) === JSON.stringify(b), 'zelfde seed en tick geven hetzelfde menu');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE MENU-WEER-TESTS OK');
