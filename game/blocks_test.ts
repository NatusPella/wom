// Bouwen (#39): blokken op het terrein-raster. Run: node game/blocks_test.ts
//
// De blokken zijn wereldstaat (ADR 0012), dus deze test pint drie dingen: de
// cel-rekenkunde en de kosten (puur), de sim-tak (plaatsen, stapelen, breken,
// erop staan) en de bytevorm plus Samen spelen (een gast ziet het blok).
import { FIXED_DT, Input, TerrainSim, decodeInput, encodeInput } from './sim.ts';
import { decodeSnapshot, decodeState, type BlockState } from './state.ts';
import {
  BLOCK_COST,
  BLOCK_KIND_WOOD,
  MAX_BLOCKS_PER_CELL,
  canPlaceBlock,
  canStepUp,
  cellOf,
  targetCell,
} from './build.ts';
import { WATER_LEVEL } from './terrain-data.ts';
import { SHELTER_ROOF_LEVELS } from './shelter.ts';
import { HostSession, GuestSession } from '../net/session.ts';
import { createLink } from '../net/memtransport.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

const IDLE = encodeInput({ buttons: 0, yaw: 0, pitch: 0 });

/** Een droge cel met een droge buur 1,5 m vooruit (yaw 0 kijkt naar -z). */
function drySpot(sim: TerrainSim): { x: number; z: number } {
  // #164: de kust kan verder liggen; zoek over de grotere wereld.
  for (let z = 4; z < 400; z++) {
    for (let x = 4; x < 400; x++) {
      const here = sim.heightAt(x + 0.5, z + 0.5);
      const ahead = sim.heightAt(x + 0.5, z + 0.5 - 1.5);
      if (here > WATER_LEVEL + 0.5 && ahead > WATER_LEVEL + 0.5) {
        return { x: (x + 0.5) * 100, z: (z + 0.5) * 100 };
      }
    }
  }
  throw new Error('geen droge plek gevonden');
}

function newSim(): TerrainSim {
  const sim = new TerrainSim({ seed: 4242, animals: 0, bushes: 0 });
  sim.ensurePlayer(0);
  const spot = drySpot(sim);
  const player = sim.playerAt(0)!;
  player.x = spot.x;
  player.z = spot.z;
  player.yaw = 0;
  return sim;
}

function step(sim: TerrainSim, buttons: number, pitch = 0): void {
  sim.applyInput(0, encodeInput({ buttons, yaw: 0, pitch }));
  sim.step(FIXED_DT);
}

// ---- de cel-rekenkunde en de regel ---------------------------------------
{
  const cell = cellOf(150, 250);
  check(cell.bx === 1 && cell.bz === 2, `cm naar cel (${cell.bx}, ${cell.bz})`);
  // yaw 0 kijkt naar -z: het doel ligt 1,5 m verderop in z.
  const ahead = targetCell(5000, 5000, 0);
  check(ahead.bx === 50 && ahead.bz === 48, `1,5 m vooruit (${ahead.bx}, ${ahead.bz})`);
  // En naar het oosten kijken draait de doelcel mee. Yaw is in centiradialen:
  // -90 graden is -157, dus de speler kijkt naar +x.
  const east = targetCell(5000, 5000, -157);
  check(east.bx === 51 && east.bz === 49, `en met de kijkrichting mee (${east.bx}, ${east.bz})`);

  check(canPlaceBlock(BLOCK_COST, 0), 'met hout kan er een blok bij');
  check(!canPlaceBlock(0, 0), 'zonder hout niet');
  check(!canPlaceBlock(99, MAX_BLOCKS_PER_CELL), 'en boven de stapellimiet niet');

  // Op één blok stappen mag, een muur van twee niet (#52).
  check(canStepUp(4, 5), 'één blok hoger is opstapbaar');
  check(!canStepUp(4, 6), 'twee blokken hoger niet');
  check(canStepUp(5, 4), 'naar beneden mag altijd');
}

