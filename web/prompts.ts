// World-anchored interaction prompts (#116), Watch-Dogs-2 style.
//
// Pure: no DOM, no THREE, no clock. Three jobs live here so a unit test can pin
// them without a browser:
//
//  1. `collectInteractions` turns the sim's world state into candidate actions
//     (drink, eat, gather wood, chop a tree, light/stoke/douse a fire, place or
//     break a block, plant a sapling).
//  2. `nearestInteraction` picks the one worth showing: within reach it follows
//     the same order as the sim's own USE/FIRE/PLACE/BREAK handling, so the chip
//     never promises an action the button would not perform. Just outside reach
//     it returns the nearest candidate as a dimmed hint.
//  3. `projectToScreen` / `placePrompt` turn a world point into the dot, line and
//     chip pixels, with the flip at the screen edge and the fade with distance.
//
// Everything the player sees is Dutch; identifiers and comments are English.

import {
  MAX_BLOCKS_PER_CELL,
  canPlaceBlock,
  cellOf,
  isLookingUp,
  targetCell,
} from '../game/build.ts';
import { FIRE_WARMTH_CM, canLightFire, canStoke, isBurning, nearestBurning } from '../game/fire.ts';
import { WOOD_MAX } from '../game/fire.ts';
import { blockCostForSlot, isBlockSlot, slotAt } from '../game/items.ts';
import { isEdible } from '../game/plants.ts';
import { SHELTER_ROOF_LEVELS } from '../game/shelter.ts';
import { WATER_LEVEL } from '../game/terrain-data.ts';
import { canBreakKind, hasAxe, hasPick } from '../game/tools.ts';
import { PlantKind } from '../game/state.ts';
import type { BlockState, BushState, FireState, PlayerState } from '../game/state.ts';
import type { WeatherState } from '../game/weather.ts';

/** Reach of the plant/fire interactions, in metres; the sim's own REACH is 220 cm. */
export const INTERACT_RANGE_M = 2.2;
/** A fire warms (and can be stoked or put out) within three metres. */
export const FIRE_RANGE_M = FIRE_WARMTH_CM / 100;
/**
 * Out-of-reach prompts stay visible as a dim hint up to here, so walking away
 * fades the chip instead of popping it. GDE's `prompts.js` dims the same way.
 */
export const HINT_RANGE_M = 12;

/** What kind of interaction a chip shows; the accent colour hangs off this. */
export const InteractionKind = {
  DRINK: 'drink',
  EAT: 'eat',
  WOOD: 'wood',
  CHOP: 'chop',
  FIRE: 'fire',
  STOKE: 'stoke',
  DOUSE: 'douse',
  PLACE: 'place',
  BREAK: 'break',
  PLANT: 'plant',
} as const;
export type InteractionKind = (typeof InteractionKind)[keyof typeof InteractionKind];

/** The input action whose key the chip shows. `null` means "no key yet". */
export type PromptAction = 'use' | 'fire' | 'place' | 'break';

/** Fallback key per action; the real one comes from the player's bindings. */
export const DEFAULT_KEYS: Readonly<Record<PromptAction, string>> = {
  use: 'E',
  fire: 'Q',
  place: 'Z',
  break: 'X',
};

/** Accent group per kind; the CSS maps a group to one warm colour. */
export const ACCENT: Readonly<Record<InteractionKind, string>> = {
  drink: 'water',
  eat: 'food',
  wood: 'wood',
  chop: 'tree',
  fire: 'fire',
  stoke: 'fire',
  douse: 'fire',
  place: 'build',
  break: 'break',
  plant: 'plant',
};

/**
 * Priority bands, highest first. Within reach, priority beats distance: the sim
 * runs USE in this order too (tree, then fire, then drink, then food), so the
 * chip agrees with what pressing the key actually does. The fire you carry wood
 * for sits low on purpose: it is always available at your feet, so it must never
 * crowd out a world interaction.
 */
const PRIORITY = {
  stoke: 90,
  douse: 85,
  chop: 80,
  drink: 70,
  eat: 55,
  wood: 50,
  place: 35,
  break: 34,
  plant: 30,
  fire: 20,
} as const;

