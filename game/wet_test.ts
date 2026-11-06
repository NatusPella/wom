// Natte kleren en vuur (#27, #28).
// Run: node game\wet_test.ts
//
// Wat hier bewezen wordt, is precies wat een speler voelt: je wordt nat in de
// regen, je droogt op aan een vuur, nat in de kou kost meer honger, en het vuur
// staat in de wereld zodat een gast hetzelfde ziet. De controles meten in de sim,
// niet in de constanten: een test die alleen `soakSteps` herhaalt bewijst niets
// over de wereld.

import { FIXED_DT, Input, STEP_HZ, TerrainSim, encodeInput, decodeInput } from './sim.ts';
import {
  decodeSnapshot, decodeState, encodeSnapshot, encodeState, STATE_VERSION,
  type FireState,
} from './state.ts';
import {
  Season,
  WeatherKind,
  WET_MAX,
  drySteps,
  needRates,
  rainIntensity,
  soakSteps,
  weatherAt,
  wetExplanation,
} from './weather.ts';
import {
  FIRE_BURN_MS,
  FIRE_STOKE_BELOW_MS,
  FIRE_WARMTH_CM,
  FIRE_WOOD_COST,
  canLightFire,
  canStoke,
  fireExplanation,
  fireWarmthAt,
  isBurning,
  nearestBurning,
  warmthFromFires,
  warms,
} from './fire.ts';
import { SAVE_VERSION, SAVE_MIGRATIONS } from '../web/save-game.ts';
import { TOOL_USES, Tool } from './tools.ts';

let failed = 0;
function check(ok: boolean, message: string): void {
  if (!ok) {
    failed++;
    console.log(`FAIL: ${message}`);
  } else {
    console.log(`ok: ${message}`);
  }
}

const SEED = 4242;
const IDLE = encodeInput({ buttons: 0, yaw: 0, pitch: 0 });

/** Het eerste moment met dit weer, vanaf tick 0. */
function findWeather(predicate: (w: ReturnType<typeof weatherAt>) => boolean): number {
  for (let tick = 0; tick < 200000; tick++) {
    if (predicate(weatherAt(SEED, tick))) return tick;
  }
  throw new Error('geen weer gevonden dat aan de voorwaarde voldoet');
}

const wetTick = findWeather((w) => rainIntensity(w) > 0.5);
const dryTick = findWeather((w) => rainIntensity(w) === 0);
const stormTick = findWeather((w) => rainIntensity(w) > 0.9);
const coldTick = findWeather(
  (w) => w.season === Season.WINTER && rainIntensity(w) === 0 && needRates(w).hunger > 1.2,
);

function newSim(): TerrainSim {
  const sim = new TerrainSim({ seed: SEED, animals: 0, bushes: 0 });
  // De eerste input voor een onbekende slot maakt het lichaam aan en wordt
  // verbruikt; doe dat vooraf, zodat de meting bij stap 1 begint.
  sim.ensurePlayer(0);
  return sim;
}

/** De bytes van een verse wereld op een ander moment: de tick hoort bij de wereld. */
function jumpTo(sim: TerrainSim, tick: number): Uint8Array {
  const decoded = decodeState(sim.serialize())!;
  decoded.state.tick = tick;
  return encodeState(decoded.state, decoded.deltas);
}

/** Stap `steps` keer met deze knop; levert de totale verandering van natheid. */
function run(sim: TerrainSim, steps: number, buttons = 0): number {
  const player = sim.playerAt(0)!;
  const before = player.wetness;
  const input = encodeInput({ buttons, yaw: 0, pitch: 0 });
  for (let i = 0; i < steps; i++) {
    sim.applyInput(0, input);
    sim.step(FIXED_DT);
  }
  return player.wetness - before;
}

// ---- de pure regel en de wereld vertellen hetzelfde verhaal -----------------