// ---- plaatsen kost hout, stapelt, en breekt weer -------------------------
{
  const sim = newSim();
  const player = sim.playerAt(0)!;
  player.wood = 2;

  step(sim, Input.PLACE);
  check(sim.blockStates.length === 1, `Z plaatst een blok (${sim.blockStates.length})`);
  check(player.wood === 1, `en kost ${BLOCK_COST} hout (${player.wood} over)`);
  const first = sim.blockStates[0]!;
  const target = targetCell(player.x, player.z, player.yaw);
  check(first.bx === target.bx && first.bz === target.bz && first.by === 0,
    `op de cel voor de speler (${first.bx}, ${first.bz}, niveau ${first.by})`);
  check(first.kind === BLOCK_KIND_WOOD, 'van het enige bloktype');

  // Vasthouden stapelt: elk blok kost weer een hout.
  step(sim, Input.PLACE);
  check(sim.blockStates.length === 2, `een tweede blok stapelt (${sim.blockStates.length})`);
  check(sim.blockStates[1]!.by === 1, 'op niveau 1');
  check(player.wood === 0, 'en het hout is op');

  step(sim, Input.PLACE);
  check(sim.blockStates.length === 2, 'zonder hout komt er geen derde blok');

  step(sim, Input.BREAK);
  check(sim.blockStates.length === 1, `X breekt het bovenste blok (${sim.blockStates.length})`);
  check(sim.blockStates[0]!.by === 0, 'en het onderste blijft staan');
}

// ---- de stapel is grond: de speler staat erop ---------------------------
{
  const sim = newSim();
  const player = sim.playerAt(0)!;
  player.wood = 1;
  step(sim, Input.PLACE);
  const cell = targetCell(player.x, player.z, player.yaw);
  const terrain = sim.heightAt(cell.bx + 0.5, cell.bz + 0.5);
  check(sim.groundHeightAt(cell.bx + 0.5, cell.bz + 0.5) === terrain + 1,
    `een blok verhoogt de grond met 1 m (${terrain} -> ${terrain + 1})`);
  // En de speler zelf zakt er niet doorheen als hij erop staat.
  player.x = Math.round((cell.bx + 0.5) * 100);
  player.z = Math.round((cell.bz + 0.5) * 100);
  player.onGround = false;
  for (let i = 0; i < 20; i++) step(sim, 0);
  check(Boolean(player.onGround), 'de speler landt op het blok');
  check(Math.abs(player.y - (terrain + 1 + 1.7) * 100) < 200,
    `en staat op de blokhoogte (${(player.y / 100).toFixed(2)} m)`);
}

// ---- geen blok in het water --------------------------------------------
{
  const sim = newSim();
  const player = sim.playerAt(0)!;
  player.wood = 1;
  // Zoek een natte cel en zet de speler er 1,5 m vandaan (yaw 0 kijkt naar -z).
  let water: { x: number; z: number } | null = null;
  // #164: zoek over de grotere wereld naar de kust.
  for (let z = 3; z < 400 && water === null; z++) {
    for (let x = 3; x < 400 && water === null; x++) {
      if (sim.heightAt(x + 0.5, z + 0.5) <= WATER_LEVEL) water = { x, z };
    }
  }
  check(water !== null, 'de wereld heeft water');
  player.x = Math.round((water!.x + 0.5) * 100);
  player.z = Math.round((water!.z + 0.5) * 100 + 150);
  step(sim, Input.PLACE);
  check(sim.blockStates.length === 0, 'in het water komt geen blok');
  check(player.wood === 1, 'en het hout blijft in de zak');
}