export interface PromptCandidate {
  kind: InteractionKind;
  /** The action whose key performs it, or null for a hint with no key. */
  action: PromptAction | null;
  /** Dutch action text. */
  label: string;
  /** World anchor in metres. */
  at: { x: number; y: number; z: number };
  /** Distance from the player, metres. */
  distance: number;
  /** How close the action works, metres. */
  reach: number;
  /** Higher wins over distance; mirrors the sim's own USE order. */
  priority: number;
  /** One extra action for the same spot, e.g. "Doven" on a stoked fire. */
  secondary?: { label: string; action: PromptAction };
}

export interface PromptSecondary {
  label: string;
  key: string;
}

export interface InteractionPrompt {
  /** Stable id for checks and the accent colour. */
  id: InteractionKind;
  /** Dutch action text. */
  label: string;
  /** Display key ("E", "tik", "X"); empty when the action cannot run yet. */
  key: string;
  /** At most one extra action. */
  secondaries: PromptSecondary[];
  /** World anchor to project, metres. */
  at: { x: number; y: number; z: number };
  /** Distance in metres; drives the fade. */
  distance: number;
  /** Within reach: pressing the key does something right now. */
  actionable: boolean;
  /** 0..1 opacity for display. */
  weight: number;
}

export interface PromptWorld {
  player: PlayerState;
  weather: WeatherState;
  plants: ReadonlyArray<BushState>;
  fires: ReadonlyArray<FireState>;
  blocks: ReadonlyArray<BlockState>;
  /** Terrain height at a world position, metres. Presentation reads it only. */
  groundAt: (x: number, z: number) => number;
  /** The player stands on dry ground at the waterline (the sim's drink rule). */
  atWater: boolean;
  /** Nearest drinkable water point in metres; only used when `atWater`. */
  waterAt: { x: number; z: number } | null;
}

function horizontalDistance(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}

/** Contiguous stack height of the blocks in one cell (0 when the cell is empty). */
function blockLevel(blocks: ReadonlyArray<BlockState>, bx: number, bz: number): number {
  const levels = new Set<number>();
  for (const block of blocks) {
    if (block.bx === bx && block.bz === bz) levels.add(block.by);
  }
  let level = 0;
  while (levels.has(level)) level++;
  return level;
}

/** True when a block already sits at this level in this cell. */
function hasBlock(blocks: ReadonlyArray<BlockState>, bx: number, bz: number, by: number): boolean {
  return blocks.some((block) => block.bx === bx && block.bz === bz && block.by === by);
}

/** The top block of a cell, or null; the sim's BREAK removes exactly this one. */
function topBlock(blocks: ReadonlyArray<BlockState>, bx: number, bz: number): BlockState | null {
  let top: BlockState | null = null;
  for (const block of blocks) {
    if (block.bx !== bx || block.bz !== bz) continue;
    if (top === null || block.by > top.by) top = block;
  }
  return top;
}

/** A plant of this cell already? The sim refuses to plant on top of one. */
function plantInCell(plants: ReadonlyArray<BushState>, bx: number, bz: number): boolean {
  return plants.some(
    (plant) => Math.floor(plant.x / 100) === bx && Math.floor(plant.z / 100) === bz,
  );
}

/**
 * Turn the world into candidate actions. Every candidate is offered at its real
 * distance; `nearestInteraction` decides what is inside reach and what is only a
 * dim hint. Conditions mirror the sim's own guards, so a chip only appears when
 * the action would actually do something (or names the missing tool).
 */
