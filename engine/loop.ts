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
  // A non-finite or negative dt must never poison the accumulator.
  if (!Number.isFinite(dt) || dt < 0) dt = 0;
  if (!Number.isFinite(fixedDt) || fixedDt <= 0) {
    return { steps: 0, alpha: 0, accumulator: 0 };
  }
  let acc = accumulator + dt;
  let steps = 0;
  while (acc >= fixedDt && steps < maxSteps) {
    acc -= fixedDt;
    steps++;
  }
  // drop the whole-step backlog beyond the cap (spiral of death) but keep the
  // fractional remainder so the render still interpolates smoothly
  if (steps >= maxSteps && acc >= fixedDt) acc = acc % fixedDt;
  return { steps, alpha: acc / fixedDt, accumulator: acc };
}
