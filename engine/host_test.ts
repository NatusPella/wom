// Tests for host.ts — the runtime that owns the frame order.
//
// The point of these tests is not "the loop ticks". It is that the *order* is the
// runtime's decision, not the game's, because that is the whole claim of epic #3.
//
// Run: node engine/host_test.ts

import { WorldHost } from './host.ts';
import type { RaycastHit, Renderable, V3, WorldProvider } from '../contracts/world-provider.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

/** A world that records the order of everything the runtime does to it. */
function fakeWorld(log: string[]) {
  let renderables: Renderable[] = [];
  const world: WorldProvider & { setRenderables(r: Renderable[]): void } = {
    async load() { log.push('load'); },
    update(_dt: number, camera: V3) {
      log.push(`update@${camera.x.toFixed(2)}`);
      // The world changes what it hands out during update: if the runtime reads
      // renderables before update, it draws the previous set.
      renderables = [{ id: Math.round(camera.x * 100), lod: 0, geometry: emptyGeometry(), materialKey: 'grond' }];
    },
    renderables() { log.push('renderables'); return renderables; },
    raycast(): RaycastHit | null { return null; },
    dispose() { log.push('dispose'); },
    setRenderables(r) { renderables = r; },
  };
  return world;
}

function emptyGeometry() {
  return {
    positions: new Float32Array(0),
    normals: new Float32Array(0),
    uvs: new Float32Array(0),
    indices: new Uint32Array(0),
  };
}

// ---- the frame order is the runtime's ------------------------------------
{
  const log: string[] = [];
  const drawn: Array<ReadonlyArray<Renderable>> = [];
  const host = new WorldHost({ fixedDt: 1 / 30, maxSteps: 5 }, fakeWorld(log), {
    step: () => log.push('step'),
    camera: () => { log.push('camera'); return { x: 1, y: 0, z: 0 }; },
    present: (r) => { log.push('present'); drawn.push(r); },
  });

  await host.start();
  host.frame(1 / 30);

  check(log[0] === 'load', 'de wereld laadt voor de eerste frame');
  const firstFrame = log.slice(1);
  check(firstFrame.join(' ') === 'step camera update@1.00 renderables present',
    `de volgorde is step → camera → update → renderables → present (${firstFrame.join(' ')})`);
  check(drawn.length === 1 && drawn[0].length === 1,
    'de renderer krijgt wat de wereld ná update uitgeeft');
  check(drawn[0][0].id === 100,
    `en dat is de nieuwe set, niet de vorige (id ${drawn[0][0].id})`);
}

// ---- before start() the runtime draws nothing ----------------------------
// A half-loaded world that presents an empty screen looks exactly like a working
// game with an empty world, which is how "it started" checks lie.
{
  const log: string[] = [];
  const host = new WorldHost({ fixedDt: 1 / 30, maxSteps: 5 }, fakeWorld(log), {
    step: () => log.push('step'),
    camera: () => ({ x: 0, y: 0, z: 0 }),
    present: () => log.push('present'),
  });
  host.frame(1 / 30);
  host.frame(1 / 30);
  check(log.length === 0, 'zonder start() gebeurt er niets');
  check(host.frameCount === 0, 'en er zijn geen frames geteld');

  await host.start();
  check(host.isLoaded, 'na start() is de wereld geladen');
  host.frame(1 / 30);
  check(host.frameCount === 1, 'de eerste frame telt pas daarna');
}

// ---- a slow load does not become a burst of steps ------------------------
// The accumulator used to keep running during the load; a 2 s load then ran
// maxSteps fixed steps the instant the world appeared.
{
  let steps = 0;
  const host = new WorldHost({ fixedDt: 1 / 30, maxSteps: 5 }, fakeWorld([]), {
    step: () => { steps++; },
    camera: () => ({ x: 0, y: 0, z: 0 }),
    present: () => {},
  });
  for (let i = 0; i < 60; i++) host.frame(1 / 30);
  check(steps === 0, 'frames voor de load simuleren niet');
  await host.start();
  host.frame(1 / 30);
  check(steps === 1, `na de load is het één step, geen inhaalslag (${steps})`);
}

// ---- the runtime enforces maxSteps ---------------------------------------
{
  let steps = 0;
  const host = new WorldHost({ fixedDt: 1 / 30, maxSteps: 3 }, fakeWorld([]), {
    step: () => { steps++; },
    camera: () => ({ x: 0, y: 0, z: 0 }),
    present: () => {},
  });
  await host.start();
  host.frame(1); // 30 steps' worth in one frame
  check(steps === 3, `een frame van 1 s stopt bij maxSteps (${steps})`);
}

// ---- present runs every frame, even without a step -----------------------
// Without this the picture freezes whenever the frame time dips below a step.
{
  let steps = 0;
  let presents = 0;
  const host = new WorldHost({ fixedDt: 1 / 30, maxSteps: 5 }, fakeWorld([]), {
    step: () => { steps++; },
    camera: () => ({ x: 0, y: 0, z: 0 }),
    present: () => { presents++; },
  });
  await host.start();
  host.frame(1 / 120);
  host.frame(1 / 120);
  check(steps === 0, 'een halve step simuleert niet');
  check(presents === 2, `maar er wordt wel twee keer getekend (${presents})`);
}

// ---- alpha reaches the game ---------------------------------------------
{
  const alphas: number[] = [];
  const host = new WorldHost({ fixedDt: 1 / 30, maxSteps: 5 }, fakeWorld([]), {
    step: () => {},
    camera: () => ({ x: 0, y: 0, z: 0 }),
    present: (_r, alpha) => alphas.push(alpha),
  });
  await host.start();
  host.frame(1 / 60);
  check(alphas.length === 1 && alphas[0] > 0 && alphas[0] < 1,
    `alpha ligt tussen de stappen in (${alphas[0]?.toFixed(2)})`);
}

// ---- dispose is once, and stops the frames ------------------------------
{
  const log: string[] = [];
  const host = new WorldHost({ fixedDt: 1 / 30, maxSteps: 5 }, fakeWorld(log), {
    step: () => log.push('step'),
    camera: () => ({ x: 0, y: 0, z: 0 }),
    present: () => log.push('present'),
  });
  await host.start();
  host.dispose();
  host.dispose();
  check(log.filter((l) => l === 'dispose').length === 1, 'dispose ruimt de wereld één keer op');
  const before = host.frameCount;
  host.frame(1 / 30);
  check(host.frameCount === before, 'na dispose draait er geen frame meer');
}

console.log(failures === 0 ? 'ALLE HOST-TESTS OK' : `${failures} HOST-TEST(S) GEFAALD`);
process.exit(failures === 0 ? 0 : 1);
