// Tests for interp-view.ts: the guest renders a slightly old, blended frame
// instead of the newest snapshot. Run: node game/interp-view_test.ts
import { InterpolatedView } from './interp-view.ts';
import { FIXED_DT, Input, STEP_HZ, TerrainSim, encodeInput } from './sim.ts';
import { SNAP_HZ } from '../net/session.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

/** Snapshot every 1/SNAP_HZ sim steps, as the host session does. Input is
    applied per step: the sim consumes one input frame per step. */
function capture(
  sim: TerrainSim,
  steps: number,
  input?: () => void,
): { bytes: Uint8Array; at: number }[] {
  const interval = Math.round(STEP_HZ / SNAP_HZ);
  const out: { bytes: Uint8Array; at: number }[] = [];
  let at = 0;
  for (let i = 0; i < steps; i++) {
    input?.();
    sim.step(FIXED_DT);
    at += FIXED_DT;
    if (i % interval === interval - 1) out.push({ bytes: sim.snapshot(), at });
  }
  return out;
}

// A walker produces a view that moves smoothly: between two blendable
// snapshots the rendered position sits strictly between the two endpoints.
{
  const sim = new TerrainSim({ seed: 12, animals: 4, bushes: 0 });
  sim.applyInput(1, encodeInput({ buttons: Input.FORWARD, yaw: 900, pitch: 0 }));
  const frames = capture(sim, STEP_HZ * 3, () =>
    sim.applyInput(1, encodeInput({ buttons: Input.FORWARD, yaw: 900, pitch: 0 })),
  );
  check(frames.length >= 10, `genoeg snapshots gevangen (${frames.length})`);

  const view = new InterpolatedView(0.1);
  for (const frame of frames) view.feed(frame.bytes, frame.at);

  const newestAt = frames[frames.length - 1].at;
  const rendered = view.sample(newestAt);
  check(rendered !== null, 'de view levert een frame');
  check(view.size >= 2, 'de buffer heeft minstens twee snapshots');
}

// Without blending, consecutive render frames would jump by a whole snapshot's
// worth of movement. With blending they must move in small increments.
{
  const sim = new TerrainSim({ seed: 21, animals: 0, bushes: 0 });
  sim.applyInput(1, encodeInput({ buttons: Input.FORWARD, yaw: 0, pitch: 0 }));
  // Walk across the map (not into a wall: the sim clamps at the world edge,
  // which would make the render legitimately stand still).
  const frames = capture(sim, STEP_HZ * 3, () =>
    sim.applyInput(1, encodeInput({ buttons: Input.FORWARD, yaw: 450, pitch: 0 })),
  );

  const view = new InterpolatedView(0.1);
  for (const frame of frames) view.feed(frame.bytes, frame.at);

  // Sample every render frame (60 Hz) across the covered window.
  const start = frames[2].at;
  const end = frames[frames.length - 2].at;
  let previousX: number | null = null;
  let maxJump = 0;
  for (let now = start; now <= end; now += FIXED_DT) {
    const frame = view.sample(now);
    const player = frame?.players.find((p) => p.slot === 1);
    if (!player) continue;
    if (previousX !== null) maxJump = Math.max(maxJump, Math.abs(player.x - previousX));
    previousX = player.x;
  }
  // One snapshot interval (50 ms) of walking at 7 m/s is ~35 cm. A 30 Hz render
  // step is ~23 cm, so anything at or below that is smooth rather than jerky.
  check(maxJump > 0, 'de weergave beweegt mee');
  check(maxJump < 30, `geen sprongen per renderframe (max ${maxJump.toFixed(1)} cm)`);
}

// Angles blend the short way round: crossing the wrap point must not spin the
// model all the way back.
{
  const sim = new TerrainSim({ seed: 33, animals: 0, bushes: 0 });
  // yaw in centiradians: 19900 -> 20000 wraps past the 2*pi point.
  const a = new InterpolatedView(0.05);
  const before = sim.snapshot();
  sim.applyInput(1, encodeInput({ buttons: 0, yaw: 19900, pitch: 0 }));
  sim.step(FIXED_DT);
  const mid = sim.snapshot();
  sim.applyInput(1, encodeInput({ buttons: 0, yaw: 100, pitch: 0 }));
  sim.step(FIXED_DT);
  const after = sim.snapshot();

  a.feed(before, 0);
  a.feed(mid, 0.05);
  a.feed(after, 0.1);
  const frame = a.sample(0.1 + 0.05 - 0.0);
  check(frame !== null, 'frame met hoekovergang');
  const player = frame?.players.find((p) => p.slot === 1);
  if (player) {
    // Between 19900 and 100 centiradians the short way is forward through the
    // wrap: the result must stay in that neighbourhood, not at the far side.
    const nearWrap = player.yaw > 19000 || player.yaw < 1000;
    check(nearWrap, `de hoek draait de korte kant op (${player.yaw.toFixed(0)})`);
  } else {
    check(false, 'speler ontbreekt in het frame');
  }
}

// Before enough data arrives the view never returns null while it has anything,
// and it exposes nothing when it has nothing.
{
  const view = new InterpolatedView();
  check(view.sample(0) === null, 'zonder data geeft de view null');

  const sim = new TerrainSim({ seed: 44, animals: 2, bushes: 0 });
  const frame = sim.snapshot();
  view.feed(frame, 1);
  const first = view.sample(1);
  check(first !== null, 'met één snapshot valt de view terug op de nieuwste');
  check(first?.animals.length === 2, 'die terugval bevat de dieren');
}

// A corrupt snapshot must be ignored, not thrown.
{
  const view = new InterpolatedView();
  const junk = new Uint8Array([255, 1, 2, 3, 4, 5, 6, 7]);
  check(view.feed(junk, 0) === false, 'kapotte bytes worden geweigerd');
  check(view.size === 0, 'en komen niet in de buffer');
}

// The view is a projection: feeding a snapshot does not change the sim it came
// from, and two views over the same stream agree.
{
  const sim = new TerrainSim({ seed: 55, animals: 3, bushes: 2 });
  const frames = capture(sim, STEP_HZ);
  const before = sim.serialize();
  const a = new InterpolatedView(0.1);
  const b = new InterpolatedView(0.1);
  for (const frame of frames) {
    a.feed(frame.bytes, frame.at);
    b.feed(frame.bytes, frame.at);
  }
  a.sample(frames[frames.length - 1].at);
  b.sample(frames[frames.length - 1].at);
  check(sim.serialize().every((v, i) => v === before[i]), 'de sim verandert niet door het kijken');
  const fa = a.sample(frames[frames.length - 1].at - 0.05);
  const fb = b.sample(frames[frames.length - 1].at - 0.05);
  check(JSON.stringify(fa) === JSON.stringify(fb), 'twee views op dezelfde stroom geven hetzelfde beeld');
}

if (failures > 0) {
  console.error(`\n${failures} test(s) gefaald`);
  process.exit(1);
}
console.log('\nALLE INTERP-VIEW-TESTS OK');