// ---- de bytevorm: blokken overleven save en snapshot --------------------
{
  const sim = newSim();
  const player = sim.playerAt(0)!;
  player.wood = 2;
  step(sim, Input.PLACE);
  step(sim, Input.PLACE);

  const back = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  back.deserialize(sim.serialize());
  check(back.blockStates.length === 2, `de save houdt de blokken (${back.blockStates.length})`);
  check(back.blockStates[1]!.by === 1, 'met hun niveau');
  check(back.blockStates[0]!.id !== back.blockStates[1]!.id, 'en elk een eigen id');

  const snap = sim.snapshot();
  const decoded = decodeSnapshot(snap);
  check(decoded !== null && decoded.blocks.length === 2, 'de snapshot draagt ze ook');
  check(decoded!.blocks[0]!.kind === BLOCK_KIND_WOOD, 'met hetzelfde bloktype');

  // Een v6-wereld: geen blokken-veld, en de lezer verzint er geen.
  const decodedState = decodeState(sim.serialize())!;
  check(decodedState.state.blocks.length === 2, 'de volle staat heeft ze');
}

// ---- een dak boven je hoofd (#51) --------------------------------------
{
  const sim = newSim();
  const player = sim.playerAt(0)!;
  player.wood = 1;
  // Kijken omhoog (pitch is in centiradialen, positief = omhoog) en Z.
  step(sim, Input.PLACE, 80);
  check(sim.blockStates.length === 1, `omhoog kijken + Z plaatst een dak (${sim.blockStates.length})`);
  const roof = sim.blockStates[0]!;
  const cell = cellOf(player.x, player.z);
  check(roof.bx === cell.bx && roof.bz === cell.bz, 'in de cel waar de speler staat');
  check(roof.by === SHELTER_ROOF_LEVELS, `op dakhoogte (${roof.by})`);
  check(player.wood === 0, 'en kost één hout');

  // Het dak tilt de speler niet op: de grond is nog steeds het terrein.
  const ground = sim.groundHeightAt(player.x / 100, player.z / 100);
  check(ground === sim.heightAt(player.x / 100, player.z / 100),
    `een dak verandert de grond onder de speler niet (${ground})`);

  // Een tweede dak op dezelfde hoogte kan niet, en zonder omhoog kijken plaats
  // je gewoon vooruit.
  player.wood = 1;
  step(sim, Input.PLACE, 80);
  check(sim.blockStates.length === 1, 'een tweede dak op dezelfde plek niet');
  step(sim, Input.PLACE, 0);
  check(sim.blockStates.length === 2, 'en zonder omhoog kijken plaats je weer vooruit');
  const ahead = sim.blockStates[1]!;
  check(ahead.by === 0 && (ahead.bx !== cell.bx || ahead.bz !== cell.bz),
    'dat blok staat op de grond in de cel voor de speler');
}

// ---- Samen spelen: de gast ziet het blok dat de host plaatst ------------
{
  const link = createLink({ latency: 0.02, jitter: 0.01, seed: 7 });
  const hostSim = new TerrainSim({ seed: 7, animals: 0, bushes: 0 });
  const host = new HostSession(hostSim);
  host.accept(link.a);
  const guestSim = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  const guest = new GuestSession(link.b, () => 0.5, 'blocktest001'.slice(0, 12), guestSim);

  const drive = (steps: number) => {
    for (let i = 0; i < steps; i++) {
      host.tick(FIXED_DT);
      guest.tick(FIXED_DT);
      link.advance(FIXED_DT);
    }
  };
  drive(60);
  check(guest.joined, 'de gast heeft de wereld');

  hostSim.ensurePlayer(0);
  const spot = drySpot(hostSim);
  const hostPlayer = hostSim.playerAt(0)!;
  hostPlayer.x = spot.x;
  hostPlayer.z = spot.z;
  hostPlayer.yaw = 0;
  hostPlayer.wood = 1;
  hostSim.applyInput(0, encodeInput({ buttons: Input.PLACE, yaw: 0, pitch: 0 }));
  hostSim.step(FIXED_DT);
  check(hostSim.blockStates.length === 1, 'de host heeft een blok geplaatst');
  drive(10);
  check(guestSim.blockStates.length === 1,
    `de gast ziet het blok (${guestSim.blockStates.length})`);
  check(guestSim.blockStates[0]!.bx === hostSim.blockStates[0]!.bx
    && guestSim.blockStates[0]!.by === hostSim.blockStates[0]!.by,
  'op dezelfde cel en hetzelfde niveau');
}

