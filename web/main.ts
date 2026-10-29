// Browser bootstrap for the SimCity-2000-style view: a fixed isometric
// orthographic camera over a terraced, flat-coloured tile world. Pan with WASD,
// zoom with the wheel, lower tiles with the left mouse and raise with the right.
import { Engine } from '../engine/engine.ts';
import { InputState } from '../engine/input.ts';
import { createRenderBackend } from './render-three.ts';
import { VoxelWorld } from '../game/world-voxel.ts';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const backend = createRenderBackend();
backend.mount(canvas);
backend.resize(window.innerWidth, window.innerHeight);

const world = new VoxelWorld(1234);
await world.load();

const input = new InputState({
  left: ['a', 'ArrowLeft'],
  right: ['d', 'ArrowRight'],
  up: ['w', 'ArrowUp'],
  down: ['s', 'ArrowDown'],
});

// isometric view state: world centre and ortho half-height
let cx = 12, cz = 12;
let zoom = 9;
const CAM_Y = 2;

function setIso(): void {
  backend.setIsoCamera({ x: cx, y: CAM_Y, z: cz }, zoom);
}
setIso();

(window as any).__wom = { frames: 0, renderables: 0 };
(window as any).__wom.world = world;
(window as any).__wom.view = () => ({ cx, cz, zoom });
console.info('wom: iso-terrein geladen, renderables =', world.renderables().length);

canvas.addEventListener('wheel', (e) => {
  zoom = Math.max(6, Math.min(45, zoom + Math.sign(e.deltaY) * 1.5));
  setIso();
}, { passive: true });

canvas.addEventListener('contextmenu', (e) => e.preventDefault());
canvas.addEventListener('mousedown', (e) => {
  const rect = canvas.getBoundingClientRect();
  const ray = backend.pickRay(e.clientX - rect.left, e.clientY - rect.top);
  if (!ray) return;
  const hit = world.raycast(ray.origin, ray.direction);
  if (!hit) return;
  const t = hit.target as { bx: number; by: number; bz: number };
  if (e.button === 2) world.placeBlock(t.bx, t.by + 1, t.bz); // raise (right)
  else if (e.button === 0) world.destroyBlock(t.bx, t.by, t.bz); // lower (left)
});

const PAN_SPEED = 12;
const engine = new Engine({ fixedDt: 1 / 30, maxSteps: 5 }, {
  step(dt) {
    const dx = (input.isDown('right') ? 1 : 0) - (input.isDown('left') ? 1 : 0);
    const dz = (input.isDown('down') ? 1 : 0) - (input.isDown('up') ? 1 : 0);
    if (dx !== 0 || dz !== 0) {
      cx = Math.max(-16, Math.min(40, cx + dx * PAN_SPEED * dt));
      cz = Math.max(-16, Math.min(40, cz + dz * PAN_SPEED * dt));
      setIso();
    }
    world.update(dt, { x: cx, y: CAM_Y, z: cz });
  },
  render(_alpha) {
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
