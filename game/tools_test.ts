// Gereedschap (#38, #69): de bijl, de pikhouweel en slijtage.
// Run: node game/tools_test.ts
//
// Gereedschap is spelerstoestand (ADR 0011). Deze test pint de regel (wat kost
// het, wat levert het op, wanneer breekt het), de sim-tak (craften, hakken,
// breken) en de bytevorm (het gereedschap en zijn duurzaamheid overleven de
// save; een v5-save leest als "geen gereedschap").
import { FIXED_DT, Input, TerrainSim, decodeInput, encodeInput } from './sim.ts';
import {
  AXE_WOOD_COST, AXE_WOOD_PER_PICKUP, PICK_WOOD_COST, TOOL_USES, TOOL_WEAR_WARNING, Tool,
  canBreakKind, canCraftAxe, canCraftPick, hasAxe, hasPick, isBroken, toolExplanation,
  wearDown, woodPerPickup,
} from './tools.ts';
import { WOOD_PER_PICKUP } from './fire.ts';
import { decodeState, type BlockState } from './state.ts';
import { targetCell } from './build.ts';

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

  // #69: de pikhouweel komt pas als de bijl er is.
  check(canCraftPick(Tool.AXE, PICK_WOOD_COST), 'een bijl plus twee hout maakt een pikhouweel');
  check(!canCraftPick(Tool.NONE, PICK_WOOD_COST), 'zonder bijl geen pikhouweel');
  check(!canCraftPick(Tool.PICK, 99), 'met een pikhouweel maak je er geen tweede');
  check(hasPick(Tool.PICK) && !hasPick(Tool.AXE), 'de pikhouweel is een eigen Tool-waarde');

  check(woodPerPickup(Tool.NONE) === WOOD_PER_PICKUP,
    `zonder bijl levert een struik ${WOOD_PER_PICKUP} hout`);
  check(woodPerPickup(Tool.AXE) === AXE_WOOD_PER_PICKUP,
    `met bijl ${AXE_WOOD_PER_PICKUP}`);

  // #159: craften is herbindbaar, dus de hint noemt geen hardcoded toets meer.
  check(toolExplanation(Tool.NONE, AXE_WOOD_COST)?.includes('C') === false,
    'de HUD noemt geen hardcoded toets voor het maken van de bijl');
  check(toolExplanation(Tool.NONE, AXE_WOOD_COST)?.includes('bijl') === true,
    'maar wel de actie: een bijl maken');
  check(toolExplanation(Tool.AXE, 99)?.includes('pikhouweel') === true,
    'en met een bijl noemt hij de pikhouweel');
  check(toolExplanation(Tool.NONE, AXE_WOOD_COST - 1) === null, 'met te weinig hout zegt hij niets');
  check(toolExplanation(Tool.PICK, 99) === null, 'een verse pikhouweel geeft geen hint');
  check(toolExplanation(Tool.AXE, 99, TOOL_WEAR_WARNING)?.includes('bijna') === true
    || toolExplanation(Tool.AXE, 99, TOOL_WEAR_WARNING)?.includes('nog') === true,
  'bijna versleten gereedschap waarschuwt');

  // Slijtage en breken.
  check(wearDown(Tool.AXE, TOOL_USES) === TOOL_USES - 1, 'één gebruik slijt één punt');
  check(wearDown(Tool.AXE, 0) === 0, 'onder nul zakt de duurzaamheid niet');
  check(isBroken(Tool.AXE, 1) === false, 'met één punt is hij nog niet op');
  check(isBroken(Tool.AXE, 0) === true, 'op nul is hij op');
  check(canBreakKind(Tool.NONE, 0) && canBreakKind(Tool.NONE, 2), 'hout en klei breek je met de hand');
  check(!canBreakKind(Tool.NONE, 1), 'steen niet');
  check(canBreakKind(Tool.PICK, 1) && canBreakKind(Tool.PICK, 0), 'een pikhouweel breekt steen en de rest');
}