export function collectInteractions(world: PromptWorld): PromptCandidate[] {
  const { player, weather } = world;
  const px = player.x / 100;
  const pz = player.z / 100;
  const armed = hasAxe(player.tool) || hasPick(player.tool);
  const out: PromptCandidate[] = [];

  // ---- plants: eat, gather branches, chop a tree ---------------------------
  let edible: BushState | null = null;
  let edibleDistance = Infinity;
  let branches: BushState | null = null;
  let branchDistance = Infinity;
  for (const plant of world.plants) {
    const x = plant.x / 100;
    const z = plant.z / 100;
    const distance = horizontalDistance(x, z, px, pz);
    const ground = world.groundAt(x, z);
    if (plant.kind === PlantKind.TREE) {
      out.push({
        kind: InteractionKind.CHOP,
        action: armed ? 'use' : null,
        label: armed ? 'Boom omhakken' : 'Boom: eerst een bijl',
        at: { x, y: ground + 1.4, z },
        distance,
        reach: INTERACT_RANGE_M,
        priority: PRIORITY.chop,
      });
      continue;
    }
    if (isEdible(plant, weather)) {
      if (distance < edibleDistance) {
        edible = plant;
        edibleDistance = distance;
      }
    } else if (plant.kind === PlantKind.BUSH && player.wood < WOOD_MAX) {
      // A bare bush still has branches (#28) - but eating wins while a bush
      // carries berries, which is why both are candidates and eat is ranked up.
      if (distance < branchDistance) {
        branches = plant;
        branchDistance = distance;
      }
    }
  }
  if (edible) {
    const x = edible.x / 100;
    const z = edible.z / 100;
    out.push({
      kind: InteractionKind.EAT,
      action: 'use',
      label: edible.kind === PlantKind.MUSHROOM ? 'Paddenstoelen eten' : 'Bessen eten',
      at: { x, y: world.groundAt(x, z) + 0.7, z },
      distance: edibleDistance,
      reach: INTERACT_RANGE_M,
      priority: PRIORITY.eat,
    });
  }
  if (branches) {
    const x = branches.x / 100;
    const z = branches.z / 100;
    out.push({
      kind: InteractionKind.WOOD,
      action: 'use',
      label: 'Hout sprokkelen',
      at: { x, y: world.groundAt(x, z) + 0.5, z },
      distance: branchDistance,
      reach: INTERACT_RANGE_M,
      priority: PRIORITY.wood,
    });
  }

  // ---- fire: stoke or douse what burns, light a new one --------------------
  const fire = nearestBurning(world.fires, player.x, player.z);
  if (fire) {
    const x = fire.x / 100;
    const z = fire.z / 100;
    const distance = horizontalDistance(x, z, px, pz);
    const ground = world.groundAt(x, z);
    if (canStoke(player.wood, fire.remainingMs)) {
      out.push({
        kind: InteractionKind.STOKE,
        action: 'fire',
        label: 'Vuur aanwakkeren',
        at: { x, y: ground + 0.5, z },
        distance,
        reach: FIRE_RANGE_M,
        priority: PRIORITY.stoke,
        secondary: { label: 'Doven', action: 'use' },
      });
    } else if (isBurning(fire.remainingMs)) {
      out.push({
        kind: InteractionKind.DOUSE,
        action: 'use',
        label: 'Vuur doven',
        at: { x, y: ground + 0.5, z },
        distance,
        reach: FIRE_RANGE_M,
        priority: PRIORITY.douse,
      });
    }
  }
  // A new fire is lit where the player stands; the anchor sits a step ahead so
  // the dot is not hidden under the crosshair.
  const ground = world.groundAt(px, pz);
  if (canLightFire(player.wood) && ground > WATER_LEVEL && !isBurning(nearbyFireMs(world.fires, player))) {
    const yaw = player.yaw / 100;
    const atX = px - Math.sin(yaw) * 0.8;
    const atZ = pz - Math.cos(yaw) * 0.8;
    out.push({
      kind: InteractionKind.FIRE,
      action: 'fire',
      label: 'Vuur maken',
      at: { x: atX, y: ground + 0.4, z: atZ },
      distance: 0.8,
      reach: 1,
      priority: PRIORITY.fire,
    });
  }

  // ---- building: place and break the cell the player faces ----------------
  const cell = isLookingUp(player.pitch)
    ? cellOf(player.x, player.z)
    : targetCell(player.x, player.z, player.yaw);
  const cellX = (cell.bx + 0.5);
  const cellZ = (cell.bz + 0.5);
  const cellGround = world.groundAt(cellX, cellZ);
  const cellDistance = horizontalDistance(cellX, cellZ, px, pz);

  if (isBlockSlot(player.hotbar)) {
    const cost = blockCostForSlot(player.hotbar);
    const level = blockLevel(world.blocks, cell.bx, cell.bz)
      + (isLookingUp(player.pitch) ? SHELTER_ROOF_LEVELS : 0);
    const dry = cellGround > WATER_LEVEL;
    const free = !hasBlock(world.blocks, cell.bx, cell.bz, level);
    if (dry && free && level < MAX_BLOCKS_PER_CELL && canPlaceBlock(player.wood, level, cost)) {
      const slot = slotAt(player.hotbar);
      out.push({
        kind: InteractionKind.PLACE,
        action: 'place',
        label: `Plaats ${slot.label}`,
        at: { x: cellX, y: cellGround + level + 0.5, z: cellZ },
        distance: cellDistance,
        reach: INTERACT_RANGE_M,
        priority: PRIORITY.place,
      });
    }
  }

  const top = topBlock(world.blocks, cell.bx, cell.bz);
  if (top && canBreakKind(player.tool, top.kind)) {
    out.push({
      kind: InteractionKind.BREAK,
      action: 'break',
      label: 'Blok breken',
      at: { x: cellX, y: cellGround + top.by + 0.5, z: cellZ },
      distance: cellDistance,
      reach: INTERACT_RANGE_M,
      priority: PRIORITY.break,
    });
  }

  if (player.wood >= 1 && cellGround > WATER_LEVEL && !plantInCell(world.plants, cell.bx, cell.bz)) {
    out.push({
      kind: InteractionKind.PLANT,
      action: 'use',
      label: 'Zaailing planten',
      at: { x: cellX, y: cellGround + 0.3, z: cellZ },
      distance: cellDistance,
      reach: INTERACT_RANGE_M,
      priority: PRIORITY.plant,
    });
  }

  // ---- drinking: only where the sim would actually let you drink ----------
  if (world.atWater && world.waterAt) {
    const distance = horizontalDistance(world.waterAt.x, world.waterAt.z, px, pz);
    out.push({
      kind: InteractionKind.DRINK,
      action: 'use',
      label: 'Drink water',
      at: { x: world.waterAt.x, y: WATER_LEVEL + 0.15, z: world.waterAt.z },
      distance,
      reach: INTERACT_RANGE_M,
      priority: PRIORITY.drink,
    });
  }

  return out;
}

