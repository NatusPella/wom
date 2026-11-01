// Tests for audio-settings.ts. Run with: node web/audio-settings_test.ts
import { AUDIO_KEY, loadAudio, saveAudio } from './audio-settings.ts';
import { defaultAudio } from '../engine/audio.ts';
import type { Storage } from '../engine/save.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

function memoryStorage(): Storage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    get: (k) => data.get(k) ?? null,
    set: (k, v) => void data.set(k, v),
    remove: (k) => void data.delete(k),
  };
}

const store = memoryStorage();
check(loadAudio(store).volume === defaultAudio().volume, 'geen opgeslagen instelling = standaard');
check(loadAudio(store).muted === false, 'standaard is niet gedempt');

check(saveAudio(store, { ...defaultAudio(), volume: 0.35, muted: true }), 'opslaan lukt');
const back = loadAudio(store);
check(Math.abs(back.volume - 0.35) < 1e-9, 'volume overleeft opslaan');
check(back.muted === true, 'dempen overleeft opslaan');
check(store.data.get(AUDIO_KEY)!.includes('0.35'), 'de sleutel is wom-audio-v1');

// Kapotte of vreemde opslag mag nooit de start blokkeren.
store.set(AUDIO_KEY, 'geen json');
check(loadAudio(store).volume === defaultAudio().volume, 'kapotte JSON valt terug op standaard');
store.set(AUDIO_KEY, '42');
check(loadAudio(store).volume === defaultAudio().volume, 'een getal valt terug op standaard');
store.set(AUDIO_KEY, 'null');
check(loadAudio(store).volume === defaultAudio().volume, 'null valt terug op standaard');
store.set(AUDIO_KEY, '{"volume":"hard","muted":"ja"}');
const weird = loadAudio(store);
check(weird.volume === defaultAudio().volume, 'een tekst-volume valt terug op standaard');
check(weird.muted === false, 'een tekst-dempen valt terug op standaard');

// Klemmen: een bewerkte opslag mag geen volume van 8 geven.
store.set(AUDIO_KEY, '{"volume":8}');
check(loadAudio(store).volume === 1, 'te hoog volume klemt op 1');
store.set(AUDIO_KEY, '{"volume":-3}');
check(loadAudio(store).volume === 0, 'negatief volume klemt op 0');
store.set(AUDIO_KEY, '{"volume":0.5,"muted":true,"maxPerFrame":99}');
const kept = loadAudio(store);
check(kept.maxPerFrame === defaultAudio().maxPerFrame, 'maxPerFrame is geen spelersinstelling');

// Opslag die weigert: saveAudio meldt het en gooit niet.
const hostile: Storage = {
  get: () => null,
  set: () => { throw new Error('QuotaExceededError'); },
  remove: () => {},
};
check(saveAudio(hostile, defaultAudio()) === false, 'een weigerende opslag geeft false, geen crash');

if (failures > 0) {
  console.error(`\n${failures} audio-settings-check(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE AUDIO-INSTELLINGEN-TESTS OK');
