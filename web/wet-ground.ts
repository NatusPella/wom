// How wet the ground is, as a slow value that rises in the rain and dries out
// afterwards.
//
// Presentation only: nothing here is saved, sent or read by a rule. It exists
// because `SkyState.wet` was a boolean nobody read - the ground never actually
// changed, so rain was only visible in the air (#16).
//
// Pure and clock-free: the caller passes dt, so it can be tested headless.

/** Seconds of rain before the ground is as wet as it gets. */
export const SOAK_SECONDS = 1;
/** Seconds of dry weather before it is fully dry again. */
export const DRY_SECONDS = 6;

/**
 * A wetness value in [0, 1] that follows the rain.
 *
 * Asymmetric on purpose: soaking is fast (a downpour darkens the ground while
 * you watch) and drying is slow (a shower does not vanish the moment the sky
 * clears). That makes "it stopped raining" and "the ground is dry again" two
 * different moments, which is what "dries out afterwards" asks for.
 */
export class WetGround {
  /** 0 bone dry .. 1 soaked. */
  private value = 0;

  get wetness(): number {
    return this.value;
  }

  /** True once the value is high enough to be worth a material change. */
  get isWet(): boolean {
    return this.value > 0.01;
  }

  /**
   * Advance one frame. `raining` is what the sky says; the intensity only
   * changes how fast it soaks, never whether it does.
   */
  step(dt: number, raining: boolean, intensity: number = 1): void {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const rate = raining
      ? Math.max(0.2, Math.min(1, Number.isFinite(intensity) ? intensity : 1)) / SOAK_SECONDS
      : 1 / DRY_SECONDS;
    this.value = clamp01(this.value + (raining ? rate : -rate) * Math.min(dt, 0.25));
  }

  /** Jump straight to a value; used when a shower is already going on. */
  set(wetness: number): void {
    this.value = clamp01(wetness);
  }
}

function clamp01(v: number): number {
  if (!Number.isFinite(v)) return 0;
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/**
 * The colour and shininess a terrain material should have at this wetness.
 *
 * Dry is exactly the old look: black specular and zero shininess, so a dry day
 * is pixel-identical to the Lambert ground it replaces. As it soaks, the tint
 * darkens towards a deep blue-grey and a highlight appears, so rain reads on
 * the ground itself and not only in the air.
 */
export interface GroundLook {
  /** Multiplier on the terrain's own colour; 1 when dry. */
  tint: [number, number, number];
  /** Phong shininess; 0 when dry. */
  shininess: number;
  /** Specular colour (0..1); black when dry. */
  specular: [number, number, number];
}

const WET_TINT: [number, number, number] = [0.66, 0.7, 0.78];
const WET_SPECULAR: [number, number, number] = [0.34, 0.38, 0.42];
const MAX_SHININESS = 26;

export function groundLook(wetness: number): GroundLook {
  const t = clamp01(wetness);
  return {
    tint: [
      1 + (WET_TINT[0] - 1) * t,
      1 + (WET_TINT[1] - 1) * t,
      1 + (WET_TINT[2] - 1) * t,
    ],
    shininess: MAX_SHININESS * t,
    specular: [WET_SPECULAR[0] * t, WET_SPECULAR[1] * t, WET_SPECULAR[2] * t],
  };
}
