// Browser bootstrap: World of Macedonia as a first-person survival sandbox on
// the deterministic TerrainSim.
//
// Three modes, one sim:
//  - solo: this tab owns and runs the sim
//  - host: this tab runs the sim and serves guests (BroadcastChannel, same room code)
//  - join: the host runs the sim; this tab sends input and renders its snapshots
//
// Keys: WASD walk, mouse look, space jump, E use (drink in the shallows / eat a
// bush), R raise the ground, F lower it. The HUD shows health, hunger, thirst.

import { Engine } from '../engine/engine.ts';
import { InputState } from '../engine/input.ts';
import { SaveStore } from '../engine/save.ts';
import { a11yFromPreferences, applyA11y, devReadout, wantsDevOverlay } from './devtools.ts';
import { SAVE_MIGRATIONS, SAVE_VERSION, browserStorage, bytesToBase64, loadInto } from './save-game.ts';
import { createRenderBackend } from './render-three.ts';
import { GameWorld } from '../game/world-game.ts';
import { Season, WeatherKind, describeWeather } from '../game/weather.ts';
import { describeSupply } from './nav.ts';
import { FIXED_DT, Input, TerrainSim, encodeInput } from '../game/sim.ts';
import { HostSession, GuestSession } from '../net/session.ts';
import { hostRoom, joinRoom } from './transport-channel.ts';
import { WORLD_SIZE } from '../game/terrain-data.ts';

/**
 * `menu` is the real entry point: nothing is simulated until the player picks
 * something. Starting solo on page load hid the menu instantly, which made
 * "Samen spelen" unreachable by clicking — the only way in was hand-editing the
 * URL, which no player will ever do.
 */
type Mode = 'menu' | 'solo' | 'host' | 'join';

const canvas = document.getElementById('view') as HTMLCanvasElement;
const hudHealthFill = document.getElementById('health-fill') as HTMLElement;
const hudHungerFill = document.getElementById('hunger-fill') as HTMLElement;
const hudThirstFill = document.getElementById('thirst-fill') as HTMLElement;
const hudHealth = document.getElementById('health') as HTMLElement;
const hudHunger = document.getElementById('hunger') as HTMLElement;
const hudThirst = document.getElementById('thirst') as HTMLElement;
const hudStatus = document.getElementById('status') as HTMLElement;
const hudWeather = document.getElementById('weather') as HTMLElement;
const hudDeaths = document.getElementById('deaths') as HTMLElement;
const meterHealth = document.getElementById('health-meter') as HTMLElement;
const meterHunger = document.getElementById('hunger-meter') as HTMLElement;
const meterThirst = document.getElementById('thirst-meter') as HTMLElement;
const hudNav = document.getElementById('nav') as HTMLElement;
const menu = document.getElementById('menu') as HTMLElement;
const roomInput = document.getElementById('room') as HTMLInputElement;
const errorBox = document.getElementById('error') as HTMLElement;

// Accessibility first: a player who asked their system for less motion should
// not see a single eased frame before the setting kicks in.
const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
const a11y = a11yFromPreferences(reducedMotionQuery?.matches === true);
applyA11y(document.documentElement, a11y);

const SLOT_LOCAL = 0;
const SLOT_GUEST = 1;
const SEED = 1337;

function readParams(): { mode: Mode; room: string } {
  const params = new URLSearchParams(location.search);
  const mode = params.get('mode');
  const room = params.get('room') ?? '';
  if (mode === 'host') return { mode: 'host', room: room || 'demo' };
  if (mode === 'join') return { mode: 'join', room };
  if (mode === 'solo') return { mode: 'solo', room };
  return { mode: 'menu', room };
}

