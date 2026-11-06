// The one scale of the world (#164, ADR 0014).
//
// One game unit is one metre, everywhere: coordinates, heights, distances,
// speeds. The building grid is the deliberate exception — a block is one cubic
// metre, a stylised voxel like a LEGO brick — but it is still measured in the
// same metre, so "one cell", "one terrain level" and "one block" stay the same
// number and the same step.
//
// Everything that is *not* building (the player, animals, trees, water, the
// relief) follows real-world sizes. Keep new constants here or derive them from
// here, so a future change cannot quietly reintroduce the miniature look of the
// old eight-metre hills.
//
// Pure data: no DOM, no THREE, no clock.

/** The building grid: one cubic metre per block, one metre per cell/level. */
export const BLOCK_M = 1;
export const TERRAIN_LEVEL_M = 1;

/** The player is a person, not a giant: 1.8 m tall, eyes at 1.7 m. */
export const PLAYER_HEIGHT_M = 1.8;
export const EYE_HEIGHT_M = 1.7;
/** Room above the eyes before a ceiling blocks the body (cm). */
export const HEADROOM_M = 0.12;

/** Sea level, in metres above the terrain origin. */
export const SEA_LEVEL_M = 1.6;
/** Highest terrain point a new world can generate. */
export const RELIEF_MAX_M = 48;

/**
 * Wavelengths (metres) of the relief octaves: broad hills, valleys, ridges and
 * small undulation. Real hills are tens to hundreds of metres wide; the old
 * world used 4.5–26 m, which is why it looked like a model railway.
 */
export const RELIEF_WAVELENGTHS_M = [120, 40, 11, 4.5] as const;
/** Relative weights of those octaves, in metres of amplitude. */
export const RELIEF_AMPLITUDES_M = [26, 14, 5, 1.2] as const;

/** How fast the player moves while walking (a steady jog, no sprint button). */
export const WALK_SPEED_MPS = 4.6;
/** Jump apex: below one block, so stairs and steps are real building work. */
export const JUMP_HEIGHT_M = 0.75;
/** One block can be stepped onto automatically (genre convention). */
export const STEP_UP_M = 1.05;
/** Reach for world interactions (drink, eat, chop): arm plus a lean. */
export const INTERACT_REACH_M = 2.2;
/** Reach for placing/breaking blocks. */
export const PLACE_REACH_M = 1.5;

/**
 * Size of the old fixed world, in cells. Saves from before ADR 0014 carried
 * this 192 x 192 m island; it is loaded as a "legacy island" inside the endless
 * world so their ground does not move.
 */
export const LEGACY_WORLD_CELLS = 192;