/** How long the nearest burning fire still has, or 0; keeps the light check cheap. */
function nearbyFireMs(fires: ReadonlyArray<FireState>, player: PlayerState): number {
  let best = 0;
  for (const fire of fires) {
    if (!isBurning(fire.remainingMs)) continue;
    const distance = Math.hypot(fire.x - player.x, fire.z - player.z);
    if (distance <= FIRE_WARMTH_CM && fire.remainingMs > best) best = fire.remainingMs;
  }
  return best;
}

/** 0..1 display weight: full inside reach, fading to 0.3 at the hint edge. */
export function promptWeight(distance: number, reach: number, hintRange: number): number {
  if (!Number.isFinite(distance) || distance <= reach) return 1;
  const span = Math.max(0.001, hintRange - reach);
  const faded = 1 - ((distance - reach) / span) * 0.7;
  return Math.max(0.3, Math.min(1, faded));
}

interface SelectionOptions {
  /** Display key per action, from the player's own bindings. */
  keys?: Partial<Record<PromptAction, string>>;
  /** Show the nearest out-of-reach candidate as a dim hint up to this range. */
  hintRange?: number;
}

function isValid(candidate: PromptCandidate): boolean {
  return Number.isFinite(candidate.distance)
    && candidate.distance >= 0
    && Number.isFinite(candidate.reach)
    && Number.isFinite(candidate.at.x)
    && Number.isFinite(candidate.at.y)
    && Number.isFinite(candidate.at.z);
}

/**
 * The interaction worth showing: the highest-priority candidate within reach,
 * the nearest one on a priority tie. Without an actionable candidate, the
 * nearest candidate within `hintRange` is returned as a dimmed hint (`actionable`
 * false), so walking away fades the chip instead of popping it.
 */