async function start(): Promise<void> {
  const config = readParams();
  // Set before anything else so the current mode is always observable, also
  // while the page is still loading (used by scripts/browser-check.mjs).
  (window as any).__womMode = config.mode;
  if (config.mode === 'menu') {
    menu.hidden = false;
    hudStatus.textContent = 'Kies een modus.';
    return;
  }
  if (config.mode === 'join' && !config.room) {
    menu.hidden = false;
    hudStatus.textContent = 'Vul een kamercode in om mee te doen.';
    return;
  }

  const backend = createRenderBackend(GameWorld.palette());
  backend.mount(canvas);
  backend.resize(window.innerWidth, window.innerHeight);

  // Solo and host own the sim; a guest starts from a copy and receives the real
  // world from the host before it renders anything.
  const sim = new TerrainSim({ seed: SEED });

  // A save is a versioned envelope, not raw bytes: without a version there is no
  // way to ever change the state format without losing every existing world. The
  // key is unchanged so the saves written by the previous raw-btoa scheme are
  // found and discarded as unreadable instead of breaking the start-up.
  const saves = new SaveStore(browserStorage(), 'wom-save-v1', SAVE_VERSION, SAVE_MIGRATIONS);
  const input = new InputState({
    forward: ['w', 'ArrowUp'],
    back: ['s', 'ArrowDown'],
    left: ['a', 'ArrowLeft'],
    right: ['d', 'ArrowRight'],
    jump: [' '],
    use: ['e', 'E'],
    raise: ['r', 'R'],
    lower: ['f', 'F'],
  });

  let yaw = 0;
  let pitch = -0.1;
  let guestSession: GuestSession | null = null;
  let hostSession: HostSession | null = null;
  let localSlot = SLOT_LOCAL;

  if (config.mode === 'host') {
    hostSession = new HostSession(sim);
    const listener = hostRoom(config.room, (transport) => hostSession!.accept(transport));
    hudStatus.textContent = `Samen spelen — host van kamer ${config.room}`;
    (window as any).__womClose = () => listener.close();
  } else if (config.mode === 'join') {
    const link = joinRoom(config.room, SLOT_GUEST);
    guestSession = new GuestSession(link.transport, () => 0.5, `guest-${Date.now() % 1e6}`, sim);
    // The host decides which slot a guest gets; SLOT_GUEST is only the slot we
    // ask for. Following the assignment keeps the camera on the right body when
    // a room has more than one guest.
    localSlot = SLOT_GUEST;
    hudStatus.textContent = `Samen spelen — gast in kamer ${config.room}`;
    (window as any).__womClose = () => link.dispose();
  } else {
    hudStatus.textContent = 'Solo';
  }
  menu.hidden = true;
  wireEscape();

  // Only the owner of the world restores it: a guest's world belongs to the host.
  if (!guestSession) {
    const restored = loadInto(sim, saves);
    if (restored) hudStatus.textContent = `${hudStatus.textContent} — wereld hersteld`;
  }

  const world = new GameWorld(sim, { localSlot, interpolate: guestSession !== null });
  if (guestSession) guestSession.onSnapshot = (bytes) => world.feedSnapshot(bytes);
  await world.load();

  // ---- input plumbing ------------------------------------------------------
  function keyName(event: KeyboardEvent): string {
    return event.key.length === 1 ? event.key.toLowerCase() : event.key;
  }
  window.addEventListener('keydown', (event) => input.setKey(keyName(event), true));
  window.addEventListener('keyup', (event) => input.setKey(keyName(event), false));
  canvas.addEventListener('click', () => canvas.requestPointerLock());
  document.addEventListener('mousemove', (event) => {
    if (document.pointerLockElement !== canvas) return;
    yaw -= event.movementX * 0.002;
    pitch = Math.max(-1.4, Math.min(1.4, pitch - event.movementY * 0.002));
  });
  window.addEventListener('resize', () => backend.resize(window.innerWidth, window.innerHeight));

  // ---- the loop ------------------------------------------------------------
  // The local player is simulated by whoever owns the sim; a guest only sends
  // input up and reads the state back.
  (window as any).__wom = { frames: 0, renderables: 0, mode: config.mode, joined: config.mode !== 'join' };
  (window as any).__womStats = () => {
    const player = sim.playerAt(localSlot);
    return {
      mode: config.mode,
      frames: (window as any).__wom.frames,
      renderables: (window as any).__wom.renderables,
      tick: sim.tick,
      joined: guestSession ? guestSession.joined : true,
      slots: sim.playerList().map((p) => ({
        slot: p.slot, x: p.x / 100, z: p.z / 100, health: p.health, alive: p.alive,
      })),
      player: player
        ? { x: player.x / 100, y: player.y / 100, z: player.z / 100, health: player.health, hunger: player.hunger, thirst: player.thirst, alive: player.alive }
        : null,
    };
  };

  const readout = devReadout(location.search);
  let devEl: HTMLElement | null = null;
  if (readout && wantsDevOverlay(location.search)) {
    devEl = document.createElement('div');
    devEl.id = 'wom-dev';
    // Decorative for a screen reader: it changes 60 times a second.
    devEl.setAttribute('aria-hidden', 'true');
    document.body.appendChild(devEl);
  }
  let devText = '';
  let lastFrameStart = performance.now();

  const engine = new Engine({ fixedDt: FIXED_DT, maxSteps: 5 }, {
    step() {
      if (guestSession) {
        // Send input; the host's snapshots already updated `sim`.
        guestSession.setInput(encodeInput({ buttons: buttons(), yaw: yawToCm(), pitch: pitchToCm() }));
      } else {
        sim.applyInput(localSlot, encodeInput({ buttons: buttons(), yaw: yawToCm(), pitch: pitchToCm() }));
        sim.step(FIXED_DT);
        hostSession?.tick(FIXED_DT);
      }
      guestSession?.tick(FIXED_DT);
    },
    render() {
      const player = sim.playerAt(localSlot);
      const eye = player
        ? { x: player.x / 100, y: player.y / 100, z: player.z / 100 }
        : { x: WORLD_SIZE / 2, y: 14, z: WORLD_SIZE / 2 };
      world.update(FIXED_DT, eye);
      backend.setCamera(eye, yaw, pitch);
      updateSky();
      backend.render(world.renderables());
      updateHud(player);
      updateNav(player);
      // Follow the host's slot assignment once it arrives.
      if (guestSession && guestSession.assignedSlot >= 0 && guestSession.assignedSlot !== localSlot) {
        localSlot = guestSession.assignedSlot;
        world.setLocalSlot(localSlot);
      }
      (window as any).__wom.frames++;
      (window as any).__wom.renderables = world.renderables().length;
      (window as any).__wom.joined = guestSession ? guestSession.joined : true;
      if (readout && devEl) {
        const now = performance.now();
        const text = readout.update({
          frames: (window as any).__wom.frames,
          tick: sim.tick,
          renderables: (window as any).__wom.renderables,
          frameMs: now - lastFrameStart,
          seed: SEED,
          slot: localSlot,
        });
        lastFrameStart = now;
        // Every frame writes would thrash the DOM for nothing.
        if (text !== devText) {
          devText = text;
          devEl.textContent = text;
        }
      }
      input.endFrame();
    },
  });

  function buttons(): number {
    let b = 0;
    if (input.isDown('forward')) b |= Input.FORWARD;
    if (input.isDown('back')) b |= Input.BACK;
    if (input.isDown('left')) b |= Input.LEFT;
    if (input.isDown('right')) b |= Input.RIGHT;
    if (input.isDown('jump')) b |= Input.JUMP;
    if (input.isDown('use')) b |= Input.USE;
    if (input.isDown('raise')) b |= Input.RAISE;
    if (input.isDown('lower')) b |= Input.LOWER;
    return b;
  }

  function yawToCm(): number {
    return Math.round(yaw * 100);
  }
  function pitchToCm(): number {
    return Math.round(pitch * 100);
  }

  let lastSky = '';
  /** The sky follows the sim's weather: light level plus a wet/gloomy tint. */
  function updateSky(): void {
    const weather = sim.weather;
    const gloom = weather.kind === WeatherKind.STORM
      ? 1
      : weather.kind === WeatherKind.RAIN
        ? 0.75
        : weather.kind === WeatherKind.CLOUDY
          ? 0.4 * weather.intensity
          : 0;
    const key = `${weather.light.toFixed(2)}|${gloom.toFixed(2)}`;
    if (key !== lastSky) {
      lastSky = key;
      backend.setSky({ light: weather.light, gloom, wet: weather.kind === WeatherKind.RAIN || weather.kind === WeatherKind.STORM });
    }
    const line = describeWeather(weather);
    if (hudWeather.textContent !== line) hudWeather.textContent = line;
    // Winter nights are the dangerous combination: cold and dark at once.
    const seasonNight = weather.season === Season.WINTER && weather.light < 0.45;
    hudWeather.classList.toggle('koud', seasonNight);
  }

  let lastNav = '';
  /**
   * Point the player at water and food. Only show a line when the need is worth
   * acting on: a permanent "Water 34 m links" would be clutter, and clutter is
   * how a HUD stops being read at all.
   */
  function updateNav(player: { thirst: number; hunger: number } | undefined): void {
    if (!player) return;
    const supplies = sim.nearestSupplies(localSlot);
    const parts: string[] = [];
    if (player.thirst > 250) parts.push(describeSupply('Water', yaw, supplies.water));
    if (player.hunger > 250) parts.push(describeSupply('Bessen', yaw, supplies.food));
    const line = parts.filter(Boolean).join('   ');
    if (line !== lastNav) {
      lastNav = line;
      hudNav.textContent = line;
    }
  }

  let lastDeaths = 0;
  let lastHud = '';
  function updateHud(player: { health: number; hunger: number; thirst: number; alive: boolean } | undefined): void {
    if (!player) return;
    const thirstPct = Math.round((1 - player.thirst / 1000) * 100);
    const hungerPct = Math.round((1 - player.hunger / 1000) * 100);
    const key = `${player.health}|${hungerPct}|${thirstPct}|${player.alive}`;
    if (key === lastHud) return;
    lastHud = key;
    hudHealthFill.style.width = `${player.health}%`;
    hudHungerFill.style.width = `${hungerPct}%`;
    hudThirstFill.style.width = `${thirstPct}%`;
    hudHealth.textContent = `${player.health}`;
    hudHunger.textContent = `${hungerPct}%`;
    hudThirst.textContent = `${thirstPct}%`;
    // The bars are visual only; a screen reader reads these values instead.
    meterHealth.setAttribute('aria-valuenow', String(player.health));
    meterHunger.setAttribute('aria-valuenow', String(hungerPct));
    meterThirst.setAttribute('aria-valuenow', String(thirstPct));
    if (!player.alive) hudStatus.textContent = 'Je bent bezweken — druk op spatie om opnieuw te beginnen.';
    const deaths = sim.deathsOf(localSlot);
    if (deaths !== lastDeaths) {
      lastDeaths = deaths;
      hudDeaths.textContent = deaths === 0 ? '' : `Bezweken: ${deaths}×`;
    }
  }

  // Autosave every 10 s (solo/host only: a guest's world belongs to the host).
  if (!guestSession) {
    setInterval(() => {
      try {
        saves.save(bytesToBase64(sim.serialize()));
      } catch {
        // A save that fails (quota, private mode) must never break the loop.
      }
    }, 10_000);
  }

  (window as any).__womTick = (dt: number) => engine.frame(dt);

  // The loop is rAF-driven, which browsers freeze in a background tab. For a
  // host that is fatal: the sim and the snapshot stream are what everybody else
  // waits for, so switching away froze the whole room. A watchdog keeps the sim
  // stepping while hidden, and gets out of the way as soon as rAF is alive again.
  const WATCHDOG_MS = 100;
  const RAF_ALIVE_MS = 250;
  // A hidden tab gets one watchdog tick per WATCHDOG_MS, so a single tick has to
  // cover up to that much real time. It stays under maxSteps * fixedDt, so the
  // engine never has to drop the backlog and the sim keeps real-time pace.
  const HIDDEN_DT_CAP = 0.15;

  let last = performance.now();
  let lastFrameAt = last;
  function frame(now: number): void {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    lastFrameAt = now;
    engine.frame(dt);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  setInterval(() => {
    const now = performance.now();
    if (now - lastFrameAt < RAF_ALIVE_MS) return;
    const dt = Math.min(HIDDEN_DT_CAP, (now - last) / 1000);
    last = now;
    lastFrameAt = now;
    engine.frame(dt);
  }, WATCHDOG_MS);
}

// Wire the menu: solo, host, or join with a room code.
{
  const solo = document.getElementById('start-solo');
  const host = document.getElementById('start-host');
  const join = document.getElementById('start-join');
  solo?.addEventListener('click', () => { location.search = '?mode=solo'; });
  host?.addEventListener('click', () => {
    const room = roomInput.value.trim() || `kamer-${Math.random().toString(36).slice(2, 6)}`;
    location.search = `?mode=host&room=${encodeURIComponent(room)}`;
  });
  join?.addEventListener('click', () => {
    const room = roomInput.value.trim();
    if (!room) {
      errorBox.textContent = 'Vul de kamercode van de host in.';
      errorBox.hidden = false;
      return;
    }
    location.search = `?mode=join&room=${encodeURIComponent(room)}`;
  });
}

/**
 * The menu is only reachable when it is also the way back: without a way out of
 * a session, the room code of a host can never be retyped in the same tab.
 */
function wireEscape(): void {
  window.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && document.pointerLockElement !== null) return;
    if (event.key === 'Escape') location.search = '';
  });
}

start().catch((error: unknown) => {
  // Never leave the player with a silent black screen.
  console.error('wom: start mislukt', error);
  hudStatus.textContent = 'Starten mislukte. Zie de console.';
});