{
  const dry = weatherAt(SEED, dryTick);
  check(rainIntensity(dry) === 0, 'op een droog moment valt er niets');
  check(soakSteps(dry) === null, 'en word je dus niet nat van de lucht');

  const wet = weatherAt(SEED, wetTick);
  check(rainIntensity(wet) > 0.5, `een nat moment heeft een echte intensiteit (${rainIntensity(wet).toFixed(2)})`);
  const steps = soakSteps(wet)!;
  check(steps >= 1, `en een soakperiode van minstens één stap (${steps})`);

  // De droogperiode hangt van het seizoen af: koude lucht houdt vocht vast.
  const winter = findWeather((w) => w.season === Season.WINTER && rainIntensity(w) === 0);
  const summer = findWeather((w) => w.season === Season.SUMMER && rainIntensity(w) === 0);
  const winterSteps = drySteps(weatherAt(SEED, winter));
  const summerSteps = drySteps(weatherAt(SEED, summer));
  check(winterSteps > summerSteps, `in de winter droog je langzamer dan in de zomer (${winterSteps} vs ${summerSteps})`);
}

// ---- nat worden in de regen -------------------------------------------------

{
  const sim = newSim();
  sim.deserialize(jumpTo(sim, wetTick));
  const gained = run(sim, 300);
  check(gained > 0, `in de regen word je nat (${gained} milli-nat in 300 stappen)`);
  check(gained < WET_MAX, `en niet meteen doorweekt (${gained})`);

  // Doorweekt is een plafond, geen doorgaande teller: anders loopt het veld uit
  // zijn u16 en wordt de save onleesbaar.
  const player = sim.playerAt(0)!;
  player.wetness = WET_MAX;
  run(sim, 100);
  check(player.wetness === WET_MAX, 'doorweekt blijft doorweekt, het veld loopt niet over');
}

// ---- droog worden in de zon, en sneller aan een vuur -----------------------

{
  const sim = newSim();
  sim.deserialize(jumpTo(sim, dryTick));
  const player = sim.playerAt(0)!;
  player.wetness = WET_MAX;
  const lost = run(sim, 200);
  check(lost < 0, `in droog weer droog je weer op (${lost} milli-nat in 200 stappen)`);
  check(lost > -WET_MAX, 'en niet in één klap, drogen kost tijd');
}

{
  // Hetzelfde moment, maar nu met een vuur onder de voeten.
  const dry = newSim();
  dry.deserialize(jumpTo(dry, dryTick));
  const player = dry.playerAt(0)!;
  player.wetness = WET_MAX;
  const withoutFire = -run(dry, 60);

  const warm = newSim();
  warm.deserialize(jumpTo(warm, dryTick));
  const warmPlayer = warm.playerAt(0)!;
  warmPlayer.wetness = WET_MAX;
  warmPlayer.wood = FIRE_WOOD_COST;
  warm.applyInput(0, encodeInput({ buttons: Input.FIRE, yaw: 0, pitch: 0 }));
  warm.step(FIXED_DT);
  check(warm.fireStates.length === 1, 'de FIRE-knop legt een vuur aan');
  const withFire = -run(warm, 60);

  check(withFire > withoutFire * 5, `een vuur droogt veel sneller (${withFire} vs ${withoutFire} in 60 stappen)`);
}

// ---- hout: sprokkelen kost een struik in de buurt --------------------------

{
  const sim = new TerrainSim({ seed: SEED, animals: 0, bushes: 6 });
  sim.ensurePlayer(0);
  const player = sim.playerAt(0)!;
  const bush = sim.bushStates[0];
  // Ga naast de eerste struik staan, en pluk hem leeg zodat er alleen takken
  // over zijn: hout halen mag niet afhangen van bessen die toevallig rijp zijn.
  player.x = bush.x;
  player.z = bush.z;
  bush.berries = 0;
  const use = encodeInput({ buttons: Input.USE, yaw: 0, pitch: 0 });
  sim.applyInput(0, use);
  sim.step(FIXED_DT);
  check(player.wood > 0, `naast een kale struik sprokkel je hout (${player.wood})`);
  check(player.hunger === 0, 'en dat kost je geen honger, het is geen bessen eten');

  // Ver van elke struik levert USE niets op: hout komt van struiken, niet uit de
  // lucht. De struik staat op een bekende plek, dus we zetten de speler 3 m weg.
  const away = new TerrainSim({ seed: SEED, animals: 0, bushes: 1 });
  away.ensurePlayer(0);
  const loner = away.playerAt(0)!;
  const far = away.bushStates[0];
  loner.x = far.x + 300;
  loner.z = far.z;
  loner.wood = 0;
  away.applyInput(0, use);
  away.step(FIXED_DT);
  check(loner.wood === 0, 'drie meter van de struik levert USE geen hout op');
}

