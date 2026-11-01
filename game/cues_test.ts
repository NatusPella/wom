// Tests for cues.ts. Run with: node game/cues_test.ts
import { CueWatcher, LAND_MIN_SPEED, STEP_DISTANCE_CM } from './cues.ts';
import type { WatchedPlayer } from './cues.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

function player(over: Partial<WatchedPlayer> = {}): WatchedPlayer {
  return {
    x: 0, y: 470, z: 0, vy: 0, onGround: true, alive: true,
    health: 100, hunger: 0, thirst: 0, ...over,
  };
}

const names = (cues: { name: string }[]) => cues.map((c) => c.name).join(',');

// ---- de eerste meting is stil --------------------------------------------
const w = new CueWatcher();
check(names(w.next(player(), null)) === '', 'de eerste meting levert geen geluid op');

// ---- lopen ---------------------------------------------------------------
check(names(w.next(player({ x: STEP_DISTANCE_CM - 1 }), null)) === '',
  'een klein stukje lopen is nog stil');
check(names(w.next(player({ x: STEP_DISTANCE_CM * 2 - 1 }), null)) === 'step',
  `na ${STEP_DISTANCE_CM} cm klinkt een stap`);
check(names(w.next(player({ x: STEP_DISTANCE_CM * 2 - 1 }), null)) === '',
  'stilstaan is stil');

// Een stap in de lucht bestaat niet.
const air = new CueWatcher();
air.next(player(), null);
check(names(air.next(player({ x: 500, y: 900, onGround: false }), null)) === '',
  'in de lucht wordt niet gelopen');

// ---- springen en landen --------------------------------------------------
const jump = new CueWatcher();
jump.next(player(), null);
const up = jump.next(player({ y: 500, vy: 380, onGround: false }), null);
check(names(up) === 'jump', `omhoog van de grond is een sprong (${names(up)})`);

const falling = jump.next(player({ y: 520, vy: -300, onGround: false }), null);
check(names(falling) === '', 'vallen zelf is stil');

const landed = jump.next(player({ y: 470, vy: 0, onGround: true }), null);
check(names(landed) === 'land', `neerkomen is een landing (${names(landed)})`);

// Een klein hoogteverschil mag geen dreun zijn: eerst rustig dalen.
const soft = new CueWatcher();
soft.next(player(), null);
soft.next(player({ y: 460, vy: -50, onGround: false }), null);
check(names(soft.next(player({ y: 455, vy: 0, onGround: true }), null)) === '',
  'zachtjes een treetje af is geen landing');
check(LAND_MIN_SPEED > 50, 'de landingsdrempel is hoger dan een treetje');

// Teleporteren omhoog is geen sprong: alleen een sprong begint met snelheid.
const teleport = new CueWatcher();
teleport.next(player(), null);
check(names(teleport.next(player({ y: 900, vy: 0, onGround: false }), null)) === '',
  'zonder sprongsnelheid is omhoog gaan geen sprong');

// ---- behoeften -----------------------------------------------------------
const needs = new CueWatcher();
needs.next(player({ thirst: 500, hunger: 500 }), null);
check(names(needs.next(player({ thirst: 400, hunger: 500 }), null)) === 'drink',
  'dorst die daalt is drinken');
check(names(needs.next(player({ thirst: 400, hunger: 420 }), null)) === 'eat',
  'honger die daalt is eten');
check(names(needs.next(player({ thirst: 420, hunger: 450 }), null)) === '',
  'een behoefte die stijgt maakt geen geluid');

// ---- pijn, dood en herleven ---------------------------------------------
const harm = new CueWatcher();
harm.next(player(), null);
check(names(harm.next(player({ health: 99 }), null)) === 'hurt', 'levensverlies doet pijn');

const death = new CueWatcher();
death.next(player({ health: 1 }), null);
const died = death.next(player({ health: 0, alive: false }), null);
check(names(died) === 'die', `dood gaan klinkt als dood (${names(died)})`);
check(names(death.next(player({ alive: false, health: 0 }), null)) === '',
  'dood blijven is stil');

const back = new CueWatcher();
back.next(player({ alive: false, health: 0 }), null);
const reborn = back.next(player({ health: 100, alive: true }), null);
check(names(reborn) === 'respawn', `herleven klinkt als herleven (${names(reborn)})`);

// Een dode speler die "beweegt" (door een snapshot) maakt geen stapgeluid.
const ghost = new CueWatcher();
ghost.next(player(), null);
ghost.next(player({ alive: false, health: 0 }), null);
check(names(ghost.next(player({ alive: false, health: 0, x: 900 }), null)) === '',
  'een dode speler loopt niet hoorbaar rond');

// ---- reset() -------------------------------------------------------------
const resetting = new CueWatcher();
resetting.next(player(), null);
resetting.reset();
check(names(resetting.next(player({ x: 5000 }), null)) === '',
  'na reset() is de eerste meting weer stil');

if (failures > 0) {
  console.error(`\n${failures} cue-check(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE CUE-TESTS OK');
