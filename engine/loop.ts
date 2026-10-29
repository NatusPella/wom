// Fixed-step loop timing. The renderer runs at the display rate; the sim runs
// at a fixed dt. advanceLoop accumulates real time, runs whole fixed steps, and
// returns the leftover as the interpolation alpha. Pure: no clock, no DOM.

export interface LoopStep {
  /** whole fixed steps to run this frame */
  steps: number;
  /** leftover fraction of a step, for render interpolation in [0, 1) */
  alpha: number;
  /** accumulator to carry into the next frame */
  accumulator: number;
}

export function advanceLoop(
  accumulator: number,
  dt: number,
  fixedDt: number,
  maxSteps = 5,
): LoopStep {
  let acc = accumulator + dt;
  let steps = 0;
  while (acc >= fixedDt && steps < maxSteps) {
    acc -= fixedDt;
    steps++;
  }
  // drop the backlog if we hit the cap (avoids the spiral of death)
  if (steps >= maxSteps && acc >= fixedDt) acc = 0;
  return { steps, alpha: fixedDt > 0 ? acc / fixedDt : 0, accumulator: acc };
}