// ---- de sim: craften kost hout en gaat van bijl naar pikhouweel -----------
{
  const sim = newSim();
  const player = sim.playerAt(0)!;
  player.wood = AXE_WOOD_COST + 3;
  sim.applyInput(0, encodeInput({ buttons: Input.CRAFT, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(player.tool === Tool.AXE, `C maakt een bijl (tool ${player.tool})`);
  check(player.toolWear === TOOL_USES, `een verse bijl heeft volle duurzaamheid (${player.toolWear})`);
  check(player.wood === 3, `en kost precies ${AXE_WOOD_COST} hout (${player.wood} over)`);

  // Vasthouden: één druk maakt één gereedschap, ook over meerdere frames.
  for (let i = 0; i < 5; i++) {
    sim.applyInput(0, encodeInput({ buttons: Input.CRAFT, yaw: 0, pitch: 0 }));
    sim.step(FIXED_DT);
  }
  check(player.tool === Tool.AXE, 'vasthouden maakt geen tweede gereedschap');
  check(player.wood === 3, `en kost geen extra hout (${player.wood})`);

  // Een losse tweede tik (met een frame ertussen) maakt de pikhouweel.
  sim.applyInput(0, encodeInput({ buttons: 0, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  sim.applyInput(0, encodeInput({ buttons: Input.CRAFT, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(player.tool === Tool.PICK, 'de tweede tik maakt de pikhouweel');
  check(player.wood === 1, `en kost twee hout (${player.wood} over)`);
  check(player.toolWear === TOOL_USES, 'ook de pikhouweel is vers');
}

// ---- hakken: met bijl drie hout per kale struik, en de bijl slijt ---------
{
  const withAxe = newSim();
  const axePlayer = withAxe.playerAt(0)!;
  axePlayer.tool = Tool.AXE;
  axePlayer.toolWear = TOOL_USES;
  atBareBush(withAxe);
  axePlayer.wood = 0;
  withAxe.applyInput(0, encodeInput({ buttons: Input.USE, yaw: 0, pitch: 0 }));
  withAxe.step(FIXED_DT);
  check(axePlayer.wood === AXE_WOOD_PER_PICKUP,
    `met de bijl levert de struik ${axePlayer.wood} hout`);
  check(axePlayer.toolWear === TOOL_USES - 1,
    `en de bijl slijt één punt (${axePlayer.toolWear})`);

  const withoutAxe = newSim();
  const barePlayer = withoutAxe.playerAt(0)!;
  atBareBush(withoutAxe);
  barePlayer.wood = 0;
  withoutAxe.applyInput(0, encodeInput({ buttons: Input.USE, yaw: 0, pitch: 0 }));
  withoutAxe.step(FIXED_DT);
  check(barePlayer.wood === WOOD_PER_PICKUP,
    `zonder bijl blijft het bij ${barePlayer.wood}`);

  // De laatste gebruik: de struik levert nog hout, daarna breekt de bijl.
  const last = newSim();
  const lastPlayer = last.playerAt(0)!;
  lastPlayer.tool = Tool.AXE;
  lastPlayer.toolWear = 1;
  atBareBush(last);
  lastPlayer.wood = 0;
  last.applyInput(0, encodeInput({ buttons: Input.USE, yaw: 0, pitch: 0 }));
  last.step(FIXED_DT);
  check(lastPlayer.wood === AXE_WOOD_PER_PICKUP, 'de laatste oogst levert nog hout');
  check(lastPlayer.tool === Tool.NONE, 'en dan breekt de bijl');
  check(lastPlayer.toolWear === 0, 'met duurzaamheid nul');
}

// ---- breken: steen vraagt een pikhouweel (#69) ---------------------------
{
  const sim = newSim();
  const player = sim.playerAt(0)!;
  player.yaw = 0;
  const blocks = sim.blockStates as BlockState[];
  const target = targetCell(player.x, player.z, player.yaw);
  const bx = target.bx;
  const bz = target.bz;
  blocks.push({ id: 500, bx, bz, by: 0, kind: 1 });

  // Zonder pikhouweel blijft de steen staan.
  sim.applyInput(0, encodeInput({ buttons: Input.BREAK, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(blocks.length === 1, 'zonder pikhouweel blijft steen staan');

  // Met een verse pikhouweel breekt hij, en slijt het gereedschap.
  player.tool = Tool.PICK;
  player.toolWear = TOOL_USES;
  sim.applyInput(0, encodeInput({ buttons: Input.BREAK, yaw: 0, pitch: 0 }));
  sim.step(FIXED_DT);
  check(blocks.length === 0, 'met een pikhouweel breekt steen');
  check(player.toolWear === TOOL_USES - 1, `en de pikhouweel slijt (${player.toolWear})`);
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
  check(back.playerAt(0)!.toolWear === TOOL_USES,
    `en de duurzaamheid ook (${back.playerAt(0)!.toolWear})`);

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



