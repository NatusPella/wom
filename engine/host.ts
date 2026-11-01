// The runtime that actually drives a world.
//
// `Engine` only owns the fixed-step timing; whoever calls it decides the order
// of the steps. That is not what epic #3 promises: the runtime must own the
// frame, so two games cannot drift into two different definitions of "a frame"
// (one updates the world before the camera, the other after; one draws stale
// renderables). WorldHost is that promise as code:
//
//   input/step(dt)  →  camera()  →  world.update(dt, camera)  →  present(renderables)
//
// It knows exactly two things: the `Sim` contract (through the hooks, which own
// the sim and the network session) and the `WorldProvider` contract. No voxels,
// no OSM, no THREE.
//
// Pure: no DOM, no clock. `frame(dt)` is driven by the caller (a requestAnimationFrame
// in the browser, a `for` loop in the tests).

import { Engine } from './engine.ts';
import type { Renderable, V3, WorldProvider } from '../contracts/world-provider.ts';

export interface WorldHostConfig {
  /** Seconds per fixed simulation step. */
  fixedDt: number;
  /** Max fixed steps per frame; the backlog beyond this is dropped. */
  maxSteps: number;
}

export interface WorldHostHooks {
  /**
   * Advance the simulation one fixed step: gather input, apply it, step the sim,
   * tick the net session. The runtime calls this exactly `maxSteps` times at most
   * per frame, so a slow frame slows the game down instead of teleporting.
   */
  step(dt: number): void;
  /** Where the eye is for this frame. The world streams around it. */
  camera(): V3;
  /**
   * Draw the world's renderables. Called every frame — also on frames where no
   * fixed step ran — so the picture stays smooth between simulation ticks.
   * `alpha` is the leftover fraction of a step, for interpolation.
   */
  present(renderables: ReadonlyArray<Renderable>, alpha: number): void;
}

/**
 * Owns one world and one frame loop.
 *
 * `start()` loads the world *before* the first frame: a world that reports
 * renderables while still loading gives the renderer nothing to draw and, worse,
 * makes "did the game start" checks pass before the world exists.
 */
export class WorldHost {
  private readonly world: WorldProvider;
  private readonly hooks: WorldHostHooks;
  private readonly engine: Engine;
  private readonly fixedDt: number;
  private loaded = false;
  private disposed = false;
  /** The real-time length of the frame being drawn, for `world.update(dt, …)`. */
  private frameDt = 0;
  private frames = 0;

  constructor(config: WorldHostConfig, world: WorldProvider, hooks: WorldHostHooks) {
    this.world = world;
    this.hooks = hooks;
    this.fixedDt = config.fixedDt;
    this.engine = new Engine(
      { fixedDt: config.fixedDt, maxSteps: config.maxSteps },
      {
        step: (dt) => this.hooks.step(dt),
        render: (alpha) => this.draw(alpha),
      },
    );
  }

  /** Load the world once. Calling it twice is a no-op, not a second load. */
  async start(): Promise<void> {
    if (this.loaded) return;
    await this.world.load();
    this.loaded = true;
  }

  /** Frames drawn so far. Useful for checks and for a dev overlay. */
  get frameCount(): number {
    return this.frames;
  }

  get isLoaded(): boolean {
    return this.loaded;
  }

  /**
   * One frame of real time, in seconds.
   *
   * Before `start()` resolves this does nothing at all: drawing a half-loaded
   * world is how a game ends up presenting an empty screen as if it were a world.
   */
  frame(dt: number): void {
    if (this.disposed) return;
    if (!this.loaded) {
      // Keep the accumulator honest across the load: a 3 s load must not turn
      // into 90 fixed steps the moment the world appears.
      this.frameDt = 0;
      return;
    }
    this.frameDt = dt;
    this.engine.frame(dt);
    this.frames++;
  }

  private draw(alpha: number): void {
    const camera = this.hooks.camera();
    // The world streams around the camera and is updated *before* it hands out
    // renderables: the other order draws last frame's world.
    this.world.update(this.frameDt, camera);
    this.hooks.present(this.world.renderables(), alpha);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.world.dispose();
  }

  /** The fixed step the sim runs at, so callers need not duplicate the constant. */
  get stepSeconds(): number {
    return this.fixedDt;
  }
}
