// Unit tests for the world prompts (#116). Pure: no DOM, no THREE, no browser.
//
// Run: node web/prompts_test.ts

import {
  ACCENT,
  HINT_RANGE_M,
  INTERACT_RANGE_M,
  InteractionKind,
  collectInteractions,
  displayKey,
  keyboardLabel,
  nearestInteraction,
  placePrompt,
  projectToScreen,
  promptWeight,
  type CameraView,
  type PromptCandidate,
  type PromptWorld,
} from './prompts.ts';
import { canStoke } from '../game/fire.ts';
import { SEASON_TICKS, weatherAt } from '../game/weather.ts';
import { PlantKind, type BlockState, type BushState, type FireState, type PlayerState } from '../game/state.ts';
import { Tool } from '../game/tools.ts';
import { WATER_LEVEL } from '../game/terrain-data.ts';

let failures = 0;
function check(cond: boolean, msg: string): void {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

function player(overrides: Partial<PlayerState> = {}): PlayerState {
  return {
    slot: 0, x: 1000, z: 1000, y: 470, vy: 0, yaw: 0, pitch: 0,
    health: 100, hunger: 0, thirst: 0, alive: true, onGround: true,
    vx: 0, vz: 0, wetness: 0, wood: 0, tool: Tool.NONE, hotbar: 0, toolWear: 0, meat: 0,
    ...overrides,
  };
}

function bush(overrides: Partial<BushState> = {}): BushState {
  return { id: 1, kind: PlantKind.BUSH, x: 1050, z: 1000, berries: 3, regrowMs: 0, ...overrides };
}

function fire(overrides: Partial<FireState> = {}): FireState {
  return { id: 1, x: 1000, z: 1050, remainingMs: 60_000, ...overrides };
}

function block(overrides: Partial<BlockState> = {}): BlockState {
  return { id: 1, bx: 10, bz: 8, by: 0, kind: 0, ...overrides };
}

/** A dry world at height 3 m; the player looks down -z from (10, 10). */
function world(overrides: Partial<PromptWorld> = {}): PromptWorld {
  return {
    player: player(),
    weather: weatherAt(1337, 0),
    plants: [],
    fires: [],
    blocks: [],
    groundAt: () => 3,
    atWater: false,
    waterAt: null,
    ...overrides,
  };
}

function find(worldState: PromptWorld, kind: InteractionKind) {
  return collectInteractions(worldState).find((candidate) => candidate.kind === kind);
}

// ---- selection: empty, reach, priority, distance --------------------------

check(nearestInteraction([]) === null, 'een lege lijst geeft geen prompt');

const outOfReach: PromptCandidate = {
  kind: InteractionKind.EAT, action: 'use', label: 'Bessen eten',
  at: { x: 0, y: 0, z: 0 }, distance: 5, reach: INTERACT_RANGE_M, priority: 50,
};
check(nearestInteraction([outOfReach]) === null, 'buiten bereik en zonder hint: niets');

const nearFruit: PromptCandidate = {
  kind: InteractionKind.EAT, action: 'use', label: 'Bessen eten',
  at: { x: 0, y: 0, z: 0 }, distance: 1, reach: INTERACT_RANGE_M, priority: 55,
};
const farTree: PromptCandidate = {
  kind: InteractionKind.CHOP, action: 'use', label: 'Boom omhakken',
  at: { x: 0, y: 0, z: 2 }, distance: 2, reach: INTERACT_RANGE_M, priority: 80,
};
const picked = nearestInteraction([nearFruit, farTree]);
check(picked?.id === InteractionKind.CHOP,
  `prioriteit wint van afstand: de boom (${picked?.id})`);
check(picked?.key === 'E', 'en de chip toont de standaardtoets');

const samePriority: PromptCandidate[] = [
  { ...nearFruit, distance: 2 },
  { ...nearFruit, kind: InteractionKind.WOOD, label: 'Hout sprokkelen', distance: 0.5 },
];
const nearest = nearestInteraction(samePriority);
check(nearest?.id === InteractionKind.WOOD, 'bij gelijke prioriteit wint de dichtstbijzijnde');
check(nearest?.actionable === true, 'en die is uitvoerbaar');

const tie = nearestInteraction([nearFruit, { ...nearFruit, distance: 1, kind: InteractionKind.EAT }]);
check(tie?.id === InteractionKind.EAT, 'een gelijkspel valt terug op de eerste kandidaat');

const bad = nearestInteraction([{ ...nearFruit, distance: Number.NaN }]);
check(bad === null, 'een ongeldige afstand telt niet mee');

const hint = nearestInteraction([outOfReach], { hintRange: HINT_RANGE_M });
check(hint !== null && hint.actionable === false, 'buiten bereik blijft hij als hint staan');
check(hint !== null && hint.weight < 1 && hint.weight >= 0.3,
  `en de hint is gedimd (${hint?.weight})`);

const stokeWithSecondary: PromptCandidate = {
  kind: InteractionKind.STOKE, action: 'fire', label: 'Vuur aanwakkeren',
  at: { x: 0, y: 0, z: 0 }, distance: 1, reach: 3, priority: 90,
  secondary: { label: 'Doven', action: 'use' },
};
const withSecondary = nearestInteraction([stokeWithSecondary], { keys: { fire: 'Q', use: 'F' } });
check(withSecondary?.key === 'Q', 'de chip gebruikt de eigen binding voor FIRE');
check(withSecondary?.secondaries.length === 1, 'hoogstens één secundaire');
check(withSecondary?.secondaries[0].key === 'F', 'en die secundaire toont zijn eigen toets');

const hintNoSecondary = nearestInteraction(
  [{ ...stokeWithSecondary, distance: 8, reach: 3 }],
  { hintRange: HINT_RANGE_M },
);
check(hintNoSecondary?.secondaries.length === 0,
  'een hint buiten bereik belooft geen tweede actie');

// ---- key names -----------------------------------------------------------

const bindings = {
  use: ['e', 'E', 'pad:use', 'touch:use'],
  fire: ['q', 'Q', 'pad:fire', 'touch:fire'],
  place: ['z', 'Z', 'pad:place', 'touch:place'],
  break: ['x', 'X', 'pad:break', 'touch:break'],
};
check(displayKey('use', bindings, 'keyboard') === 'E', 'toetsenbord: E');
check(displayKey('use', bindings, 'gamepad') === 'X', 'gamepad: de X-knop');
check(displayKey('use', bindings, 'touch') === 'tik', 'aanraking: "tik"');
check(displayKey('fire', bindings, 'keyboard') === 'Q', 'vuur: Q');
check(keyboardLabel(' ') === 'spatie', 'spatie leest als "spatie"');
check(keyboardLabel('ArrowUp') === 'pijl up', 'pijltjestoetsen lezen als "pijl up"');

// ---- collectInteractions: plants -----------------------------------------

check(find(world({ plants: [bush()] }), InteractionKind.EAT) !== undefined,
  'een struik met bessen geeft een eet-actie');
check(find(world({ plants: [bush()] }), InteractionKind.WOOD) === undefined,
  'en geen sprokkel-actie: eten gaat voor');
const bare = find(world({ plants: [bush({ berries: 0 })] }), InteractionKind.WOOD);
check(bare !== undefined, 'een kale struik geeft hout sprokkelen');
check(bare?.label === 'Hout sprokkelen' && bare?.action === 'use', 'met de juiste tekst en toets');

const unarmedTree = find(world({ plants: [bush({ kind: PlantKind.TREE, berries: 0 })] }), InteractionKind.CHOP);
check(unarmedTree !== undefined, 'een boom binnen bereik geeft altijd een chip');
check(unarmedTree?.action === null && unarmedTree?.label.includes('bijl'),
  'zonder gereedschap zegt hij dat er een bijl nodig is, zonder toets');

const armedTree = find(world({
  player: player({ tool: Tool.AXE }),
  plants: [bush({ kind: PlantKind.TREE, berries: 0 })],
}), InteractionKind.CHOP);
check(armedTree?.action === 'use' && armedTree?.label === 'Boom omhakken',
  'met een bijl wordt het "Boom omhakken" op E');

const mushroom = find(world({
  weather: weatherAt(1337, SEASON_TICKS * 2 + 1),
  plants: [bush({ kind: PlantKind.MUSHROOM, berries: 2 })],
}), InteractionKind.EAT);
check(mushroom?.label === 'Paddenstoelen eten', 'een paddenstoel noemt zichzelf (in de herfst)');

// ---- collectInteractions: fire -------------------------------------------

const stokableFire = find(world({ player: player({ wood: 3 }), fires: [fire()] }), InteractionKind.STOKE);
check(stokableFire !== undefined && canStoke(3, 60_000),
  'een laag vuur met hout geeft aanwakkeren');
check(stokableFire?.secondary?.label === 'Doven', 'met doven als secundaire');
const freshFire = find(world({ player: player({ wood: 3 }), fires: [fire({ remainingMs: 5 * 60_000 })] }), InteractionKind.STOKE);
check(freshFire === undefined, 'een vers vuur valt niet aan te wakkeren');
const douse = find(world({ player: player({ wood: 0 }), fires: [fire({ remainingMs: 5 * 60_000 })] }), InteractionKind.DOUSE);
check(douse?.label === 'Vuur doven', 'een brandend vuur kun je doven');

const light = find(world({ player: player({ wood: 2 }) }), InteractionKind.FIRE);
check(light?.label === 'Vuur maken' && light?.action === 'fire', 'met twee hout kun je een vuur maken');
check(find(world({ player: player({ wood: 0 }) }), InteractionKind.FIRE) === undefined,
  'zonder hout geen vuur-chip');
check(find(world({ player: player({ wood: 2 }), fires: [fire()] }), InteractionKind.FIRE) === undefined,
  'niet naast een bestaand vuur: dat zou de sim weigeren');
check(find(world({ player: player({ wood: 2 }), groundAt: () => WATER_LEVEL - 0.5 }), InteractionKind.FIRE) === undefined,
  'en niet in het water');

// ---- collectInteractions: building and planting --------------------------

const place = find(world({ player: player({ wood: 3, hotbar: 0 }) }), InteractionKind.PLACE);
check(place?.label === 'Plaats hout' && place?.action === 'place', 'Z plaatst het gekozen blok');
check(place?.distance !== undefined && place.distance > 0, 'met een echte afstand tot de cel');

const stonePlace = find(world({ player: player({ wood: 3, hotbar: 1 }) }), InteractionKind.PLACE);
check(stonePlace?.label === 'Plaats steen', 'het actieve vak bepaalt de tekst');

check(find(world({ player: player({ wood: 0, hotbar: 0 }) }), InteractionKind.PLACE) === undefined,
  'zonder hout geen plaats-chip');

const withBlock = world({ blocks: [block()] });
const breakChip = find(withBlock, InteractionKind.BREAK);
check(breakChip?.label === 'Blok breken' && breakChip?.action === 'break', 'X breekt het blok voor je');
check(find(withBlock, InteractionKind.PLACE) === undefined,
  'op een bezette cel verschijnt geen plaats-chip');

const stoneBlock = world({ blocks: [block({ kind: 1 })], player: player({ tool: Tool.NONE }) });
check(find(stoneBlock, InteractionKind.BREAK) === undefined,
  'steen zonder pikhouweel levert geen breek-chip');
const stonePick = world({ blocks: [block({ kind: 1 })], player: player({ tool: Tool.PICK }) });
check(find(stonePick, InteractionKind.BREAK) !== undefined, 'met een pikhouweel wel');

const plant = find(world({ player: player({ wood: 1 }) }), InteractionKind.PLANT);
check(plant?.label === 'Zaailing planten', 'een hout en droge grond geeft planten');
check(find(world({ player: player({ wood: 0 }) }), InteractionKind.PLANT) === undefined,
  'zonder hout niet planten');
const occupied = world({ player: player({ wood: 1 }), plants: [bush({ x: 1050, z: 850 })] });
check(find(occupied, InteractionKind.PLANT) === undefined,
  'niet planten boven op een bestaande plant');

// ---- collectInteractions: drinking ---------------------------------------

const drink = find(world({ atWater: true, waterAt: { x: 10.4, z: 10 } }), InteractionKind.DRINK);
check(drink?.label === 'Drink water' && drink?.at.y > WATER_LEVEL, 'drinken bij het water');
check(find(world({ atWater: false, waterAt: { x: 10.4, z: 10 } }), InteractionKind.DRINK) === undefined,
  'niet drinken op droge grond');

// ---- the full selection the game shows -----------------------------------

const full = nearestInteraction(collectInteractions(world({
  player: player({ wood: 3, tool: Tool.AXE }),
  plants: [bush({ kind: PlantKind.TREE, berries: 0 })],
  fires: [fire()],
})), { keys: { use: 'E', fire: 'Q' }, hintRange: HINT_RANGE_M });
check(full?.id === InteractionKind.STOKE, 'een laag vuur gaat voor de boom (de urgentste actie)');
check(full?.actionable === true, 'en hij is uitvoerbaar');

// ---- projection ----------------------------------------------------------

const camera: CameraView = { x: 0, y: 0, z: 0, yaw: 0, pitch: 0, width: 800, height: 600 };
const ahead = projectToScreen({ x: 0, y: 0, z: -5 }, camera);
check(!ahead.behind && Math.abs(ahead.x - 400) < 0.001 && Math.abs(ahead.y - 300) < 0.001,
  'recht vooruit projecteert op het midden');
check(projectToScreen({ x: 0, y: 0, z: 5 }, camera).behind, 'achter de camera is achter');
const right = projectToScreen({ x: 1, y: 0, z: -5 }, camera);
check(right.x > 400, 'rechts van de camera komt rechts in beeld');
const lookUp: CameraView = { ...camera, pitch: 0.3 };
const below = projectToScreen({ x: 0, y: 0, z: -5 }, lookUp);
check(below.y > 300, 'kijkt de camera omhoog, dan zakt het punt in beeld');
const turned: CameraView = { ...camera, yaw: Math.PI / 2 };
const turnedAhead = projectToScreen({ x: -5, y: 0, z: 0 }, turned);
check(!turnedAhead.behind && Math.abs(turnedAhead.x - 400) < 0.001,
  'gedraaid kijkt hij de nieuwe richting in');

// ---- dot → line → chip layout -------------------------------------------

const layout = placePrompt({ x: 100, y: 100 }, { width: 120, height: 30 }, { width: 800, height: 600 });
check(layout.visible && !layout.flipX && !layout.flipY, 'een prompt midden in beeld klapt niet om');
check(layout.chip.x === 120 && layout.chip.y === 50, `de chip staat rechtsboven de punt (${layout.chip.x}, ${layout.chip.y})`);
check(layout.line.x1 === 100 && layout.line.y1 === 100, 'de lijn begint bij de punt');
check(layout.line.x2 === 120 && layout.line.y2 === 80, 'en eindigt op de rand van de chip');

const rightEdge = placePrompt({ x: 780, y: 300 }, { width: 120, height: 30 }, { width: 800, height: 600 });
check(rightEdge.flipX, 'bij de rechterrand klapt de chip om');
check(rightEdge.chip.x + 120 <= 800 - 12 + 0.001, 'en blijft binnen het scherm');

const topEdge = placePrompt({ x: 100, y: 10 }, { width: 120, height: 30 }, { width: 800, height: 600 });
check(topEdge.flipY && topEdge.chip.y >= 12, 'bovenaan zakt de chip onder de punt');

const offScreen = placePrompt({ x: 2000, y: 300 }, { width: 120, height: 30 }, { width: 800, height: 600 });
check(offScreen.visible === false, 'ver buiten beeld is de prompt onzichtbaar');

check(promptWeight(INTERACT_RANGE_M, INTERACT_RANGE_M, HINT_RANGE_M) === 1,
  'binnen bereik is de prompt vol zichtbaar');
const fading = promptWeight((INTERACT_RANGE_M + HINT_RANGE_M) / 2, INTERACT_RANGE_M, HINT_RANGE_M);
check(fading < 1 && fading > 0.3, `halverwege de hintstraal is hij gedimd (${fading.toFixed(2)})`);
check(promptWeight(200, INTERACT_RANGE_M, HINT_RANGE_M) === 0.3,
  'op de rand van de hintstraal blijft hij minimaal zichtbaar');
check(Object.keys(ACCENT).length === Object.keys(InteractionKind).length,
  'elk soort heeft een accentkleur');

if (failures > 0) {
  console.error(`\n${failures} controle(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE PROMPT-CONTROLES OK');
