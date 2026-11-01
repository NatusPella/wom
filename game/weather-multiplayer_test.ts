// Wat ziet een gast van het weer?
//
// Epic #13 eist dat elke nieuwe functie een regel over Samen spelen heeft (zie
// AGENTS.md): van de wereld, doet een gast mee, of doet iedereen het lokaal.
// Voor de hemel is het antwoord "iedereen leidt hem zelf af", en dat is precies
// de claim die ADR 0005 doet. Een claim die niet getest is, glijdt terug, dus:
//
//   1. twee clients met dezelfde seed en tick komen op hetzelfde uit;
//   2. er gaat niets over de lijn (geen veld in de snapshot);
//   3. een gast die later binnenkomt ziet dezelfde hemel, met een eigen natheid.
//
// Run: node game/weather-multiplayer_test.ts

import { FIXED_DT, TerrainSim, encodeInput } from './sim.ts';
import { skyLookAt } from './sun.ts';
import { weatherAt } from './weather.ts';

let failures = 0;
function check(cond: boolean, msg: string): void {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else console.log('ok:', msg);
}

const IDLE = encodeInput({ buttons: 0, yaw: 0, pitch: 0 });

// ---- twee clients met dezelfde seed zien hetzelfde ----------------------
{
  // "Host" en "gast" zijn hier twee losse sims met dezelfde seed: precies wat
  // er gebeurt als een gast de wereld krijgt zonder de hemel te krijgen.
  const host = new TerrainSim({ seed: 20261031 });
  const guest = new TerrainSim({ seed: 20261031 });
  for (let i = 0; i < 600; i++) {
    host.applyInput(0, IDLE);
    guest.applyInput(0, IDLE);
    host.step(FIXED_DT);
    guest.step(FIXED_DT);
  }
  check(host.tick === guest.tick, `de klokken lopen gelijk (${host.tick} / ${guest.tick})`);

  const hostSky = skyLookAt(host.weather);
  const guestSky = skyLookAt(guest.weather);
  check(JSON.stringify(hostSky) === JSON.stringify(guestSky),
    'de hemel van de host en de gast is bit voor bit gelijk');

  // En dat blijft zo over een hele dag, niet alleen op het eerste moment. Een
  // verschil zou zich hier verzamelen als een van de twee iets anders afleidde.
  let mismatches = 0;
  for (let i = 0; i < 240; i++) {
    host.applyInput(0, IDLE);
    guest.applyInput(0, IDLE);
    host.step(FIXED_DT);
    guest.step(FIXED_DT);
    if (JSON.stringify(skyLookAt(host.weather)) !== JSON.stringify(skyLookAt(guest.weather))) {
      mismatches++;
    }
  }
  check(mismatches === 0, `over 240 stappen wijkt de hemel nooit af (${mismatches} verschillen)`);
}

// ---- een andere seed geeft een andere wereld ---------------------------
{
  // De check hierboven is niets waard als hij ook zou slagen voor twee
  // willekeurige werelden. Een andere seed moet dus wél verschillen.
  const a = skyLookAt(weatherAt(1, 5000));
  const b = skyLookAt(weatherAt(2, 5000));
  check(JSON.stringify(a) !== JSON.stringify(b),
    'een andere seed geeft een andere hemel, dus de check hierboven zegt iets');
}

// ---- er gaat niets van de hemel over de lijn ---------------------------
{
  // De snapshot is het enige dat een gast van de host krijgt. Zolang de hemel
  // daar niet in zit, kan de host geen andere hemel "sturen" dan de gast zelf
  // uitrekent - en is er dus ook niets dat uit de pas kan lopen.
  const sim = new TerrainSim({ seed: 77 });
  for (let i = 0; i < 120; i++) { sim.applyInput(0, IDLE); sim.step(FIXED_DT); }
  const snapshot = new TextDecoder().decode(sim.snapshot()).toLowerCase();
  for (const word of ['sky', 'sun', 'wet', 'precip', 'gloom', 'weather']) {
    check(!snapshot.includes(word), `de snapshot noemt geen "${word}" (weer is afgeleid, niet verzonden)`);
  }
  // En de volledige staat ook niet: join stuurt eerst serialize().
  const full = new TextDecoder().decode(sim.serialize()).toLowerCase();
  check(!full.includes('sky') && !full.includes('precipitation'),
    'ook de volledige staat bij een late join bevat geen hemel');
}

// ---- late join: dezelfde hemel, eigen natheid -------------------------
{
  // Een gast die later binnenkomt krijgt de staat van de host op dat moment en
  // leidt daar de hemel uit af. De natheid is de enige uitzondering: die is
  // presentatie met een eigen klok, dus de gast begint droog en ziet de bui
  // boven zich. Dat mag verschillen; de hemel mag dat niet.
  const host = new TerrainSim({ seed: 4242 });
  for (let i = 0; i < 3000; i++) { host.applyInput(0, IDLE); host.step(FIXED_DT); }
  const snapshotBytes = host.snapshot();

  const lateGuest = new TerrainSim({ seed: 4242 });
  lateGuest.applySnapshot(snapshotBytes);
  check(lateGuest.tick === host.tick, `de late gast staat op dezelfde tick (${lateGuest.tick})`);
  check(JSON.stringify(skyLookAt(lateGuest.weather)) === JSON.stringify(skyLookAt(host.weather)),
    'en ziet meteen dezelfde hemel als de host');
}

if (failures > 0) {
  console.error(`${failures} controle(s) gefaald`);
  process.exit(1);
}
console.log('alle weer-samen-spelen-controles ok');
