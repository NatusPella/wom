// Cell arithmetic for the terrain grid (#118).
//
// The old `game/build.ts` helpers clamp every cell to the fixed 192 x 192
// window. That clamp is exactly the world border ADR 0013 removes, so the sim
// uses these unbounded versions instead. `game/build.ts` keeps the pure build
// rules (cost, step-up, hotbar); only the cell maths moved here.
//
// Pure: no DOM, no clock, no randomness.

import { PLACE_REACH_CM } from './build.ts';

/** One cell is one metre, like CELL_SIZE in terrain-data.ts. */
const CELL_CM = 100;

/** A cell on the unbounded terrain grid. May be negative or far away. */
export interface GridCell {
  bx: number;
  bz: number;
}

/** The cell under a position, in centimetres. No world clamp: no world edge. */
export function cellAtCm(xCm: number, zCm: number): GridCell {
  return {
    bx: Math.floor(xCm / CELL_CM),
    bz: Math.floor(zCm / CELL_CM),
  };
}

/**
 * The cell the player is looking at: one placement reach ahead, with the same
 * angle as walking (`-sin`/`-cos`, see `stepPlayer`), so a block lands where
 * the player expects it.
 */
export function cellAheadCm(xCm: number, zCm: number, yawCentis: number): GridCell {
  const yaw = yawCentis / 100;
  return cellAtCm(xCm - Math.sin(yaw) * PLACE_REACH_CM, zCm - Math.cos(yaw) * PLACE_REACH_CM);
}
