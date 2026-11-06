// Adaptieve zichtafstand (#99). Run: node game/view-distance_test.ts
//
// De regel is bewust traag en met hysteresis. Deze test pint de grenzen: één
// langzame frame doet niets, een seconde langzaam zakt één niveau, en pas na
// drie seconden rustig stijgt hij weer. Zo kan de wereld niet flikkeren.

import {
  FAST_SAMPLES_TO_RISE, SLOW_FRAME_MS, SLOW_SAMPLES_TO_DROP, VIEW_LEVELS,
  clampLevel, initialViewState, nextViewLevel, viewSpec,
} from './view-distance.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

function run(state = initialViewState(), frameMs: number, frames: number) {
  let current = state;
  for (let i = 0; i < frames; i++) current = nextViewLevel(current, frameMs);
  return current;
}

// ---- de niveaus ----------------------------------------------------------
check(VIEW_LEVELS.length === 3, `drie niveaus (${VIEW_LEVELS.length})`);
check(viewSpec(0).name === 'vol' && viewSpec(1).name === 'ver' && viewSpec(2).name === 'kort',
  'vol, ver en kort');
check(viewSpec(0).nearM > viewSpec(1).nearM && viewSpec(1).nearM > viewSpec(2).nearM,
  'hoe hoger het niveau, hoe dichterbij het volle detail begint');
check(viewSpec(0).maxChunkM === Infinity && viewSpec(2).maxChunkM < viewSpec(1).maxChunkM,
  'kort tekent ook minder ver dan ver');
check(clampLevel(-5) === 0 && clampLevel(99) === 2, 'het niveau wordt geklemd');
check(viewSpec(99).name === 'kort', 'en viewSpec klemt mee');

// ---- traag zakt, maar niet meteen ---------------------------------------
const oneSlow = run(initialViewState(), SLOW_FRAME_MS + 10, 1);
check(oneSlow.level === 0, 'één langzame frame laat de wereld niet krimpen');
const slow = run(initialViewState(), SLOW_FRAME_MS + 10, SLOW_SAMPLES_TO_DROP);
check(slow.level === 1, `na ${SLOW_SAMPLES_TO_DROP} langzame frames zakt hij één niveau`);
const verySlow = run(slow, SLOW_FRAME_MS + 10, SLOW_SAMPLES_TO_DROP);
check(verySlow.level === 2, 'en daarna nog één, tot het kortste niveau');
const floor = run(verySlow, SLOW_FRAME_MS + 10, SLOW_SAMPLES_TO_DROP * 3);
check(floor.level === 2, 'verder dan kort zakt hij niet');

// ---- snel stijgt, maar pas als het lang rustig is ------------------------
const oneFast = run(initialViewState(), 10, 1);
check(oneFast.level === 0, 'snel op het volle niveau blijft vol');
const rise = run(initialViewState(), 10, FAST_SAMPLES_TO_RISE);
check(rise.level === 0, 'op niveau 0 kan hij niet verder omhoog');

const fromShort = run(initialViewState(), SLOW_FRAME_MS + 10, SLOW_SAMPLES_TO_DROP * 2);
const almost = run(fromShort, 10, FAST_SAMPLES_TO_RISE - 1);
check(almost.level === 2, 'bijna genoeg snelle frames verandert nog niets');
const raised = run(fromShort, 10, FAST_SAMPLES_TO_RISE);
check(raised.level === 1, `na ${FAST_SAMPLES_TO_RISE} snelle frames stijgt hij één niveau`);

// ---- een gemengd beeld telt niet ----------------------------------------
let mixed = initialViewState();
for (let i = 0; i < SLOW_SAMPLES_TO_DROP * 2; i++) {
  mixed = nextViewLevel(mixed, i % 2 === 0 ? 40 : 10);
}
check(mixed.level === 0, 'afwisselend traag en snel laat het niveau staan');

// ---- onzin-frame-tijden ------------------------------------------------
check(run(initialViewState(), Number.NaN, 100).level === 0, 'NaN verandert niets');
check(run(initialViewState(), Infinity, 100).level === 0, 'Infinity is geen bruikbare meting en verandert niets');
check(run(initialViewState(), -5, 100).level === 0, 'negatief telt niet als traag');

if (failures) { console.error(`\n${failures} CONTROLE(S) MISLUKT`); process.exit(1); }
console.log('\nALLE ZICHTAFSTAND-CONTROLES OK');

