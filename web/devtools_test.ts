// engine/devflags.ts and engine/a11y.ts were tested but never used by the app,
// so "dev-tools and a11y are usable while running" was not actually true. This
// covers the glue in web/devtools.ts.
//
// Run: node web/devtools_test.ts

import { a11yClasses } from '../engine/a11y.ts';
import { a11yFromPreferences, applyA11y, devReadout, wantsDevOverlay } from './devtools.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

function fakeTarget() {
  const attrs = new Map<string, string>();
  return {
    className: 'app',
    attrs,
    setAttribute: (k: string, v: string) => void attrs.set(k, v),
    style: { setProperty: () => {} },
  };
}

const stats = (frameMs: number, tick = 10) => ({
  frames: 100, tick, renderables: 28, frameMs, seed: 1337, slot: 0,
});

// No flag means no overlay: the game must not grow a debug readout for players.
{
  check(wantsDevOverlay('?mode=solo') === false, 'zonder ?dev is er geen paneel');
  check(devReadout('?mode=solo') === null, 'en ook geen readout');
  check(devReadout('?perf') !== null && wantsDevOverlay('?perf'), '?perf maakt een paneel');
  check(devReadout('?dev') !== null && wantsDevOverlay('?dev'), '?dev maakt een paneel');
}

// The readout has to actually say something, and change when the numbers do.
{
  const panel = devReadout('?dev')!;
  const first = panel.update(stats(16));
  check(/tick 10/.test(first), `het paneel toont de tick (${first})`);
  check(/seed 1337/.test(first), 'het paneel toont de seed');
  check(/slot 0/.test(first), 'het paneel toont het slot');

  const second = panel.update(stats(16, 11));
  check(second !== first && /tick 11/.test(second), 'het paneel volgt de tick');

  // The frame time is smoothed, so an unchanged input still converges for a
  // while and then settles: that settled state is what lets the caller skip
  // writing to the DOM every frame.
  let last = '';
  for (let i = 0; i < 200; i++) last = panel.update(stats(16, 11));
  let settledChanges = 0;
  for (let i = 0; i < 60; i++) if (panel.update(stats(16, 11)) !== last) settledChanges++;
  check(settledChanges === 0, `na het instellen verandert de tekst niet meer (${last})`);
}

// ?perf is a smaller readout focused on frame time.
{
  const panel = devReadout('?perf')!;
  const text = panel.update(stats(16));
  check(/fps/.test(text) && /ms/.test(text), `?perf toont fps en ms (${text})`);
  check(!/seed/.test(text), '?perf laat de seed weg');
}

// Frame time is smoothed, so one bad frame does not make the number useless.
{
  const panel = devReadout('?perf')!;
  for (let i = 0; i < 30; i++) panel.update(stats(16));
  const afterOneSpike = panel.update(stats(200));
  const fps = Number(/fps (\d+)/.exec(afterOneSpike)![1]);
  check(fps > 20, `één uitschieter van 200 ms zet de fps niet op zijn kop (${fps})`);
}

// The perf line shows the particle count (#20), because that number is the
// difference the quality knob makes. Without it, "?perf" cannot show anything.
{
  const panel = devReadout('?perf')!;
  const withParticles = panel.update({ ...stats(16), particles: 4000 });
  check(/4000 deeltjes/.test(withParticles), `?perf toont het aantal deeltjes (${withParticles})`);
  const off = panel.update({ ...stats(16), particles: 0 });
  check(/0 deeltjes/.test(off), `en ziet het als de stand op uit staat (${off})`);
  // A caller that does not know the number must not get a stray "undefined".
  const unknown = panel.update(stats(16));
  check(!/deeltjes/.test(unknown) && !/undefined/.test(unknown),
    `zonder deeltjegetal blijft de regel schoon (${unknown})`);
}

// A11y classes end up on the root element, and the attributes are set.
{
  const target = fakeTarget();
  applyA11y(target, { subtitleScale: 1.5, colorBlind: 'deuteranopia', reducedMotion: true });
  for (const cls of a11yClasses({ subtitleScale: 1.5, colorBlind: 'deuteranopia', reducedMotion: true })) {
    check(target.className.split(' ').includes(cls), `de klasse ${cls} staat op het root-element`);
  }
  check(target.className.includes('app'), 'de bestaande klassen blijven staan');
  check(target.attrs.get('data-a11y-motion') === 'reduced', 'de bewegingsvoorkeur staat als attribuut');
  check(target.attrs.get('data-a11y-colour') === 'deuteranopia', 'de kleurenblind-modus staat als attribuut');
}

// The OS preference wins: a player who asked for less motion gets it without
// finding a settings screen.
{
  const cfg = a11yFromPreferences(true);
  check(cfg.reducedMotion === true, 'prefers-reduced-motion wordt overgenomen');
  const off = a11yFromPreferences(false, { subtitleScale: 2 });
  check(off.reducedMotion === false && off.subtitleScale === 2, 'opgeslagen voorkeuren blijven werken');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE DEVTOOLS-TESTS OK');