// ---- muren die tegenhouden (#52) --------------------------------------
{
  // Een muur van twee blokken in de cel voor de speler: daar kom je niet in.
  const sim = newSim();
  const player = sim.playerAt(0)!;
  const wallCell = targetCell(player.x, player.z, player.yaw);
  const blocks = sim.blockStates as BlockState[];
  blocks.push({ id: 20, bx: wallCell.bx, bz: wallCell.bz, by: 0, kind: 0 });
  blocks.push({ id: 21, bx: wallCell.bx, bz: wallCell.bz, by: 1, kind: 0 });
  const startZ = player.z;
  for (let i = 0; i < 60; i++) step(sim, Input.FORWARD);
  check(player.z < startZ - 40, `de speler loopt richting de muur (${((startZ - player.z) / 100).toFixed(2)} m)`);
  check(Math.floor(player.z / 100) >= wallCell.bz + 1,
    `maar komt niet in de muurcel (${Math.floor(player.z / 100)} vs ${wallCell.bz})`);

  // Op één blok stappen mag wel: de speler komt op het blok te staan.
  const stepUp = newSim();
  const stepper = stepUp.playerAt(0)!;
  const stepCell = targetCell(stepper.x, stepper.z, stepper.yaw);
  (stepUp.blockStates as BlockState[]).push({ id: 22, bx: stepCell.bx, bz: stepCell.bz, by: 0, kind: 0 });
  for (let i = 0; i < 30 && Math.floor(stepper.z / 100) !== stepCell.bz; i++) step(stepUp, Input.FORWARD);
  check(Math.floor(stepper.z / 100) === stepCell.bz, 'op één blok stapt de speler wel');
  const stepTerrain = stepUp.heightAt(stepper.x / 100, stepper.z / 100);
  check(Math.abs(stepper.y - (stepTerrain + 1 + 1.7) * 100) < 200,
    `en staat op de blokhoogte (${(stepper.y / 100).toFixed(2)} m)`);

  // Langs de muur schuiven blijft mogelijk: vooruit wordt geblokkeerd, rechts niet.
  // De muur is drie cellen breed, zodat de speler er niet meteen omheen schuift.
  const slide = newSim();
  const slider = slide.playerAt(0)!;
  const slideCell = targetCell(slider.x, slider.z, slider.yaw);
  const slideBlocks = slide.blockStates as BlockState[];
  for (const dx of [-1, 0, 1]) {
    slideBlocks.push({ id: 23 + dx, bx: slideCell.bx + dx, bz: slideCell.bz, by: 0, kind: 0 });
    slideBlocks.push({ id: 30 + dx, bx: slideCell.bx + dx, bz: slideCell.bz, by: 1, kind: 0 });
  }
  const slideX = slider.x;
  for (let i = 0; i < 12; i++) step(slide, Input.FORWARD | Input.RIGHT);
  check(slider.x > slideX + 20, `de speler schuift langs de muur (${((slider.x - slideX) / 100).toFixed(2)} m)`);
  check(Math.floor(slider.z / 100) >= slideCell.bz + 1, 'en blijft aan de goede kant');
}