export function nearestInteraction(
  candidates: ReadonlyArray<PromptCandidate>,
  options: SelectionOptions = {},
): InteractionPrompt | null {
  const valid = candidates.filter(isValid);
  const inReach = valid.filter((candidate) => candidate.distance <= candidate.reach);
  const hintRange = options.hintRange ?? 0;
  const hints = hintRange > 0
    ? valid.filter((candidate) => candidate.distance <= hintRange)
    : [];

  let best: PromptCandidate | null = null;
  let actionable = false;
  if (inReach.length > 0) {
    actionable = true;
    for (const candidate of inReach) {
      if (best === null
        || candidate.priority > best.priority
        || (candidate.priority === best.priority && candidate.distance < best.distance)) {
        best = candidate;
      }
    }
  } else if (hints.length > 0) {
    for (const candidate of hints) {
      if (best === null || candidate.distance < best.distance) best = candidate;
    }
  }
  if (!best) return null;

  const keys = options.keys ?? {};
  const keyFor = (action: PromptAction): string => keys[action] ?? DEFAULT_KEYS[action];
  const secondaries: PromptSecondary[] = [];
  if (actionable && best.secondary) {
    secondaries.push({ label: best.secondary.label, key: keyFor(best.secondary.action) });
  }

  return {
    id: best.kind,
    label: best.label,
    key: best.action === null ? '' : keyFor(best.action),
    secondaries,
    at: best.at,
    distance: best.distance,
    actionable,
    weight: actionable ? 1 : promptWeight(best.distance, best.reach, hintRange),
  };
}

// ---------------------------------------------------------------------------
// Display: key names, projection and dot → line → chip placement
// ---------------------------------------------------------------------------

/** Where the player's input comes from; decides which key name the chip shows. */
export type InputDevice = 'keyboard' | 'gamepad' | 'touch';

/** Human names for the standard gamepad buttons (`web/input-sources.ts`). */
const PAD_LABELS: Readonly<Record<string, string>> = {
  'pad:jump': 'A',
  'pad:use': 'X',
  'pad:raise': 'Y',
  'pad:lower': 'B',
  'pad:fire': 'LB',
  'pad:craft': 'RB',
  'pad:place': 'LT',
  'pad:break': 'RT',
  'pad:slotcycle': 'd-pad',
  'pad:buildmode': 'd-pad',
};

/** A keyboard key as the player sees it (" ", "E", "pijl omhoog"). */
export function keyboardLabel(key: string): string {
  if (!key) return '';
  if (key === ' ') return 'spatie';
  if (key.startsWith('Arrow')) return `pijl ${key.slice('Arrow'.length).toLowerCase()}`;
  return key.length === 1 ? key.toUpperCase() : key;
}

/**
 * The key name shown on the chip, from the player's real bindings: their own
 * keyboard key, the gamepad button name, or "tik" on touch. An unbound action
 * falls back to the documented default, so a chip never shows an empty key for
 * an action that works.
 */
export function displayKey(
  action: PromptAction,
  bindings: Readonly<Record<string, ReadonlyArray<string>>>,
  device: InputDevice,
): string {
  if (device === 'touch') return 'tik';
  const keys = bindings[action] ?? [];
  if (device === 'gamepad') {
    const pad = keys.find((key) => key.startsWith('pad:'));
    return pad ? (PAD_LABELS[pad] ?? 'knop') : DEFAULT_KEYS[action];
  }
  const keyboard = keys.find((key) => !key.startsWith('pad:') && !key.startsWith('touch:'));
  return keyboardLabel(keyboard ?? DEFAULT_KEYS[action]);
}

export interface ScreenPoint {
  x: number;
  y: number;
}

export interface CameraView {
  /** Eye position in metres. */
  x: number;
  y: number;
  z: number;
  /** Look direction in radians, matching the renderer's camera. */
  yaw: number;
  pitch: number;
  /** Viewport in pixels. */
  width: number;
  height: number;
  /** Vertical field of view in degrees; the renderer's default is 60. */
  fovDeg?: number;
}

export interface ProjectedPoint extends ScreenPoint {
  /** The point is behind the camera (or too close to project). */
  behind: boolean;
}

