// Adaptieve zichtafstand (#99, #155). Run: node game/view-distance_test.ts
//
// De regel is bewust traag en met hysteresis, en sinds #155 telt hij tijd in
// milliseconden. Deze test pint de grenzen: één langzame frame doet niets, een
// seconde langzaam zakt één niveau, en pas na drie seconden rustig stijgt hij
// weer — ongeacht of dat bij 30 of bij 120 fps gebeurt.

import {
  FAST_MS_TO_RISE, FAST_FRAME_MS, MAX_FRAME_SAMPLE_MS, SLOW_FRAME_MS, SLOW_MS_TO_DROP,
  VIEW_LEVELS, clampLevel, initialViewState, nextViewLevel, viewSpec,
} from './view-distance.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

/** Draai frames van `frameMs` tot er `totalMs` verstreken is. */
function run(state = initialViewState(), frameMs: number, totalMs: number) {
  let current = state;
  const frames = Math.max(1, Math.ceil(totalMs / frameMs));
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
const slow = run(initialViewState(), SLOW_FRAME_MS + 10, SLOW_MS_TO_DROP);
check(slow.level === 1, `na ${SLOW_MS_TO_DROP} ms langzaam zakt hij één niveau`);
const verySlow = run(slow, SLOW_FRAME_MS + 10, SLOW_MS_TO_DROP);
check(verySlow.level === 2, 'en daarna nog één, tot het kortste niveau');
const floor = run(verySlow, SLOW_FRAME_MS + 10, SLOW_MS_TO_DROP * 3);
check(floor.level === 2, 'verder dan kort zakt hij niet');

// ---- het maakt niet uit hoeveel fps de trage machine haalt --------------
const fortyFps = run(initialViewState(), 40, SLOW_MS_TO_DROP);
const tenFps = run(initialViewState(), 100, SLOW_MS_TO_DROP);
check(fortyFps.level === 1 && tenFps.level === 1,
  `na één seconde traag zakt hij bij 25 én bij 10 fps (${fortyFps.level}/${tenFps.level})`);

// ---- snel stijgt, maar pas als het lang rustig is ------------------------
const oneFast = run(initialViewState(), 10, 1);
check(oneFast.level === 0, 'snel op het volle niveau blijft vol');
const rise = run(initialViewState(), 10, FAST_MS_TO_RISE);
check(rise.level === 0, 'op niveau 0 kan hij niet verder omhoog');

const fromShort = run(initialViewState(), SLOW_FRAME_MS + 10, SLOW_MS_TO_DROP * 2);
const almost = run(fromShort, 10, FAST_MS_TO_RISE - 100);
check(almost.level === 2, 'bijna genoeg rust verandert nog niets');
const raised = run(fromShort, 10, FAST_MS_TO_RISE);
check(raised.level === 1, `na ${FAST_MS_TO_RISE} ms rustig stijgt hij één niveau`);
const sixtyFps = run(fromShort, 16, FAST_MS_TO_RISE);
check(sixtyFps.level === 1, 'ook bij 60 fps telt de tijd, niet het aantal beeldjes');

// ---- een gemengd beeld telt niet ----------------------------------------
let mixed = initialViewState();
for (let i = 0; i < 200; i++) mixed = nextViewLevel(mixed, i % 2 === 0 ? 40 : 10);
check(mixed.level === 0, 'afwisselend traag en snel laat het niveau staan');

// ---- onzin- en uitschieter-frame-tijden ---------------------------------
check(run(initialViewState(), Number.NaN, 100).level === 0, 'NaN verandert niets');
check(run(initialViewState(), -5, 100).level === 0, 'negatief telt niet als traag');
// Een tab die lang weg was geeft één enorme frame: die telt als hooguit 250 ms.
const spike = nextViewLevel(initialViewState(), 30_000);
check(spike.level === 0 && spike.slowMs === MAX_FRAME_SAMPLE_MS,
  `een uitschieter telt als ${MAX_FRAME_SAMPLE_MS} ms, niet als 30 s (${spike.slowMs})`);

if (failures) { console.error(`\n${failures} CONTROLE(S) MISLUKT`); process.exit(1); }
console.log('\nALLE ZICHTAFSTAND-CONTROLES OK');