// ---- Samen spelen: de gast ziet dezelfde muur en dezelfde blokkade ------
{
  const link = createLink({ latency: 0.02, jitter: 0.01, seed: 9 });
  const hostSim = new TerrainSim({ seed: 9, animals: 0, bushes: 0 });
  const host = new HostSession(hostSim);
  host.accept(link.a);
  const guestSim = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  const guest = new GuestSession(link.b, () => 0.5, 'walltest0001'.slice(0, 12), guestSim);
  const drive = (steps: number) => {
    for (let i = 0; i < steps; i++) {
      host.tick(FIXED_DT);
      guest.tick(FIXED_DT);
      link.advance(FIXED_DT);
    }
  };
  drive(60);
  check(guest.joined, 'de gast heeft de wereld');

  hostSim.ensurePlayer(0);
  const spot = drySpot(hostSim);
  const player = hostSim.playerAt(0)!;
  player.x = spot.x;
  player.z = spot.z;
  player.yaw = 0;
  const wallCell = targetCell(player.x, player.z, 0);
  const blocks = hostSim.blockStates as BlockState[];
  blocks.push({ id: 30, bx: wallCell.bx, bz: wallCell.bz, by: 0, kind: 0 });
  blocks.push({ id: 31, bx: wallCell.bx, bz: wallCell.bz, by: 1, kind: 0 });
  for (let i = 0; i < 60; i++) {
    hostSim.applyInput(0, encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 }));
    drive(1);
  }
  check(Math.floor(player.z / 100) >= wallCell.bz + 1,
    `de host loopt niet door de muur (${Math.floor(player.z / 100)} vs ${wallCell.bz})`);
  drive(10);
  check(guestSim.playerAt(0) !== undefined
    && guestSim.playerAt(0)!.z === player.z,
  `en de gast ziet dezelfde geblokkeerde positie (${guestSim.playerAt(0)?.z} vs ${player.z})`);
  check(guestSim.blockStates.length === 2, 'de gast ziet de muur ook');
}

// ---- hotbar en materiaalsoorten (#70, #66) ------------------------------
{
  const sim = newSim();
  const player = sim.playerAt(0)!;
  player.wood = 3;
  step(sim, Input.PLACE);
  check(sim.blockStates[0]!.kind === 0 && player.wood === 2,
    `hout plaatsen kost één (${sim.blockStates[0]!.kind}, ${player.wood})`);

  // Steen: vak 1, kost twee hout.
  player.wood = 3;
  sim.applyInput(0, encodeInput({ buttons: Input.PLACE, yaw: 0, pitch: 0, slot: 1 }));
  sim.step(FIXED_DT);
  check(sim.blockStates[1]!.kind === 1 && player.wood === 1,
    `steen kost twee en is steen (${sim.blockStates[1]!.kind}, ${player.wood})`);
  check(player.hotbar === 1, `de sim kent de gekozen hotbar (${player.hotbar})`);

  // Een gereedschap in de hand plaatst niets.
  const count = sim.blockStates.length;
  sim.applyInput(0, encodeInput({ buttons: Input.PLACE, yaw: 0, pitch: 0, slot: 3 }));
  sim.step(FIXED_DT);
  check(sim.blockStates.length === count, 'een gereedschap in de hand plaatst niets');

  // Te weinig hout voor steen: niets.
  player.wood = 1;
  sim.applyInput(0, encodeInput({ buttons: Input.PLACE, yaw: 0, pitch: 0, slot: 1 }));
  sim.step(FIXED_DT);
  check(sim.blockStates.length === count, 'zonder genoeg hout geen steenblok');

  // De hotbar overleeft de save, en een oude save leest als vak 0.
  player.hotbar = 2;
  const decoded = decodeState(sim.serialize())!;
  check(decoded.state.players[0]!.hotbar === 2,
    `de hotbar overleeft de save (${decoded.state.players[0]!.hotbar})`);

  // Het invoerframe draagt het vak in de zevende byte; een oud frame leest 0.
  const withSlot = decodeInput(encodeInput({ buttons: 0, yaw: 0, pitch: 0, slot: 3 }))!;
  check(withSlot.slot === 3, `het frame draagt het vak (${withSlot.slot})`);
  const oldFrame = encodeInput({ buttons: 0, yaw: 0, pitch: 0 }).slice(0, 6);
  check(decodeInput(oldFrame)!.slot === 0, 'een oud frame zonder vak leest als 0');
}

