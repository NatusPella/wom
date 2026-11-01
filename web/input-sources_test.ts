// Gamepad, touch and rebinding: the parts of epic #3 that were promised but
// never wired. Run: node web/input-sources_test.ts

import { InputState } from '../engine/input.ts';
import type { Storage } from '../engine/save.ts';
import {
  defaultBindings, isSyntheticKey, loadBindings, pollGamepad, rebindKey,
  saveBindings, stickVector, axisPressed, applyStick, releaseTouch,
} from './input-sources.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

class MemoryStorage implements Storage {
  map = new Map<string, string>();
  get(k: string) { return this.map.get(k) ?? null; }
  set(k: string, v: string) { this.map.set(k, v); }
  remove(k: string) { this.map.delete(k); }
}

const pad = (axes: number[], pressed: number[] = []) => ({
  axes,
  buttons: Array.from({ length: 16 }, (_, i) => ({ pressed: pressed.includes(i) })),
});

// ---- deadzone -------------------------------------------------------------
{
  check(axisPressed(0.5, 1), 'een stick die ver genoeg uitwijkt telt als ingedrukt');
  check(!axisPressed(0.1, 1), 'een stick die nauwelijks uitwijkt telt niet');
  check(!axisPressed(0.5, -1), 'de andere richting telt niet mee');
  check(!axisPressed(0.22, 1), 'precies op de deadzone is nog niets');
}

// ---- gamepad --------------------------------------------------------------
{
  const input = new InputState(defaultBindings());
  pollGamepad(input, pad([0, -1]));
  check(input.isDown('forward'), 'linkerstick omhoog laat de speler vooruit lopen');
  check(!input.isDown('back'), 'en niet achteruit');

  pollGamepad(input, pad([1, 0]));
  check(input.isDown('right') && !input.isDown('forward'), 'stick naar rechts stuurt alleen rechts');

  pollGamepad(input, pad([0, 0], [0]));
  check(input.isDown('jump'), 'de A-knop springt');
  input.endFrame();
  check(!input.wasPressed('jump'), 'de knop-edge is na endFrame weg');

  pollGamepad(input, pad([0, 0], [2]));
  check(input.isDown('use') && !input.isDown('jump'), 'de X-knop gebruikt');
}

// A pad that disconnects while the stick is pushed must not leave the player
// walking forever.
{
  const input = new InputState(defaultBindings());
  pollGamepad(input, pad([1, 0]));
  check(input.isDown('right'), 'de stick loopt');
  pollGamepad(input, null);
  check(!input.isDown('right'), 'zonder pad laat de speler los');
}

// ---- touch ----------------------------------------------------------------
{
  // Inside the deadzone: nothing.
  const tiny = stickVector(3, 0, 60);
  check(tiny.x === 0 && tiny.y === 0, 'een kleine beweging is nog geen invoer');

  // Fully out: exactly full deflection, not more.
  const full = stickVector(200, 0, 60);
  check(Math.abs(full.x - 1) < 1e-9, 'voorbij de rand is precies volle uitslag');

  // Direction is preserved on a diagonal.
  const diag = stickVector(40, -40, 60);
  check(diag.x > 0 && diag.y < 0, 'diagonaal wijst nog steeds diagonaal');

  const input = new InputState(defaultBindings());
  applyStick(input, { x: 0, y: -1 });
  check(input.isDown('forward') && !input.isDown('back'), 'touchstick omhoog loopt vooruit');
  applyStick(input, { x: 0, y: 0 });
  check(!input.isDown('forward'), 'stick terug naar het midden stopt');

  input.setKey('touch:jump', true);
  check(input.isDown('jump'), 'de touchspringknop springt');
  releaseTouch(input);
  check(!input.isDown('jump') && !input.isDown('forward'), 'vinger omhoog laat alles los');
}

// Keyboard and touch must not interfere: both drive the same action.
{
  const input = new InputState(defaultBindings());
  input.setKey('w', true);
  check(input.isDown('forward'), 'toetsenbord werkt naast touch');
  input.setKey('w', false);
  input.setKey('touch:forward', true);
  check(input.isDown('forward'), 'touch werkt naast toetsenbord');
}

// ---- rebinding ------------------------------------------------------------
{
  const base = defaultBindings();
  check(base.jump.includes('pad:jump') && base.jump.includes('touch:jump'),
    'standaard zijn gamepad en touch al gebonden');

  const rebound = rebindKey(base, 'jump', 'z');
  check(rebound.jump.includes('z'), 'de nieuwe toets zit erin');
  check(rebound.jump.includes('pad:jump') && rebound.jump.includes('touch:jump'),
    'en de gamepad- en touchtoetsen blijven werken');
  check(!rebound.jump.includes(' '), 'de oude toets is weg');

  // One key, one action: otherwise space would both jump and use.
  const shared = rebindKey(rebound, 'use', 'z');
  check(shared.use.includes('z'), 'de nieuwe toets zit bij de nieuwe actie');
  check(!shared.jump.includes('z'), 'en is bij de oude actie weggehaald');

  check(!isSyntheticKey('w') && isSyntheticKey('pad:jump') && isSyntheticKey('touch:use'),
    'kunstmatige toetsen zijn herkenbaar');
}

// Bindings survive a reload; a save from before gamepad support still gets them.
{
  const storage = new MemoryStorage();
  const changed = rebindKey(defaultBindings(), 'jump', 'z');
  saveBindings(storage, changed);

  const loaded = loadBindings(storage);
  check(loaded.jump.includes('z'), 'een herbinding overleeft een herlaad');
  check(loaded.jump.includes('pad:jump') && loaded.jump.includes('touch:jump'),
    'en gamepad/touch blijven na het laden gebonden');

  // Simulate an old save that only knew keyboard keys.
  const legacy = new MemoryStorage();
  legacy.set('wom-bindings-v1', JSON.stringify({ version: 1, data: { jump: [' '], forward: ['w'] } }));
  const upgraded = loadBindings(legacy);
  check(upgraded.jump.includes('pad:jump') && upgraded.jump.includes('touch:jump'),
    'een oude save krijgt gamepad en touch erbij');
  check(upgraded.jump.includes(' '), 'en houdt de toets van de speler');

  // An empty storage is simply the defaults.
  const fresh = loadBindings(new MemoryStorage());
  check(fresh.jump.includes(' '), 'zonder save gelden de standaardtoetsen');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE INPUT-SOURCES-TESTS OK');
