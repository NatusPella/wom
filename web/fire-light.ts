// Fire light: the arithmetic of a fire that glows (#30).
//
// A fire already exists in the world (state, snapshot, save), so the light it
// casts needs no new state: this module turns the remaining burn time into an
// intensity and picks which few fires are worth a lamp. That keeps the answer
// testable without a GPU and keeps the renderer from making the decision.
//
// Pure on purpose: no THREE, no DOM, no clock of its own (a caller passes the
// time for the flicker), and no import from `game/` - ADR 0005's boundary, which
// `precipitation_test.ts` enforces for the drawing layer.

import type { V3 } from '../contracts/world-provider.ts';

/**
 * A fire as the light needs it. Structurally the same as `FireState` plus the
 * height the world drew it at, but declared here so the drawing layer does not
 * have to know the game's state format.
 */
export interface FireLightSource {
  id: number;
  x: number;
  y: number;
  z: number;
  /** Milliseconds of burn left; 0 means out and casts no light. */
  remainingMs: number;
}

/** How long before the end a fire visibly dims. */
export const FIRE_LIGHT_FADE_MS = 60_000;

/** Warm orange, a little redder than the body so the ground looks lit, not painted. */
export const FIRE_LIGHT_COLOUR: [number, number, number] = [1, 0.58, 0.24];

/**
 * How far the light reaches, in metres.
 *
 * Slightly beyond the three metres where the fire warms you: the glow has to be
 * visible before the warmth is, or a fire is only found by walking into it.
 */
export const FIRE_LIGHT_DISTANCE = 7;

/** A fire at full strength, in candela. With decay 2 that reads as "lit" at 2 m. */
export const FIRE_LIGHT_INTENSITY = 12;

/**
 * Up to how many fires get a real lamp. Beyond this the nearest ones only: a
 * shader with more lights costs every material in the scene, and the twentieth
 * fire is never the one the player is standing at.
 */
export const MAX_FIRE_LIGHTS = 6;

/**
 * Light left in a fire, 0..1.
 *
 * Full until the last minute, then a straight ramp down, so "the fire is going
 * out" is something the player sees coming instead of a block that disappears
 * mid-frame.
 */
export function fireLightFor(remainingMs: number): number {
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return 0;
  return Math.min(1, remainingMs / FIRE_LIGHT_FADE_MS);
}

/**
 * A gentle flicker, 0.88..1.12, as a pure function of time in seconds.
 *
 * Two frequencies that do not divide into each other, so the pattern takes a
 * while to repeat and does not read as a pulse. Presentation only: a client
 * whose clock differs sees a different flicker and that is fine - the fire, its
 * position and its remaining time are the same on both sides.
 */
export function fireFlicker(seconds: number): number {
  // A broken clock should leave the fire at a steady brightness, not at whatever
  // the two sines happen to give at zero: the fallback has to be 1, not t = 0.
  if (!Number.isFinite(seconds)) return 1;
  return 1 + 0.062 * Math.sin(seconds * 11.3) + 0.038 * Math.sin(seconds * 4.7 + 1.1);
}

/**
 * How much a fire lamp is allowed to add at this daylight, 0..1.
 *
 * A fire has to glow at night and must not punch a white hole in a noon meadow.
 * A quarter at full daylight keeps the ground warm around the fire while the sun
 * still owns the scene. Kept here, next to the other light arithmetic, so the
 * check can read it without a renderer.
 */
export function fireLightVisibility(daylight: number): number {
  const light = Number.isFinite(daylight) ? Math.min(1, Math.max(0, daylight)) : 0;
  return 0.25 + 0.75 * (1 - light);
}

/**
 * Which fires get a lamp, nearest first, at most `max`.
 *
 * Deterministic tie-break on id, like `nearestBurning` in the game, so two
 * clients with a fire at the same distance still light the same one. Fires that
 * are out are dropped here rather than by every caller.
 */
export function planFireLights(
  fires: ReadonlyArray<FireLightSource>,
  camera: V3,
  max = MAX_FIRE_LIGHTS,
): FireLightSource[] {
  const lit = fires.filter((fire) => fireLightFor(fire.remainingMs) > 0);
  lit.sort((a, b) => {
    const da = (a.x - camera.x) ** 2 + (a.z - camera.z) ** 2;
    const db = (b.x - camera.x) ** 2 + (b.z - camera.z) ** 2;
    if (da !== db) return da - db;
    return a.id - b.id;
  });
  return lit.slice(0, Math.max(0, max));
}
