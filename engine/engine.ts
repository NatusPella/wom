// The world-agnostic runtime loop. It owns the fixed-step timing (via
// advanceLoop) and calls the game's step/render hooks: the game wires input,
// the sim, the WorldProvider and the render backend inside those hooks. No
// THREE, no DOM, no clock here.

import { advanceLoop } from './loop.ts';

export interface EngineConfig {
  /** seconds per fixed simulation step (e.g. 1/30) */
  fixedDt: number;
  /** max fixed steps per frame (drops the backlog beyond this) */
  maxSteps: number;
}

export interface EngineHooks {
  /** Advance the simulation one fixed step (apply input + sim.step). */
  step(dt: number): void;
  /** Render with the interpolation alpha for the leftover fraction of a step. */
  render(alpha: number): void;
}

export class Engine {
  private cfg: EngineConfig;
  private hooks: EngineHooks;
  private acc = 0;

  constructor(cfg: EngineConfig, hooks: EngineHooks) {
    if (!Number.isFinite(cfg.fixedDt) || cfg.fixedDt <= 0) {
      throw new RangeError('Engine: fixedDt must be a finite number > 0');
    }
    if (!Number.isInteger(cfg.maxSteps) || cfg.maxSteps < 1) {
      throw new RangeError('Engine: maxSteps must be an integer >= 1');
    }
    this.cfg = cfg;
    this.hooks = hooks;
  }

  /** Advance one frame of real time `dt` (seconds). */
  frame(dt: number): void {
    const r = advanceLoop(this.acc, dt, this.cfg.fixedDt, this.cfg.maxSteps);
    this.acc = r.accumulator;
    for (let i = 0; i < r.steps; i++) this.hooks.step(this.cfg.fixedDt);
    this.hooks.render(r.alpha);
  }
}
