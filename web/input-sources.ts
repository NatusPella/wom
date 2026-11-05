// Gamepad and touch as input sources, feeding the same InputState as the
// keyboard.
//
// engine/input.ts tracks *physical* keys and resolves them to actions through
// its bindings. A gamepad button and a touch stick are, for the purposes of the
// game, just keys that only that source can press — so both are injected under
// namespaced names ("pad:a", "touch:forward"). That keeps InputState unchanged,
// keeps rebinding working for all three sources at once, and means no source can
// silently shadow another.
//
// Pure: no navigator, no DOM. web/main.ts passes in the gamepads it read.
//
// Run: node web/input-sources_test.ts

import type { InputState } from '../engine/input.ts';
import { SaveStore, type Storage } from '../engine/save.ts';

/** The slice of the Gamepad API this module needs. */
export interface GamepadLike {
  axes: ReadonlyArray<number>;
  buttons: ReadonlyArray<{ pressed: boolean; value?: number }>;
}

/**
 * Below this fraction of full deflection an axis reads as zero. Real sticks
 * rest slightly off centre; without a deadzone the player would drift forever.
 */
export const STICK_DEADZONE = 0.22;

/** Standard gamepad layout (the "mapping: standard" one browsers expose). */
export const PAD_BUTTONS = {
  jump: 0, // A / cross
  use: 2, // X / square
  raise: 3, // Y / triangle
  lower: 1, // B / circle
  fire: 4, // LB: a shoulder button, so it is never next to "use" by accident
  craft: 5, // RB: the other shoulder, for making the axe (#38)
  place: 6, // LT: building (#39)
  break: 7, // RT: removing a block (#39)
  slotcycle: 12, // d-pad up: cycle the hotbar (#70)
  buildmode: 13, // d-pad down: toggle wall mode (#67)
} as const;

/** Which action an axis direction drives. Axis 0 = left stick X, 1 = left stick Y. */
const AXIS_ACTIONS = ['left', 'right', 'forward', 'back'] as const;

/** Should an axis value count as pressed in one direction? */
export function axisPressed(value: number, direction: 1 | -1, deadzone = STICK_DEADZONE): boolean {
  return direction > 0 ? value > deadzone : value < -deadzone;
}

/**
 * Push the state of one gamepad into `input`. Returns the namespaced keys it
 * changed, so a caller can release them when the pad disconnects.
 *
 * Called once per frame rather than from events: the Gamepad API has no button
 * events, only a snapshot.
 */
export function pollGamepad(input: InputState, pad: GamepadLike | null | undefined): void {
  const seen = new Set<string>();
  if (pad) {
    const ax = pad.axes[0] ?? 0;
    const ay = pad.axes[1] ?? 0;
    const dirs: Array<[string, boolean]> = [
      ['left', axisPressed(ax, -1)],
      ['right', axisPressed(ax, 1)],
      ['forward', axisPressed(ay, -1)],
      ['back', axisPressed(ay, 1)],
    ];
    for (const [action, down] of dirs) {
      const key = `pad:${action}`;
      seen.add(key);
      input.setKey(key, down);
    }
    for (const [action, index] of Object.entries(PAD_BUTTONS)) {
      const key = `pad:${action}`;
      seen.add(key);
      const button = pad.buttons[index];
      input.setKey(key, button ? button.pressed : false);
    }
  }
  // A pad that vanished mid-press must not leave the player walking.
  for (const action of [...AXIS_ACTIONS, ...Object.keys(PAD_BUTTONS)]) {
    if (!seen.has(`pad:${action}`)) input.setKey(`pad:${action}`, false);
  }
}

/**
 * A thumb stick: where the finger is relative to where it started, as a unit
 * vector scaled to 0..1 with the deadzone applied.
 *
 * Clamped to `radius` so dragging past the edge does not produce a bigger value
 * than full deflection.
 */
export function stickVector(dx: number, dy: number, radius: number, deadzone = STICK_DEADZONE): { x: number; y: number } {
  if (radius <= 0) return { x: 0, y: 0 };
  const len = Math.hypot(dx, dy);
  if (len === 0) return { x: 0, y: 0 };
  const magnitude = Math.min(len / radius, 1);
  if (magnitude < deadzone) return { x: 0, y: 0 };
  // Rescale so the deadzone edge maps to zero: without this the stick jumps to
  // 22% speed the instant it leaves the deadzone.
  const scaled = (magnitude - deadzone) / (1 - deadzone);
  return { x: (dx / len) * scaled, y: (dy / len) * scaled };
}

/** Feed a stick vector into the four movement actions. */
export function applyStick(input: InputState, v: { x: number; y: number }): void {
  input.setKey('touch:left', v.x < -0.35);
  input.setKey('touch:right', v.x > 0.35);
  input.setKey('touch:forward', v.y < -0.35);
  input.setKey('touch:back', v.y > 0.35);
}

