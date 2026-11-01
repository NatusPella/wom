// Tests for audio.ts. Run with: node engine/audio_test.ts
import { AudioMixer, SOUNDS, cueFor, defaultAudio } from './audio.ts';
import type { V3 } from '../contracts/world-provider.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const EAR: V3 = { x: 0, y: 0, z: 0 };

// ---- the catalogue -------------------------------------------------------
check(Object.keys(SOUNDS).length > 0, 'de geluidslijst is niet leeg');
for (const [name, spec] of Object.entries(SOUNDS)) {
  check(spec.seconds > 0 && spec.seconds < 3, `${name} duurt tussen 0 en 3 seconden`);
  check(spec.gain > 0 && spec.gain <= 1, `${name} heeft een gain tussen 0 en 1`);
  check(spec.halfAt >= 0, `${name} heeft een geldige halfAt`);
  check(spec.wave !== 'noise' || spec.hz === 0, `${name}: ruis heeft geen toonhoogte`);
}
check(cueFor('jump') !== null, 'cueFor kent "jump"');
check(cueFor('onbekend' as never) === null, 'cueFor geeft null voor een onbekende cue');

// ---- the basics ----------------------------------------------------------
const mixer = new AudioMixer();
check(mixer.drain().length === 0, 'een nieuwe mixer heeft niets in de wachtrij');
check(mixer.play({ name: 'jump' }, EAR, 0, 0), 'springen geeft een stem');
const first = mixer.drain();
check(first.length === 1 && first[0].name === 'jump', 'de stem is de sprong');
check(mixer.drain().length === 0, 'drain() leegt de wachtrij');
check(!mixer.play({ name: 'bestaatniet' }, EAR, 0, 1), 'een onbekend geluid speelt niet');

// ---- volume en dempen ----------------------------------------------------
check(mixer.configure({ volume: 0.5 }).volume === 0.5, 'volume laat zich zetten');
mixer.play({ name: 'jump' }, EAR, 0, 10);
const half = mixer.drain()[0];
check(Math.abs(half.gain - SOUNDS.jump.gain * 0.5) < 1e-9, 'volume halveert de gain echt');
check(mixer.configure({ volume: 5 }).volume === 1, 'volume klemt op 1');
check(mixer.configure({ volume: -1 }).volume === 0, 'volume klemt op 0');
check(!mixer.play({ name: 'jump' }, EAR, 0, 20), 'bij volume 0 speelt niets');
mixer.configure({ volume: 0.8 });

check(mixer.configure({ muted: true }).muted, 'dempen laat zich zetten');
check(!mixer.play({ name: 'jump' }, EAR, 0, 30), 'dempen speelt niets');
check(mixer.drain().length === 0, 'dempen laat niets in de wachtrij staan');
mixer.configure({ muted: false });

let threw = false;
try { mixer.configure({ maxPerFrame: 0 }); } catch { threw = true; }
check(threw, 'maxPerFrame 0 wordt geweigerd');
threw = false;
try { mixer.configure({ volume: NaN }); } catch { threw = true; }
check(threw, 'een niet-eindig volume wordt geweigerd');

// ---- afstand en richting -------------------------------------------------
const far: V3 = { x: 100, y: 0, z: 0 };
check(mixer.play({ name: 'step', at: far }, EAR, 0, 40), 'een verre stap is nog hoorbaar');
const farCmd = mixer.drain()[0];
check(farCmd.gain < SOUNDS.step.gain * 0.2, `afstand dempt echt (${farCmd.gain.toFixed(3)})`);
check(farCmd.pan > 0.9, 'iets rechts van de kijker staat rechts');

const near: V3 = { x: 1, y: 0, z: 0 };
mixer.play({ name: 'step', at: near }, EAR, 0, 41);
check(mixer.drain()[0].pan > 0.9, 'dichtbij rechts staat ook rechts');

// A walk-around: the same source must flip sides when the listener turns.
mixer.play({ name: 'step', at: { x: 0, y: 0, z: 5 } }, EAR, 0, 50);
const ahead = mixer.drain()[0];
check(Math.abs(ahead.pan) < 0.05, 'recht vooruit staat in het midden');
mixer.play({ name: 'step', at: { x: 0, y: 0, z: 5 } }, EAR, Math.PI, 51);
const behind = mixer.drain()[0];
check(Math.abs(behind.pan) < 0.05, 'recht achter staat ook in het midden');

// Yaw 0 looks along -z, so a source at +x is on the right.
mixer.play({ name: 'step', at: { x: 5, y: 0, z: 0 } }, EAR, 0, 60);
check(mixer.drain()[0].pan > 0.9, 'yaw 0: +x is rechts');
mixer.play({ name: 'step', at: { x: 5, y: 0, z: 0 } }, EAR, Math.PI / 2, 61);
check(Math.abs(mixer.drain()[0].pan) < 0.05, 'een kwartslag later staat diezelfde bron vooruit');

// A sound played WITHOUT a position is never attenuated: that is how the local
// player's own cues work, and it must not silently depend on distance.
const uiMixer = new AudioMixer();
uiMixer.play({ name: 'jump' }, EAR, 0, 0);
check(Math.abs(uiMixer.drain()[0].gain - SOUNDS.jump.gain * 0.8) < 1e-9,
  'een geluid zonder positie klinkt op volle sterkte');

// The same cue from another player at 50 m is much quieter. One side effect
// worth pinning: the falloff must be there, or a guest hears a host on the far
// side of the island as if he stood next to him.
uiMixer.play({ name: 'jump', at: { x: 50, y: 0, z: 0 } }, EAR, 0, 1);
const remote = uiMixer.drain()[0];
check(remote.gain < SOUNDS.jump.gain * 0.8 * 0.5,
  `een sprong van 50 m verderop is duidelijk stiller (${remote.gain.toFixed(3)})`);

// ---- het budget ----------------------------------------------------------
const budget = new AudioMixer({ ...defaultAudio(), maxPerFrame: 3 });
for (let i = 0; i < 10; i++) budget.play({ name: 'step' }, EAR, 0, i * 0.1);
const capped = budget.drain();
check(capped.length === 3, `het budget kapt op 3 (${capped.length})`);
check(budget.drain().length === 0, 'wat gekapt is, komt niet later alsnog');

// ---- anti-machinegeweer --------------------------------------------------
const rapid = new AudioMixer();
check(rapid.play({ name: 'step' }, EAR, 0, 0), 'de eerste stap speelt');
check(!rapid.play({ name: 'step' }, EAR, 0, 0.01), 'twee stappen binnen 30 ms geven één stem');
rapid.drain();
check(rapid.play({ name: 'step' }, EAR, 0, 0.05), 'na 50 ms speelt de volgende stap weer');
rapid.drain();
check(rapid.play({ name: 'land', at: EAR }, EAR, 0, 0.06), 'een ander geluid wordt niet geblokkeerd');

// ---- clear() -------------------------------------------------------------
const clearing = new AudioMixer();
clearing.play({ name: 'die' }, EAR, 0, 0);
clearing.clear();
check(clearing.drain().length === 0, 'clear() gooit de wachtrij weg');

if (failures > 0) {
  console.error(`\n${failures} audio-check(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE AUDIO-TESTS OK');
