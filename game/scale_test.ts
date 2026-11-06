// De schaal van de wereld (#164, ADR 0014). Run: node game/scale_test.ts
//
// Deze test bewaakt de samenhang, niet een los getal: de speler is een mens,
// het reliëf is een landschap, het bouwgrid is één meter, en de stappen die de
// speler voelt (lopen, springen, opstappen, reiken) horen daarbij.

import {
  BLOCK_M, EYE_HEIGHT_M, HEADROOM_M, INTERACT_REACH_M, JUMP_HEIGHT_M, LEGACY_WORLD_CELLS,
  PLACE_REACH_M, PLAYER_HEIGHT_M, RELIEF_AMPLITUDES_M, RELIEF_MAX_M, RELIEF_WAVELENGTHS_M,
  SEA_LEVEL_M, STEP_UP_M, TERRAIN_LEVEL_M, WALK_SPEED_MPS,
} from './scale.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

// ---- de speler is een mens ----------------------------------------------
check(PLAYER_HEIGHT_M > 1.5 && PLAYER_HEIGHT_M < 2.1, `speler is een mens (${PLAYER_HEIGHT_M} m)`);
check(EYE_HEIGHT_M < PLAYER_HEIGHT_M && EYE_HEIGHT_M > PLAYER_HEIGHT_M - 0.2,
  `ogen zitten waar ze horen (${EYE_HEIGHT_M} m bij ${PLAYER_HEIGHT_M} m)`);
check(HEADROOM_M > 0 && HEADROOM_M < 0.3, `hoofdruimte is klein maar niet nul (${HEADROOM_M} m)`);

// ---- het bouwgrid is één meter ------------------------------------------
check(BLOCK_M === 1 && TERRAIN_LEVEL_M === 1, 'één cel, één terreinlevel en één blok zijn dezelfde meter');
check(INTERACT_REACH_M > 0.6 && INTERACT_REACH_M <= 2.5,
  `interactiebereik is armbereik met een leun (${INTERACT_REACH_M} m)`);
check(PLACE_REACH_M > 0.8 && PLACE_REACH_M < INTERACT_REACH_M,
  `plaatsen is dichterbij dan aanraken (${PLACE_REACH_M} m)`);
check(STEP_UP_M > BLOCK_M * 0.9 && STEP_UP_M < BLOCK_M * 2,
  `je stapt op één blok, niet op twee (${STEP_UP_M} m)`);
check(JUMP_HEIGHT_M > 0.4 && JUMP_HEIGHT_M < BLOCK_M,
  `een sprong is menselijk en minder dan een blok (${JUMP_HEIGHT_M} m)`);
check(WALK_SPEED_MPS > 2.5 && WALK_SPEED_MPS < 6, `loopsnelheid is een draf, geen racewagen (${WALK_SPEED_MPS} m/s)`);

// ---- het terrein is een landschap ---------------------------------------
check(RELIEF_MAX_M >= 30 && RELIEF_MAX_M <= 80, `reliëf is een landschap, geen maquette (${RELIEF_MAX_M} m)`);
check(RELIEF_MAX_M / PLAYER_HEIGHT_M > 15,
  `de hoogste top is ruim vijftien spelers boven de zee (${RELIEF_MAX_M} / ${PLAYER_HEIGHT_M})`);
check(SEA_LEVEL_M > 0 && SEA_LEVEL_M < RELIEF_MAX_M / 4,
  `zeeniveau ligt laag in het reliëf (${SEA_LEVEL_M} m)`);
check(RELIEF_WAVELENGTHS_M.length === RELIEF_AMPLITUDES_M.length,
  'elke octaaf heeft een golflengte en een amplitude');
for (let i = 1; i < RELIEF_WAVELENGTHS_M.length; i++) {
  check(RELIEF_WAVELENGTHS_M[i]! < RELIEF_WAVELENGTHS_M[i - 1]!,
    `octaaf ${i} is fijner dan octaaf ${i - 1} (${RELIEF_WAVELENGTHS_M[i - 1]} -> ${RELIEF_WAVELENGTHS_M[i]} m)`);
}
check(RELIEF_WAVELENGTHS_M[0]! > 60, `de grootste heuvel is tientallen meters breed (${RELIEF_WAVELENGTHS_M[0]} m)`);

// ---- de oude kaart blijft een echte maat --------------------------------
check(LEGACY_WORLD_CELLS === 192, `het oude eiland is 192 cellen (${LEGACY_WORLD_CELLS})`);
check(LEGACY_WORLD_CELLS * BLOCK_M > 100, 'en dus meer dan honderd meter breed');

if (failures) { console.error(`\n${failures} CONTROLE(S) MISLUKT`); process.exit(1); }
console.log('\nALLE SCHAAL-CONTROLES OK');
