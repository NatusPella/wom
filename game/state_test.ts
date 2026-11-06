// Tests for the state codec (#118): seed + sparse deltas + entities.
//
// The wire and the save are the same bytes, and a guest lives on them, so this
// pins the format itself: far/unbounded positions, negative cells, deltas beyond
// the old window, a delta count that exceeds one u16 (a long session can edit
// more than 65535 nodes), and determinism (same state -> same bytes).
//
// Run: node game/state_test.ts

import {
  STATE_VERSION,
  encodeSnapshot,
  encodeState,
  decodeSnapshot,
  decodeState,
  stateTick,
  type PlayerState,
  type WorldState,
} from './state.ts';
import type { TerrainNode } from './terrain-delta.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function player(slot: number, x: number, z: number): PlayerState {
  return {
    slot, x, z, y: 320, vy: 0, yaw: 1234, pitch: -321,
    health: 100, hunger: 42, thirst: 43, alive: true, onGround: true,
    vx: 0, vz: 0, wetness: 0, wood: 2, tool: 1, hotbar: 2, toolWear: 20, meat: 1,
  };
}

function emptyWorld(seed: number): WorldState {
  return {
    seed, tick: 77, players: [], animals: [], bushes: [], fires: [], blocks: [], rngState: 1234,
  };
}

// The world is endless: a player 10 km out and cells on negative coordinates
// must survive the bytes. This is the reason positions are i32 since v13.
{
  const state = emptyWorld(4242);
  state.players = [player(0, 1_000_000, -2_500_000)];
  state.blocks = [{ id: 1, bx: -4000, bz: 25000, by: 1, kind: 0 }];
  const bytes = encodeState(state, [{ ix: -4000, iz: 25000, height: 3 }]);
  const decoded = decodeState(bytes);
  check(decoded !== null, 'encodeState decodeert terug');
  check(decoded!.state.players[0]!.x === 1_000_000 && decoded!.state.players[0]!.z === -2_500_000,
    `de verre speler overleeft de bytes (${decoded!.state.players[0]!.x}, ${decoded!.state.players[0]!.z})`);
  check(decoded!.state.blocks[0]!.bx === -4000 && decoded!.state.blocks[0]!.bz === 25000,
    'een blok op negatieve en verre cellen overleeft de bytes');
  check(decoded!.deltas[0]!.ix === -4000 && decoded!.deltas[0]!.iz === 25000,
    'een delta buiten de oude kaart overleeft de bytes');
  check(decoded!.state.tick === 77 && decoded!.state.rngState === 1234, 'tick en PRNG-cursor komen mee');
  check(stateTick(bytes) === 77, 'stateTick leest de tick zonder de wereld te bouwen');
}

// Same state -> same bytes, deltas included, regardless of the order they were
// collected in (the serialize path sorts them).
{
  const deltas: TerrainNode[] = [
    { ix: 10, iz: 4, height: 5 },
    { ix: -3, iz: 4, height: 2 },
    { ix: 1_000_000, iz: -1_000_000, height: 1 },
  ].sort((x, y) => (x.iz - y.iz) || (x.ix - y.ix));
  const state = emptyWorld(7);
  const a = encodeState(state, deltas);
  const b = encodeState(state, deltas);
  check(sameBytes(a, b), 'dezelfde staat geeft dezelfde bytes');

  const back = decodeState(a)!;
  check(back.deltas.length === 3, 'alle drie de deltas komen terug');
  const again = encodeState({ ...back.state }, back.deltas);
  check(sameBytes(a, again), 'decode -> encode is byte-identiek');
}

// A long session can edit more than 65535 nodes: the full state uses a u32
// count, so no edit may be dropped silently.
{
  const many: TerrainNode[] = [];
  for (let i = 0; i < 70_000; i++) many.push({ ix: i % 300, iz: Math.floor(i / 300), height: (i % 8) });
  const state = emptyWorld(11);
  const bytes = encodeState(state, many);
  const decoded = decodeState(bytes);
  check(decoded !== null && decoded!.deltas.length === 70_000,
    `meer dan 65535 deltas overleven de save (${decoded?.deltas.length})`);
  check(decoded!.deltas[69_999]!.ix === many[69_999]!.ix, 'ook de laatste delta');
}

// The snapshot delta is a different, smaller format: only changed nodes, no
// seed, no full world. Far nodes and far players must still travel.
{
  const snap = encodeSnapshot({
    tick: 100,
    players: [player(3, -90_000, 60_000)],
    animals: [], bushes: [], fires: [], blocks: [],
    terrain: { nodes: [{ ix: 5000, iz: -7000, height: 6 }] },
  });
  const back = decodeSnapshot(snap);
  check(back !== null, 'snapshot decodeert');
  check(back!.players[0]!.x === -90_000 && back!.players[0]!.z === 60_000, 'de verre speler reist in de snapshot');
  check(back!.terrain.nodes[0]!.ix === 5000 && back!.terrain.nodes[0]!.height === 6,
    'en de verre terrein-delta ook');
}

// A fresh world costs almost nothing: seed + entities, no 37 kB heightmap.
{
  const fresh = encodeState(emptyWorld(1), []);
  check(fresh.length < 64, `een lege wereld is een paar bytes (${fresh.length})`);
  const decoded = decodeState(fresh)!;
  check(decoded.deltas.length === 0, 'zonder bewerkingen zijn er geen deltas');
  check(STATE_VERSION === 14, `de staatsversie is opgehoogd (${STATE_VERSION})`);
}

// Corrupt bytes are "no world", never a throw into the frame loop.
{
  check(decodeState(new Uint8Array(0)) === null, 'een lege staat decodeert naar null');
  check(decodeState(new Uint8Array([99, 1, 2, 3])) === null, 'een onbekende versie decodeert naar null');
  check(decodeSnapshot(new Uint8Array([13])) === null, 'een afgeknotte snapshot decodeert naar null');
  check(stateTick(new Uint8Array([1, 2])) === null, 'stateTick op onzin geeft null');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE STATE-TESTS OK');

