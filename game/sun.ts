// Where the sun is and what the sky looks like, as a pure function of the day
// fraction the sim already derives from (seed, tick).
//
// This lives in game/ on purpose: "regen" and "avondrood" are facts about this
// world, not about a runtime. The renderer is told a colour and a direction; it
// never sees a Season or a WeatherKind (ADR 0005). The module is pure - no
// THREE, no DOM, no clock - so the renderer's input can be tested headless.

import { WeatherKind, type WeatherState } from './weather.ts';

export type Rgb = [number, number, number];

/** A unit vector: where the sun sits, seen from the ground. */
export interface SunDirection {
  x: number;
  y: number;
  z: number;
}

/** Everything the renderer needs to paint one moment of sky. */
export interface SkyLook {
  /** Final background colour, weather included. The renderer only copies it. */
  sky: Rgb;
  /** Direction towards the sun; y < 0 at night. */
  direction: SunDirection;
  /** Colour of the sunlight: warm near the horizon, white at noon. */
  colour: Rgb;
  /** 0 loud storm .. 1 clear: how much of the sun's light gets through. */
  clarity: number;
  /**
   * 0..1, how strong the sun lamp is. Zero by night, so the moment the lifted
   * direction turns from west to east is not lit at all.
   */
  strength: number;
}

// Palette. The night is a deep blue rather than black so the world stays
// readable, and dusk is warm because that is what makes an evening read as an
// evening without a single texture.
const NIGHT: Rgb = [0.06, 0.09, 0.17];
const DUSK: Rgb = [0.86, 0.46, 0.28];
const DAY: Rgb = [0.53, 0.71, 0.85];

const SUN_LOW: Rgb = [1, 0.68, 0.45];
const SUN_HIGH: Rgb = [1, 0.97, 0.9];

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function smoothstep(t: number): number {
  const c = clamp01(t);
  return c * c * (3 - 2 * c);
}

