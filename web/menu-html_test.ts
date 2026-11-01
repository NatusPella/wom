// The menu is the one screen with no test of its own: main.ts reaches into it by
// id, and a renamed id silently turns a feature into "nothing happens" - the
// early return in paintMenuWeather is exactly the kind of thing that fails
// quietly. This reads index.html and checks the contract main.ts relies on, for
// the sky in the menu (#19) and the particle control (#20).
//
// Run: node web/menu-html_test.ts

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PARTICLE_LABELS, PARTICLE_LEVELS } from './particles-setting.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const here = dirname(fileURLToPath(import.meta.url));
const html = readFileSync(join(here, 'index.html'), 'utf8');
const main = readFileSync(join(here, 'main.ts'), 'utf8');

// ---- #19: the menu's sky ------------------------------------------------

for (const id of ['menu-weather', 'menu-weather-line', 'menu-weather-note', 'menu-weather-why']) {
  check(html.includes(`id="${id}"`), `index.html heeft #${id}`);
  check(main.includes(`'${id}'`), `main.ts vraagt naar #${id}`);
}
check(/id="menu-weather"[^>]*hidden/.test(html),
  'de weerregel staat verborgen tot er iets te zeggen valt');
// The explanation is its own line, so a screen reader reads two sentences and the
// line itself never repeats the "kou: ..." text (#18).
check(main.includes('whyEl.textContent = sky.why'),
  'main.ts zet de uitleg op zijn eigen regel');
check(!/lineEl\.textContent = menuSkyText/.test(main),
  'en plakt hem niet achter de regel zelf');

// ---- #20: the particle control ------------------------------------------

check(html.includes('id="particles"'), 'index.html heeft #particles');
check(main.includes("'particles'"), 'main.ts leest #particles');

// Every level is offered exactly once, and the visible text is Dutch and comes
// from the same table the rest of the code uses, so the menu can never show a
// level the renderer does not know.
for (const level of PARTICLE_LEVELS) {
  const option = new RegExp(`<option value="${level}"\\s*>([^<]+)</option>`).exec(html);
  check(option !== null, `de keuzelijst biedt "${level}" aan`);
  if (!option) continue;
  check(option[1].trim() === PARTICLE_LABELS[level],
    `de tekst bij "${level}" komt uit PARTICLE_LABELS ("${option[1].trim()}")`);
}
const optionCount = [...html.matchAll(/<option value="(uit|minder|vol)"/g)].length;
check(optionCount === PARTICLE_LEVELS.length, `precies drie standen, geen vierde (${optionCount})`);

// ---- the knob is separate from the presets ------------------------------

// The level is a per-machine choice, deliberately not a field of the engine's
// QualityPreset: that type must stay world-agnostic (ADR 0005).
check(!readFileSync(join(here, '..', 'engine', 'quality.ts'), 'utf8').includes('precipitation'),
  'de engine-presets noemen geen weer, dat blijft in web/');

// ---- player-facing text is Dutch and promises the right thing -----------

check(/Neerslag/.test(html), 'het menu zegt "Neerslag", niet "Particles"');
check(/het weer zelf blijft hetzelfde/i.test(html),
  'de uitleg zegt dat de knop het weer niet verandert');
check(!/particles<\/summary>/i.test(html), 'en gebruikt geen Engels opschrift');

if (failures > 0) {
  console.error(`\n${failures} controle(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE MENU-HTML-CONTROLES OK');