// ---- een muur van drie breed (#67) --------------------------------------
{
  const sim = newSim();
  const player = sim.playerAt(0)!;
  player.wood = 3;
  sim.applyInput(0, encodeInput({ buttons: Input.PLACE, yaw: 0, pitch: 0, slot: 0, mode: true }));
  sim.step(FIXED_DT);
  check(sim.blockStates.length === 3, `drie blokken in één handeling (${sim.blockStates.length})`);
  check(player.wood === 0, `en dat kost precies drie hout (${player.wood})`);
  const bz = sim.blockStates[0]!.bz;
  check(sim.blockStates.every((block) => block.bz === bz && block.by === 0 && block.kind === 0),
    'op één rij op de grond');
  const xs = sim.blockStates.map((block) => block.bx).sort((a, b) => a - b);
  check(xs[1] === xs[0]! + 1 && xs[2] === xs[1]! + 1, `en aaneengesloten (${xs.join(',')})`);

  // Te weinig hout voor drie blokken: niets, geen halve muur.
  const poor = newSim();
  poor.playerAt(0)!.wood = 2;
  poor.applyInput(0, encodeInput({ buttons: Input.PLACE, yaw: 0, pitch: 0, slot: 0, mode: true }));
  poor.step(FIXED_DT);
  check(poor.blockStates.length === 0, 'te weinig hout: geen halve muur');

  // Steen kost per blok twee, dus een rij van drie kost zes.
  const stone = newSim();
  const stonePlayer = stone.playerAt(0)!;
  stonePlayer.wood = 5;
  stone.applyInput(0, encodeInput({ buttons: Input.PLACE, yaw: 0, pitch: 0, slot: 1, mode: true }));
  stone.step(FIXED_DT);
  check(stone.blockStates.length === 0, 'vijf hout is niet genoeg voor drie steenblokken');
  stonePlayer.wood = 6;
  stone.applyInput(0, encodeInput({ buttons: Input.PLACE, yaw: 0, pitch: 0, slot: 1, mode: true }));
  stone.step(FIXED_DT);
  check(stone.blockStates.length === 3 && stone.blockStates.every((block) => block.kind === 1),
    'zes hout geeft drie steenblokken');
}

// ---- Samen spelen: de gast ziet de rij van de host (#67) -----------------
{
  const link = createLink({ latency: 0.02, jitter: 0.01, seed: 11 });
  const hostSim = new TerrainSim({ seed: 11, animals: 0, bushes: 0 });
  const host = new HostSession(hostSim);
  host.accept(link.a);
  const guestSim = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  const guest = new GuestSession(link.b, () => 0.5, 'wallrow00001'.slice(0, 12), guestSim);
  const drive = (steps: number) => {
    for (let i = 0; i < steps; i++) {
      host.tick(FIXED_DT);
      guest.tick(FIXED_DT);
      link.advance(FIXED_DT);
    }
  };
  drive(60);
  hostSim.ensurePlayer(0);
  const spot = drySpot(hostSim);
  const player = hostSim.playerAt(0)!;
  player.x = spot.x;
  player.z = spot.z;
  player.yaw = 0;
  player.wood = 3;
  hostSim.applyInput(0, encodeInput({ buttons: Input.PLACE, yaw: 0, pitch: 0, slot: 0, mode: true }));
  hostSim.step(FIXED_DT);
  drive(10);
  check(guestSim.blockStates.length === 3, `de gast ziet de rij (${guestSim.blockStates.length})`);
  check(guestSim.blockStates.map((block) => `${block.bx},${block.bz}`).sort().join(' ')
    === hostSim.blockStates.map((block) => `${block.bx},${block.bz}`).sort().join(' '),
  'op dezelfde cellen');
}