/** Release every touch key. Called when the finger lifts. */
export function releaseTouch(input: InputState): void {
  for (const action of ['left', 'right', 'forward', 'back', 'jump', 'use', 'fire', 'craft', 'place', 'break', 'raise', 'lower']) {
    input.setKey(`touch:${action}`, false);
  }
}

/** The touch action buttons, as `[action, synthetic key suffix]`. */
export const TOUCH_BUTTONS = ['jump', 'use', 'fire', 'craft', 'place', 'break', 'slot', 'buildmode', 'raise', 'lower'] as const;

// ---- rebinding ------------------------------------------------------------

/** Where the player's bindings are stored, inside the game's save key namespace. */
export const BINDINGS_KEY = 'wom-bindings-v1';

export type Bindings = Record<string, string[]>;

/** Bindings per action for a fresh player. */
export function defaultBindings(): Bindings {
  return {
    forward: ['w', 'ArrowUp', 'pad:forward', 'touch:forward'],
    back: ['s', 'ArrowDown', 'pad:back', 'touch:back'],
    left: ['a', 'ArrowLeft', 'pad:left', 'touch:left'],
    right: ['d', 'ArrowRight', 'pad:right', 'touch:right'],
    jump: [' ', 'pad:jump', 'touch:jump'],
    use: ['e', 'E', 'pad:use', 'touch:use'],
    raise: ['r', 'R', 'pad:raise', 'touch:raise'],
    lower: ['f', 'F', 'pad:lower', 'touch:lower'],
    slotcycle: ['pad:slotcycle', 'touch:slot'],
    buildmode: ['pad:buildmode', 'touch:buildmode'],
    // #28: light a fire from carried wood. Q is free (R/F already own the ground
    // tools) and sits next to E, the button it belongs to in spirit.
    fire: ['q', 'Q', 'pad:fire', 'touch:fire'],
    // #38: make the axe from two wood. C sits next to E and Q, the buttons it
    // belongs to in spirit, and RB mirrors it on a gamepad.
    craft: ['c', 'C', 'pad:craft', 'touch:craft'],
    // #39: build and break. Z and X sit next to each other, and LT/RT mirror them
    // on a gamepad.
    place: ['z', 'Z', 'pad:place', 'touch:place'],
    break: ['x', 'X', 'pad:break', 'touch:break'],
  };
}

/** Keys owned by a source; the keyboard rebind UI must not steal these. */
export function isSyntheticKey(key: string): boolean {
  return key.startsWith('pad:') || key.startsWith('touch:');
}

/**
 * Rebind one action to a keyboard key, keeping the gamepad and touch keys that
 * were already bound to it. Dropping those would make a gamepad stop working
 * after someone changed a key.
 */
export function rebindKey(bindings: Bindings, action: string, key: string): Bindings {
  const keep = (bindings[action] ?? []).filter(isSyntheticKey);
  const next: Bindings = { ...bindings };
  // A key can drive only one action; otherwise "space" could jump and use.
  for (const other of Object.keys(next)) {
    if (other !== action) next[other] = next[other].filter((k) => k !== key);
  }
  next[action] = [...keep, key];
  return next;
}

/** Saved bindings live in their own versioned envelope, separate from the world. */
const BINDINGS_VERSION = 1;

function bindingStore(storage: Storage): SaveStore {
  return new SaveStore(storage, BINDINGS_KEY, BINDINGS_VERSION);
}

/**
 * Load saved bindings, falling back to the defaults for anything missing.
 *
 * A stored action list replaces the default *including* its synthetic keys, so a
 * save written before gamepad support existed gains them here instead of losing
 * gamepad control.
 */
export function loadBindings(storage: Storage): Bindings {
  const base = defaultBindings();
  const stored = bindingStore(storage).load();
  if (!stored || typeof stored !== 'object') return base;
  for (const [action, keys] of Object.entries(stored as Record<string, unknown>)) {
    if (!Array.isArray(keys) || !keys.every((k) => typeof k === 'string')) continue;
    const saved = keys as string[];
    const synthetic = (base[action] ?? []).filter(isSyntheticKey);
    // Keyboard keys come from the save; gamepad/touch keys are always merged in.
    base[action] = [...synthetic, ...saved.filter((k) => !isSyntheticKey(k))];
  }
  return base;
}

export function saveBindings(storage: Storage, bindings: Bindings): void {
  // Only keyboard keys are worth persisting: the synthetic ones are derived
  // from the sources that exist on this machine.
  const keyboardOnly: Bindings = {};
  for (const [action, keys] of Object.entries(bindings)) {
    keyboardOnly[action] = keys.filter((k) => !isSyntheticKey(k));
  }
  bindingStore(storage).save(keyboardOnly);
}


