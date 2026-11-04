// Gereedschap (#38): de bijl. Run: node game/tools_test.ts
//
// De bijl is spelerstoestand (ADR 0011). Deze test pint de regel (wat kost hij,
// wat levert hij op), de sim-tak (craften, hakken) en de bytevorm (de bijl
// overleeft de save; een v5-save leest als "geen gereedschap").
import { FIXED_DT, Input, TerrainSim, decodeInput, encodeInput } from './sim.ts';
import { Tool, AXE_WOOD_COST, AXE_WOOD_PER_PICKUP, canCraftAxe, hasAxe, toolExplanation, woodPerPickup } from './tools.ts';
import { WOOD_PER_PICKUP } from './fire.ts';
import { decodeState } from './state.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

function newSim(): TerrainSim {
  const sim = new TerrainSim({ seed: 4242, animals: 0, bushes: 8 });
  sim.ensurePlayer(0);
  return sim;
}

/** Zet de speler op een kale struik, zodat USE hout sprokkelt en niet eet. */
function atBareBush(sim: TerrainSim): void {
  const player = sim.playerAt(0)!;
  const bush = sim.bushStates.find((plant) => plant.kind === 0)!;
  bush.berries = 0;
  player.x = bush.x;
  player.z = bush.z;
}

// ---- de regel zelf --------------------------------------------------------
{
  check(canCraftAxe(Tool.NONE, AXE_WOOD_COST), `twee hout maakt een bijl (${AXE_WOOD_COST})`);
  check(!canCraftAxe(Tool.NONE, AXE_WOOD_COST - 1), 'met één hout niet');
  check(!canCraftAxe(Tool.AXE, 99), 'met een bijl maak je er geen tweede');
  check(hasAxe(Tool.AXE) && !hasAxe(Tool.NONE), 'de bijl is een Tool-waarde, geen vlag');

  check(woodPerPickup(Tool.NONE) === WOOD_PER_PICKUP,
    `zonder bijl levert een struik ${WOOD_PER_PICKUP} hout`);
  check(woodPerPickup(Tool.AXE) === AXE_WOOD_PER_PICKUP,
    `met bijl ${AXE_WOOD_PER_PICKUP}`);

  check(toolExplanation(Tool.NONE, AXE_WOOD_COST)?.includes('C') === true,
    'de HUD noemt de toets waarmee je de bijl maakt');
  check(toolExplanation(Tool.AXE, 99) === null, 'wie de bijl heeft krijgt geen hint meer');
  check(toolExplanation(Tool.NONE, AXE_WOOD_COST - 1) === null, 'en met te weinig hout ook niet');
}

// ---- de sim: craften kost hout en kan maar één keer -----------------------
{
  const sim = newSim();
  const player = sim.playerAt(0)!;
  player.wood = AXE_WOOD_COST + 3;
  sim.applyInput(0, encodeInput({ buttons: Input.CRAFT, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(player.tool === Tool.AXE, `C maakt een bijl (tool ${player.tool})`);
  check(player.wood === 3, `en kost precies ${AXE_WOOD_COST} hout (${player.wood} over)`);

  // De knop blijft ingedrukt: dat mag geen tweede bijl of extra hout kosten.
  for (let i = 0; i < 5; i++) sim.step(FIXED_DT);
  check(player.wood === 3, `vasthouden kost niets extra (${player.wood})`);
  check(player.tool === Tool.AXE, 'en er komt geen tweede bijl');
}

// ---- hakken: met bijl drie hout per kale struik, zonder bijl één ----------
{
  const withAxe = newSim();
  const axePlayer = withAxe.playerAt(0)!;
  axePlayer.tool = Tool.AXE;
  atBareBush(withAxe);
  axePlayer.wood = 0;
  withAxe.applyInput(0, encodeInput({ buttons: Input.USE, yaw: 0, pitch: 0 }));
  withAxe.step(FIXED_DT);
  check(axePlayer.wood === AXE_WOOD_PER_PICKUP,
    `met de bijl levert de struik ${axePlayer.wood} hout`);

  const withoutAxe = newSim();
  const barePlayer = withoutAxe.playerAt(0)!;
  atBareBush(withoutAxe);
  barePlayer.wood = 0;
  withoutAxe.applyInput(0, encodeInput({ buttons: Input.USE, yaw: 0, pitch: 0 }));
  withoutAxe.step(FIXED_DT);
  check(barePlayer.wood === WOOD_PER_PICKUP,
    `zonder bijl blijft het bij ${barePlayer.wood}`);
}

// ---- te weinig hout: de knop doet niets -----------------------------------
{
  const sim = newSim();
  const player = sim.playerAt(0)!;
  player.wood = AXE_WOOD_COST - 1;
  sim.applyInput(0, encodeInput({ buttons: Input.CRAFT, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(player.tool === Tool.NONE, 'zonder genoeg hout geen bijl');
  check(player.wood === AXE_WOOD_COST - 1, 'en het hout blijft in de zak');
}

// ---- de bytevorm: de bijl overleeft de save, v5 leest als geen gereedschap -
{
  const sim = newSim();
  const player = sim.playerAt(0)!;
  player.wood = AXE_WOOD_COST;
  sim.applyInput(0, encodeInput({ buttons: Input.CRAFT, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  const back = new TerrainSim({ seed: 1, animals: 0, bushes: 0 });
  back.deserialize(sim.serialize());
  check(back.playerAt(0)!.tool === Tool.AXE, 'de bijl overleeft opslaan en laden');

  // Met de hand een v5-save: één speler, geen tool-veld.
  const v5 = new Uint8Array([
    5, // versie
    1, 0, 0, 0, // seed
    5, 0, 0, 0, // tick
    7, 0, 0, 0, // rng-cursor
    0, 0, // geen hoogtes
    1, // één speler
    0, // slot
    0x64, 0x00, // x = 100 cm
    0xc8, 0x00, // z = 200 cm
    0x96, 0x00, // y = 150 cm
    0, 0, // vy
    0, 0, // yaw
    0, 0, // pitch
    100, // health
    0, 0, // hunger
    0, 0, // thirst
    3, // alive + onGround
    0, 0, // vx
    0, 0, // vz
    0, 0, // wetness
    2, // wood
    0, // geen dieren
    0, // geen planten
    0, 0, // geen vuren (u16 sinds v4)
  ]);
  const decoded = decodeState(v5);
  check(decoded !== null, 'een v5-save wordt nog gelezen');
  check(decoded!.state.players[0]!.tool === Tool.NONE, 'en die speler heeft geen gereedschap');
  check(decoded!.state.players[0]!.wood === 2, 'met het hout dat hij bij zich had');
}

// ---- de tiende knop reist in de bestaande staartbyte ----------------------
{
  const both = decodeInput(encodeInput({ buttons: Input.CRAFT | Input.FIRE, yaw: 0, pitch: 0 }))!;
  check((both.buttons & Input.CRAFT) !== 0, 'de craft-bit komt door het inputframe');
  check((both.buttons & Input.FIRE) !== 0, 'samen met de vuur-bit');
  // Een oud vijf-byte frame: de bit is er niet, en alles blijft leesbaar.
  const old = decodeInput(new Uint8Array([Input.USE, 0, 0, 0, 0]));
  check(old !== null && (old.buttons & Input.USE) !== 0, 'een oud vijf-byte frame leest nog');
  check(old !== null && (old.buttons & Input.CRAFT) === 0, 'en heeft geen craft-bit');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE GEREEDSCHAP-TESTS OK');
