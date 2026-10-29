// Browser bootstrap: create the canvas, the Tycoon heightmap world, the THREE
// backend and the engine loop; wire input, a first-person camera, gravity and
// terraforming. The pure engine and the terrain world stay free of DOM/THREE.
import { Engine } from '../engine/engine.ts';
import { InputState } from '../engine/input.ts';
import { createRenderBackend } from './render-three.ts';
import { TerrainWorld } from '../game/terrain.ts';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const backend = createRenderBackend();
backend.mount(canvas);
backend.resize(window.innerWidth, window.innerHeight);

const world = new TerrainWorld(1234);
await world.load();

const input = new InputState({
  forward: ['w', 'ArrowUp'],
  back: ['s', 'ArrowDown'],
  left: ['a', 'ArrowLeft'],
  right: ['d', 'ArrowRight'],
  jump: [' '],
});

// first-person camera state (y is up); start above the middle of the map
let px = 48, py = 14, pz = 48;
let yaw = 0, pitch = -0.2;
const EYE = 1.6;
let vy = 0;
let onGround = false;

(window as any).__wom = { frames: 0, renderables: 0 };
(window as any).__wom.world = world;
(window as any).__wom.pos = () => ({ x: px, y: py, z: pz });
console.info('wom: Tycoon-terrein geladen, renderables =', world.renderables().length);

function keyName(e: KeyboardEvent): string {
  return e.key.length === 1 ? e.key.toLowerCase() : e.key;
}
window.addEventListener('keydown', (e) => input.setKey(keyName(e), true));
window.addEventListener('keyup', (e) => input.setKey(keyName(e), false));

canvas.addEventListener('click', () => canvas.requestPointerLock());
document.addEventListener('mousemove', (e) => {
  if (document.pointerLockElement === canvas) {
    yaw -= e.movementX * 0.002;
    pitch -= e.movementY * 0.002;
    pitch = Math.max(-1.4, Math.min(1.4, pitch));
  }
});

// terraform instead of Minecraft blocks: right raises, left lowers
canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousedown', (e) => {
  if (document.pointerLockElement !== canvas) return;
  const eye = { x: px, y: py, z: pz };
  const dir = {
    x: -Math.sin(yaw) * Math.cos(pitch),
    y: Math.sin(pitch),
    z: -Math.cos(yaw) * Math.cos(pitch),
  };
  const hit = world.raycast(eye, dir);
  if (!hit) return;
  const t = hit.target as { x: number; z: number };
  if (e.button === 2) world.raise(t.x, t.z, 2.5, 0.6);
  else if (e.button === 0) world.lower(t.x, t.z, 2.5, 0.6);
});

const SPEED = 6;
const engine = new Engine({ fixedDt: 1 / 30, maxSteps: 5 }, {
  step(dt) {
    const fwd = (input.isDown('forward') ? 1 : 0) - (input.isDown('back') ? 1 : 0);
    const strafe = (input.isDown('right') ? 1 : 0) - (input.isDown('left') ? 1 : 0);
    const sin = Math.sin(yaw), cos = Math.cos(yaw);
    px += (-sin * fwd + cos * strafe) * SPEED * dt;
    pz += (-cos * fwd - sin * strafe) * SPEED * dt;

    // gravity + landing on the smooth heightmap
    vy -= 20 * dt;
    py += vy * dt;
    const ground = world.heightAt(px, pz) + EYE;
    if (py <= ground) {
      py = ground;
      vy = 0;
      onGround = true;
    } else {
      onGround = false;
    }
    if (onGround && input.isDown('jump')) vy = 8;

    world.update(dt, { x: px, y: py, z: pz });
  },
  render(_alpha) {
    backend.setCamera({ x: px, y: py, z: pz }, yaw, pitch);
    backend.render(world.renderables());
    (window as any).__wom.renderables = world.renderables().length;
    (window as any).__wom.frames++;
    input.endFrame();
  },
});

(window as any).__womTick = (dt: number) => engine.frame(dt);
window.addEventListener('resize', () => backend.resize(window.innerWidth, window.innerHeight));

let last = performance.now();
function frame(now: number) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  engine.frame(dt);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
