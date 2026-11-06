// De eerste-startvraag (#98). Run: node web/online-choice_test.ts
//
// De regel is klein maar belangrijk: de vraag komt één keer, de keuze wordt
// onthouden, "alleen" zet Samen spelen uit en een kapotte opslag vraagt opnieuw
// in plaats van de speler stil als "meedoen" te behandelen.

import {
  ONLINE_CHOICE_KEY, loadOnlineChoice, onlineAllowed, saveOnlineChoice,
} from './online-choice.ts';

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

const store = memoryStorage();
check(loadOnlineChoice(store) === null, 'zonder keuze is er nog niets onthouden');
// #154: een niet-beantwoorde vraag is geen ja.
check(!onlineAllowed(null), 'en zonder antwoord staat Samen spelen uit');

saveOnlineChoice(store, 'meedoen');
check(loadOnlineChoice(store) === 'meedoen', 'meedoen wordt onthouden');
check(store.get(ONLINE_CHOICE_KEY) === 'meedoen', 'onder zijn eigen sleutel');
check(onlineAllowed('meedoen'), 'en Samen spelen staat aan');

saveOnlineChoice(store, 'alleen');
check(loadOnlineChoice(store) === 'alleen', 'alleen wordt onthouden (de keuze is te wijzigen)');
check(!onlineAllowed('alleen'), 'en Samen spelen staat uit');

check(loadOnlineChoice(null) === null, 'zonder opslag vraagt het spel opnieuw');
saveOnlineChoice(null, 'meedoen');
check(true, 'opslaan zonder opslag crasht niet');

const broken = {
  get() { throw new Error('private mode'); },
  set() { throw new Error('private mode'); },
  remove() { throw new Error('private mode'); },
};
check(loadOnlineChoice(broken as any) === null, 'als opslag gooit, vraagt het spel opnieuw');
saveOnlineChoice(broken as any, 'alleen');
check(true, 'opslaan crasht niet als opslag weigert');

if (failures) { console.error(`\n${failures} CONTROLE(S) MISLUKT`); process.exit(1); }
console.log('\nALLE ONLINE-KEUZE-CONTROLES OK');