// ---- een vuur kost hout, brandt een tijdje en dooft -------------------------

{
  const sim = newSim();
  const player = sim.playerAt(0)!;
  player.wood = 0;
  sim.applyInput(0, encodeInput({ buttons: Input.FIRE, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(sim.fireStates.length === 0, 'zonder hout geen vuur');

  player.wood = FIRE_WOOD_COST;
  sim.applyInput(0, encodeInput({ buttons: Input.FIRE, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(sim.fireStates.length === 1, 'met genoeg hout wel');
  check(player.wood === 0, `en het hout is op (${player.wood})`);

  // Nog een keer drukken legt geen tweede vuur op dezelfde plek.
  player.wood = FIRE_WOOD_COST;
  sim.applyInput(0, encodeInput({ buttons: Input.FIRE, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(sim.fireStates.length === 1, 'een tweede vuur op dezelfde plek komt er niet');
  check(player.wood === FIRE_WOOD_COST, 'en het hout blijft dan in de zak');

  // Het vuur dooft na zijn brandduur en verdwijnt dan uit de wereld.
  const stepsToBurnOut = Math.ceil((FIRE_BURN_MS / 1000) * STEP_HZ) + 2;
  for (let i = 0; i < stepsToBurnOut; i++) {
    sim.applyInput(0, IDLE);
    sim.step(FIXED_DT);
  }
  check(sim.fireStates.length === 0, 'na de brandduur is het vuur uit en weg');
}

// ---- een vuur brandt alleen op droog land --------------------------------

{
  // Water en vuur gaan niet samen, en een vuur in de branding zou ook visueel
  // onzin zijn: het staat dan in het water. De regel is daarom een echte grens en
  // geen detail van de tekenaar.
  const sim = newSim();
  const player = sim.playerAt(0)!;
  let wet: { x: number; z: number } | null = null;
  // #164: de kust kan verder liggen dan de oude 96 m.
  for (let x = 1; x < 400 && wet === null; x++) {
    for (let z = 1; z < 400 && wet === null; z++) {
      // De waterkant: droge voeten, net boven WATER_LEVEL (#164).
      const h = sim.heightAt(x, z);
      if (h > 1.6 && h <= 1.9) { wet = { x, z }; break; }
      if (sim.heightAt(x, z) <= 1.6) wet = { x, z };
    }
  }
  check(wet !== null, 'de wereld heeft water gevonden om de regel te testen');

  player.x = wet!.x * 100;
  player.z = wet!.z * 100;
  player.wood = FIRE_WOOD_COST;
  sim.applyInput(0, encodeInput({ buttons: Input.FIRE, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(sim.fireStates.length === 0, 'in het water komt geen vuur');
  check(player.wood === FIRE_WOOD_COST, 'en het hout blijft in de zak, je verspilt het niet');

  // Op het droge land werkt dezelfde knop meteen wel: de grens is het water, niet
  // de knop.
  let dry: { x: number; z: number } | null = null;
  for (let x = 1; x < 96 && dry === null; x++) {
    for (let z = 1; z < 96 && dry === null; z++) {
      if (sim.heightAt(x, z) > 3 && sim.heightAt(x, z) < 5) dry = { x, z };
    }
  }
  player.x = dry!.x * 100;
  player.z = dry!.z * 100;
  sim.applyInput(0, encodeInput({ buttons: Input.FIRE, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(sim.fireStates.length === 1, 'op het droge land lukt het wel');
}

// ---- een vuur onderhouden: doven en aanwakkeren (#33) ----------------------

{
  // De regel zelf, zonder wereld: hij is de bron voor de sim, de HUD en deze test.
  check(canStoke(1, FIRE_STOKE_BELOW_MS - 1), 'een laag vuur met hout kun je aanwakkeren');
  check(!canStoke(0, FIRE_STOKE_BELOW_MS - 1), 'zonder hout niet');
  check(!canStoke(1, FIRE_STOKE_BELOW_MS + 1), 'een vol vuur niet');
  check(!canStoke(1, 0), 'een gedoofd vuur niet');
  check(fireExplanation(0, true, false) === 'vuur: USE dooft het',
    'de HUD zegt alleen "USE dooft" als aanwakkeren niets zou doen');
  check(fireExplanation(1, true, true)?.includes('wakkert aan') === true,
    'en noemt het aanwakkeren als het kan');

  const sim = newSim();
  const player = sim.playerAt(0)!;
  player.wood = FIRE_WOOD_COST + 1;
  sim.applyInput(0, encodeInput({ buttons: Input.FIRE, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(sim.fireStates.length === 1, 'een vuur om te onderhouden');
  const woodAfterLight = player.wood;
  check(woodAfterLight === 1, `en er is één hout over (${woodAfterLight})`);

  // Op een vol vuur doet FIRE niets: geen hout weg, geen tweede vuur.
  sim.applyInput(0, encodeInput({ buttons: Input.FIRE, yaw: 0, pitch: 0 }));
  for (let i = 0; i < 5; i++) sim.step(FIXED_DT);
  check(player.wood === woodAfterLight, `op een vol vuur kost aanwakkeren niets (${player.wood})`);
  check(sim.fireStates.length === 1, 'en er komt geen tweede vuur');

  // Laag vuur: één hout, en de volle brandduur terug. De knop blijft ingedrukt,
  // dus de volgende stappen mogen niets extra kosten.
  sim.fireStates[0]!.remainingMs = FIRE_STOKE_BELOW_MS - 1000;
  sim.applyInput(0, encodeInput({ buttons: Input.FIRE, yaw: 0, pitch: 0 }));
  for (let i = 0; i < 10; i++) sim.step(FIXED_DT);
  check(sim.fireStates.length === 1 && sim.fireStates[0]!.remainingMs > FIRE_BURN_MS - 1000,
    `aanwakkeren zet het vuur op de volle brandduur (${Math.round(sim.fireStates[0]!.remainingMs)} ms)`);
  check(player.wood === woodAfterLight - 1,
    `en kost precies één hout, ook als je de knop vasthoudt (${player.wood})`);

  // USE bij het vuur dooft het, en de warmte is meteen weg.
  check(sim.warmthAt(0) > 0, 'het vuur warmt nog voor het doven');
  sim.applyInput(0, encodeInput({ buttons: Input.USE, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(sim.fireStates.length === 0, 'USE dooft het vuur');
  check(sim.warmthAt(0) === 0, 'en de warmte is weg');
}


{
  check(warms(0, 0, FIRE_WARMTH_CM - 1, 0), 'net binnen bereik is warm');
  check(!warms(0, 0, FIRE_WARMTH_CM + 1, 0), 'net erbuiten niet');
  check(!nearestBurning([{ id: 1, x: 0, z: 0, remainingMs: 0 }], 0, 0), 'een gedoofd vuur warmt niet');

  const two = [
    { id: 5, x: 100, z: 0, remainingMs: 1000 },
    { id: 3, x: -100, z: 0, remainingMs: 1000 },
  ];
  check(nearestBurning(two, 0, 0)?.id === 3, 'bij gelijke afstand wint het laagste id, altijd hetzelfde');

  const sim = newSim();
  const player = sim.playerAt(0)!;
  player.wood = FIRE_WOOD_COST;
  sim.applyInput(0, encodeInput({ buttons: Input.FIRE, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(sim.warmthAt(0) > 0.5, `de speler voelt de warmte (${sim.warmthAt(0).toFixed(2)})`);
  const chillAtFire = sim.chillFor(0);
  check(chillAtFire === 1, 'dus de kou bijt niet, ook al is hij nat');

  player.x += (FIRE_WARMTH_CM + 100) * 100;
  check(sim.warmthAt(0) === 0, 'twee stappen verderop is het vuur niet meer te voelen');
  check(sim.chillFor(0) >= chillAtFire, 'en de kou bijt daar minstens zo hard');
}

// ---- warmte uit afstand en weer (#34) -------------------------------------

{
  const dry = weatherAt(SEED, dryTick);
  const rainy = weatherAt(SEED, wetTick);
  const cold = weatherAt(SEED, coldTick);

  check(fireWarmthAt(0, dry) === 1, 'op het vuur is de warmte vol');
  check(fireWarmthAt(FIRE_WARMTH_CM, dry) === 0, 'op de rand van het bereik is hij nul');
  check(fireWarmthAt(FIRE_WARMTH_CM + 1, dry) === 0, 'erbuiten ook');
  const halfway = fireWarmthAt(FIRE_WARMTH_CM / 2, dry);
  check(halfway > 0 && halfway < 1, `halverwege zit hij ertussenin (${halfway.toFixed(2)})`);
  check(fireWarmthAt(FIRE_WARMTH_CM / 2, rainy) < halfway,
    'in de regen geeft hetzelfde vuur minder warmte');
  check(fireWarmthAt(0, cold) < fireWarmthAt(0, dry), 'en in de kou ook');

  check(warmthFromFires([], 0, 0, dry) === 0, 'zonder vuren geen warmte');
  check(warmthFromFires([{ x: 0, z: 0, remainingMs: 0 }], 0, 0, dry) === 0,
    'een gedoofd vuur warmt niet');
  check(warmthFromFires([{ x: 0, z: 0, remainingMs: 1000 }], 0, 0, dry) === 1,
    'en een brandend vuur onder je voeten wel');

  // De sim: drogen op één meter gaat sneller dan op tweeënhalf, want de warmte
  // die aankomt is daar groter. Zelfde wereld, zelfde vuur, alleen de afstand.
  const sim = newSim();
  sim.deserialize(jumpTo(sim, dryTick));
  const player = sim.playerAt(0)!;
  player.wood = FIRE_WOOD_COST;
  sim.applyInput(0, encodeInput({ buttons: Input.FIRE, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(sim.fireStates.length === 1, 'een vuur om bij te drogen');
  const fireX = player.x;

  player.wetness = WET_MAX;
  player.x = fireX + 100;
  const atOneMetre = -run(sim, 60);
  player.wetness = WET_MAX;
  player.x = fireX + 250;
  const atTwoAndAHalf = -run(sim, 60);
  check(atOneMetre > atTwoAndAHalf,
    `op één meter droog je sneller dan op tweeënhalf (${atOneMetre} vs ${atTwoAndAHalf} eenheden per 2 s)`);

  // En in de regen droogt hetzelfde vuur langzamer dan in droog weer, op precies
  // dezelfde plek. Een echte storm, anders is het verschil in de afronding weg.
  player.wetness = WET_MAX;
  player.x = fireX;
  const dryAtFire = -run(sim, 60);

  sim.deserialize(jumpTo(sim, stormTick));
  const rainPlayer = sim.playerAt(0)!;
  rainPlayer.x = fireX;
  rainPlayer.wetness = WET_MAX;
  const rainDrying = -run(sim, 60);
  check(rainDrying < dryAtFire,
    `in de regen droogt hetzelfde vuur langzamer (${rainDrying} vs ${dryAtFire})`);

  // De HUD-tekst volgt de warmte die de sim berekent, niet "is er een vuur".
  rainPlayer.wetness = WET_MAX;
  check(sim.statusLine(0).startsWith('vuur:'), 'de HUD zegt dat de speler bij het vuur droogt');
  check(sim.chillFor(0) <= 1.5, 'en de kou is gedempt, niet omgekeerd');
}


// ---- nat in de kou kost meer honger ---------------------------------------

{
  const cold = weatherAt(SEED, coldTick);
  const dryRates = needRates(cold, 0);
  const wetRates = needRates(cold, WET_MAX);
  check(wetRates.hunger > dryRates.hunger, `natte kleren in de kou kosten meer honger (${wetRates.hunger.toFixed(2)} vs ${dryRates.hunger.toFixed(2)})`);
  check(wetRates.thirst === dryRates.thirst, 'en veranderen niets aan de dorst');

  // Nat zijn in de zomer mag niets extra kosten: het is de kou, niet het water.
  const summerTick = findWeather((w) => w.season === Season.SUMMER && rainIntensity(w) === 0);
  const summer = weatherAt(SEED, summerTick);
  check(needRates(summer, WET_MAX).hunger === needRates(summer, 0).hunger,
    'nat in de zomer kost geen extra honger: het is de kou die bijt, niet het water');
}

// ---- de HUD-tekst volgt de wereld ----------------------------------------

{
  const wet = weatherAt(SEED, wetTick);
  check(wetExplanation(wet, 0, 0) === null, 'droog: de HUD zegt niets over natheid');
  check(wetExplanation(wet, WET_MAX, 0) !== null, 'doorweekt: de HUD zegt het wel');
  check(wetExplanation(wet, WET_MAX, 1)?.startsWith('vuur') === true, 'en bij een vuur zegt hij dat je droogt');
  check(wetExplanation(wet, WET_MAX, 0.2)?.includes('zwak') === true,
    'een vuur dat maar half aankomt noemt hij zwak, geen vol vuur');

  const sim = newSim();
  const player = sim.playerAt(0)!;
  check(sim.statusLine(0) === '' || typeof sim.statusLine(0) === 'string', 'de statusregel is altijd tekst, nooit undefined');

  player.wood = FIRE_WOOD_COST;
  // #38: met twee hout en geen bijl is het eerste advies de bijl; de vuurregel
  // komt pas als er niets beters te doen is.
  check(sim.statusLine(0).includes('bijl'), 'met genoeg hout vertelt de HUD dat C een bijl maakt');
  player.tool = Tool.AXE;
  player.toolWear = TOOL_USES;
  // #69: met een bijl is het advies nu de pikhouweel; het vuur komt daarna.
  check(sim.statusLine(0).includes('pikhouweel'), 'met een bijl vertelt de HUD dat C een pikhouweel maakt');
  player.tool = Tool.PICK;
  check(sim.statusLine(0).includes('vuur'), 'en met gereedschap dat je een vuur kunt aanleggen');
  player.wood = 1;
  check(fireExplanation(1, false, false)?.includes('te weinig') === true, 'met te weinig hout zegt hij dat ook');
  check(canLightFire(FIRE_WOOD_COST) && !canLightFire(FIRE_WOOD_COST - 1), 'de grens voor genoeg hout klopt');
}

// ---- het vuur reist mee: gast ziet hetzelfde vuur -------------------------

{
  const host = newSim();
  const player = host.playerAt(0)!;
  player.wood = FIRE_WOOD_COST;
  host.applyInput(0, encodeInput({ buttons: Input.FIRE, yaw: 0, pitch: 0 }));
  host.step(FIXED_DT);

  const guest = newSim();
  guest.applySnapshot(host.snapshot());
  check(guest.fireStates.length === 1, 'de gast ziet het vuur van de host');
  const hostFire = host.fireStates[0];
  const guestFire = guest.fireStates[0];
  check(guestFire.id === hostFire.id && guestFire.x === hostFire.x && guestFire.z === hostFire.z,
    'op precies dezelfde plek en met hetzelfde id');

  // En de natheid van de gast is die van de host, niet zijn eigen berekening.
  player.wetness = 700;
  host.step(FIXED_DT);
  guest.applySnapshot(host.snapshot());
  check(guest.playerAt(0)!.wetness === player.wetness,
    `de gast ziet dezelfde natheid (${guest.playerAt(0)!.wetness} vs ${player.wetness})`);
}

// ---- opslaan: vuren en natheid overleven de save -------------------------

{
  const sim = newSim();
  const player = sim.playerAt(0)!;
  player.wood = FIRE_WOOD_COST;
  player.wetness = 500;
  sim.applyInput(0, encodeInput({ buttons: Input.FIRE, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);

  const bytes = sim.serialize();
  // De waarde op het moment van opslaan, niet de waarde die we erin stopten: de
  // stap na het instellen mag de natheid best veranderen, en dat is geen bug.
  const atSave = sim.playerAt(0)!.wetness;
  const back = newSim();
  back.deserialize(bytes);
  check(back.playerAt(0)!.wetness === atSave, `natheid overleeft opslaan en laden (${atSave})`);
  check(back.fireStates.length === 1, 'en het vuur staat er nog');

  // Een nieuw vuur na het laden mag geen id hergebruiken: dat zou twee vuren
  // met hetzelfde id geven en de gast ze door elkaar laten halen.
  const restored = back.playerAt(0)!;
  restored.wood = FIRE_WOOD_COST;
  back.applyInput(0, encodeInput({ buttons: Input.FIRE, yaw: 0, pitch: 0 }));
  back.step(FIXED_DT);
  const ids = back.fireStates.map((f) => f.id);
  check(new Set(ids).size === ids.length, `na het laden krijgt een nieuw vuur een eigen id (${ids.join(', ')})`);
}

// ---- oude saves blijven leesbaar -----------------------------------------

{
  check(SAVE_VERSION === 14, `de saveversie is opgehoogd (${SAVE_VERSION})`);
  check(SAVE_MIGRATIONS[2] !== undefined, 'en er is een migratie van v2 naar v3');
  check(SAVE_MIGRATIONS[3] !== undefined, 'en een van v3 naar v4');
  check(SAVE_MIGRATIONS[4] !== undefined, 'en een van v4 naar v5');
  check(SAVE_MIGRATIONS[5] !== undefined, 'en een van v5 naar v6');
  check(SAVE_MIGRATIONS[6] !== undefined, 'en een van v6 naar v7');
  check(STATE_VERSION === 14, `de staatsversie is opgehoogd (${STATE_VERSION})`);

  // Bouw met de hand een v2-save na: precies de kop die v2 schreef, zonder
  // natheid, hout en vuren. Die moet leesbaar zijn en "droog, geen vuur"
  // opleveren. Nodig omdat de encoder altijd de nieuwste versie schrijft; zonder
  // zo'n kopie zou "oude saves blijven leesbaar" nooit echt getest zijn.
  const v2Bytes = new Uint8Array([
    2, // versie
    0x12, 0x34, 0x56, 0x78, // seed
    77, 0, 0, 0, // tick
    9, 0, 0, 0, // rng-cursor
    0, 0, // geen hoogtes
    0, // geen spelers
    0, // geen dieren
    0, // geen struiken
  ]);
  const decoded = decodeState(v2Bytes);
  check(decoded !== null, 'een v2-save wordt nog gelezen');
  check(decoded!.state.fires.length === 0, 'en heeft geen vuren, zoals het geval was');
  check(decoded!.state.tick === 77, `met dezelfde tick als vroeger (${decoded!.state.tick})`);

  // En een v3-save met één vuur: de oude vorm had één byte voor de telling en
  // één voor het id. Die moet nog steeds een vuur op dezelfde plek opleveren.
  const v3Bytes = new Uint8Array([
    3, // versie
    1, 0, 0, 0, // seed
    5, 0, 0, 0, // tick
    7, 0, 0, 0, // rng-cursor
    0, 0, // geen hoogtes
    0, // geen spelers
    0, // geen dieren
    0, // geen struiken
    1, // één vuur
    9, // id (één byte in v3)
    0x64, 0x00, // x = 100 cm
    0x38, 0xff, // z = -200 cm
    0x39, 0x30, 0x00, 0x00, // 12345 ms
  ]);
  const v3 = decodeState(v3Bytes);
  check(v3 !== null, 'een v3-save wordt nog gelezen');
  check(v3!.state.fires.length === 1, 'met zijn vuur');
  check(v3!.state.fires[0]!.id === 9 && v3!.state.fires[0]!.x === 100 && v3!.state.fires[0]!.z === -200,
    `op dezelfde plek met hetzelfde id (${v3!.state.fires[0]!.id}, ${v3!.state.fires[0]!.x}, ${v3!.state.fires[0]!.z})`);
  check(v3!.state.fires[0]!.remainingMs === 12345, 'en dezelfde resttijd');
}

// ---- de grens van de vuurtelling: 256 vuren mogen niet stil verdwijnen ------
//
//v3 schreef de telling en het id als één byte. Met 256 brandende vuren liep de
// telling om naar 0 en at de lezer de vuur-bytes als terrein op: geen fout, een
// wereld die verkeerd terugkwam. v4 geeft beide twee bytes; deze test gaat over
// de grens heen, met een marge.
{
  const fires: FireState[] = Array.from({ length: 300 }, (_, i) => ({
    id: i, x: i * 3, z: -i * 2, remainingMs: 60_000 + i,
  }));
  const bytes = encodeState(
    { seed: 4242, tick: 9, players: [], animals: [], bushes: [], fires, blocks: [], rngState: 5 },
    [],
  );
  const back = decodeState(bytes);
  check(back !== null, 'een wereld met 300 vuren wordt gelezen');
  check(back!.state.fires.length === 300, `en houdt ze allemaal (${back!.state.fires.length})`);
  check(back!.state.fires[299]!.id === 299 && back!.state.fires[299]!.x === 897
    && back!.state.fires[299]!.z === -598 && back!.state.fires[299]!.remainingMs === 60_299,
    'inclusief het laatste vuur, boven de oude grens van 255');

  const snap = encodeSnapshot({
    tick: 9, players: [], animals: [], bushes: [], fires, blocks: [], terrain: { nodes: [] },
  });
  const snapBack = decodeSnapshot(snap);
  check(snapBack !== null, 'en een snapshot met 300 vuren wordt gelezen');
  check(snapBack!.fires.length === 300, `met alle vuren (${snapBack!.fires.length})`);
  check(snapBack!.fires[299]!.id === 299, 'en dezelfde ids, ook boven 255');
}

// ---- determinisme: dezelfde seed en invoer geven dezelfde bytes ----------

{
  const make = (): Uint8Array => {
    const sim = new TerrainSim({ seed: SEED, animals: 2, bushes: 4 });
    sim.ensurePlayer(0);
    const player = sim.playerAt(0)!;
    player.wood = FIRE_WOOD_COST;
    player.wetness = 400;
    for (let i = 0; i < 120; i++) {
      const buttons = i === 5 ? Input.FIRE : i % 7 === 0 ? Input.FORWARD : 0;
      sim.applyInput(0, encodeInput({ buttons, yaw: 240, pitch: 0 }));
      sim.step(FIXED_DT);
    }
    return sim.serialize();
  };
  const one = make();
  const two = make();
  check(one.length === two.length && one.every((b, i) => b === two[i]),
    `determinisme: dezelfde seed en invoer geven dezelfde bytes (${one.length} bytes)`);
}

// ---- het inputframe blijft achteruit leesbaar ----------------------------

{
  // Een oude gast stuurt 5 bytes. Die moet nog steeds gelezen worden, zonder de
  // FIRE-bit; anders zou een bijgewerkte host een oude gast niet meer begrijpen.
  const old = new Uint8Array([Input.FORWARD, 0, 0, 0, 0]);
  const frame = decodeInput(old);
  check(frame !== null && frame.buttons === Input.FORWARD, 'een oud 5-byte inputframe wordt nog gelezen');

  const both = decodeInput(encodeInput({ buttons: Input.FORWARD | Input.FIRE, yaw: 0, pitch: 0 }));
  check(both !== null && (both.buttons & Input.FIRE) !== 0 && (both.buttons & Input.FORWARD) !== 0,
    'en het nieuwe frame houdt de oude knoppen én de vuurknop');
  check(decodeInput(encodeInput({ buttons: 0, yaw: 100, pitch: -50 }))!.yaw === 100,
    'de kijkrichting verandert niet door de extra byte');
}

console.log(failed === 0 ? 'alle nat-en-vuur-controles ok' : `${failed} controle(s) gefaald`);
process.exit(failed === 0 ? 0 : 1);











