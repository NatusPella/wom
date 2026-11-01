// The sim's tick rate lives in its own module so modules the sim depends on
// (weather) can use it without importing the sim back.

/** Steps per second; the fixed dt is 1/STEP_HZ. */
export const STEP_HZ = 30;
export const FIXED_DT = 1 / STEP_HZ;