function mix(a: Rgb, b: Rgb, t: number): Rgb {
  const k = clamp01(t);
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

/** The angle of the sun through the day; -pi/2 at sunrise, +pi/2 at sunset. */
function sunAngle(dayFraction: number): number {
  const f = Number.isFinite(dayFraction) ? dayFraction : 0;
  return ((f - 0.5) * Math.PI * 2) % (Math.PI * 2);
}

/** Height of the sun: 1 at noon, 0 on the horizon, -1 at midnight. */
export function sunHeight(dayFraction: number): number {
  return Math.cos(sunAngle(dayFraction));
}

/** Is the sun above the horizon? */
export function isDay(dayFraction: number): boolean {
  return sunHeight(dayFraction) > 0;
}

/**
 * Direction towards the sun, as a unit vector. East (+x) at sunrise, west (-x)
 * at sunset, straight up at noon. At night y is negative, which is the honest
 * answer; the renderer lifts it for the light itself.
 */
export function sunDirection(dayFraction: number): SunDirection {
  const a = sunAngle(dayFraction);
  return { x: -Math.sin(a), y: Math.cos(a), z: 0 };
}

/**
 * Direction the *light* travels from, which is what a directional light wants.
 * Never from below: a ground lit from underneath reads as a bug, and at night
 * the light is already near zero, so lifting it there is invisible.
 *
 * The lift is applied to the *elevation*, not to the y component of an
 * already-unit vector: clamping y first and normalising afterwards drags y back
 * under the clamp (at sunrise it lands on 0.0797), which forced the renderer to
 * clamp a second time and broke the unit length. Here y is exactly the clamped
 * elevation and the horizontal part absorbs the difference, so the vector is
 * unit length by construction and `y >= MIN_LIGHT_HEIGHT` holds exactly.
 *
 * The azimuth is kept, so the shadows still swing east to west.
 *
 * Under the horizon the elevation keeps rising towards straight up, and it does
 * so *smoothly*: at midnight the sun is directly below the ground, so the
 * horizontal part is zero and the sign of x alone would decide whether the light
 * comes from the west or the east. A hard floor made that a 180-degree flip in
 * one tick - twice a day, with the lamp still at 62%. Now the horizontal part
 * shrinks to nothing exactly where the flip happens, so the direction turns
 * instead of snapping, and `sunStrength` is zero by then.
 */
export const MIN_LIGHT_HEIGHT = 0.08;

export function lightDirection(dayFraction: number): SunDirection {
  const d = sunDirection(dayFraction);
  const floor = Math.max(d.y, MIN_LIGHT_HEIGHT);
  // 0 above the horizon, 1 with the sun at its lowest: the lift eases in.
  const below = clamp01(-d.y);
  const height = floor + (1 - floor) * smoothstep(below);
  // sin(elevation) split over x and z in the sun's own horizontal direction.
  const flat = Math.sqrt(Math.max(0, 1 - height * height));
  const horizontal = Math.hypot(d.x, d.z);
  if (horizontal === 0) return { x: 0, y: 1, z: 0 };
  return { x: (d.x / horizontal) * flat, y: height, z: (d.z / horizontal) * flat };
}

/**
 * How strong the sun lamp is, 0..1. Daylight profile is unchanged; what is new
 * is that it reaches zero before midnight, so the point where the direction
 * turns from west to east is a point where nothing is lit from that side.
 *
 * This used to be guessed by the renderer from the sky's brightness, which has a
 * floor of 0.2 so the night stays readable - hence a lamp at 62% exactly when
 * its direction flipped (ADR 0005: the world says it, the renderer copies it).
 */
export function sunStrength(dayFraction: number): number {
  const h = sunHeight(dayFraction);
  const daylight = 0.4 + 0.6 * clamp01(h);
  // Fade out over the first stretch below the horizon; the flip is at h = -1.
  const night = smoothstep(clamp01((h + 0.3) / 0.3));
  return daylight * night;
}

/** 0 at noon .. 1 with the sun on the horizon: how warm the light looks. */
export function warmth(dayFraction: number): number {
  return 1 - smoothstep((sunHeight(dayFraction) - 0.05) / 0.55);
}

/**
 * How much of the light gets through: 1 clear, ~0.3 in a storm.
 *
 * Written as a chain of anchors rather than `1 - k * intensity` per kind, so the
 * value is continuous where the weather changes kind. The naive version jumped:
 * a full rain cloud (intensity 1) was darker than the first drop of the shower
 * (intensity 0), so the sky brightened exactly when it started raining.
 */
export function clarityOf(kind: WeatherKind, intensity: number): number {
  const i = clamp01(intensity);
  const lerp = (a: number, b: number): number => a + (b - a) * i;
  if (kind === WeatherKind.STORM) return lerp(0.55, 0.3);
  if (kind === WeatherKind.RAIN) return lerp(0.75, 0.55);
  if (kind === WeatherKind.CLOUDY) return lerp(1, 0.75);
  return 1;
}

/** Colour of the sunlight at this hour and clarity. */
export function sunlightColour(dayFraction: number, clarity: number): Rgb {
  const warm = mix(SUN_HIGH, SUN_LOW, warmth(dayFraction));
  // A grey sky does not only dim the light, it also takes the colour out.
  return mix(warm, [0.82, 0.85, 0.9], 1 - clamp01(clarity));
}

/**
 * Background colour per hour, before the weather is applied.
 *
 * The dusk band is wide on purpose and sits *on* the horizon: a narrow band made
 * the sky rush through the evening in a minute or two and then sit still, which
 * reads as a bug rather than as a sunset. The width also bounds the per-frame
 * change, so the sky can never pop.
 */
export function skyColour(dayFraction: number): Rgb {
  const height = sunHeight(dayFraction);
  if (height <= -0.55) return [...NIGHT];
  const nightToDusk = smoothstep((height + 0.55) / 0.55);
  const duskToDay = smoothstep(height / 0.45);
  return mix(mix(NIGHT, DUSK, nightToDusk), DAY, duskToDay);
}

/**
 * The whole sky for this moment: colour, sun and light strength. The renderer
 * copies these numbers; it does not recompute any of them (ADR 0005).
 *
 * Overcast desaturates and dims the hour's own colour instead of blending to a
 * fixed grey: a fixed grey is brighter than the night sky, so clouds would have
 * *lightened* the world after dark - the exact opposite of what they do.
 */
export function skyLookAt(weather: WeatherState): SkyLook {
  const clarity = clarityOf(weather.kind, weather.intensity);
  const base = skyColour(weather.dayFraction);
  const luminance = 0.2126 * base[0] + 0.7152 * base[1] + 0.0722 * base[2];
  const grey: Rgb = [luminance * 0.92, luminance * 0.95, luminance];
  const dim = 0.55 + 0.45 * clarity;
  const washed = mix(base, grey, 1 - clarity);
  return {
    sky: [washed[0] * dim, washed[1] * dim, washed[2] * dim],
    direction: lightDirection(weather.dayFraction),
    colour: sunlightColour(weather.dayFraction, clarity),
    clarity,
    strength: sunStrength(weather.dayFraction),
  };
}