// ---- springen en plafonds (#68) ----------------------------------------
{
  // Een dak boven je hoofd stopt de sprong.
  const roofed = newSim();
  const roofPlayer = roofed.playerAt(0)!;
  const ownCell = cellOf(roofPlayer.x, roofPlayer.z);
  (roofed.blockStates as BlockState[]).push({ id: 40, bx: ownCell.bx, bz: ownCell.bz, by: 2, kind: 0 });
  const terrain = roofed.heightAt(roofPlayer.x / 100, roofPlayer.z / 100);
  let peakRoofed = roofPlayer.y;
  for (let i = 0; i < 40; i++) {
    step(roofed, Input.JUMP);
    peakRoofed = Math.max(peakRoofed, roofPlayer.y);
  }
  const ceilingMax = Math.round((terrain + 2 - 0.12) * 100);
  check(peakRoofed <= ceilingMax, `de sprong stopt onder het dak (${peakRoofed} <= ${ceilingMax})`);
  check(peakRoofed > Math.round((terrain + 1.7) * 100), 'en hij springt nog wel');

  // Zonder dak komt hij hoger: het plafond is wat hem tegenhoudt.
  const open = newSim();
  const openPlayer = open.playerAt(0)!;
  let peakOpen = openPlayer.y;
  for (let i = 0; i < 40; i++) {
    step(open, Input.JUMP);
    peakOpen = Math.max(peakOpen, openPlayer.y);
  }
  check(peakOpen > peakRoofed, `zonder dak springt hij hoger (${peakOpen} > ${peakRoofed})`);

  // Springen naar een blok van één hoog: je landt erop in plaats van ertegen.
  const hop = newSim();
  const hopper = hop.playerAt(0)!;
  const ahead = targetCell(hopper.x, hopper.z, hopper.yaw);
  (hop.blockStates as BlockState[]).push({ id: 41, bx: ahead.bx, bz: ahead.bz, by: 0, kind: 0 });
  let onBlock = false;
  for (let i = 0; i < 30 && !onBlock; i++) {
    step(hop, Input.JUMP | Input.FORWARD);
    onBlock = Math.floor(hopper.z / 100) === ahead.bz;
  }
  const hopTerrain = hop.heightAt(hopper.x / 100, hopper.z / 100);
  check(onBlock, 'met een sprong land je op het blok');
  check(Math.abs(hopper.y - (hopTerrain + 1 + 1.7) * 100) < 200,
    `en je staat op de blokhoogte (${(hopper.y / 100).toFixed(2)} m)`);

  // Een muur van twee hoog houdt ook een springende speler tegen.
  const wall = newSim();
  const wallPlayer = wall.playerAt(0)!;
  const wallCell = targetCell(wallPlayer.x, wallPlayer.z, wallPlayer.yaw);
  const wallBlocks = wall.blockStates as BlockState[];
  wallBlocks.push({ id: 42, bx: wallCell.bx, bz: wallCell.bz, by: 0, kind: 0 });
  wallBlocks.push({ id: 43, bx: wallCell.bx, bz: wallCell.bz, by: 1, kind: 0 });
  for (let i = 0; i < 40; i++) step(wall, Input.JUMP | Input.FORWARD);
  check(Math.floor(wallPlayer.z / 100) >= wallCell.bz + 1,
    `een sprong komt niet door een muur van twee (${Math.floor(wallPlayer.z / 100)} vs ${wallCell.bz})`);
}

// ---- determinisme: dezelfde seed en invoer geven dezelfde bytes ---------
{
  const make = (): Uint8Array => {
    const sim = newSim();
    const player = sim.playerAt(0)!;
    player.wood = 3;
    step(sim, Input.PLACE);
    step(sim, Input.PLACE);
    step(sim, Input.BREAK);
    return sim.serialize();
  };
  const one = make();
  const two = make();
  check(one.length === two.length && one.every((value, index) => value === two[index]),
    `determinisme: dezelfde seed en invoer geven dezelfde bytes (${one.length} bytes)`);
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE BOUW-TESTS OK');







