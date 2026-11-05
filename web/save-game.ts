// Saving a world: the game's half of engine/save.ts.
//
// engine/save.ts owns versions and migrations but deliberately knows nothing
// about bytes or about how a Sim is restored. This module is the missing link,
// kept out of web/main.ts so it can be tested headless.
//
// The state travels as base64 because localStorage only stores strings. A save
// is therefore ~1.33x the raw state, which is fine: the state is a few kB.
//
// Run: node web/save-game_test.ts

import { SaveStore, type Migration, type Storage } from '../engine/save.ts';
import type { Sim } from '../contracts/sim.ts';
import { decodeState, encodeState } from '../game/state.ts';
import { Heightmap, TERRAIN_SAMPLES } from '../game/terrain-data.ts';

/** Bumped whenever the meaning of a serialized Sim changes. */
export const SAVE_VERSION = 12;

/**
 * Upgrades for saves written by older builds. The shape of each entry is
 * `{ [fromVersion]: Migration }`, i.e. the entry under key `0` turns a v0 save
 * into a v1 save.
 *
 * v1 -> v2 (#25): the state format itself gained a player velocity, and
 * `decodeState` reads both versions, so the bytes need no rewriting. The
 * envelope still has to move forward, or `SaveStore` treats a readable world as
 * a broken save and the player gets a new world instead of his own.
 *
 * v2 -> v3 (#27, #28): the same story for wet clothes and fires. The state
 * reader fills the new fields with "dry, no wood, no fires", which is the truth
 * for a world saved before they existed.
 *
 * v3 -> v4 (#29): the fire count and the fire id became two bytes each, because
 * 256 live fires made a one-byte count wrap and the save came back wrong. The
 * reader still knows v3, so nothing is rewritten here either.
 *
 * v4 -> v5 (#36): plants gained a kind, so autumn can grow mushrooms. A v4 plant
 * reads as a berry bush, which is what it was.
 *
 * v5 -> v6 (#38): a player gained a carried tool. A v5 player reads as
 * empty-handed, which is what he was.
 *
 * v6 -> v7 (#39): the world gained placed blocks. A v6 world reads as "nothing
 * built", which is what it was.
 */
export const SAVE_MIGRATIONS: Record<number, Migration> = {
  1: (data) => data,
  2: (data) => data,
  3: (data) => data,
  4: (data) => data,
  5: (data) => data,
  6: (data) => data,
  7: (data) => data,
  8: (data) => data,
  9: (data) => data,
  10: (data) => data,
  // v11 -> v12 (#75): the world grew from 96 to 192 cells. An old heightmap is
  // copied into the top-left corner of the new one, so the old world stays exactly
  // where it was and the new land is generated around it. Blocks and terrain
  // nodes are re-encoded as v12 (u16 cells).
  11: (data) => {
    if (typeof data !== 'string') return data;
    const decoded = decodeState(base64ToBytes(data));
    if (!decoded) return data;
    const heights = growWorldHeights(decoded.heights, decoded.state.seed);
    return bytesToBase64(encodeState(decoded.state, heights));
  },
};

/**
 * Groei een oude heightmap naar de huidige wereldmaat (#75): de oude wereld komt
 * in de linkerbovenhoek te staan, de rest wordt uit de seed gegenereerd. Zo houdt
 * een oude save zijn eigen terrein en zijn gebouwen, en komt er nieuwe grond bij.
 */
export function growWorldHeights(old: Uint8Array, seed: number): Uint8Array {
  const oldSize = Math.round(Math.sqrt(old.length));
  const map = new Heightmap(seed);
  const heights = new Uint8Array(map.heights.length);
  for (let i = 0; i < heights.length; i++) heights[i] = Math.round(map.heights[i]!);
  for (let iz = 0; iz < oldSize; iz++) {
    for (let ix = 0; ix < oldSize; ix++) {
      heights[iz * TERRAIN_SAMPLES + ix] = old[iz * oldSize + ix]!;
    }
  }
  return heights;
}

/** base64 for a byte array, in chunks (String.fromCharCode(...bytes) overflows the argument limit). */
export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

/** The inverse of bytesToBase64. Throws on malformed input, which the caller treats as "no save". */
export function base64ToBytes(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/**
 * Restore `state` into `sim`. Returns false when there is no usable save.
 *
 * A save that cannot be read is *not* silently ignored: the old raw-btoa scheme
 * wrote bytes where this expects an envelope, and an unreadable save is the
 * difference between "new world" and "your world is gone". Callers show it.
 */
export function loadInto(sim: Sim, saves: SaveStore): boolean {
  const stored = saves.load();
  if (typeof stored !== 'string') return false;
  let bytes: Uint8Array;
  try {
    bytes = base64ToBytes(stored);
  } catch {
    return false;
  }
  if (bytes.length === 0) return false;
  sim.deserialize(bytes);
  return true;
}

/**
 * The tick of the stored world, without building a Sim. The start menu needs to
 * know which moment to preview before any world exists (#19), and reading the
 * tick out of the same bytes the load path uses is the only way to keep the
 * promise "this is the world you are about to enter" honest.
 *
 * Returns null when there is no usable save, which the caller treats the same as
 * "new world" - exactly what the load path will do a moment later.
 */
export function savedTick(saves: SaveStore): number | null {
  const stored = saves.load();
  if (typeof stored !== 'string' || stored.length === 0) return null;
  try {
    const decoded = decodeState(base64ToBytes(stored));
    return decoded ? decoded.state.tick : null;
  } catch {
    return null;
  }
}

/** localStorage as an engine Storage. Falls back to memory when storage is blocked. */
export function browserStorage(): Storage {
  try {
    const probe = '__wom_storage_probe__';
    window.localStorage.setItem(probe, '1');
    window.localStorage.removeItem(probe);
    return {
      get: (key) => window.localStorage.getItem(key),
      set: (key, value) => window.localStorage.setItem(key, value),
      remove: (key) => window.localStorage.removeItem(key),
    };
  } catch {
    // Private mode and third-party-cookie blocking both throw on access. A
    // session that cannot save is worse than one that saves into nothing.
    const memory = new Map<string, string>();
    return {
      get: (key) => memory.get(key) ?? null,
      set: (key, value) => void memory.set(key, value),
      remove: (key) => void memory.delete(key),
    };
  }
}









