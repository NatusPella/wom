// De kijk-instellingen (#168). Run: node web/look_settings_test.ts
//
// Eén getal voor de gevoeligheid en één vinkje voor Y omkeren; de handler in
// main.ts gebruikt precies deze pure functie, zodat de standaard, de grenzen en
// de richting op één plek vastliggen.

import {
  BASE_RADIANS_PER_PIXEL, DEFAULT_LOOK_SETTINGS, LOOK_SETTINGS_KEY, MAX_SENSITIVITY,
  MIN_SENSITIVITY, loadLookSettings, lookDelta, saveLookSettings, type LookSettings,
} from './look-settings.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

function memoryStorage() {
  const map = new Map<string, string>();
  return {
    get: (k: string) => map.get(k) ?? null,
    set: (k: string, v: string) => { map.set(k, v); },
    remove: (k: string) => { map.delete(k); },
  };
}

// ---- standaard en opslag --------------------------------------------------
const store = memoryStorage();
check(DEFAULT_LOOK_SETTINGS.sensitivity === 1 && DEFAULT_LOOK_SETTINGS.invertY === false,
  'standaard is 1.0x rechtop');
const fresh = loadLookSettings(store);
check(fresh.sensitivity === 1 && fresh.invertY === false, 'zonder opgeslagen voorkeur gelden de defaults');

saveLookSettings(store, { sensitivity: 1.8, invertY: true });
const restored = loadLookSettings(store);
check(restored.sensitivity === 1.8, `gevoeligheid wordt onthouden (${restored.sensitivity})`);
check(restored.invertY === true, 'en Y omkeren ook');
check(store.get(LOOK_SETTINGS_KEY) !== null, 'onder een eigen sleutel');

// Grenzen: een slider of oude save mag nooit een onbruikbare waarde geven.
saveLookSettings(store, { sensitivity: 99, invertY: false });
check(loadLookSettings(store).sensitivity === MAX_SENSITIVITY, `boven de grens klemt naar ${MAX_SENSITIVITY}`);
saveLookSettings(store, { sensitivity: 0.01, invertY: false });
check(loadLookSettings(store).sensitivity === MIN_SENSITIVITY, `onder de grens klemt naar ${MIN_SENSITIVITY}`);
saveLookSettings(store, { sensitivity: Number.NaN, invertY: false });
check(loadLookSettings(store).sensitivity === 1, 'NaN valt terug op 1.0');

// Kapotte opslag: geen crash, gewoon de defaults.
const broken = {
  get() { throw new Error('private mode'); },
  set() { throw new Error('private mode'); },
  remove() { throw new Error('private mode'); },
};
check(loadLookSettings(broken as any).sensitivity === 1, 'kapotte opslag geeft de defaults');
check(loadLookSettings(null).sensitivity === 1, 'zonder opslag ook');
saveLookSettings(broken as any, { sensitivity: 2, invertY: true });
check(true, 'opslaan zonder opslag crasht niet');
check(loadLookSettings({ get: () => '{kapot', set() {}, remove() {} } as any).sensitivity === 1,
  'kapotte JSON geeft de defaults');

// ---- de richting ----------------------------------------------------------
const base: LookSettings = { sensitivity: 1, invertY: false };
const right = lookDelta(100, 0, base);
check(right.yaw < 0, 'muis naar rechts draait de blik naar rechts (yaw negatief)');
check(Math.abs(right.yaw + 100 * BASE_RADIANS_PER_PIXEL) < 1e-9, 'met de basisgevoeligheid per pixel');
check(right.pitch === 0, 'en zonder verticale beweging geen pitch');

const up = lookDelta(0, -50, base);
check(up.pitch > 0, 'muis omhoog kijkt omhoog (standaard)');
const upInverted = lookDelta(0, -50, { sensitivity: 1, invertY: true });
check(upInverted.pitch < 0, 'met Y omkeren kijkt muis omhoog omlaag');

const twice = lookDelta(100, 0, { sensitivity: 2, invertY: false });
check(Math.abs(twice.yaw - 2 * right.yaw) < 1e-9, '2× gevoeligheid verdubbelt de draai');
check(lookDelta(Number.NaN, 0, base).yaw === 0, 'NaN-delta verandert niets');

if (failures) { console.error(`\n${failures} CONTROLE(S) MISLUKT`); process.exit(1); }
console.log('\nALLE KIJK-INSTELLING-CONTROLES OK');
