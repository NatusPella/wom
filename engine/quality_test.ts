// Tests for quality.ts. Run with: node engine/quality_test.ts
import { PRESETS, choosePreset } from './quality.ts';
import type { QualityPreset } from './quality.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const NAMES = ['laag', 'middel', 'vlot', 'hoog'];
const DRAW_DISTANCES = ['kort', 'normaal', 'heelver'];

// All four presets exist and are complete.
for (const name of NAMES) {
  const p: QualityPreset | undefined = PRESETS[name];
  check(!!p, `preset "${name}" exists`);
  if (!p) continue;
  check(p.name === name, `preset "${name}" has its own name`);
  check(typeof p.shadows === 'boolean', `preset "${name}" has boolean shadows`);
  check(typeof p.autoResolution === 'boolean', `preset "${name}" has boolean autoResolution`);
  check(typeof p.resolution === 'number', `preset "${name}" has numeric resolution`);
  check(p.resolution >= 0.5 && p.resolution <= 1, `preset "${name}" resolution in [0.5, 1] (${p.resolution})`);
  check(DRAW_DISTANCES.includes(p.drawDistance), `preset "${name}" has a valid drawDistance (${p.drawDistance})`);
}

check(Object.keys(PRESETS).length === 4, 'exactly four presets');
check(new Set(NAMES.map((n) => PRESETS[n]?.name)).size === 4, 'preset names are unique');

// The values from the brief.
check(PRESETS.laag.shadows === false && PRESETS.laag.drawDistance === 'kort'
  && PRESETS.laag.resolution === 0.75 && PRESETS.laag.autoResolution === true,
  'laag: no shadows, kort, 0.75, auto');
check(PRESETS.middel.shadows === true && PRESETS.middel.drawDistance === 'normaal'
  && PRESETS.middel.resolution === 1 && PRESETS.middel.autoResolution === true,
  'middel: shadows, normaal, 1, auto');
check(PRESETS.vlot.shadows === true && PRESETS.vlot.drawDistance === 'kort'
  && PRESETS.vlot.resolution === 1 && PRESETS.vlot.autoResolution === true,
  'vlot: shadows, kort, 1, auto');
check(PRESETS.hoog.shadows === true && PRESETS.hoog.drawDistance === 'heelver'
  && PRESETS.hoog.resolution === 1 && PRESETS.hoog.autoResolution === true,
  'hoog: shadows, heelver, 1, auto');

// GPU tier -> preset name.
const EXPECTED: Array<['low' | 'mid' | 'high', string]> = [
  ['low', 'laag'],
  ['mid', 'middel'],
  ['high', 'hoog'],
];
for (const [tier, name] of EXPECTED) {
  const picked = choosePreset(tier);
  check(picked === name, `choosePreset("${tier}") === "${name}"`);
  check(Object.prototype.hasOwnProperty.call(PRESETS, picked), `choosePreset("${tier}") returns a known preset`);
}

// A lighter tier never yields a heavier draw distance than a heavier tier.
const ORDER = ['kort', 'normaal', 'heelver'];
const rankOf = (tier: 'low' | 'mid' | 'high') => {
  const name = choosePreset(tier);
  return ORDER.indexOf(PRESETS[name].drawDistance);
};
check(rankOf('low') <= rankOf('mid') && rankOf('mid') <= rankOf('high'), 'draw distance never grows with a lower tier');

console.log(failures === 0 ? 'ALLE TESTS OK' : `${failures} TEST(S) GEFAALD`);
process.exit(failures === 0 ? 0 : 1);
