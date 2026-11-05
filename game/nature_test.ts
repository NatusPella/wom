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
    AnimalAction.FLEE, AnimalAction.REST, AnimalAction.WROET, AnimalAction.WAK,
    AnimalAction.FLY, AnimalAction.HUNT,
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
  check(Object.keys(SPECIES).length >= 5, `er zijn minstens vijf diersoorten (${Object.keys(SPECIES).length})`);
}

// ---- nieuwe soorten, eigen gedrag (#35) -----------------------------------
{
  const boar = SPECIES.everzwijn;
  const heron = SPECIES.reiger;

  // Een hongerig everzwijn wroet waar het staat als er geen struik in de buurt is;
  // een hert moet dan lopen.
  const farBush = sees(30, 40, Infinity);
  const root = decideAction(needs(0.1, 0.8, 0.9), farBush, boar);
  check(root.action === AnimalAction.WROET, `het everzwijn wroet als er geen struik is (actie ${root.action})`);
  const deer = decideAction(needs(0.1, 0.8, 0.9), farBush, hert);
  check(deer.action !== AnimalAction.WROET && deer.scores.wroet === 0, 'en een hert wroet niet');

  // Dicht bij een struik graast het zwijn liever dan dat het wroet.
  const nearBush = decideAction(needs(0.1, 0.8, 0.9), sees(30, 2, Infinity), boar);
  check(nearBush.action === AnimalAction.GRAZE, `dicht bij een struik graast het (actie ${nearBush.action})`);

  // Een reiger wacht bij het water als er niets dringt; ver van het water zwerft hij.
  const wait = decideAction(needs(0.1, 0.1, 0.9), sees(3, 30, Infinity), heron);
  check(wait.action === AnimalAction.WAK, `de reiger wacht bij het water (actie ${wait.action})`);
  check(wait.scores.wak > wait.scores.wander, 'en wachten scoort hoger dan doelloos zwerven');
  const dry = decideAction(needs(0.1, 0.1, 0.9), sees(40, 30, Infinity), heron);
  check(dry.action !== AnimalAction.WAK, 'ver van het water wacht hij niet');
  check(decideAction(needs(0.1, 0.1, 0.9), sees(3, 30, Infinity), hert).scores.wak === 0,
    'en een hert kent het wachten niet');

  // Gevaar gaat voor: ook een wachtende reiger vlucht.
  const scared = decideAction(needs(0.1, 0.1, 0.9), sees(3, 30, 2), heron);
  check(scared.action === AnimalAction.FLEE, `de reiger vlucht voor gevaar (actie ${scared.action})`);
}

// ---- vliegen (#71) --------------------------------------------------------
{
  const bird = SPECIES.vogel;
  check(bird.canFly === true && (bird.flySpeed ?? 0) > bird.walkSpeed,
    'de vogel is sneller in de lucht dan op de grond');
  const calm = decideAction(needs(0.1, 0.1, 0.8), sees(20, 20, Infinity), bird);
  check(calm.action === AnimalAction.FLY, `een uitgeruste vogel vliegt (actie ${calm.action})`);
  const hungry = decideAction(needs(0.1, 0.9, 0.8), sees(3, 3, Infinity), bird);
  check(hungry.action !== AnimalAction.FLY, 'een hongerige vogel landt om te eten');
  const tired = decideAction(needs(0.1, 0.1, 0.05), sees(20, 20, Infinity), bird);
  check(tired.action === AnimalAction.REST, `een uitgeputte vogel rust op de grond (actie ${tired.action})`);
  check(decideAction(needs(0.1, 0.1, 0.8), sees(20, 20, Infinity), hert).scores.fly === 0,
    'een hert kent het vliegen niet');
}

// ---- jagen (#72) ----------------------------------------------------------
{
  const wolf = SPECIES.wolf;
  check(wolf.predator === true && (wolf.huntRange ?? 0) > 0, 'de wolf is een roofdier');
  check((wolf.huntSpeed ?? 0) > SPECIES.konijn.fleeSpeed, 'en sneller dan een vluchtend konijn');
  const sight = { waterDistance: 20, foodDistance: 20, threatDistance: Infinity, preyDistance: 6 };
  const hunt = decideAction(needs(0.2, 0.2, 0.8), sight, wolf);
  check(hunt.action === AnimalAction.HUNT, `de wolf jaagt met een prooi in zicht (actie ${hunt.action})`);
  const noPrey = decideAction(needs(0.2, 0.2, 0.8), { ...sight, preyDistance: Infinity }, wolf);
  check(noPrey.action !== AnimalAction.HUNT, 'zonder prooi jaagt hij niet');
  check(decideAction(needs(0.2, 0.2, 0.8), sight, SPECIES.hert).scores.hunt === 0,
    'en een hert jaagt niet');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE NATUUR-TESTS OK');



