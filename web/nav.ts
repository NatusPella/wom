// Turning a bearing into words the HUD can show. The sim hands out world-space
// directions (see Supply in game/sim.ts); the player only understands "links",
// "rechts" and "voor", so this is where the two meet.
//
// Pure: no DOM, no THREE, no clock. The caller passes the current yaw.

import type { Supply } from '../game/sim.ts';

/** Which way a target lies relative to where the player is looking. */
export interface Relative {
  /** Clockwise from "straight ahead", in the range (-pi, pi]. */
  angle: number;
  /** Metres. */
  distance: number;
}

/**
 * Resolve a world bearing against the player's view direction.
 *
 * In the sim, forward is (-sin(yaw), -cos(yaw)), which is what the movement code
 * uses; this must stay in step with it or the arrow points the wrong way.
 */
export function relativeToView(yaw: number, supply: Supply): Relative {
  const forwardAngle = Math.atan2(-Math.cos(yaw), -Math.sin(yaw));
  let angle = supply.bearing - forwardAngle;
  // Wrap into (-pi, pi]: the short way round is the only useful direction.
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle <= -Math.PI) angle += Math.PI * 2;
  return { angle, distance: supply.distance };
}

export type Direction = 'voor' | 'rechtsvoor' | 'rechts' | 'achter' | 'links' | 'linksvoor';

/** Coarse, stable directions: jitter at the boundary would make the HUD blink. */
export function directionOf(angle: number): Direction {
  const a = angle;
  if (a >= -0.4 && a < 0.4) return 'voor';
  if (a >= 0.4 && a < 1.4) return 'rechtsvoor';
  if (a >= 1.4 && a < 2.2) return 'rechts';
  if (a >= 2.2 || a < -2.2) return 'achter';
  if (a >= -1.4 && a < -0.4) return 'linksvoor';
  return 'links';
}

/** The Dutch line for the HUD, e.g. "Water 34 m linksvoor". */
export function describeSupply(label: string, yaw: number, supply: Supply | null): string {
  if (!supply) return '';
  const { angle, distance } = relativeToView(yaw, supply);
  const metres = Math.max(1, Math.round(distance));
  const zoom = distance > 40 ? 'ver' : 'dichtbij';
  return `${label} ${metres} m ${directionOf(angle)} · ${zoom}`;
}
