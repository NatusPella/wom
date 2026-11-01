// Tests for nature.ts (the animals' utility AI). Run: node game/nature_test.ts
//
// A utility AI is only useful if it is predictable: these tests pin the
// decision in the situations the game cares about (thirst, hunger, danger,
// tiredness, nothing at all) and prove that the same observation always gives
// the same action.
import { AnimalAction, SPECIES, decideAction, needUtility, proximityUtility } from './nature.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const hert = SPECIES.hert;

function needs(thirst: number, hunger: number, energy: number) {
  return { thirst, hunger, energy };
}
function sees(water: number, food: number, threat: number) {
  return {
    waterDistance: water,
    foodDistance: food,
    threatDistance: threat,
  };
}

// Utility curves behave like utility curves.
{
  check(needUtility(0.2, 0.3, 0.85) === 0, 'behoefte onder de drempel geeft utility 0');
  check(needUtility(0.95, 0.3, 0.85) === 1, 'behoefte boven de bovengrens geeft utility 1');
  const mid = needUtility(0.575, 0.3, 0.85);
  check(mid > 0 && mid < 1, `halverwege is de utility tussen 0 en 1 (${mid.toFixed(3)})`);
  check(needUtility(0.6, 0.3, 0.85) > needUtility(0.45, 0.3, 0.85), 'de utility stijgt met de behoefte');

  check(proximityUtility(1, 4, 34) === 1, 'dichtbij is proximity 1');
  check(proximityUtility(40, 4, 34) === 0, 'ver weg is proximity 0');
  check(proximityUtility(Infinity, 4, 34) === 0, 'oneindig ver is proximity 0');
}

// A thirsty animal with water in reach drinks.
{
  const d = decideAction(needs(0.9, 0.1, 0.8), sees(6, 20, Infinity), hert);
  check(d.action === AnimalAction.DRINK, `dorstig dier drinkt (actie ${d.action})`);
  check(d.scores.drink > d.scores.wander, 'drinken scoort hoger dan zwerven');
}

// A hungry animal with food in reach grazes.
{
  const d = decideAction(needs(0.1, 0.9, 0.8), sees(30, 5, Infinity), hert);
  check(d.action === AnimalAction.GRAZE, `hongerig dier graast (actie ${d.action})`);
}

// A player nearby makes the animal flee, even when it is thirsty.
{
  const d = decideAction(needs(0.8, 0.2, 0.8), sees(6, 20, 3), hert);
  check(d.action === AnimalAction.FLEE, `dier vlucht voor gevaar (actie ${d.action})`);
}

// A tired animal with no other needs rests.
{
  const d = decideAction(needs(0.05, 0.05, 0.05), sees(30, 30, Infinity), hert);
  check(d.action === AnimalAction.REST, `moe dier rust (actie ${d.action})`);
}

// A content animal wanders; wandering is the baseline that always scores.
{
  const d = decideAction(needs(0.1, 0.1, 0.9), sees(30, 30, Infinity), hert);
  check(d.action === AnimalAction.WANDER, `tevreden dier zwerft (actie ${d.action})`);
  check(d.scores.wander > 0, 'zwerven scoort altijd boven nul');
}

// Determinism: the same observation gives the same decision, every time.
{
  let same = true;
  const first = decideAction(needs(0.5, 0.5, 0.5), sees(12, 9, 20), hert);
  for (let i = 0; i < 50; i++) {
    const again = decideAction(needs(0.5, 0.5, 0.5), sees(12, 9, 20), hert);
    if (again.action !== first.action || again.score !== first.score) same = false;
  }
  check(same, 'dezelfde waarneming geeft vijftig keer dezelfde beslissing');
}

// Danger dominates even a desperate need: a scared animal never walks towards
// the player to drink, it gets away first and drinks after.
{
  const d = decideAction(needs(1, 1, 0.2), sees(2, 3, 6), hert);
  check(d.scores.flee > 0 && d.scores.drink > 0, 'vluchten en drinken scoren beide');
  check(d.action === AnimalAction.FLEE, 'gevaar wint van een wanhopige behoefte');
  const calm = decideAction(needs(1, 1, 0.2), sees(2, 3, Infinity), hert);
  check(calm.action === AnimalAction.DRINK, 'zonder gevaar drinkt hetzelfde dier wel');
}

// Every species decides without throwing and always picks a known action.
{
  const known = new Set<number>([
    AnimalAction.WANDER, AnimalAction.DRINK, AnimalAction.GRAZE,
    AnimalAction.FLEE, AnimalAction.REST,
  ]);
  let allKnown = true;
  for (const name of Object.keys(SPECIES)) {
    const species = SPECIES[name];
    for (let i = 0; i <= 10; i++) {
      const d = decideAction(needs(i / 10, 1 - i / 10, i / 10), sees(i * 3, 20 - i, 5), species);
      if (!known.has(d.action)) allKnown = false;
    }
  }
  check(allKnown, 'elke soort kiest altijd een bekende actie');
  check(Object.keys(SPECIES).length >= 3, 'er zijn minstens drie diersoorten');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE NATUUR-TESTS OK');
