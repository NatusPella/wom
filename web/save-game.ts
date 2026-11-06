// Saving a world: the game's half of engine/save.ts.
//
// engine/save.ts owns versions and migrations but deliberately knows nothing
// about bytes or about how a Sim is restored. This module is the missing link,
// kept out of web/main.ts so it can be tested headless.
//
// The state travels as base64 because localStorage only stores strings. Since
// #118 the state is seed + sparse terrain deltas + entities (ADR 0013), so a
// save grows with what the player changed, not with the size of the world.
//
// Run: node web/save-game_test.ts

import { SaveStore, type Migration, type Storage } from '../engine/save.ts';
import type { Sim } from '../contracts/sim.ts';
import { decodeState, encodeState } from '../game/state.ts';

/** Bumped whenever the meaning of a serialized Sim changes. */
export const SAVE_VERSION = 14;

/**
 * Upgrades for saves written by older builds. The shape of each entry is
 * `{ [fromVersion]: Migration }`, i.e. the entry under key `0` turns a v0 save
 * into a v1 save.
 *
 * The state reader (`game/state.ts`) still understands every old state layout,
 * so a migration never has to rewrite fields by hand: it decodes the old bytes
 * and re-encodes them in the current format. For v12 (#118) that is exactly the
 * change of meaning: the old bytes carry a 193 x 193 heightmap, the new ones
 * carry seed + deltas, and the reader turns the old map into the deltas that
 * describe the same world. A v12 save therefore keeps its terraformed ground
 * and its buildings on an endless world around it.
 *
 * v1 -> v2 (#25): the state gained a player velocity.
 * v2 -> v3 (#27, #28): wet clothes and fires.
 * v3 -> v4 (#29): the fire count and id became two bytes each.
 * v4 -> v5 (#36): plants gained a kind.
 * v5 -> v6 (#38): a player gained a carried tool.
 * v6 -> v7 (#39): the world gained placed blocks.
 * ... v12 -> v13 (#118): seed + deltas instead of a fixed heightmap, and
 * unbounded i32 positions/cells. No player action needed: the old world stays
 * exactly where it was, and new land is generated around it.
 */
function upgradeSave(data: unknown): unknown {
  if (typeof data !== 'string') return data;
  let decoded;
  try {
    decoded = decodeState(base64ToBytes(data));
  } catch {
    return data;
  }
  if (!decoded) return data;
  return bytesToBase64(encodeState(decoded.state, decoded.deltas));
}

export const SAVE_MIGRATIONS: Record<number, Migration> = {
  1: upgradeSave,
  2: upgradeSave,
  3: upgradeSave,
  4: upgradeSave,
  5: upgradeSave,
  6: upgradeSave,
  7: upgradeSave,
  8: upgradeSave,
  9: upgradeSave,
  10: upgradeSave,
  11: upgradeSave,
  12: upgradeSave,
  13: upgradeSave,
};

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