/**
 * World point → screen pixels, using the same pinhole projection as the
 * renderer's `PerspectiveCamera` (Euler order YXZ, looking down -Z). Kept here
 * rather than read from Three so the dot/line/chip maths is testable headless.
 */
export function projectToScreen(
  at: { x: number; y: number; z: number },
  camera: CameraView,
): ProjectedPoint {
  const cy = Math.cos(camera.yaw);
  const sy = Math.sin(camera.yaw);
  const cp = Math.cos(camera.pitch);
  const sp = Math.sin(camera.pitch);
  // Camera basis, derived from the renderer's rotation order YXZ.
  const forward = { x: -sy * cp, y: sp, z: -cy * cp };
  const right = { x: cy, y: 0, z: -sy };
  const up = { x: sy * sp, y: cp, z: cy * sp };
  const dx = at.x - camera.x;
  const dy = at.y - camera.y;
  const dz = at.z - camera.z;
  const depth = dx * forward.x + dy * forward.y + dz * forward.z;
  if (!(depth > 0.05)) return { x: 0, y: 0, behind: true };
  const tan = Math.tan(((camera.fovDeg ?? 60) * Math.PI) / 180 / 2);
  const aspect = camera.height > 0 ? camera.width / camera.height : 1;
  const ndcX = (dx * right.x + dy * right.y + dz * right.z) / (depth * tan * aspect);
  const ndcY = (dx * up.x + dy * up.y + dz * up.z) / (depth * tan);
  return {
    x: (ndcX * 0.5 + 0.5) * camera.width,
    y: (0.5 - ndcY * 0.5) * camera.height,
    behind: false,
  };
}

export interface PromptLayout {
  visible: boolean;
  /** Dot centre, pixels. */
  dot: ScreenPoint;
  /** Chip top-left, pixels. */
  chip: ScreenPoint;
  /** Line from the dot to the closest point on the chip. */
  line: { x1: number; y1: number; x2: number; y2: number };
  opacity: number;
  /** The chip was mirrored to the left of the dot to stay on screen. */
  flipX: boolean;
  /** The chip was moved below the dot to stay on screen. */
  flipY: boolean;
}

/** Space between the dot and the chip, and the minimum screen margin. */
const PROMPT_GAP = 20;
const PROMPT_MARGIN = 12;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * Dot → line → chip placement. The dot sits on the world anchor; the chip sits
 * up and to the right, flips to the other side near the right edge and moves
 * below the dot near the top. The line connects the dot to the nearest point on
 * the chip, so it is never diagonal through the text.
 */
export function placePrompt(
  anchor: ScreenPoint,
  chip: { width: number; height: number },
  viewport: { width: number; height: number },
  weight = 1,
): PromptLayout {
  const margin = PROMPT_MARGIN;
  const width = Math.max(0, Math.min(chip.width, viewport.width - margin * 2));
  const height = Math.max(0, Math.min(chip.height, viewport.height - margin * 2));
  const dot = {
    x: clamp(anchor.x, margin, viewport.width - margin),
    y: clamp(anchor.y, margin, viewport.height - margin),
  };
  const onScreen = anchor.x >= -margin
    && anchor.x <= viewport.width + margin
    && anchor.y >= -margin
    && anchor.y <= viewport.height + margin;

  let chipX = dot.x + PROMPT_GAP;
  let chipY = dot.y - height - PROMPT_GAP;
  let flipX = false;
  let flipY = false;
  if (chipX + width > viewport.width - margin) {
    flipX = true;
    chipX = dot.x - PROMPT_GAP - width;
  }
  chipX = clamp(chipX, margin, Math.max(margin, viewport.width - margin - width));
  if (chipY < margin) {
    flipY = true;
    chipY = dot.y + PROMPT_GAP;
  }
  chipY = clamp(chipY, margin, Math.max(margin, viewport.height - margin - height));

  const end = {
    x: clamp(dot.x, chipX, chipX + width),
    y: clamp(dot.y, chipY, chipY + height),
  };
  return {
    visible: onScreen,
    dot,
    chip: { x: chipX, y: chipY },
    line: { x1: dot.x, y1: dot.y, x2: end.x, y2: end.y },
    opacity: clamp(weight, 0, 1),
    flipX,
    flipY,
  };
}
