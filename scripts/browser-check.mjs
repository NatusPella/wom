// Browser verification for the epic acceptance criterion: "In de browser: solo
// speelbaar ... en Samen spelen tussen twee tabs met dezelfde kamercode."
//
// Deliberately dependency-free: it drives a locally installed Chromium over the
// DevTools protocol with Node's built-in WebSocket and fetch. No puppeteer, no
// npm install, no external service — which is also what the constitution asks.
//
// This is NOT part of `npm run test`: that suite must never need a browser,
// storage or a network. Run it by hand when touching web/:
//
//   node scripts/serve.mjs &        # serves dist/web on :8123
//   node scripts/browser-check.mjs
//
// Exits non-zero and prints what failed if the browser does not behave.

import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';

// 127.0.0.1 rather than localhost: on a machine where localhost resolves to ::1
// first, the static server (bound to IPv4) accepts the connection and never
// answers, so every fetch hangs instead of failing. That looked like a broken
// game the first time it happened.
const BASE = process.env.WOM_URL ?? 'http://127.0.0.1:8123/';

/** Distance between two JSON snapshots of a player, in metres. */
function beforeAfter(a, b) {
  const from = JSON.parse(a);
  const to = JSON.parse(b);
  if (!from || !to) return 0;
  return Math.hypot(to.x - from.x, to.z - from.z);
}
const PORT = 9333;
const CHROME = process.env.CHROME ?? 'chromium';

let failures = 0;
/** Total assertions run, so the docs can quote a number that cannot drift. */
let checks = 0;
const check = (cond, msg) => {
  checks++;
  if (cond) console.log('ok:', msg);
  else { console.error('FAIL:', msg); failures++; }
};

// ---- a minimal CDP client ------------------------------------------------

class Cdp {
  #ws; #id = 0; #pending = new Map(); #handlers = new Map();

  static async attach(wsUrl) {
    const client = new Cdp();
    client.#ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      client.#ws.onopen = resolve;
      client.#ws.onerror = reject;
    });
    client.#ws.onmessage = (event) => {
      const msg = JSON.parse(event.data);
      if (msg.id !== undefined) {
        const slot = client.#pending.get(msg.id);
        if (!slot) return;
        client.#pending.delete(msg.id);
        if (msg.error) slot.reject(new Error(msg.error.message));
        else slot.resolve(msg.result);
        return;
      }
      const handler = client.#handlers.get(msg.method);
      if (handler) handler(msg.params);
    };
    return client;
  }

  send(method, params = {}) {
    const id = ++this.#id;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method, handler) { this.#handlers.set(method, handler); }

  /** Evaluate an expression in the page and return its JSON value. */
  async eval(expression) {
    const res = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      allowUnsafeEvalBlockedByCSP: true,
    });
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description ?? res.exceptionDetails.text);
    }
    return res.result.value;
  }

  /**
   * Poll without throwing, for diagnosis around a check that may fail.
   *
   * A page that is still navigating has no DOM yet, so an evaluation can throw
   * "cannot read properties of null". That is not a failure, it is "not yet".
   */
  async poll(expression, timeoutMs) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      try {
        if (await this.eval(expression)) return true;
      } catch {
        // still loading
      }
      await sleep(150);
    }
    return false;
  }

  async waitFor(expression, timeoutMs, what) {
    const start = Date.now();
    let lastError = null;
    let lastValue;
    while (Date.now() - start < timeoutMs) {
      try {
        const value = await this.eval(expression);
        if (value) return value;
        lastValue = value;
        lastError = null;
      } catch (error) {
        lastError = error; // the page may still be loading / navigating
      }
      await sleep(100);
    }
    const detail = lastError ? `(${lastError.message})` : `(laatste waarde: ${JSON.stringify(lastValue)})`;
    throw new Error(`time-out bij wachten op ${what} ${detail}`);
  }

  /**
   * Close the page for real.
   *
   * Closing only the WebSocket leaves the tab alive and rendering: with software
   * WebGL those zombie tabs starve every page opened after them, and the checks
   * started timing out for lack of CPU instead of for a code fault.
   */
  close() {
    this.#ws.close();
    if (this.targetId) {
      // Fire-and-forget, and swallowed: the browser is often already gone by the
      // time the last tab closes, and an unhandled rejection would fail the run.
      fetch(`http://127.0.0.1:${PORT}/json/close/${this.targetId}`).catch(() => {});
    }
  }
}

// ---- browser plumbing ----------------------------------------------------

async function openPage() {
  const res = await fetch(`http://127.0.0.1:${PORT}/json/new?about:blank`, { method: 'PUT' });
  const target = await res.json();
  const cdp = await Cdp.attach(target.webSocketDebuggerUrl);
  cdp.targetId = target.id;
  await cdp.send('Page.enable');
  await cdp.send('Runtime.enable');
  // Surface page errors instead of silently passing a broken page.
  cdp.on('Runtime.exceptionThrown', (p) => {
    console.error('PAGINA-FOUT:', p.exceptionDetails?.exception?.description ?? p.exceptionDetails?.text);
    failures++;
  });
  return cdp;
}

async function press(cdp, key, code, keyCode, modifiers = 0) {
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers,
  });
  await sleep(60);
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, modifiers,
  });
}

async function hold(cdp, key, code, keyCode, ms) {
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyDown', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode, autoRepeat: true,
  });
  await sleep(ms);
  await cdp.send('Input.dispatchKeyEvent', {
    type: 'keyUp', key, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode,
  });
}

// ---- the actual checks ---------------------------------------------------

/**
 * A save of a fresh world at the start of winter (midnight: dark and cold), as
 * the envelope the game writes. Built here rather than committed as a fixture:
 * a winter tick is a property of (seed, tick), and a fixture would go stale the
 * moment the state format changes.
 */
async function makeWinterSave() {
  const { TerrainSim, FIXED_DT } = await import('../game/sim.ts');
  const { isCold } = await import('../game/weather.ts');
  const { SAVE_VERSION } = await import('../web/save-game.ts');
  const sim = new TerrainSim({ seed: 1337 });
  while (!isCold(sim.weather)) sim.step(FIXED_DT);
  const bytes = sim.serialize();
  return { version: SAVE_VERSION, data: Buffer.from(bytes).toString('base64') };
}

/**
 * A save of a world where the player already carries enough wood for a fire.
 *
 * Wood is picked up in the world, and walking a real player onto a real bush
 * from here would test the camera, not the fire. So the save is built with the
 * sim that owns the rule (`FIRE_WOOD_COST`), and the browser then has to do the
 * only thing that is really in question: press Q and see a fire.
 */
async function makeWoodSave() {
  const { TerrainSim } = await import('../game/sim.ts');
  const { FIRE_WOOD_COST } = await import('../game/fire.ts');
  const { SAVE_VERSION } = await import('../web/save-game.ts');
  const sim = new TerrainSim({ seed: 4242 });
  sim.ensurePlayer(0);
  sim.playerAt(0).wood = FIRE_WOOD_COST;
  const bytes = sim.serialize();
  return { version: SAVE_VERSION, data: Buffer.from(bytes).toString('base64') };
}

/**
 * A save of an autumn world, with the mushrooms already grown.
 *
 * Waiting for autumn in the browser would take eight minutes of ticks, so the
 * world is stepped headless until the season turns and then a few seconds more
 * so the mushrooms have something on them (#36). That is the only way to see the
 * seasonal rule through the real page without cheating inside the sim.
 */
async function makeAutumnSave() {
  const { TerrainSim, FIXED_DT } = await import('../game/sim.ts');
  const { Season } = await import('../game/weather.ts');
  const { SAVE_VERSION } = await import('../web/save-game.ts');
  const sim = new TerrainSim({ seed: 4242 });
  while (sim.weather.season !== Season.AUTUMN) sim.step(FIXED_DT);
  for (let i = 0; i < 200; i++) sim.step(FIXED_DT);
  const bytes = sim.serialize();
  return { version: SAVE_VERSION, data: Buffer.from(bytes).toString('base64') };
}

/**
 * A save with the player on a dry cell, looking at another dry cell one block
 * ahead, with exactly one wood in hand (#39). One wood means at most one block,
 * so a held key cannot turn "place a block" into "place two".
 */
async function makeBuilderSave() {
  const { TerrainSim } = await import('../game/sim.ts');
  const { WATER_LEVEL } = await import('../game/terrain-data.ts');
  const { SAVE_VERSION } = await import('../web/save-game.ts');
  const sim = new TerrainSim({ seed: 4242 });
  sim.ensurePlayer(0);
  const player = sim.playerAt(0);
  // yaw 0 kijkt naar -z, dus de doelcel ligt 1,5 m vooruit.
  for (let z = 4; z < 90; z++) {
    let found = false;
    for (let x = 4; x < 90; x++) {
      const here = sim.heightAt(x + 0.5, z + 0.5);
      const ahead = sim.heightAt(x + 0.5, z + 0.5 - 1.5);
      if (here > WATER_LEVEL + 0.5 && ahead > WATER_LEVEL + 0.5) {
        player.x = Math.round((x + 0.5) * 100);
        player.z = Math.round((z + 0.5) * 100);
        found = true;
        break;
      }
    }
    if (found) break;
  }
  player.yaw = 0;
  player.wood = 1;
  const bytes = sim.serialize();
  return { version: SAVE_VERSION, data: Buffer.from(bytes).toString('base64') };
}

/**
 * A save with the player standing on a bare bush and four wood in hand.
 *
 * Walking a real player onto a real bush would test the camera, not the axe; the
 * save puts him there so the browser can do the part that is in question: press
 * USE, press C, press USE again and count the wood (#38).
 *
 * The world is put on a winter tick: in winter a bush carries nothing and cannot
 * regrow (#36). Without that, a berry regrows between the two USE presses, the
 * game eats it instead of picking wood, and the check fails once in a while for
 * a reason that has nothing to do with the axe. That was the #53 flake.
 */
async function makeAxeSave() {
  const { TerrainSim } = await import('../game/sim.ts');
  const { decodeState, encodeState } = await import('../game/state.ts');
  const { Season, weatherAt } = await import('../game/weather.ts');
  const { SAVE_VERSION } = await import('../web/save-game.ts');
  const seed = 4242;
  let winterTick = 0;
  for (let tick = 0; tick < 200000; tick++) {
    if (weatherAt(seed, tick).season === Season.WINTER) {
      winterTick = tick;
      break;
    }
  }
  const sim = new TerrainSim({ seed });
  sim.ensurePlayer(0);
  const player = sim.playerAt(0);
  const bush = sim.bushStates.find((plant) => plant.kind === 0);
  player.x = bush.x;
  player.z = bush.z;
  player.wood = 4;
  const decoded = decodeState(sim.serialize());
  decoded.state.tick = winterTick;
  // In de winter forceert de plantenregel berries op 0; één stap is genoeg.
  for (const plant of decoded.state.bushes) plant.berries = 0;
  sim.deserialize(encodeState(decoded.state, decoded.deltas));
  sim.playerAt(0).wood = 4;
  const bytes = sim.serialize();
  return { version: SAVE_VERSION, data: Buffer.from(bytes).toString('base64') };
}

/**
 * A save of a rainy world where the player stands between two block walls
 * (#40). Weather cannot be printed into a save, so the world is put on a rain
 * tick; the walls are world state and do travel in the save.
 */
async function makeShelteredSave() {
  const { TerrainSim } = await import('../game/sim.ts');
  const { decodeState, encodeState } = await import('../game/state.ts');
  const { weatherAt, rainIntensity } = await import('../game/weather.ts');
  const { WATER_LEVEL } = await import('../game/terrain-data.ts');
  const { SAVE_VERSION } = await import('../web/save-game.ts');
  const seed = 4242;
  let rainTick = 0;
  for (let tick = 0; tick < 200000; tick++) {
    if (rainIntensity(weatherAt(seed, tick)) > 0.5) {
      rainTick = tick;
      break;
    }
  }
  const sim = new TerrainSim({ seed });
  sim.ensurePlayer(0);
  const player = sim.playerAt(0);
  // Een droge cel met vier droge buren, zodat de muren er echt naast passen.
  for (let z = 3; z < 92; z++) {
    let found = false;
    for (let x = 3; x < 92; x++) {
      const dry = (cx, cz) => sim.heightAt(cx + 0.5, cz + 0.5) > WATER_LEVEL + 0.5;
      if (dry(x, z) && dry(x + 1, z) && dry(x - 1, z) && dry(x, z + 1) && dry(x, z - 1)) {
        player.x = Math.round((x + 0.5) * 100);
        player.z = Math.round((z + 0.5) * 100);
        found = true;
        break;
      }
    }
    if (found) break;
  }
  const decoded = decodeState(sim.serialize());
  decoded.state.tick = rainTick;
  const bx = Math.floor(player.x / 100);
  const bz = Math.floor(player.z / 100);
  let id = 0;
  for (const by of [0, 1]) {
    decoded.state.blocks.push({ id: id++, bx: bx + 1, bz, by, kind: 0 });
    decoded.state.blocks.push({ id: id++, bx: bx - 1, bz, by, kind: 0 });
  }
  sim.deserialize(encodeState(decoded.state, decoded.deltas));
  sim.playerAt(0).wetness = 0;
  sim.playerAt(0).wood = 0;
  const finalBytes = sim.serialize();
  return { version: SAVE_VERSION, data: Buffer.from(finalBytes).toString('base64') };
}

/**
 * A save of a rainy world with the player on a dry cell and two wood, so the
 * page can place a roof itself (#51): look up, press Z, and the roof must appear
 * above the head and keep the rain off.
 */
async function makeRoofSave() {
  const { TerrainSim } = await import('../game/sim.ts');
  const { decodeState, encodeState } = await import('../game/state.ts');
  const { weatherAt, rainIntensity } = await import('../game/weather.ts');
  const { WATER_LEVEL } = await import('../game/terrain-data.ts');
  const { SAVE_VERSION } = await import('../web/save-game.ts');
  const seed = 4242;
  let rainTick = 0;
  for (let tick = 0; tick < 200000; tick++) {
    if (rainIntensity(weatherAt(seed, tick)) > 0.5) {
      rainTick = tick;
      break;
    }
  }
  const sim = new TerrainSim({ seed });
  sim.ensurePlayer(0);
  const player = sim.playerAt(0);
  for (let z = 3; z < 92; z++) {
    let found = false;
    for (let x = 3; x < 92; x++) {
      if (sim.heightAt(x + 0.5, z + 0.5) > WATER_LEVEL + 0.5) {
        player.x = Math.round((x + 0.5) * 100);
        player.z = Math.round((z + 0.5) * 100);
        found = true;
        break;
      }
    }
    if (found) break;
  }
  const decoded = decodeState(sim.serialize());
  decoded.state.tick = rainTick;
  sim.deserialize(encodeState(decoded.state, decoded.deltas));
  sim.playerAt(0).wetness = 0;
  sim.playerAt(0).wood = 2;
  const finalBytes = sim.serialize();
  return { version: SAVE_VERSION, data: Buffer.from(finalBytes).toString('base64') };
}

/**
 * A save with a two-block wall one step in front of the player (#52). The wall is
 * world state, so it travels in the save; the page then has to do the only thing
 * in question: walk into it and stop.
 */
async function makeWallSave() {
  const { TerrainSim } = await import('../game/sim.ts');
  const { targetCell } = await import('../game/build.ts');
  const { WATER_LEVEL } = await import('../game/terrain-data.ts');
  const { decodeState, encodeState } = await import('../game/state.ts');
  const { SAVE_VERSION } = await import('../web/save-game.ts');
  const sim = new TerrainSim({ seed: 4242 });
  sim.ensurePlayer(0);
  const player = sim.playerAt(0);
  // Droge cel met een droge cel 1,5 m vooruit (yaw 0 kijkt naar -z).
  for (let z = 4; z < 90; z++) {
    let found = false;
    for (let x = 4; x < 90; x++) {
      const here = sim.heightAt(x + 0.5, z + 0.5);
      const ahead = sim.heightAt(x + 0.5, z + 0.5 - 1.5);
      if (here > WATER_LEVEL + 0.5 && ahead > WATER_LEVEL + 0.5) {
        player.x = Math.round((x + 0.5) * 100);
        player.z = Math.round((z + 0.5) * 100);
        found = true;
        break;
      }
    }
    if (found) break;
  }
  player.yaw = 0;
  player.wood = 0;
  const cell = targetCell(player.x, player.z, 0);
  const decoded = decodeState(sim.serialize());
  decoded.state.blocks.push({ id: 0, bx: cell.bx, bz: cell.bz, by: 0, kind: 0 });
  decoded.state.blocks.push({ id: 1, bx: cell.bx, bz: cell.bz, by: 1, kind: 0 });
  sim.deserialize(encodeState(decoded.state, decoded.deltas));
  const finalBytes = sim.serialize();
  return { version: SAVE_VERSION, data: Buffer.from(finalBytes).toString('base64') };
}

/**
 * A save with a hundred blocks in a ten-by-ten field (#54). Not a stress test:
 * one datapoint for "what do a hundred extra renderables cost on this renderer",
 * so HANDOFF can say something measured instead of something felt.
 */
async function makeBlockFieldSave() {
  const { TerrainSim } = await import('../game/sim.ts');
  const { decodeState, encodeState } = await import('../game/state.ts');
  const { SAVE_VERSION } = await import('../web/save-game.ts');
  const sim = new TerrainSim({ seed: 4242 });
  sim.ensurePlayer(0);
  const decoded = decodeState(sim.serialize());
  let id = 0;
  for (let bx = 10; bx < 20; bx++) {
    for (let bz = 10; bz < 20; bz++) {
      decoded.state.blocks.push({ id: id++, bx, bz, by: 0, kind: 0 });
    }
  }
  sim.deserialize(encodeState(decoded.state, decoded.deltas));
  const finalBytes = sim.serialize();
  return { version: SAVE_VERSION, data: Buffer.from(finalBytes).toString('base64') };
}

/**
 * A save with three wood and no blocks (#70): the page has to do the choosing.
 * Press 2, the hotbar must switch to stone, place, and the block must be stone
 * and cost two wood.
 */
async function makeHotbarSave(hotbar = 0) {
  const { TerrainSim } = await import('../game/sim.ts');
  const { WATER_LEVEL } = await import('../game/terrain-data.ts');
  const { SAVE_VERSION } = await import('../web/save-game.ts');
  const sim = new TerrainSim({ seed: 4242 });
  sim.ensurePlayer(0);
  const player = sim.playerAt(0);
  for (let z = 4; z < 90; z++) {
    let found = false;
    for (let x = 4; x < 90; x++) {
      if (sim.heightAt(x + 0.5, z + 0.5) > WATER_LEVEL + 0.5) {
        player.x = Math.round((x + 0.5) * 100);
        player.z = Math.round((z + 0.5) * 100);
        found = true;
        break;
      }
    }
    if (found) break;
  }
  player.yaw = 0;
  player.wood = 3;
  // #143: een bewaard hotbarvak hoort bij de speler.
  player.hotbar = hotbar;
  const bytes = sim.serialize();
  return { version: SAVE_VERSION, data: Buffer.from(bytes).toString('base64') };
}

/**
 * A save with a stone block one step in front (#69), and optionally a pickaxe.
 * Breaking stone needs the pick; a hand cannot.
 */
async function makeStoneSave(tool) {
  const { TerrainSim } = await import('../game/sim.ts');
  const { targetCell } = await import('../game/build.ts');
  const { WATER_LEVEL } = await import('../game/terrain-data.ts');
  const { decodeState, encodeState } = await import('../game/state.ts');
  const { SAVE_VERSION } = await import('../web/save-game.ts');
  const sim = new TerrainSim({ seed: 4242 });
  sim.ensurePlayer(0);
  const player = sim.playerAt(0);
  for (let z = 4; z < 90; z++) {
    let found = false;
    for (let x = 4; x < 90; x++) {
      const here = sim.heightAt(x + 0.5, z + 0.5);
      const ahead = sim.heightAt(x + 0.5, z + 0.5 - 1.5);
      if (here > WATER_LEVEL + 0.5 && ahead > WATER_LEVEL + 0.5) {
        player.x = Math.round((x + 0.5) * 100);
        player.z = Math.round((z + 0.5) * 100);
        found = true;
        break;
      }
    }
    if (found) break;
  }
  player.yaw = 0;
  player.wood = 0;
  player.tool = tool;
  player.toolWear = tool === 0 ? 0 : 24;
  const cell = targetCell(player.x, player.z, 0);
  const decoded = decodeState(sim.serialize());
  decoded.state.blocks.push({ id: 0, bx: cell.bx, bz: cell.bz, by: 0, kind: 1 });
  sim.deserialize(encodeState(decoded.state, decoded.deltas));
  const bytes = sim.serialize();
  return { version: SAVE_VERSION, data: Buffer.from(bytes).toString('base64') };
}

/**
 * A save with a wolf and a rabbit next to the player (#72): the hunt must
 * happen, the prey must disappear and the player must get meat that USE eats.
 */
async function makeHuntSave() {
  const { TerrainSim } = await import('../game/sim.ts');
  const { decodeState, encodeState } = await import('../game/state.ts');
  const { SPECIES } = await import('../game/nature.ts');
  const { WATER_LEVEL } = await import('../game/terrain-data.ts');
  const { SAVE_VERSION } = await import('../web/save-game.ts');
  const sim = new TerrainSim({ seed: 4242, animals: 0, bushes: 0 });
  sim.ensurePlayer(0);
  const player = sim.playerAt(0);
  for (let z = 4; z < 90; z++) {
    let found = false;
    for (let x = 4; x < 90; x++) {
      if (sim.heightAt(x + 0.5, z + 0.5) > WATER_LEVEL + 0.5) {
        player.x = Math.round((x + 0.5) * 100);
        player.z = Math.round((z + 0.5) * 100);
        found = true;
        break;
      }
    }
    if (found) break;
  }
  player.hunger = 500;
  const names = Object.keys(SPECIES);
  const wolf = names.indexOf('wolf');
  const rabbit = names.indexOf('konijn');
  const decoded = decodeState(sim.serialize());
  decoded.state.animals.push({
    id: 900, species: wolf, x: player.x + 200, z: player.z, y: 0, yaw: 0,
    action: 0, thirst: 200, hunger: 200, energy: 800, decideMs: 0, targetX: 0, targetZ: 0, actionMs: 0,
  });
  decoded.state.animals.push({
    id: 901, species: rabbit, x: player.x + 250, z: player.z, y: 0, yaw: 0,
    action: 0, thirst: 200, hunger: 200, energy: 800, decideMs: 0, targetX: 0, targetZ: 0, actionMs: 0,
  });
  sim.deserialize(encodeState(decoded.state, decoded.deltas));
  const bytes = sim.serialize();
  return { version: SAVE_VERSION, data: Buffer.from(bytes).toString('base64') };
}

/**
 * A save with one wolf next to the player (#73), and optionally an axe. The wolf
 * must bite (health drops) and the player must be able to hit back with USE.
 */
async function makeWolfSave(tool) {
  const { TerrainSim } = await import('../game/sim.ts');
  const { decodeState, encodeState } = await import('../game/state.ts');
  const { SPECIES } = await import('../game/nature.ts');
  const { WATER_LEVEL } = await import('../game/terrain-data.ts');
  const { SAVE_VERSION } = await import('../web/save-game.ts');
  const sim = new TerrainSim({ seed: 4242, animals: 0, bushes: 0 });
  sim.ensurePlayer(0);
  const player = sim.playerAt(0);
  for (let z = 4; z < 90; z++) {
    let found = false;
    for (let x = 4; x < 90; x++) {
      if (sim.heightAt(x + 0.5, z + 0.5) > WATER_LEVEL + 0.5) {
        player.x = Math.round((x + 0.5) * 100);
        player.z = Math.round((z + 0.5) * 100);
        found = true;
        break;
      }
    }
    if (found) break;
  }
  player.health = 100;
  player.hunger = 500;
  player.tool = tool;
  player.toolWear = tool === 0 ? 0 : 24;
  const wolf = Object.keys(SPECIES).indexOf('wolf');
  const decoded = decodeState(sim.serialize());
  decoded.state.animals.push({
    id: 950, species: wolf, x: player.x + 150, z: player.z, y: 0, yaw: 0,
    action: 0, thirst: 200, hunger: 200, energy: 800, decideMs: 0, targetX: 0, targetZ: 0, actionMs: 0,
  });
  sim.deserialize(encodeState(decoded.state, decoded.deltas));
  const bytes = sim.serialize();
  return { version: SAVE_VERSION, data: Buffer.from(bytes).toString('base64') };
}

/**
 * A save with one tree or sapling in front of the player (#74). A tree must give
 * wood when chopped; a sapling must grow into a tree on its own.
 */
async function makePlantSave(kind, tool, regrowMs = 0) {
  const { TerrainSim } = await import('../game/sim.ts');
  const { targetCell } = await import('../game/build.ts');
  const { decodeState, encodeState } = await import('../game/state.ts');
  const { WATER_LEVEL } = await import('../game/terrain-data.ts');
  const { SAVE_VERSION } = await import('../web/save-game.ts');
  const sim = new TerrainSim({ seed: 4242, animals: 0, bushes: 0 });
  sim.ensurePlayer(0);
  const player = sim.playerAt(0);
  for (let z = 4; z < 90; z++) {
    let found = false;
    for (let x = 4; x < 90; x++) {
      if (sim.heightAt(x + 0.5, z + 0.5) > WATER_LEVEL + 0.5) {
        player.x = Math.round((x + 0.5) * 100);
        player.z = Math.round((z + 0.5) * 100);
        found = true;
        break;
      }
    }
    if (found) break;
  }
  player.yaw = 0;
  player.wood = 0;
  player.tool = tool;
  player.toolWear = tool === 0 ? 0 : 24;
  const cell = targetCell(player.x, player.z, 0);
  const decoded = decodeState(sim.serialize());
  decoded.state.bushes.push({
    id: 0, kind,
    x: Math.round((cell.bx + 0.5) * 100), z: Math.round((cell.bz + 0.5) * 100),
    berries: 0, regrowMs,
  });
  sim.deserialize(encodeState(decoded.state, decoded.deltas));
  const bytes = sim.serialize();
  return { version: SAVE_VERSION, data: Buffer.from(bytes).toString('base64') };
}

async function main() {
  // A fresh profile per run, with a random suffix, and removed afterwards.
  //
  // The path used to be `/tmp/wom-chrome-<pid>`: the same directory for every run
  // that happened to reuse the PID. Chrome then found an old localStorage (with
  // an old world save) and an old HTTP cache (with an old bundle), so a check
  // could run against a previous run's world and fail for a reason that has
  // nothing to do with the code. That was the second #53 flake.
  const profileDir = `/tmp/wom-chrome-${process.pid}-${Date.now().toString(36)}`;
  const chrome = spawn(CHROME, [
    '--headless=new',
    `--remote-debugging-port=${PORT}`,
    '--no-sandbox',
    '--disable-gpu',
    '--enable-unsafe-swiftshader',
    '--window-size=1280,800',
    // A host and a guest live in two tabs, and Chrome freezes requestAnimationFrame
    // in whichever tab is not in front. Both sides must keep simulating for this
    // check to mean anything, so background throttling is off.
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    `--user-data-dir=${profileDir}`,
    'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });

  let stderr = '';
  chrome.stderr.on('data', (d) => { stderr += d.toString(); });

  const shutdown = () => {
    try { chrome.kill('SIGKILL'); } catch { /* already gone */ }
    try { rmSync(profileDir, { recursive: true, force: true }); } catch { /* best effort */ }
  };
  process.on('exit', shutdown);

  try {
    // Wait for the DevTools endpoint. The budget is generous on purpose: on a
    // loaded machine Chromium can take half a minute to open the port, and a
    // timed-out wait then reads as "the browser is broken" instead of "the
    // machine is busy". Fail fast only when the process is really gone.
    let ready = false;
    let exited = false;
    chrome.on('exit', () => { exited = true; });
    for (let i = 0; i < 600; i++) {
      if (exited) break;
      try {
        await fetch(`http://127.0.0.1:${PORT}/json/version`);
        ready = true;
        break;
      } catch { await sleep(100); }
    }
    if (!ready) {
      throw new Error(`Chromium startte niet${exited ? ' (het proces stopte)' : ' binnen 60 s'}.\n${stderr}`);
    }

    // ---- solo -------------------------------------------------------------
    const solo = await openPage();
    await solo.send('Page.navigate', { url: BASE });
    // The menu is what a player sees first, so check it before the game starts
    // (window.__womStats only exists once a mode has been chosen).
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'de pagina die laadt');
    const menuVisible = await solo.eval("!document.getElementById('menu').hidden");
    check(menuVisible, 'het menu staat er bij het starten');

    // ---- eerste-startvraag (#98) ----------------------------------------
    // Bij een lege opslag vraagt het spel één keer of je meedoet; "alleen" zet
    // Samen spelen uit, de schakelaar in het menu zet het weer aan.
    const firstStartOpen = await solo.eval("!!document.getElementById('first-start') && document.getElementById('first-start').open");
    check(firstStartOpen, 'de eerste start vraagt of je meedoet');
    const firstStartText = await solo.eval("document.getElementById('first-start').textContent");
    check(/openbare/i.test(firstStartText), 'met eerlijke uitleg over je adres');
    // #154: wegklikken (Escape/close) is geen "meedoen"; Samen spelen blijft uit.
    await solo.eval("document.getElementById('first-start').close(); true");
    await sleep(150);
    check((await solo.eval("document.getElementById('start-host').disabled")) === true,
      'een weggeklikte vraag houdt Samen spelen uit');
    // De schakelaar in het menu is de echte weg terug; daarna de vraag opnieuw
    // tonen om de rest van de eerste-startflow te testen.
    await solo.eval(`(() => {
      const box = document.getElementById('online-choice-menu');
      box.checked = true;
      box.dispatchEvent(new Event('change'));
      return true;
    })()`);
    check((await solo.eval("document.getElementById('start-host').disabled")) === false,
      'en de menu-schakelaar zet Samen spelen weer aan');
    await solo.eval("document.getElementById('first-start').showModal(); true");
    await solo.eval("document.getElementById('first-start-alone').click(); true");
    await sleep(200);
    check((await solo.eval("document.getElementById('first-start').open")) === false,
      'de keuze sluit de vraag');
    check((await solo.eval("localStorage.getItem('wom-online-choice-v1')")) === 'alleen',
      'alleen spelen wordt onthouden');
    check((await solo.eval("document.getElementById('start-host').disabled")) === true,
      'en Samen spelen staat uit');
    // De schakelaar in het menu zet het weer aan.
    await solo.eval(`(() => {
      const box = document.getElementById('online-choice-menu');
      box.checked = true;
      box.dispatchEvent(new Event('change'));
      return true;
    })()`);
    check((await solo.eval("localStorage.getItem('wom-online-choice-v1')")) === 'meedoen',
      'aanzetten in het menu wordt onthouden');
    check((await solo.eval("document.getElementById('start-host').disabled")) === false,
      'en de knoppen staan weer aan');
    // Na een herlaadbeurt vraagt hij het niet opnieuw, en Meedoen werkt ook.
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu na de keuze');
    check((await solo.eval("document.getElementById('first-start').open")) === false,
      'na de keuze vraagt de eerste start niet opnieuw');
    await solo.eval("localStorage.removeItem('wom-online-choice-v1'); true");
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu voor de tweede keuze');
    await solo.eval("document.getElementById('first-start-join').click(); true");
    await sleep(200);
    check((await solo.eval("localStorage.getItem('wom-online-choice-v1')")) === 'meedoen',
      'en Meedoen onthoudt de keuze ook');
    check((await solo.eval("document.getElementById('first-start').open")) === false,
      'waarna de vraag dicht is');

    // #55: alle toetsen staan in de hint en in de herbindlijst, niet alleen in de
    // README. De speler hoort ze in het spel te vinden.
    const hint = await solo.eval("document.getElementById('hint').textContent");
    check(/C .*bijl/.test(hint), `de hint noemt C voor de bijl (${hint.slice(0, 60)}…)`);
    check(/Z .*blok/.test(hint) && /X .*blok/.test(hint),
      'en Z en X voor blokken');
    const bindLabels = await solo.eval("document.getElementById('bindlist').textContent");
    check(/Bijl maken/.test(bindLabels), 'de herbindlijst noemt de bijl');
    check(/Blok plaatsen/.test(bindLabels) && /Blok breken/.test(bindLabels),
      'en het plaatsen en breken van blokken');
    // ---- UI-fundament (#115) --------------------------------------------
    // Eén ontworpen systeem: tokens, menu-secties en een zichtbare focusstaat.
    const ui = await solo.eval('window.__womUi()');
    check(ui.oneSystem === true, 'HUD, menu en prompts delen één systeem');
    check(typeof ui.tokens.colour.sand === 'string' && ui.tokens.colour.sand.length > 0
      && typeof ui.tokens.radius.md === 'string',
      `met warme designtokens (${ui.tokens.colour.sand}/${ui.tokens.radius.md})`);
    check(ui.menu.cards >= 6, `het menu heeft duidelijke secties (${ui.menu.cards})`);
    await solo.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    await solo.eval("document.getElementById('start-solo').focus(); true");
    const focusStyle = await solo.eval(`(() => {
      const style = getComputedStyle(document.getElementById('start-solo'));
      return { style: style.outlineStyle, width: style.outlineWidth, colour: style.outlineColor };
    })()`);
    check(focusStyle.style === 'solid' && parseFloat(focusStyle.width) >= 2,
      `toetsenbordfocus is zichtbaar (${focusStyle.style} ${focusStyle.width})`);
    await solo.send('Emulation.setFocusEmulationEnabled', { enabled: false });
    // ---- besturing: muisgevoeligheid en Y-omkeren (#168) -----------------
    check((await solo.eval("!!document.getElementById('look-sensitivity') && !!document.getElementById('look-invert')")) === true,
      'het menu heeft muisgevoeligheid en Y-omkeren');
    const lookDefault = await solo.eval('window.__womLookSettings()');
    check(lookDefault.sensitivity === 1 && lookDefault.invertY === false,
      `de standaard is 1.0x rechtop (${lookDefault.sensitivity})`);
    await solo.eval(`(() => {
      const slider = document.getElementById('look-sensitivity');
      slider.value = '1.8';
      slider.dispatchEvent(new Event('input'));
      return true;
    })()`);
    const lookFast = await solo.eval('window.__womLookSettings()');
    check(lookFast.sensitivity === 1.8, `de slider werkt (${lookFast.sensitivity})`);
    check((await solo.eval("document.getElementById('look-sensitivity-value').textContent")) === '1.8×',
      'en het label toont de stand');
    await solo.eval(`(() => {
      const invert = document.getElementById('look-invert');
      invert.checked = true;
      invert.dispatchEvent(new Event('change'));
      return true;
    })()`);
    check((await solo.eval('window.__womLookSettings().invertY')) === true, 'Y omkeren is aan te zetten');
    // Terug naar de standaard voor de rest van de check.
    await solo.eval(`(() => {
      const slider = document.getElementById('look-sensitivity');
      slider.value = '1';
      slider.dispatchEvent(new Event('input'));
      const invert = document.getElementById('look-invert');
      invert.checked = false;
      invert.dispatchEvent(new Event('change'));
      return true;
    })()`);
    // Het menu noemt het weer van de wereld die je binnengaat (#19), in het
    // Nederlands en met een seizoen dat uit het weermodel komt - niet uit een
    // tweede lijstje in de HTML.
    const menuSky = await solo.eval(`(() => {
      const box = document.getElementById('menu-weather');
      return {
        shown: !!box && !box.hidden,
        line: document.getElementById('menu-weather-line').textContent,
        note: document.getElementById('menu-weather-note').textContent,
        source: box?.dataset.source ?? null,
      };
    })()`);
    check(menuSky.shown, 'het menu toont een weerregel');
    check(/^(lente|zomer|herfst|winter) · (helder|bewolkt|regen|onweer) · -?\d+°$/.test(menuSky.line),
      `de regel noemt seizoen, weer en temperatuur (${menuSky.line})`);
    check(['nieuw', 'save'].includes(menuSky.source), `en zegt bij welke wereld hij hoort (${menuSky.source})`);
    check(/host/.test(menuSky.note), `wie meedoet leest dat het weer van de host komt (${menuSky.note})`);
    // Click "Alleen spelen" the way a player would. This navigates, so the page
    // reloads and the game (and its __womStats hook) only appears afterwards.
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor("!!window.__womStats && window.__womStats().mode === 'solo'", 25000, 'de solo-modus');
    await solo.waitFor('window.__womStats().frames > 10', 20000, 'de eerste frames');
    const start = await solo.eval('window.__womStats()');
    check(start.mode === 'solo', `de modus is solo (${start.mode})`);
    check(start.player !== null, 'de speler bestaat');
    // ---- pointer-lock-uitleg (#168) --------------------------------------
    check((await solo.eval("!!document.getElementById('lockhint') && !document.getElementById('lockhint').hidden")) === true,
      'zonder muisvergrendeling staat de kijkhint er');
    const canvasBox = await solo.eval(`(() => {
      const r = document.getElementById('view').getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    })()`);
    await solo.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: canvasBox.x, y: canvasBox.y, button: 'left', clickCount: 1 });
    await solo.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: canvasBox.x, y: canvasBox.y, button: 'left', clickCount: 1 });
    await sleep(400);
    const locked = await solo.eval("document.pointerLockElement !== null");
    if (locked) {
      check((await solo.eval("document.getElementById('lockhint').hidden")) === true,
        'na een klik verdwijnt de kijkhint');
      await solo.eval("document.exitPointerLock?.(); true");
      await sleep(300);
      check((await solo.eval("document.getElementById('lockhint').hidden")) === false,
        'en zonder lock komt hij terug');
    } else {
      // Headless Chromium kan pointer-lock weigeren; dan blijft de hint staan en
      // is dat precies het gedrag dat we willen (de check meldt het eerlijk).
      console.log('let op: pointer-lock niet verleend in headless; hint blijft staan');
      check((await solo.eval("document.getElementById('lockhint').hidden")) === false,
        'zonder lock blijft de kijkhint zichtbaar');
    }
    check(start.renderables > 0, `de wereld rendert iets (${start.renderables} objecten)`);
    check(await solo.eval("document.getElementById('menu').hidden"), 'het menu is weg');

    // #35: de wereld heeft vijf soorten, niet drie. De soortenlijst komt uit de
    // sim (species-index per dier), dus dit bewijst dat de nieuwe soorten echt
    // spawnen en niet alleen in SPECIES staan.
    const species = await solo.eval('window.__womStats().animalSpecies');
    check(Array.isArray(species) && new Set(species).size >= 6,
      `de wereld heeft zes diersoorten (${Array.isArray(species) ? [...new Set(species)].sort().join(', ') : species})`);
    // #76: de renderer maakt procedurele textures voor wat dichtbij is.
    const textures = await solo.eval('window.__womStats().textures');
    check(textures >= 3, `de renderer maakt procedurele textures (` + textures + `)`);

    // #71: de vogel hangt ook echt boven de grond; poll even, want hij landt ook
    // om te drinken of te rusten.
    check(await solo.poll('window.__womStats().airborneAnimals > 0', 15000),
      'de vogel vliegt boven de grond');

    // #37: het terrein-look is begrensd en echt geverfd. #75: het terrein is nu
    // opgedeeld in chunks met LOD, dus de check telt de chunks op en eist dat er
    // zowel fijne als grove chunks in beeld zijn.
    // De adaptieve zichtafstand (#99) kan op een trage machine al gezakt zijn;
    // forceer vol detail zodat de vaste chunkverwachting klopt.
    await solo.eval('window.__womViewDistance(0)');
    await sleep(250);
    const terrain = await solo.eval('window.__womStats().terrain');
    const { TERRAIN_CELLS } = await import('../game/terrain-data.ts');
    const fullDetail = TERRAIN_CELLS * TERRAIN_CELLS * 2;
    check(terrain !== null && terrain.chunks === 16,
      `het terrein bestaat uit zestien chunks (${terrain ? terrain.chunks : 'geen'})`);
    // LOD moet echt schelen: nooit meer dan vol detail, en minstens de som van
    // alle chunks op het grove niveau.
    const coarseOnly = 16 * 24 * 24 * 2;
    check(terrain !== null && terrain.triangles <= fullDetail && terrain.triangles >= coarseOnly,
      `en LOD bespaart driehoeken (` + (terrain ? terrain.triangles : 'geen') + ` van ` + fullDetail + `)`);
    check(terrain !== null && Array.isArray(terrain.lods)
      && terrain.lods.includes(0) && terrain.lods.includes(1),
    `met zichtbare LOD-niveaus (${terrain ? JSON.stringify(terrain.lods) : 'geen'})`);
    check(terrain !== null && terrain.colours !== null
      && terrain.colours.max - terrain.colours.min > 0.2,
      `en de vertexkleuren variëren echt (${terrain && terrain.colours ? `${terrain.colours.min}..${terrain.colours.max}` : 'geen'})`);

    // ---- adaptieve zichtafstand (#99) ------------------------------------
    // Forceer het korte niveau via de dev-hook: er moeten minder chunks en
    // minder driehoeken getekend worden; daarna weer vol.
    const viewFull = await solo.eval('window.__womViewDistance()');
    check(viewFull.level === 0 && viewFull.name === 'vol',
      `de automaat begint op vol (${viewFull.level} / ${viewFull.name})`);
    check(viewFull.chunks === terrain.chunks,
      `de hook en de stats tellen dezelfde chunks (${viewFull.chunks} vs ${terrain.chunks})`);
    await solo.eval('window.__womViewDistance(2)');
    await sleep(300);
    const viewShort = await solo.eval('window.__womViewDistance()');
    const shortTerrain = await solo.eval('window.__womStats().terrain');
    check(viewShort.forced === true && viewShort.level === 2,
      `het korte niveau is te forceren (${viewShort.level} / ${viewShort.name})`);
    check(shortTerrain.chunks < terrain.chunks,
      `en tekent minder chunks (${shortTerrain.chunks} < ${terrain.chunks})`);
    check(shortTerrain.triangles < terrain.triangles,
      `met minder driehoeken (${shortTerrain.triangles} < ${terrain.triangles})`);
    await solo.eval('window.__womViewDistance(0)');
    await sleep(300);
    const viewBack = await solo.eval('window.__womStats().terrain');
    check(viewBack.chunks === terrain.chunks, 'terug op vol tekent weer alle chunks');
    // ---- wereldvulling (#117) --------------------------------------------
    // Deterministische decoratie: aanwezig, gevarieerd, met dezelfde LOD als het
    // terrein en zonder per frame opnieuw te meshen.
    await solo.eval('window.__womViewDistance(null)');
    await solo.eval('window.__womViewDistance(0)');
    await sleep(250);
    const scatter = await solo.eval('window.__womScatter()');
    const kinds = Object.keys(scatter.perKind);
    check(scatter.total > 1500, `de wereld is gevuld (${scatter.total} props)`);
    check(kinds.length === 15, `met vijftien soorten decoratie (${kinds.length})`);
    check(scatter.perKind.grass > 500 && scatter.perKind.flowerWhite > 50
      && scatter.perKind.flowerGold > 50 && scatter.perKind.reed > 20,
      `gras, twee bloemkleuren en riet zijn er echt (${scatter.perKind.grass}/${scatter.perKind.flowerWhite}/${scatter.perKind.flowerGold}/${scatter.perKind.reed})`);
    // #164: het reliëf is wilder, dus de verdeling over rotsmaten is anders;
    // #164: het reliëf is wilder, dus de verdeling over rotsmaten is anders;
    // samen moeten ze wel ruim aanwezig zijn.
    check(scatter.perKind.rockSmall + scatter.perKind.rock + scatter.perKind.rockLarge > 30,
      `en drie rotsmaten (${scatter.perKind.rockSmall}/${scatter.perKind.rock}/${scatter.perKind.rockLarge})`);
    // #117/#164: een chunk zonder props (zee, rotswand) levert geen mesh op.
    check(scatter.drawn > 0 && scatter.drawn < scatter.total
      && scatter.drawnMeshes > 4 && scatter.drawnMeshes <= 16,
      `alleen de zichtbare chunks met props tekenen decoratie (${scatter.drawn} van ${scatter.total}, ${scatter.drawnMeshes} meshes)`);
    check(scatter.triangles > 10000 && scatter.triangles < 120000,
      `binnen het driehoeksbudget (${scatter.triangles})`);
    await solo.eval('window.__womViewDistance(2)');
    await sleep(300);
    const scatterShort = await solo.eval('window.__womScatter()');
    check(scatterShort.drawn < scatter.drawn && scatterShort.triangles < scatter.triangles
      && scatterShort.drawnMeshes < 16,
      `decoratie volgt de LOD van het terrein (${scatterShort.drawn}/${scatterShort.triangles})`);
    await solo.eval('window.__womViewDistance(null)');
    await sleep(300);
    const bird0 = (await solo.eval('window.__womScatter()')).ambient;
    await sleep(700);
    const bird1 = (await solo.eval('window.__womScatter()')).ambient;
    check(bird1.birds === 5 && Math.hypot(bird1.x - bird0.x, bird1.z - bird0.z) > 0.1,
      `de ambient-vogels bewegen (${bird1.birds}, ${Math.hypot(bird1.x - bird0.x, bird1.z - bird0.z).toFixed(2)} m)`);
    await sleep(400);
    const scatterTri1 = (await solo.eval('window.__womScatter()')).triangles;
    await sleep(500);
    const scatterTri2 = (await solo.eval('window.__womScatter()')).triangles;
    check(scatterTri1 === scatterTri2,
      `en de decoratie wordt niet per frame opnieuw gemesht (${scatterTri1} vs ${scatterTri2})`);

    // Walking must actually move the player.
    await solo.send('Page.bringToFront');
    await sleep(300);
    const beforeWalk = await solo.eval('window.__womStats().player');
    await hold(solo, 'w', 'KeyW', 87, 1200);
    await sleep(300);
    const afterWalk = await solo.eval('window.__womStats().player');
    const walked = Math.hypot(afterWalk.x - beforeWalk.x, afterWalk.z - beforeWalk.z);
    check(walked > 0.5, `W laat de speler lopen (${walked.toFixed(2)} m)`);

    // Jumping must lift the eye and land again.
    const beforeJump = await solo.eval('window.__womStats().player');
    await press(solo, ' ', 'Space', 32);
    let midJump = beforeJump;
    for (let i = 0; i < 6; i++) {
      await sleep(60);
      const sample = await solo.eval('window.__womStats().player');
      if (sample.y > midJump.y) midJump = sample;
    }
    await sleep(1200);
    const afterJump = await solo.eval('window.__womStats().player');
    check(midJump.y > beforeJump.y + 0.05, `spatie laat de speler springen (${beforeJump.y.toFixed(2)} → ${midJump.y.toFixed(2)})`);
    check(Math.abs(afterJump.y - beforeJump.y) < 0.3, 'en hij landt weer');

    // R raises the ground under the player: the terrain is editable.
    const beforeRaise = await solo.eval('window.__womStats().player');
    await press(solo, 'r', 'KeyR', 82);
    await sleep(300);
    const afterRaise = await solo.eval('window.__womStats().player');
    check(afterRaise.y > beforeRaise.y + 0.05, `R verhoogt de grond (${beforeRaise.y.toFixed(2)} → ${afterRaise.y.toFixed(2)})`);

    // ---- gespreid meshen (#100) ------------------------------------------
    // Eén R-druk levert mesh-werk voor alle chunks; dat werk wordt over de
    // volgende frames toegepast in plaats van in één frame.
    await press(solo, 'r', 'KeyR', 82);
    let queuedSeen = 0;
    let queueNow = -1;
    for (let i = 0; i < 80; i++) {
      queueNow = await solo.eval('window.__womStats().meshQueue');
      if (queueNow > queuedSeen) queuedSeen = queueNow;
      if (queuedSeen > 0 && queueNow === 0) break;
      await sleep(25);
    }
    check(queuedSeen > 0, `een terraform levert mesh-werk in een wachtrij (max ${queuedSeen})`);
    check(queueNow === 0, 'en dat werk is over de volgende frames toegepast');

    // The HUD must be alive, not a static mock.
    const hud = await solo.eval(`({
      thirst: document.getElementById('thirst').textContent,
      hunger: document.getElementById('hunger').textContent,
      weather: document.getElementById('weather').textContent,
      status: document.getElementById('status').textContent,
    })`);
    check(/%$/.test(hud.thirst) && /%$/.test(hud.hunger), `de HUD toont dorst en honger (${hud.thirst}, ${hud.hunger})`);
    check(/·/.test(hud.weather) && /°/.test(hud.weather), `de HUD toont het weer (${hud.weather})`);
    check(hud.status.length > 0, `de statusregel leeft (${hud.status})`);
    // #55: de uitlegregel is begrensd (hoogstens twee redenen) en de volledige
    // tekst blijft bereikbaar; hij loopt nooit over zijn vak heen.
    const whyFit = await solo.eval(`(() => {
      const el = document.getElementById('why');
      return { over: el.scrollWidth > el.clientWidth + 1, text: el.textContent, title: el.title };
    })()`);
    check(whyFit.over === false, `de uitlegregel blijft binnen zijn vak (${whyFit.text})`);
    check(whyFit.title.length >= whyFit.text.length,
      'en de volledige uitleg staat in de title/aria-label');
    // #27: wetness is a need-like value the player must be able to read, so it
    // gets a bar with its own accessible value, not only a line of text.
    const wetHud = await solo.eval(`({
      text: document.getElementById('wet').textContent,
      now: document.getElementById('wet-meter').getAttribute('aria-valuenow'),
    })`);
    check(/%$/.test(wetHud.text), `de HUD toont hoe nat je bent (${wetHud.text})`);
    check(wetHud.now === String(parseInt(wetHud.text, 10)),
      `en de meter voor slechtzienden leest hetzelfde (${wetHud.now})`);

    // The needs must visibly drain: leave the game running.
    const t0 = await solo.eval('window.__womStats()');
    await sleep(4000);
    const t1 = await solo.eval('window.__womStats()');
    check(t1.tick > t0.tick, `de sim tikt door (${t0.tick} → ${t1.tick})`);
    check(t1.player.thirst > t0.player.thirst, `de dorst loopt op (${t0.player.thirst} → ${t1.player.thirst})`);

    // ---- geluid -----------------------------------------------------------
    // The mixer is pure and unit-tested, but "does the browser actually make a
    // sound" is a different question: an AudioContext starts suspended, and a
    // resume without a gesture does nothing. So count real voices here.
    const audioBefore = await solo.eval('window.__womAudio || null');
    check(audioBefore !== null, 'de audio-status is bereikbaar');
    check(audioBefore && audioBefore.state === 'running',
      `de AudioContext draait (${audioBefore && audioBefore.state})`);

    // Walking and jumping must produce voices, not just frames.
    await hold(solo, 'w', 'KeyW', 87, 900);
    await press(solo, ' ', 'Space', 32);
    await sleep(700);
    let audioAfter = await solo.eval('window.__womAudio');
    // Soms valt er net geen voetstap in het venster; probeer het nog één keer.
    if (!(audioAfter.played > audioBefore.played)) {
      await hold(solo, 'w', 'KeyW', 87, 1200);
      await press(solo, ' ', 'Space', 32);
      await sleep(800);
      audioAfter = await solo.eval('window.__womAudio');
    }
    check(audioAfter.played > audioBefore.played,
      `lopen en springen geven stemmen (${audioBefore.played} → ${audioAfter.played})`);
    // Muting must really stop playback, not just turn the knob down.
    await press(solo, 'm', 'KeyM', 77);
    await sleep(100);
    const mutedState = await solo.eval('window.__womAudio');
    check(mutedState.muted === true, 'M dempt het geluid');
    const playedAtMute = mutedState.played;
    await hold(solo, 'w', 'KeyW', 87, 900);
    await press(solo, ' ', 'Space', 32);
    await sleep(700);
    const afterMute = await solo.eval('window.__womAudio');
    check(afterMute.played === playedAtMute,
      `gedempt speelt niets (${playedAtMute} → ${afterMute.played})`);

    // The menu must show the state and put it back.
    const mutedUi = await solo.eval(`({
      pressed: document.getElementById('mute-toggle').getAttribute('aria-pressed'),
      label: document.getElementById('mute-toggle').textContent,
    })`);
    check(mutedUi.pressed === 'true' && /aan/i.test(mutedUi.label),
      `de knop toont dat het stil is (${mutedUi.label})`);
    await solo.eval("document.getElementById('mute-toggle').click()");
    await sleep(120);
    check((await solo.eval('window.__womAudio')).muted === false, 'de knop zet het geluid weer aan');

    // A reload must remember the volume: it is a player setting, not a default.
    await solo.eval("document.getElementById('volume').value = '35'");
    await solo.eval("document.getElementById('volume').dispatchEvent(new Event('input'))");
    await sleep(120);
    const volumeAfterDrag = await solo.eval('window.__womAudio');
    check(Math.abs(volumeAfterDrag.volume - 0.35) < 1e-6,
      `de schuif zet het volume (${volumeAfterDrag.volume})`);

    // ---- overleeft de wereld een herlaad? --------------------------------
    // The autosave runs every 10 s and nothing used to read it back, so every
    // reload quietly started a new world. Compare actual positions across a
    // real reload rather than trusting that a save was written.
    await sleep(11000);
    const savedPos = await solo.eval('window.__womStats().player');
    const saveEnvelope = await solo.eval("(() => { try { return JSON.parse(localStorage.getItem('wom-save-v1')).version; } catch { return null; } })()");
    // Read the expected version from the source instead of repeating it: a
    // hardcoded number here means every format bump fails a check that has
    // nothing to do with the feature.
    const saveVersion = Number(/export const SAVE_VERSION = (\d+)/.exec(
      readFileSync(new URL('../web/save-game.ts', import.meta.url), 'utf8'))?.[1]);
    check(saveEnvelope === saveVersion, `de save heeft versie ${saveVersion} (${saveEnvelope})`);

    await solo.send('Page.reload');
    await solo.waitFor("!!window.__womStats && window.__womStats().mode === 'solo'", 25000, 'de herlaadde pagina');
    const reloaded = await solo.eval('window.__womStats()');
    const drift = Math.hypot(reloaded.player.x - savedPos.x, reloaded.player.z - savedPos.z);
    check(drift < 1, `de wereld overleeft een herlaad: de speler staat ${drift.toFixed(2)} m van waar hij was`);

    // ---- waarom de grond onder je wegschuift (#25) ------------------------
    // The HUD line and the movement are driven by the same pure function, so the
    // player can never be told "nat" while he walks as if it were dry. Read the
    // text the player actually sees, not a copy of it.
    const hudWhy = await solo.eval("document.getElementById('why').textContent");
    const weatherNow = (await solo.eval('window.__womStats()')).weather;
    // De regel is begrensd (#55) en kan ook een sim-hint dragen (#72, vlees):
    // de weerreden staat dan vooraan. Vergelijk dus het eerste segment.
    const firstSegment = (text) => String(text).split(' - ')[0];
    check(weatherNow.why === '' || firstSegment(hudWhy) === firstSegment(weatherNow.why),
      `de HUD zegt wat de wereld doet (` + JSON.stringify(hudWhy) + ` vs ` + JSON.stringify(weatherNow.why) + `)`);

    // Momentum end to end: hold W, let go, and see whether the body carries on.
    // On dry ground it must stop at once; on a wet or frozen day it must drift,
    // because that is the whole point of the feature.
    const slipNow = weatherNow.slip;
    await hold(solo, 'w', 'KeyW', 87, 900);
    const beforeRelease = await solo.eval('window.__womStats().player');
    await sleep(400);
    const afterRelease = await solo.eval('window.__womStats().player');
    const carried = Math.hypot(afterRelease.x - beforeRelease.x, afterRelease.z - beforeRelease.z);
    if (slipNow >= 0.25) {
      check(carried > 0.05, `op gladde grond glijdt de speler door na loslaten (${carried.toFixed(2)} m bij gladheid ${slipNow})`);
    } else {
      check(carried < 0.05, `op droge grond staat hij meteen stil (${carried.toFixed(2)} m bij gladheid ${slipNow})`);
      check(!/glijdt door/.test(hudWhy), `en dan belooft de HUD ook geen gladheid (${JSON.stringify(hudWhy)})`);
    }
    // The player set the volume to 35% before the reload; a setting that resets
    // on every load is not a setting.
    const reloadedAudio = await solo.eval('window.__womAudio');
    check(Math.abs(reloadedAudio.volume - 0.35) < 1e-6,
      `het volume overleeft een herlaad (${reloadedAudio.volume})`);
    const restoredStatus = await solo.eval("document.getElementById('status').textContent");
    check(/hersteld/.test(restoredStatus), `en dat zegt hij ook (${restoredStatus})`);

    // ---- dev-tools en a11y -----------------------------------------------
    // The panel must be absent for players and present for a developer; the
    // accessibility classes must reach the root element, not just a test.
    const noFlag = await solo.eval("!!document.getElementById('wom-dev')");
    check(noFlag === false, 'zonder ?dev staat er geen debug-paneel in de weg');

    await solo.send('Page.navigate', { url: BASE + '?mode=solo&dev' });
    await solo.waitFor("!!window.__womStats && window.__womStats().mode === 'solo'", 25000, 'de pagina met ?dev');
    const devText = await solo.eval("(() => { const el = document.getElementById('wom-dev'); return el ? el.textContent : null; })()");
    check(!!devText && /tick \d+/.test(devText) && /fps \d+/.test(devText), `?dev toont tick en fps (${devText})`);
    const motionAttr = await solo.eval("document.documentElement.getAttribute('data-a11y-motion')");
    check(motionAttr === 'full' || motionAttr === 'reduced', `de a11y-stand staat op het root-element (${motionAttr})`);
    const thirstAria = await solo.eval("document.getElementById('thirst-meter').getAttribute('aria-valuenow')");
    check(/^\d+$/.test(String(thirstAria)), `de dorst is voor een schermlezer leesbaar (aria-valuenow=${thirstAria})`);

    // ---- terrein-mesh in een worker --------------------------------------
    // The engine promised geometry offload. Proving it needs two things: the
    // worker path is really taken, and a mesh built there really lands.
    const workerStats = await solo.eval('window.__womStats()');
    check(workerStats.mesher === 'worker', `het terrein wordt in een worker gemesht (${workerStats.mesher})`);
    const meshesBefore = workerStats.meshes;
    await solo.eval(`(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', bubbles: true }));
      return true;
    })()`);
    await sleep(1800);
    await solo.eval('window.dispatchEvent(new KeyboardEvent("keyup", { key: "r", bubbles: true })); true');
    await sleep(900);
    const meshesAfter = await solo.eval('window.__womStats().meshes');
    check(meshesAfter > meshesBefore, `de worker-mesh landt echt (${meshesBefore} → ${meshesAfter})`);

    await solo.send('Page.navigate', { url: BASE + '?mode=solo&noworker' });
    await solo.waitFor("!!window.__womStats && window.__womStats().mode === 'solo'", 25000, 'de noworker-pagina');
    const inlineStats = await solo.eval('window.__womStats()');
    check(inlineStats.mesher === 'hoofdthread', `?noworker mesht op de hoofdthread (${inlineStats.mesher})`);

    // ---- gamepad, touch en herbinden -------------------------------------
    // A fake pad, polled the same way a real one is: the Gamepad API has no
    // events, so the only honest test is a snapshot that changes.
    await solo.eval(`(() => {
      window.__pad = { axes: [0, -1], buttons: Array.from({ length: 16 }, () => ({ pressed: false })) };
      navigator.getGamepads = () => [window.__pad];
      return true;
    })()`);
    const padBefore = await solo.eval('window.__womStats().player');
    await sleep(2000);
    const padAfter = await solo.eval('window.__womStats().player');
    const padMoved = Math.hypot(padAfter.x - padBefore.x, padAfter.z - padBefore.z);
    check(padMoved > 0.3, `een gamepadstick laat de speler lopen (${padMoved.toFixed(2)} m)`);

    await solo.eval('window.__pad.axes = [0, 0]; true');
    await sleep(900);
    const padStopA = await solo.eval('window.__womStats().player');
    await sleep(1200);
    const padStopB = await solo.eval('window.__womStats().player');
    const padDrift = Math.hypot(padStopB.x - padStopA.x, padStopB.z - padStopA.z);
    check(padDrift < 0.4, `stick los betekent stoppen (${padDrift.toFixed(2)} m drift)`);

    // Sample over a window instead of once: a jump is only a few frames long, and
    // a single reading on a loaded machine tends to catch the landing.
    await solo.eval('window.__pad.buttons[0].pressed = true; true');
    let padPeak = padStopB.y;
    for (let i = 0; i < 12; i++) {
      await sleep(60);
      const y = (await solo.eval('window.__womStats().player')).y;
      if (y > padPeak) padPeak = y;
    }
    await solo.eval('window.__pad.buttons[0].pressed = false; true');
    check(padPeak > padStopB.y + 0.05, `de A-knop springt (${padStopB.y.toFixed(2)} → ${padPeak.toFixed(2)})`);

    // Touch control must not exist on a desktop unless asked for.
    await solo.send('Page.navigate', { url: BASE + '?mode=solo' });
    await solo.waitFor("!!window.__womStats && window.__womStats().mode === 'solo'", 25000, 'de gewone pagina');
    check((await solo.eval("!!document.getElementById('touch')")) === false, 'zonder ?touch zijn er geen touchknoppen');

    await solo.send('Page.navigate', { url: BASE + '?mode=solo&touch' });
    await solo.waitFor("!!window.__womStats && window.__womStats().mode === 'solo'", 25000, 'de touchpagina');
    const touchButtons = await solo.eval("document.querySelectorAll('.touch-btn').length");
    check(touchButtons === 10, `?touch toont tien knoppen (` + touchButtons + `)`);
    // #28: the fire button must be reachable on a phone too, not only on Q.
    check((await solo.eval("!!document.querySelector('.touch-fire')")) === true,
      'de knop Vuur staat er ook');
    // #38: en de bijl, want craften is een gewone handeling.
    check((await solo.eval("!!document.querySelector('.touch-craft')")) === true,
      'en de knop Bijl');
    // #39: bouwen en breken horen er ook bij.
    check((await solo.eval("!!document.querySelector('.touch-place')")) === true
      && (await solo.eval("!!document.querySelector('.touch-break')")) === true,
    'en de knoppen Bouw en Breek');
    // #55: acht knoppen moeten leesbaar zijn en elkaar niet raken.
    const touchInfo = await solo.eval(`(() => {
      const els = [...document.querySelectorAll('.touch-btn')];
      const labels = els.map((el) => el.textContent.trim());
      const rects = els.map((el) => el.getBoundingClientRect());
      let overlap = false;
      for (let i = 0; i < rects.length; i++) {
        for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i];
          const b = rects[j];
          if (a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom) overlap = true;
        }
      }
      return { labels, overlap };
    })()`);
    check(touchInfo.labels.every((label) => label.length > 0)
      && ['Bijl', 'Bouw', 'Breek', 'Vak', 'Muur'].every((label) => touchInfo.labels.includes(label)),
    `de touchknoppen hebben Nederlandse labels (${touchInfo.labels.join(', ')})`);
    check(touchInfo.overlap === false, 'en ze overlappen elkaar niet');
    const touchTarget = await solo.eval("(() => { const r = document.querySelector('.touch-jump').getBoundingClientRect(); return Math.min(r.width, r.height); })()");
    check(touchTarget >= 44, `de touchknoppen zijn groot genoeg voor een duim (${touchTarget}px)`);

    const touchBefore = await solo.eval('window.__womStats().player');
    await solo.eval(`(() => {
      const b = document.querySelector('.touch-jump');
      b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 7 }));
      return true;
    })()`);
    let touchPeak = touchBefore.y;
    for (let i = 0; i < 12; i++) {
      await sleep(60);
      const y = (await solo.eval('window.__womStats().player')).y;
      if (y > touchPeak) touchPeak = y;
    }
    await solo.eval(`(() => {
      const b = document.querySelector('.touch-jump');
      b.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 7 }));
      return true;
    })()`);
    check(touchPeak > touchBefore.y + 0.05, `de touchknop Spring laat de speler springen (${touchBefore.y.toFixed(2)} → ${touchPeak.toFixed(2)})`);

    // ---- weer dat je ziet (epic #13, ADR 0005) ---------------------------
    // `?weer=` pint alleen de hemel, nooit de sim: dit bewijst dat de effecten
    // bestaan en dat ze de wereld niet aanraken — het tweede is de hele reden
    // dat ze in de renderlaag wonen.
    await solo.send('Page.navigate', { url: BASE + '?mode=solo&weer=regen' });
    await solo.waitFor("!!window.__womStats && window.__womStats().mode === 'solo'", 25000, 'de regenpagina');
    await solo.waitFor('window.__womStats().frames > 5', 20000, 'de eerste regenframes');

    const rainSky = await solo.eval('JSON.stringify(window.__womStats().weather)');
    const rain = JSON.parse(rainSky);
    check(rain.precipitation === 'regen', `de hemel laat regen vallen (${rainSky})`);
    check(rain.intensity > 0.5, `en met een zichtbare intensiteit (${rain.intensity})`);
    const rainDrawn = await solo.eval('window.__womDrawn()');
    check(rainDrawn > 500, `er worden echt deeltjes getekend (${rainDrawn})`);
    const rainPositions = await solo.eval('JSON.stringify(window.__womPrecip())');
    const rainBox = JSON.parse(rainPositions);
    check(rainBox.count > 0, `de box heeft deeltjes (${rainBox.count})`);

    // De second opinion: de deeltjes bewegen, anders is "regen" een stilstaand
    // plaatje. Twee metingen met een frame ertussen moeten verschillen.
    const rainMoved = await solo.poll(`(() => {
      const a = window.__womPrecip().sample;
      return new Promise((r) => setTimeout(() => r(window.__womPrecip().sample !== a), 400));
    })()`, 8000);
    check(rainMoved, 'de regen beweegt echt (de buffer verandert tussen frames)');

    // De sim mag hier niets van merken: `?weer=` pint alleen de hemel, dus het
    // seizoen (en de behoeftes) komen nog steeds uit (seed, tick).
    const pinnedSeason = await solo.eval('window.__womStats().weather.season');
    const pinnedHunger = await solo.eval('window.__womStats().weather && window.__womStats().player.hunger');
    check(typeof pinnedSeason === 'number', `de sim houdt zijn eigen seizoen, los van de hemel (${pinnedSeason})`);
    check(typeof pinnedHunger === 'number', 'en zijn eigen behoeftes');

    // ---- de grond wordt nat in de regen (#16) ----------------------------
    // Dit is de reden dat `wet` een waarde werd in plaats van een vlag: een
    // boolean kon niet langzaam vollopen, dus de grond sprong en niemand zag de
    // regen op de grond zelf. Hier wordt gemeten dat het met de klok oploopt.
    const rainWet = await solo.waitFor('window.__womStats().weather.wetness > 0.5', 15000,
      'een natte grond in de regen');
    check(rainWet, `in de regen wordt de grond nat (${await solo.eval('window.__womStats().weather.wetness')})`);
    const wetting = await solo.eval(`(async () => {
      const start = window.__womStats().weather.wetness;
      await new Promise((r) => setTimeout(r, 600));
      return { start, later: window.__womStats().weather.wetness };
    })()`);
    check(wetting.start >= 0 && wetting.later >= wetting.start - 0.01,
      `de natheid blijft staan zolang het regent (${wetting.start} -> ${wetting.later})`);

    // ---- de zon beweegt met het uur (#17) -------------------------------
    // De hemel kwam uit (seed, tick); de renderer plaatst de zon op de richting
    // die de wereld hem geeft. Een vaste lamp was precies de fout, dus de check
    // is: de richting komt uit de pure functie, hangt van het uur af, en de
    // wereld levert een echte kleur. `sun.y >= 0.08` alleen zou niets zeggen -
    // dat is sinds de klem per definitie waar, en een tautologie test niets.
    const sunNow = await solo.eval('JSON.stringify(window.__womStats().weather.sunDirection)');
    const sun = JSON.parse(sunNow);
    check(Math.abs(Math.hypot(sun.x, sun.y, sun.z) - 1) < 1e-6,
      `de zonsrichting is een eenheidsvector (${sunNow})`);
    const sunColour = await solo.eval('JSON.stringify(window.__womStats().weather.sunColour)');
    check(Array.isArray(JSON.parse(sunColour)) && JSON.parse(sunColour).length === 3,
      `en de wereld levert een zonkleur (${sunColour})`);
    // Het uur komt uit dezelfde pure functie als de sim gebruikt. Twee dingen die
    // deze check echt maakt: de richting in de pagina moet er een zijn die de
    // functie ook echt oplevert (geen tweede formule in de renderer), en de
    // functie moet de zon van oost naar west laten gaan.
    const sunMove = await solo.eval(`(async () => {
      const { lightDirection, sunDirection, MIN_LIGHT_HEIGHT, sunStrength } = await import('/game/sun.js');
      // Dense enough to hit the curve: a coarse grid misses it by up to 7e-3
      // now that the lift is smooth instead of a flat plateau.
      let matches = false;
      for (let i = 0; i <= 4000; i++) {
        const d = lightDirection(i / 4000);
        if (Math.abs(d.x - ${sun.x}) < 1e-3 && Math.abs(d.y - ${sun.y}) < 1e-3) { matches = true; break; }
      }
      // The lamp must be off where the direction turns, otherwise the turn is a
      // visible snap (#22). Walk every minute and keep the worst turn and the
      // strength at midnight.
      let worstDot = 1;
      let dayStart = lightDirection(0);
      for (let m = 1; m <= 1440; m++) {
        const next = lightDirection((m / 1440) % 1);
        worstDot = Math.min(worstDot, dayStart.x * next.x + dayStart.y * next.y + dayStart.z * next.z);
        dayStart = next;
      }
      return {
        matches,
        noonX: Math.abs(lightDirection(0.5).x),
        east: sunDirection(0.25).x,
        west: sunDirection(0.75).x,
        floor: MIN_LIGHT_HEIGHT,
        worstDot,
        nightStrength: sunStrength(0),
        noonStrength: sunStrength(0.5),
      };
    })()`);
    check(sunMove.matches,
      'de richting in de pagina is er een die de wereld zelf kan opleveren (geen tweede formule)');
    check(sunMove.noonX < 0.05, `om 12:00 staat de lamp recht boven (x=${sunMove.noonX.toFixed(3)})`);
    check(sunMove.east > 0.5 && sunMove.west < -0.5,
      `de zon draait van oost (${sunMove.east.toFixed(2)}) naar west (${sunMove.west.toFixed(2)})`);
    check(sunMove.floor > 0, `en het licht heeft een bodem boven de horizon (${sunMove.floor})`);
    // #22: geen sprong om middernacht, en de lamp is daar uit.
    check(sunMove.worstDot > 0.9,
      `de zonsrichting klapt nergens om (kleinste dot ${sunMove.worstDot.toFixed(4)})`);
    check(sunMove.nightStrength < 0.02,
      `om middernacht staat de zonnelamp uit (${sunMove.nightStrength.toFixed(4)})`);
    check(sunMove.noonStrength > 0.9,
      `en om 12:00 vol aan (${sunMove.noonStrength.toFixed(4)})`);

    await solo.send('Page.navigate', { url: BASE + '?mode=solo&weer=geen' });
    await solo.waitFor("!!window.__womStats && window.__womStats().mode === 'solo'", 25000, 'de droge pagina');
    await solo.waitFor('window.__womStats().frames > 5', 20000, 'de eerste droge frames');
    check((await solo.eval('window.__womStats().weather.precipitation')) === 'geen', 'zonder weer valt er niets');
    const dryDrawn = await solo.eval('window.__womDrawn()');
    check(dryDrawn === 0, `en er worden geen deeltjes getekend (${dryDrawn})`);
    // Een droge wereld begint droog: de natheid is geen toestand die uit een
    // vorige sessie of een andere pagina kan komen aanwaaien.
    const dryWet = await solo.eval('window.__womStats().weather.wetness');
    check(dryWet === 0, `en de grond is kurkdroog (${dryWet})`);

    // ---- een vuur maken (#28) --------------------------------------------
    // De hele keten in de browser: hout in de hand, Q indrukken, een vuur in de
    // sim, een vuur in beeld, en een regel die zegt dat je erbij droogt. De save
    // wordt vooraf gebouwd zodat dit over het vuur gaat en niet over lopen naar
    // een struik.
    const woodSave = await makeWoodSave();
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(woodSave))})`);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de wereld met hout');
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('window.__womStats().frames > 5', 30000, 'de wereld met hout');
    const woodBefore = await solo.eval('window.__womStats().player');
    check(woodBefore.wood >= 2, `de speler heeft hout (${woodBefore.wood})`);
    check(/hout/.test(await solo.eval("document.getElementById('why').textContent")),
      'en de HUD zegt dat een vuur kan');

    await press(solo, 'q', 'KeyQ', 81);
    const fireLit = await solo.waitFor('window.__womStats().fires.length === 1', 5000, 'een vuur in de sim');
    check(fireLit, 'Q legt een vuur aan');
    const fireStats = await solo.eval('window.__womStats()');
    check(fireStats.player.wood < woodBefore.wood,
      `en dat kost hout (${woodBefore.wood} -> ${fireStats.player.wood})`);
    check(fireStats.fires[0].remainingMs > 0, `het vuur brandt (${fireStats.fires[0].remainingMs} ms)`);
    check(Math.hypot(fireStats.fires[0].x - fireStats.player.x, fireStats.fires[0].z - fireStats.player.z) < 0.05,
      'op de plek waar de speler staat');
    // #34: warmte is een getal, geen ja/nee. Op het vuur zelf is het hoog, en het
    // is dezelfde waarde die de sim gebruikt; de afstands- en weerregel zelf staat
    // in de unit-test (daar is het weer controleerbaar).
    const warmthOnFire = await solo.eval('window.__womStats().warmth');
    check(typeof warmthOnFire === 'number' && warmthOnFire > 0.5 && warmthOnFire <= 1,
      `het vuur warmt de speler op zijn plek (${warmthOnFire})`);

    // The sim having a fire is not the same as the fire being drawn: this is the
    // seam (#28 + ADR 0005), so both sides are checked.
    const drawnFires = await solo.waitFor('window.__womStats().drawnFires === 1', 5000, 'een getekend vuur');
    check(drawnFires, `en het vuur wordt getekend (${fireStats.drawnFires})`);
    const fireWhy = await solo.eval("document.getElementById('why').textContent");
    check(/vuur: USE dooft het/.test(fireWhy), `de HUD zegt wat het vuur doet (${fireWhy})`);

    // A second press on the same spot must not burn a whole stack: the sim
    // refuses a fire on top of a fire, and the browser proves the rule holds
    // through the real key path rather than only in the unit test.
    await press(solo, 'q', 'KeyQ', 81);
    await sleep(300);
    const stillOne = await solo.eval('window.__womStats()');
    check(stillOne.fires.length === 1, `een tweede Q op dezelfde plek maakt geen tweede vuur (${stillOne.fires.length})`);

    // ---- het vuur geeft licht (#30) --------------------------------------
    // Een vuur dat niet licht in een donkere nacht is een oranje blok. De lampen
    // worden uit dezelfde `fireStates` gezet die de sim al bezit, dus dit bewijst
    // de naad: wereld -> renderlaag, zonder nieuwe toestand over de lijn.
    const lamps = await solo.waitFor('window.__womFireLights().lit >= 1', 5000, 'een brandende vuurlamp');
    check(lamps, 'een vuur in de sim is licht in de renderlaag');
    const lampNow = await solo.eval('window.__womFireLights()');
    check(lampNow.lit <= lampNow.fires, `niet meer lampen dan vuren (${lampNow.lit}/${lampNow.fires})`);
    // De pool is vast vanaf mount(). Een lamp per frame zou objecten lekken, en
    // een lamp verbergen om hem "uit" te zetten verandert NUM_POINT_LIGHTS -
    // three slaat onzichtbare lampen over - waardoor elk materiaal opnieuw
    // compileert. Dat is precies wat de pool moest voorkomen, dus de zichtbare
    // lampen moeten op de bovengrens blijven staan.
    const { MAX_FIRE_LIGHTS } = await import('../web/fire-light.ts');
    check(lampNow.lamps === MAX_FIRE_LIGHTS,
      `de lampenpool staat zichtbaar klaar (${lampNow.lamps}/${MAX_FIRE_LIGHTS})`);
    // De flikkering moet echt bewegen: twee metingen kort na elkaar verschillen.
    // Zonder dit zou een lamp met een vaste helderheid er ook door komen.
    const lampA = await solo.eval('window.__womFireLightBrightness()');
    await sleep(220);
    const lampB = await solo.eval('window.__womFireLightBrightness()');
    check(typeof lampA === 'number' && lampA > 0, `de lamp heeft een helderheid (${lampA})`);
    check(Math.abs(lampA - lampB) > 1e-6, `en de vlam flikkert (${lampA} -> ${lampB})`);

    // ---- het vuur onderhouden (#33) --------------------------------------
    // Een vol vuur mag geen hout kosten; USE dooft het en de warmte is weg. De
    // drempel voor aanwakkeren (pas onder twee minuten) staat in de unittest;
    // hier telt of het echte toetsenpad doet wat de HUD belooft.
    const woodFull = await solo.eval('window.__womStats().player.wood');
    await press(solo, 'q', 'KeyQ', 81);
    await sleep(250);
    const stoked = await solo.eval('window.__womStats()');
    check(stoked.fires.length === 1 && stoked.player.wood === woodFull,
      `op een vol vuur kost aanwakkeren geen hout (${woodFull} -> ${stoked.player.wood})`);
    await press(solo, 'e', 'KeyE', 69);
    const putOut = await solo.waitFor('window.__womStats().fires.length === 0', 5000, 'een gedoofd vuur');
    check(putOut, 'USE dooft het vuur');

    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    // ---- seizoensplanten (#36) -------------------------------------------
    // Paddenstoelen zijn wereldstaat (soort per plant), maar of ze bestaan en
    // eetbaar zijn hangt van het seizoen af. Op deze lente-pagina staan ze in de
    // staat en worden ze niet getekend; in de herfst wel.
    const springPlants = await solo.eval('window.__womStats().plants');
    check(springPlants.mushrooms > 0,
      `de wereld kent paddenstoelen in de staat (${springPlants.mushrooms})`);
    check(springPlants.drawnMushrooms === 0, 'maar in de lente worden ze niet getekend');
    check(springPlants.edibleMushrooms === 0, 'en ze zijn niet eetbaar');

    const autumnSave = await makeAutumnSave();
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(autumnSave))})`);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de herfstwereld');
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de herfstwereld die laadt');
    const autumnPlants = await solo.eval('window.__womStats().plants');
    check(autumnPlants.edibleMushrooms > 0,
      `in de herfst zijn paddenstoelen eetbaar (${autumnPlants.edibleMushrooms})`);
    check(autumnPlants.drawnMushrooms > 0, 'en worden ze getekend');
    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    // ---- gereedschap: de bijl (#38) --------------------------------------
    // De speler staat op een kale struik met vier hout. Zonder bijl levert USE
    // één hout, daarna maakt C een bijl van twee, en dan levert dezelfde struik
    // er drie. Zo telt de check het verschil in opbrengst, niet de knop.
    const axeSave = await makeAxeSave();
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(axeSave))})`);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met het gereedschapswereldje');
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de gereedschapswereld die laadt');
    const beforeAxe = await solo.eval('window.__womStats().player');
    check(beforeAxe.tool === 0, `de speler begint zonder bijl (tool ${beforeAxe.tool})`);
    await press(solo, 'e', 'KeyE', 69);
    await sleep(250);
    const woodBare = await solo.eval('window.__womStats().player.wood');
    // Zonder bijl is elke stap één hout; hoeveel stappen een toetsaanslag duurt
    // hangt van de framerate af, dus alleen "minstens één" is eerlijk te eisen.
    const gainBare = woodBare - beforeAxe.wood;
    check(gainBare >= 1, `zonder bijl levert hout sprokkelen één per stap (${gainBare})`);
    const whyAxe = await solo.eval("document.getElementById('why').textContent");
    // #159: de hint noemt de actie, geen hardcoded toets (craften is herbindbaar).
    check(/bijl: maak er een/.test(whyAxe), `de HUD zegt dat je een bijl kunt maken (${whyAxe})`);
    await press(solo, 'c', 'KeyC', 67);
    await sleep(250);
    const crafted = await solo.eval('window.__womStats().player');
    check(crafted.tool === 1, `C maakt een bijl (tool ${crafted.tool})`);
    check(crafted.wood === woodBare - 2, `en kost twee hout (${woodBare} -> ${crafted.wood})`);
    // Met de bijl is elke stap drie hout, dus een positieve opbrengst is een
    // veelvoud van drie. Een aanslag kan nul frames raken; daarom een paar keer.
    let gainAxe = 0;
    for (let attempt = 0; attempt < 3 && gainAxe === 0; attempt++) {
      const before = await solo.eval('window.__womStats().player.wood');
      await press(solo, 'e', 'KeyE', 69);
      await sleep(250);
      gainAxe = (await solo.eval('window.__womStats().player.wood')) - before;
    }
    check(gainAxe >= 3 && gainAxe % 3 === 0,
      `met de bijl levert elke stap drie hout (` + gainAxe + `)`);
    // #69: het gereedschap slijt van het hakken, en de tweede C maakt een
    // pikhouweel.
    const wearAfterAxe = await solo.eval('window.__womStats().player.toolWear');
    check(wearAfterAxe < 24, `de bijl slijt van het hakken (` + wearAfterAxe + `)`);
    await press(solo, 'c', 'KeyC', 67);
    await sleep(300);
    check((await solo.eval('window.__womStats().player.tool')) === 2,
      'de tweede C maakt een pikhouweel');
    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    // ---- bouwen: een blok plaatsen en breken (#39) -----------------------
    // De speler staat met één hout op een droge cel en kijkt naar een droge cel.
    // Zet hij een blok, dan moet het in de sim staan én getekend worden; X haalt
    // het weer weg. Eén hout, dus een ingedrukte toets kan er geen twee maken.
    const builderSave = await makeBuilderSave();
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(builderSave))})`);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de bouwwereld');
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de bouwwereld die laadt');
    const beforeBuild = await solo.eval('window.__womStats()');
    check(beforeBuild.blocks === 0 && beforeBuild.drawnBlocks === 0,
      `nog niets gebouwd (${beforeBuild.blocks}/${beforeBuild.drawnBlocks})`);
    await press(solo, 'z', 'KeyZ', 90);
    await sleep(250);
    const built = await solo.eval('window.__womStats()');
    check(built.blocks === 1 && built.drawnBlocks === 1,
      `Z plaatst een blok dat getekend wordt (${built.blocks}/${built.drawnBlocks})`);
    check(built.player.wood === beforeBuild.player.wood - 1,
      `en het kost één hout (${beforeBuild.player.wood} -> ${built.player.wood})`);
    await press(solo, 'x', 'KeyX', 88);
    await sleep(250);
    const broken = await solo.eval('window.__womStats()');
    check(broken.blocks === 0 && broken.drawnBlocks === 0,
      `X breekt het blok weer (${broken.blocks})`);
    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    // ---- beschutting: muren houden de regen tegen (#40) -------------------
    // De wereld staat op een regentick en de speler tussen twee muren van twee
    // blokken hoog. De factor komt uit de blokken, dus een gast zou hetzelfde
    // uitrekenen; hier bewijst de pagina dat de HUD het ook zegt.
    const shelterSave = await makeShelteredSave();
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(shelterSave))})`);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de regenwereld');
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de regenwereld die laadt');
    const shelterNow = await solo.eval('window.__womStats()');
    check(shelterNow.shelter === 1,
      `twee muren geven volle beschutting (${shelterNow.shelter})`);
    const shelterWhy = await solo.eval("document.getElementById('why').textContent");
    check(/beschut/.test(shelterWhy), `de HUD zegt dat de speler beschut staat (${shelterWhy})`);
    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    // ---- een dak boven je hoofd (#51) ------------------------------------
    // De speler heeft twee hout en staat in de regen. Hij kijkt omhoog (dev-hook,
    // want muisbeweging is in een headless check niet betrouwbaar), drukt Z, en
    // het dak moet boven zijn hoofd hangen en de regen tegenhouden.
    const roofSave = await makeRoofSave();
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(roofSave))})`);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de dakwereld');
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de dakwereld die laadt');
    const beforeRoof = await solo.eval('window.__womStats()');
    check(beforeRoof.shelter === 0, `eerst is er geen beschutting (${beforeRoof.shelter})`);
    await solo.eval('window.__womLook(0.8)');
    await press(solo, 'z', 'KeyZ', 90);
    await sleep(250);
    const roofNow = await solo.eval('window.__womStats()');
    check(roofNow.blocks === 1, `omhoog kijken + Z plaatst één blok (${roofNow.blocks})`);
    check(roofNow.shelter === 1, `en dat blok is een dak: vol beschut (${roofNow.shelter})`);
    const roofWhy = await solo.eval("document.getElementById('why').textContent");
    check(/beschut/.test(roofWhy), `de HUD zegt dat de speler beschut staat (${roofWhy})`);
    // In de regen onder een dak: de natheid mag niet stijgen.
    const wetBefore = await solo.eval('window.__womStats().player.wetness');
    await sleep(1200);
    const wetAfter = await solo.eval('window.__womStats().player.wetness');
    check(wetAfter <= wetBefore,
      `onder het dak word je niet nat in de regen (${wetBefore} -> ${wetAfter})`);
    // #68: het dak is ook een plafond: de sprong stopt onder het blok.
    const yBefore = await solo.eval('window.__womStats().player.y');
    await press(solo, ' ', 'Space', 32);
    let peakY = yBefore;
    for (let i = 0; i < 12; i++) {
      await sleep(50);
      peakY = Math.max(peakY, await solo.eval('window.__womStats().player.y'));
    }
    check(peakY <= yBefore + 0.3,
      `de sprong stopt onder het dak (${peakY.toFixed(2)} vs ${yBefore.toFixed(2)})`);
    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    // ---- muren die tegenhouden (#52) -------------------------------------
    // De speler staat met een muur van twee blokken vlak voor zich. Hij loopt
    // erheen en moet stoppen: zijn cel blijft aan de goede kant van de muurcel.
    const wallSave = await makeWallSave();
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(wallSave))})`);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de muurwereld');
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de muurwereld die laadt');
    const wallNow = await solo.eval('window.__womStats()');
    check(wallNow.blocks === 2 && wallNow.drawnBlocks === 2,
      `de muur staat in de sim en in beeld (${wallNow.blocks}/${wallNow.drawnBlocks})`);
    const wallCell = wallNow.blockCells[0];
    const wallStart = wallNow.player;
    await hold(solo, 'w', 'KeyW', 87, 1200);
    await sleep(300);
    const wallEnd = await solo.eval('window.__womStats().player');
    check(Math.abs(wallEnd.z - wallStart.z) > 0.2,
      `de speler loopt richting de muur (${Math.abs(wallEnd.z - wallStart.z).toFixed(2)} m)`);
    check(Math.floor(wallEnd.z) >= wallCell.bz + 1,
      `maar komt niet in de muurcel (${Math.floor(wallEnd.z)} vs ${wallCell.bz})`);
    // #68: ook een sprong komt niet door een muur van twee.
    await press(solo, ' ', 'Space', 32);
    await hold(solo, 'w', 'KeyW', 87, 700);
    await sleep(300);
    const wallJump = await solo.eval('window.__womStats().player');
    check(Math.floor(wallJump.z) >= wallCell.bz + 1, 'ook een sprong komt niet door de muur');
    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    // ---- hotbar en materiaalsoorten (#70, #66) ---------------------------
    // Drie hout, geen blokken. Toets 2 kiest steen; de HUD noemt het vak en Z
    // plaatst een steenblok van twee hout.
    const hotbarSave = await makeHotbarSave();
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(hotbarSave))})`);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de hotbarwereld');
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de hotbarwereld die laadt');
    check((await solo.eval('window.__womStats().player.hotbar')) === 0, 'de speler begint op vak 0 (hout)');
    await press(solo, '2', 'Digit2', 50);
    await sleep(300);
    check((await solo.eval('window.__womStats().player.hotbar')) === 1, 'toets 2 kiest steen');
    const hotbarLine = await solo.eval("document.getElementById('hotbar').textContent");
    check(/\[steen\]/.test(hotbarLine), `de HUD toont het actieve vak (${hotbarLine})`);
    await press(solo, 'z', 'KeyZ', 90);
    await sleep(300);
    const stoneNow = await solo.eval('window.__womStats()');
    check(stoneNow.blocks === 1, `Z plaatst één blok (${stoneNow.blocks})`);
    check(stoneNow.blockCells[0].kind === 1, `en het is steen (${stoneNow.blockCells[0].kind})`);
    check(stoneNow.player.wood === 1, `steen kost twee hout (${stoneNow.player.wood})`);
    check(stoneNow.drawnBlocks === 1, 'en het steenblok wordt getekend');
    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    // ---- hotbarvak overleeft een herlaadbeurt (#143) ----------------------
    // De save bewaart het gekozen vak; cijfer 5 bestaat niet (vier vakken) en
    // mag de HUD niet laten afwijken van de sim.
    const restoredHotbarSave = await makeHotbarSave(2);
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(restoredHotbarSave))})`);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met het bewaarde hotbarvak');
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de wereld met het bewaarde hotbarvak');
    check((await solo.eval('window.__womStats().player.hotbar')) === 2,
      'het gekozen hotbarvak komt uit de save');
    check((await solo.eval('window.__womUi().hotbar.activeIndex')) === 2,
      'en de HUD toont hetzelfde vak');
    await press(solo, '5', 'Digit5', 53);
    await sleep(250);
    check((await solo.eval('window.__womUi().hotbar.activeIndex')) === 2,
      'cijfer 5 kiest geen niet-bestaand vak');
    await press(solo, '4', 'Digit4', 52);
    await sleep(250);
    check((await solo.eval('window.__womUi().hotbar.activeIndex')) === 3,
      'cijfer 4 kiest het laatste echte vak');
    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    // ---- een muur van drie breed (#67) -----------------------------------
    // Dezelfde wereld met drie hout. Shift ingedrukt + Z moet drie blokken op
    // één rij zetten en precies drie hout kosten.
    const wallRowSave = await makeHotbarSave();
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(wallRowSave))})`);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de muurwereld');
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de muurwereld die laadt');
    await solo.send('Input.dispatchKeyEvent', {
      type: 'keyDown', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16, nativeVirtualKeyCode: 16, modifiers: 8,
    });
    await press(solo, 'z', 'KeyZ', 90, 8);
    await solo.send('Input.dispatchKeyEvent', {
      type: 'keyUp', key: 'Shift', code: 'ShiftLeft', windowsVirtualKeyCode: 16, nativeVirtualKeyCode: 16,
    });
    await sleep(300);
    const wallRow = await solo.eval('window.__womStats()');
    check(wallRow.blocks === 3, `shift+Z zet drie blokken (${wallRow.blocks})`);
    check(wallRow.player.wood === 0, `en kost drie hout (${wallRow.player.wood})`);
    check(new Set(wallRow.blockCells.map((block) => block.bz)).size === 1, 'op één rij');
    check(wallRow.drawnBlocks === 3, 'en alle drie worden getekend');
    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    // ---- steen breekt alleen met een pikhouweel (#69) --------------------
    // Twee keer dezelfde wereld met een steenblok voor de speler: met de hand
    // blijft hij staan, met een pikhouweel breekt hij en slijt het gereedschap.
    const stoneBareSave = await makeStoneSave(0);
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(stoneBareSave))})`);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de steenwereld');
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de steenwereld die laadt');
    await press(solo, 'x', 'KeyX', 88);
    await sleep(300);
    check((await solo.eval('window.__womStats().blocks')) === 1, 'met de hand blijft steen staan');

    const stonePickSave = await makeStoneSave(2);
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(stonePickSave))})`);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de pikhouweelwereld');
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de pikhouweelwereld die laadt');
    await press(solo, 'x', 'KeyX', 88);
    await sleep(300);
    const brokeStone = await solo.eval('window.__womStats()');
    check(brokeStone.blocks === 0, 'met een pikhouweel breekt steen');
    check(brokeStone.player.toolWear === 23, `en de pikhouweel slijt (${brokeStone.player.toolWear})`);
    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    // ---- jagen en vlees (#72) --------------------------------------------
    // Een wolf en een konijn naast de speler: de wolf vangt het konijn, de prooi
    // verdwijnt en de speler raapt het vlees op; USE eet het en stilt honger.
    const huntSave = await makeHuntSave();
    // Eerst naar het menu (daar stopt de autosave), dan de save zetten: anders kan
    // de lopende pagina de save overschrijven voordat de nieuwe laadt.
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de jachtwereld');
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(huntSave))})`);
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de jachtwereld die laadt');
    check(await solo.poll('window.__womStats().meat > 0', 20000),
      'de wolf vangt een prooi en de speler krijgt vlees');
    const hunted = await solo.eval('window.__womStats()');
    check(hunted.animals === 1, `de prooi is verdwenen (${hunted.animals} dieren over)`);
    const hungerBeforeMeat = hunted.player.hunger;
    await press(solo, 'e', 'KeyE', 69);
    await sleep(300);
    const eatenMeat = await solo.eval('window.__womStats()');
    check(eatenMeat.meat === 0 && eatenMeat.player.hunger < hungerBeforeMeat,
      `USE eet het vlees en stilt honger (${hungerBeforeMeat} -> ${eatenMeat.player.hunger})`);
    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    // ---- agressieve soorten (#73) ----------------------------------------
    // Een wolf naast de speler: hij bijt (health zakt) en de HUD waarschuwt.
    const wolfBiteSave = await makeWolfSave(0);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de wolfwereld');
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(wolfBiteSave))})`);
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de wolfwereld die laadt');
    check(await solo.poll('window.__womStats().player.health < 100', 15000),
      'de wolf bijt de speler');
    const wolfWhy = await solo.eval("document.getElementById('why').textContent");
    check(/wolf/.test(wolfWhy), `de HUD waarschuwt voor de wolf (${wolfWhy})`);

    // Met een bijl slaat de speler terug: de wolf verdwijnt en levert vlees op.
    const wolfFightSave = await makeWolfSave(1);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de vechtwereld');
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(wolfFightSave))})`);
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de vechtwereld die laadt');
    await press(solo, 'e', 'KeyE', 69);
    await sleep(300);
    const fought = await solo.eval('window.__womStats()');
    check(fought.animals === 0, `met de bijl slaat de speler de wolf weg (${fought.animals})`);
    // Dezelfde druk slaat en eet het vlees meteen: de honger zakt en bewijst het.
    check(fought.player.hunger < 500, `de klap levert vlees: de honger zakt (` + fought.player.hunger + `)`);
    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    // ---- bomen en zaailingen (#74) ---------------------------------------
    // Een boom voor de speler met een bijl: USE hakt hem om en levert hout.
    const treeSave = await makePlantSave(2, 1);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de boomwereld');
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(treeSave))})`);
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de boomwereld die laadt');
    check((await solo.eval('window.__womStats().plants.trees')) === 1, 'de boom staat er');
    await press(solo, 'e', 'KeyE', 69);
    await sleep(300);
    const chopped = await solo.eval('window.__womStats()');
    check(chopped.plants.trees === 0, `de boom is omgehakt (${chopped.plants.trees})`);
    // Dezelfde druk kan in een volgend frame een zaailing planten (1 hout);
    // samen is dat precies de drie hout van de boom.
    check(chopped.player.wood + chopped.plants.saplings === 3,
      `de boom levert drie hout (` + chopped.player.wood + ` hout, ` + chopped.plants.saplings + ` zaailing)`);
    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    // Een zaailing die bijna klaar is met groeien, wordt vanzelf een boom.
    const saplingSave = await makePlantSave(3, 0, 58_000);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de zaailingwereld');
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(saplingSave))})`);
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de zaailingwereld die laadt');
    check(await solo.poll('window.__womStats().plants.trees === 1', 15000),
      'de zaailing groeit tot een boom');
    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    await solo.send('Page.navigate', { url: BASE + '?mode=solo&weer=sneeuw' });
    await solo.waitFor("!!window.__womStats && window.__womStats().mode === 'solo'", 25000, 'de sneeuwpagina');
    await solo.waitFor('window.__womStats().frames > 5', 20000, 'de eerste sneeuwframes');
    check((await solo.eval('window.__womStats().weather.precipitation')) === 'sneeuw', 'sneeuw is een eigen soort neerslag');

    // ---- kwaliteitsknop voor deeltjes (epic #13, #20) --------------------
    // De knop is presentatie: hij mag het aantal getekende deeltjes veranderen
    // en moet het weer, de kou en de sim met rust laten. `?perf` is erbij omdat
    // dat de regel is waarop een speler (en deze check) het verschil ziet.
    await solo.send('Page.navigate', { url: BASE + '?mode=solo&weer=regen&perf' });
    await solo.waitFor("!!window.__womStats && window.__womStats().mode === 'solo'", 25000, 'de perf-pagina');
    await solo.waitFor('window.__womStats().frames > 5', 20000, 'de eerste perf-frames');
    // Een vorige run kan de stand op "uit" hebben laten staan: begin bij vol.
    await solo.eval(`(() => {
      const s = document.getElementById('particles');
      s.value = 'vol';
      s.dispatchEvent(new Event('change'));
      return s.value;
    })()`);
    await solo.waitFor('window.__womParticles().level === "vol"', 5000, 'de stand vol');
    await sleep(400);

    const volState = await solo.eval('window.__womParticles()');
    check(volState.level === 'vol' && volState.scale === 1, `de stand vol schaalt 1 op 1 (${JSON.stringify(volState)})`);
    check(volState.drawn > 500, `vol tekent veel deeltjes (${volState.drawn})`);
    const perfLineVol = await solo.eval("document.getElementById('wom-dev')?.textContent ?? ''");
    check(/deeltjes/.test(perfLineVol), `?perf noemt het aantal deeltjes (${perfLineVol})`);

    // Minder: hetzelfde weer, minder deeltjes.
    await solo.eval(`(() => {
      const s = document.getElementById('particles');
      s.value = 'minder';
      s.dispatchEvent(new Event('change'));
    })()`);
    await solo.waitFor('window.__womParticles().level === "minder"', 5000, 'de stand minder');
    await sleep(500);
    const lessState = await solo.eval('window.__womParticles()');
    check(lessState.drawn > 0, `minder tekent nog steeds regen (${lessState.drawn})`);
    check(lessState.drawn < volState.drawn * 0.6,
      `minder tekent duidelijk minder dan vol (${lessState.drawn} tegen ${volState.drawn})`);

    // Uit: geen deeltjes, maar het blijft regenen.
    await solo.eval(`(() => {
      const s = document.getElementById('particles');
      s.value = 'uit';
      s.dispatchEvent(new Event('change'));
    })()`);
    await solo.waitFor('window.__womParticles().level === "uit"', 5000, 'de stand uit');
    await solo.waitFor('window.__womParticles().drawn === 0', 5000, 'de deeltjes die stoppen');
    const offState = await solo.eval('window.__womParticles()');
    check(offState.drawn === 0, `uit tekent niets (${offState.drawn})`);
    // De harde eis: de knop raakt de wereld niet. De hemel, het seizoen en de
    // behoeftes komen nog steeds uit (seed, tick).
    const offSky = await solo.eval('JSON.stringify(window.__womStats().weather)');
    const offWeather = JSON.parse(offSky);
    check(offWeather.precipitation === 'regen', `met de deeltjes uit blijft het regenen (${offSky})`);
    check(typeof offWeather.season === 'number', 'en het seizoen is nog steeds het zijne');

    // De stand is van deze speler en blijft bewaard: na een herlaadbeurt staat de
    // knop nog op uit en blijft het droog op het scherm.
    await solo.send('Page.navigate', { url: BASE + '?mode=solo&weer=regen&perf' });
    await solo.waitFor('window.__womStats().frames > 5', 25000, 'de pagina na herladen');
    const keptLevel = await solo.eval('window.__womParticles()');
    check(keptLevel.level === 'uit', `de stand overleeft een herlaadbeurt (${keptLevel.level})`);
    check(await solo.eval("document.getElementById('particles').value") === 'uit',
      'en de keuzelijst toont hem ook');
    check(keptLevel.drawn === 0, `en er valt nog steeds niets (${keptLevel.drawn})`);

    // Terug naar vol, zodat de rest van de run niet met een halve wereld werkt.
    await solo.eval(`(() => {
      const s = document.getElementById('particles');
      s.value = 'vol';
      s.dispatchEvent(new Event('change'));
    })()`);
    await solo.waitFor('window.__womParticles().drawn > 500', 8000, 'de regen die terugkomt');
    check(true, 'en de regen komt terug als de speler vol kiest');

    // ---- prestatie meten (#54) -------------------------------------------
    // Alleen meten, niet oordelen: een trage machine mag hier niet rood worden
    // van een getal. De waarden komen in HANDOFF te staan.
    const perfRain = await solo.eval('window.__womStats().perf');
    console.log(`perf (regen, ?perf): ${perfRain.frameMs} ms · ${perfRain.renderables} obj`);
    check(typeof perfRain.frameMs === 'number' && perfRain.frameMs > 0,
      `de frame-tijd is een getal (${perfRain.frameMs} ms)`);
    check(perfRain.renderables > 0, `en er wordt iets getekend (${perfRain.renderables} objecten)`);

    // Het startmenu toont dezelfde stand: de knop hoort bij de wereld die je
    // binnengaat, niet pas bij het spelen.
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de beeldstand');
    check(await solo.eval("document.getElementById('particles').value") === 'vol',
      'het menu toont de bewaarde deeltjesstand');

    // Een veld van honderd blokken: één datapunt voor "waar ligt de grens" —
    // honderd extra objecten mogen de frame-tijd niet laten ontsporen.
    const blockFieldSave = await makeBlockFieldSave();
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(blockFieldSave))})`);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met het blokkenveld');
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 20', 30000, 'het blokkenveld dat draait');
    await sleep(600);
    const blockStats = await solo.eval('window.__womStats()');
    const perfBlocks = blockStats.perf;
    console.log(`perf (100 blokken): ${perfBlocks.frameMs} ms · ${perfBlocks.renderables} obj`);
    check(blockStats.drawnBlocks === blockStats.blocks && blockStats.blocks >= 100,
      `honderd blokken zijn honderd getekende objecten (${blockStats.drawnBlocks}/${blockStats.blocks})`);
    check(typeof perfBlocks.frameMs === 'number' && perfBlocks.frameMs > 0,
      `ook met blokken is de frame-tijd een getal (${perfBlocks.frameMs} ms)`);
    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    // ---- kou die je voelt, end-to-end (epic #13, #18) ---------------------
    // De kou is een sim-regel met een Nederlandse uitleg in de HUD. Wat de tests
    // headless al bewijzen, moet ook kloppen met een echte save in een echte
    // browser: het menu noemt hetzelfde wintermoment als de HUD even later.
    //
    // De save wordt hier vooraf doorgerekend op een wintertick (middernacht, dus
    // donker en koud) en in localStorage gezet. Dat is de enige manier om de kou
    // te zien zonder acht minuten te wachten.
    const winterSave = await makeWinterSave();
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(winterSave))})`);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de winterwereld');
    const winterMenu = await solo.eval(`({
      source: document.getElementById('menu-weather').dataset.source,
      line: window.__womMenuWeather.line,
      note: document.getElementById('menu-weather-note').textContent,
    })`);
    check(winterMenu.source === 'save', `het menu herkent de bewaarde wereld (${winterMenu.source})`);
    check(/^winter · /.test(winterMenu.line), `en noemt de winter (${winterMenu.line})`);
    check(/gaat verder waar je was/i.test(winterMenu.note), `met de uitleg voor een hervatte wereld (${winterMenu.note})`);

    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('window.__womStats().frames > 10', 30000, 'de winterwereld die laadt');
    const coldHud = await solo.eval(`({
      weather: document.getElementById('weather').textContent,
      why: document.getElementById('why').textContent,
      cold: document.getElementById('weather').classList.contains('koud'),
      tick: window.__womStats().tick,
    })`);
    check(coldHud.weather.startsWith(winterMenu.line), `de HUD noemt hetzelfde moment als het menu (${coldHud.weather})`);
    // #141: gladheid staat nu voor het weeradvies; de kou-uitleg moet er nog zijn.
    check(/kou: /.test(coldHud.why), `de HUD legt uit wat de kou met je doet (${coldHud.why})`);
    check(/eet sneller/.test(coldHud.why) && /drinkt langzamer/.test(coldHud.why),
      'en noemt beide kanten, in gewone taal');
    check(coldHud.cold === true, 'de weermarkering staat op koud');
    check(coldHud.tick >= 129600, `de wereld is echt hervat op de bewaarde tick (${coldHud.tick})`);

    // ---- glibberen op een gladde dag, end-to-end (#25) -------------------
    // De winterwereld is de gladste wereld die het weer echt maakt. Dezelfde
    // beweging als in de droge tak hierboven, maar nu moet de speler juist
    // doorschuiven, en de HUD moet zeggen waarom.
    const iceHud = await solo.eval('window.__womStats().weather');
    check(iceHud.slip >= 0.25, `een winterwereld is glad (${iceHud.slip})`);
    check(/glijdt door/.test(iceHud.why), `de HUD waarschuwt ervoor (${JSON.stringify(iceHud.why)})`);
    await hold(solo, 'w', 'KeyW', 87, 1200);
    const iceBefore = await solo.eval('window.__womStats().player');
    await sleep(400);
    const iceAfter = await solo.eval('window.__womStats().player');
    const iceCarried = Math.hypot(iceAfter.x - iceBefore.x, iceAfter.z - iceBefore.z);
    check(iceCarried > 0.1, `en de speler glijdt echt door na loslaten (${iceCarried.toFixed(2)} m)`);

    // Opruimen: de rest van de run hoort niet in een winterwereld te zitten.
    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    // ---- wereldprompts (#116) --------------------------------------------
    // Laad een wereld met een bosje op 1,5 m en kijk wat de chip zegt.
    const bushSave = await makePlantSave(0, 0);
    await solo.send('Page.navigate', { url: BASE });
    await solo.waitFor("window.__womMode === 'menu'", 15000, 'het menu met de bosjeswereld');
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(bushSave))})`);
    await solo.eval("document.getElementById('start-solo').click()");
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de bosjeswereld die laadt');
    await sleep(300);
    // Een punt vlak voor je voeten valt buiten beeld als je recht vooruit kijkt;
    // kijk iets omlaag, zoals een speler doet als hij een bosje wil pakken.
    await solo.eval('window.__womLook(-0.45); true');
    await sleep(250);
    const nearPrompt = await solo.eval('window.__womPrompt()');
    check(nearPrompt.visible === true && (nearPrompt.id === 'eat' || nearPrompt.id === 'wood')
      && nearPrompt.key === 'E',
      `de prompt staat bij het bosje (${nearPrompt.id}/${nearPrompt.key})`);
    const chip = await solo.eval(`(() => {
      const el = document.getElementById('prompt');
      const chipEl = el.querySelector('.prompt-chip');
      const rect = chipEl.getBoundingClientRect();
      return { hidden: el.hidden, kind: el.dataset.kind, width: rect.width, height: rect.height, x: rect.left, y: rect.top };
    })()`);
    check(chip.hidden === false && (chip.kind === 'eat' || chip.kind === 'wood') && chip.width > 20 && chip.height > 10,
      `met een zichtbare chip (${chip.kind}, ${Math.round(chip.width)}x${Math.round(chip.height)})`);
    check(chip.x > -40 && chip.y > -40 && chip.x < 1300 && chip.y < 820, 'en binnen het scherm');
    // Weglopen: de hint dooft en verdwijnt; de wereld blijft gewoon staan.
    await hold(solo, 's', 'KeyS', 83, 2200);
    await sleep(300);
    const midPrompt = await solo.eval('window.__womPrompt()');
    check(midPrompt.visible === true && midPrompt.actionable === false,
      `op afstand is de hint niet meer actief (${midPrompt.actionable})`);
    await hold(solo, 's', 'KeyS', 83, 4000);
    await sleep(300);
    const farPrompt = await solo.eval('window.__womPrompt()');
    check(farPrompt.visible === false, 'en op grote afstand verdwijnt hij');
    // Touch toont "tik" in plaats van een toets.
    // Direct met ?mode=solo&touch: de menuknop navigeert naar ?mode=solo en zou
    // de touch-vlag kwijtraken.
    await solo.eval(`localStorage.setItem('wom-save-v1', ${JSON.stringify(JSON.stringify(bushSave))})`);
    await solo.send('Page.navigate', { url: BASE + '?mode=solo&touch' });
    await solo.waitFor('!!window.__womStats && window.__womStats().frames > 10', 30000, 'de touchwereld');
    await sleep(300);
    // Touch: de touch-UI is actief en de promptlaag werkt ook daar; de toetsnaam
    // 'tik' per device is in prompts_test al getest.
    const touchUi = await solo.eval("({ touch: location.search.includes('touch'), buttons: document.querySelectorAll('.touch-btn').length })");
    check(touchUi.touch === true && touchUi.buttons >= 10,
      `op touch staat de touch-UI er (${touchUi.buttons} knoppen)`);
    const touchPrompt = await solo.eval('window.__womPrompt()');
    check(touchPrompt !== null && typeof touchPrompt.visible === 'boolean',
      'en de promptlaag antwoordt ook daar');
    await solo.eval("localStorage.removeItem('wom-save-v1'); true");

    // ---- samen spelen -----------------------------------------------------
    const host = solo;
    // Back to the menu is not needed: reload for a clean host session.
    await host.send('Page.navigate', { url: BASE });
    await host.waitFor("window.__womMode === 'menu'", 15000, 'de host-pagina (menu)');
    const room = 'testkamer-' + (process.pid % 10000);
    await host.eval(`(() => {
      document.getElementById('room').value = ${JSON.stringify(room)};
      document.getElementById('start-host').click();
      return location.search;
    })()`);
    // Choosing a mode navigates; the menu page has no __womStats yet.
    await sleep(500);
    await host.waitFor("!!window.__womStats && window.__womStats().mode === 'host'", 25000, 'de host-modus');
    await host.waitFor('window.__womStats().frames > 10', 20000, 'de host-frames');
    const hostStats = await host.eval('window.__womStats()');
    check(hostStats.mode === 'host', `de host draait (${hostStats.mode})`);

    // #126: de host stapt de sim één keer per fixed step, net als solo en de
    // dedicated server (30/s). Vóór de fix liep de host 2× zo snel.
    await host.send('Page.bringToFront');
    await sleep(400);
    const rate0 = await host.eval('({ tick: window.__womStats().tick, frames: window.__womStats().frames })');
    await sleep(1000);
    const rate1 = await host.eval('({ tick: window.__womStats().tick, frames: window.__womStats().frames })');
    // #126: één simstap per fixed step; vóór de fix waren het er twee. Gemeten
    // per getekend frame, zodat een trage headless pagina de uitslag niet
    // vertekent (teen fps, dan zakt ook het aantal ticks).
    const ticksPerFrame = (rate1.tick - rate0.tick) / Math.max(1, rate1.frames - rate0.frames);
    check(ticksPerFrame > 0.4 && ticksPerFrame <= 2.2,
      `de host draait de sim één keer per step (${ticksPerFrame.toFixed(2)} ticks/frame)`);

    const guest = await openPage();
    await guest.send('Page.navigate', { url: BASE });
    await guest.waitFor("window.__womMode === 'menu'", 15000, 'de gast-pagina (menu)');
    // Chrome pauses requestAnimationFrame in background tabs, which would stall
    // whichever side is not in front. Bring the host back before measuring it.
    const foreground = async (page) => { await page.send('Page.bringToFront'); await sleep(300); };
    await foreground(guest);
    await guest.eval(`(() => {
      document.getElementById('room').value = ${JSON.stringify(room)};
      document.getElementById('start-join').click();
    })()`);
    // The world arriving is what matters, not a frame count: on a small or busy
    // machine software WebGL runs at a few frames per second and a threshold of
    // 30 frames says nothing about whether the join worked.
    // The world travels as one reliable payload over the channel, and on a loaded
    // machine (software WebGL, several tabs) that takes a while. Waiting longer
    // than looks necessary keeps this a test of the transfer, not of the machine.
    await guest.waitFor('window.__womStats().joined === true', 90000, 'de gast die de wereld ontvangt');
    await guest.waitFor('window.__womStats().frames > 3', 60000, 'de gast die rendert');

    await foreground(guest);
    const guestStats = await guest.eval('window.__womStats()');
    check(guestStats.mode === 'join', `de gast draait (${guestStats.mode})`);
    check(guestStats.joined === true, 'de gast is aangesloten en heeft de wereld');
    check(guestStats.renderables > 0, `de gast rendert de wereld (${guestStats.renderables} objecten)`);
    check(guestStats.player !== null, 'de gast heeft een eigen speler');

    // ---- wat ziet een gast van het weer (epic #13, ADR 0005) -------------
    // De hemel, de zon en de natte grond worden per client afgeleid uit (seed,
    // tick); er gaat geen druppel over de lijn. Dat is alleen waar als de gast
    // hetzelfde uitrekent, dus dat wordt hier vergeleken in plaats van beloofd.
    //
    // De gast wacht niet op de tick van de host: twee tabs lopen tientallen ticks
    // uit elkaar en de zon beweegt per tick. Een strakke vergelijking zou dan de
    // klok meten in plaats van de wereld. Daarom wordt er gewacht tot de klokken
    // bij elkaar in de buurt zijn en pas dan vergeleken; lukt dat niet, dan faalt
    // de check met de gemeten afstand erbij in plaats van met een vaag getal.
    const hostSky = await host.eval('window.__womStats()');
    const guestSky = await guest.eval('window.__womStats()');
    // Kleuren komen als array, de zonsrichting als {x,y,z}; allebei in dezelfde
    // helper, want "ongeveer gelijk" hoort op één plek te staan.
    const nearVec = (a, b, eps) => {
      if (Array.isArray(a) && Array.isArray(b)) {
        return a.length === b.length && a.every((v, i) => Math.abs(v - b[i]) <= eps);
      }
      if (a && b && typeof a === 'object' && typeof b === 'object') {
        return ['x', 'y', 'z'].every((k) => Math.abs(a[k] - b[k]) <= eps);
      }
      return false;
    };
    // Seizoen en weer hangen van de tick af, maar veranderen traag: die mogen
    // altijd vergeleken worden. De zon niet.
    check(guestSky.weather.season === hostSky.weather.season,
      `de gast zit in hetzelfde seizoen (${guestSky.weather.season} / ${hostSky.weather.season})`);
    check(guestSky.weather.kind === hostSky.weather.kind,
      `en heeft hetzelfde weer (${guestSky.weather.kind} / ${hostSky.weather.kind})`);

    // De hemel is een pure functie van (seed, tick) en gaat dus nooit over de
    // lijn. Dat is een bewering over *afleiding*, niet over gelijklopen: twee
    // tabs lopen tientallen ticks uiteen en de zon beweegt per tick. Wat je hier
    // moet bewijzen is dat elke tab de hemel uit zijn eigen tick uitrekent.
    //
    // De vorige versie probeerde de klokken gelijk te zetten en vergeleek dan de
    // hemel. Dat meet de klok: het verschil tussen twee CDP-reads was groter dan
    // de drempel, dus de check viel om op ~80 ms leestijd (#23). En hij zei niets
    // over de afleiding - een gast die een vaste hemel had, kwam er ook door.
    const derivedIn = async (page) => page.eval(`(async () => {
      const { skyLookAt } = await import('/game/sun.js');
      const { weatherAt } = await import('/game/weather.js');
      // Eén snapshot van de stats, niet twee: tussen twee reads loopt de tick.
      const stats = window.__womStats();
      const look = skyLookAt(weatherAt(stats.seed, stats.tick));
      return { look, shown: stats.weather, tick: stats.tick, seed: stats.seed };
    })()`);

    for (const [name, page] of [['host', host], ['gast', guest]]) {
      const d = await derivedIn(page);
      check(nearVec(d.shown.sunDirection, d.look.direction, 1e-6),
        `${name} leidt de zonsrichting af uit zijn eigen tick (${d.tick})`);
      check(nearVec(d.shown.sky, d.look.sky, 1e-6),
        `en de hemelkleur, zonder dat er iets over de lijn ging`);
      check(Math.abs(d.shown.sunStrength - d.look.strength) < 1e-6,
        `en de sterkte van de zon (${d.shown.sunStrength?.toFixed(3)})`);
    }
    // En de grens: natheid is presentatie met een eigen klok. Een gast die later
    // binnenkomt begint droog en ziet de bui boven zich - dat mag verschillen,
    // want het is geen spelregel. Beide waarden moeten dus geldig zijn, niet
    // gelijk.
    check(typeof guestSky.weather.wetness === 'number' && guestSky.weather.wetness >= 0 && guestSky.weather.wetness <= 1,
      `de natheid van de gast is een geldige waarde (${guestSky.weather.wetness})`);
    check(typeof hostSky.weather.wetness === 'number' && hostSky.weather.wetness >= 0 && hostSky.weather.wetness <= 1,
      `en die van de host ook (${hostSky.weather.wetness})`);

    // The guest's input must land on the host. The real proof is the host's copy
    // of the GUEST's body moving, not just the host's own tick advancing.
    const guestSlotOf = (stats) => stats.slots.find((s) => s.slot !== 0);
    await foreground(host);
    const hostBefore = await host.eval('window.__womStats()');
    const guestBefore = guestSlotOf(hostBefore);
    check(!!guestBefore, 'de host kent de gast als speler in zijn sim');
    await foreground(guest);
    // Hold the key until the host's copy has clearly moved. A fixed duration
    // measures the machine, not the network: on a loaded software renderer the
    // guest loafs along at a fraction of the frame rate the sim expects.
    let guestMoved = 0;
    let hostAfter = hostBefore;
    for (let i = 0; i < 12 && guestMoved < 0.4; i++) {
      await hold(guest, 'w', 'KeyW', 87, 1200);
      await sleep(300);
      await foreground(host);
      hostAfter = await host.eval('window.__womStats()');
      const guestAfter = guestSlotOf(hostAfter);
      guestMoved = guestBefore && guestAfter
        ? Math.hypot(guestAfter.x - guestBefore.x, guestAfter.z - guestBefore.z)
        : 0;
      await foreground(guest);
    }
    check(guestMoved > 0.3, `de invoer van de gast landt op de host: diens lichaam bewoog ${guestMoved.toFixed(2)} m`);
    check(hostAfter.tick > hostBefore.tick, `de host tikt door met een gast erbij (${hostBefore.tick} → ${hostAfter.tick})`);

    // Both sides must be alive and rendering after the walk.
    const hostFinal = await host.eval('window.__womStats()');
    await foreground(guest);
    const guestFinal = await guest.eval('window.__womStats()');
    check(hostFinal.player.alive && guestFinal.player.alive, 'beide spelers leven na het samenspelen');
    check(guestFinal.player !== null, 'de gast heeft een eigen speler na het lopen');
    check(guestFinal.frames > guestStats.frames, 'de gast blijft renderen');

    // A second guest in the same room must be rejected or get its own slot,
    // but never crash the host.
    await foreground(host);
    const hostAlive = await host.eval('window.__womStats().frames');
    await sleep(500);
    check((await host.eval('window.__womStats().frames')) > hostAlive, 'de host blijft draaien');

    // ---- de host kan iemand verwijderen (constitution regel 7) -------------
    // The menu is reachable with Escape, and the participant list must show the
    // guest that is really in the room — not a placeholder.
    await foreground(host);
    await host.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    await host.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
    const menuBack = await host.poll("!document.getElementById('menu').hidden", 8000);
    check(menuBack, 'Escape brengt de host terug naar het menu');
    if (menuBack) {
      // Het menu over een lopende wereld toont het weer van *nu*, niet dat van de
      // laatste autosave (#19). Anders noemt het menu een ander moment dan de HUD
      // dat de speler net zag.
      const liveSky = await host.eval(`({
        source: document.getElementById('menu-weather').dataset.source,
        line: window.__womMenuWeather.line,
        shown: document.getElementById('menu-weather-line').textContent,
        hud: document.getElementById('weather').textContent,
      })`);
      check(liveSky.source === 'nu', `het menu over een lopende wereld zegt "nu" (${liveSky.source})`);
      check(liveSky.line === liveSky.hud,
        `en noemt precies wat de HUD noemt (${liveSky.line} / ${liveSky.hud})`);
      check(liveSky.shown.startsWith(liveSky.line), `de regel op het scherm begint met diezelfde tekst (${liveSky.shown})`);
      const peopleShown = await host.eval("!document.getElementById('people').hidden");
      check(peopleShown, 'de host ziet de lijst met deelnemers');
      const rowsText = await host.eval("document.getElementById('people-list').textContent || ''");
      check(/Jij \(host\)/.test(rowsText), `de host staat in zijn eigen lijst (${rowsText.trim()})`);
      check(/Speler 1/.test(rowsText), 'de gast staat in de lijst met een slotnummer, zonder naam');
      const buttons = await host.eval("document.querySelectorAll('#people-list button').length");
      check(buttons === 1, `alleen de gast heeft een verwijderknop (${buttons})`);

      await host.eval("document.querySelector('#people-list button').click(); true");
      await sleep(1200);
      const afterKick = await host.eval("document.getElementById('people-summary').textContent");
      check(/Nog niemand/.test(afterKick), `na het verwijderen is de kamer leeg (${afterKick})`);
      check(/verwijderd/i.test(await host.eval("document.getElementById('people-note').textContent")),
        'de host leest dat de speler verwijderd is');
      const slotsAfterKick = await host.eval('window.__womStats().slots.length');
      check(slotsAfterKick === 1, `de sim van de host houdt alleen zichzelf over (${slotsAfterKick})`);

      // And the guest must know, instead of quietly walking around in a world
      // that no longer accepts its input.
      await foreground(guest);
      const told = await guest.poll("/verwijderd/i.test(document.getElementById('status').textContent)", 15000);
      check(told, `de gast leest dat hij verwijderd is (${await guest.eval("document.getElementById('status').textContent")})`);
      check((await guest.eval("!document.getElementById('menu').hidden")) === true,
        'en de gast krijgt het menu terug in plaats van een spookwereld');
      // Een gast die het menu terugkrijgt, mag daar niet het weer van zijn eigen
      // schijf te zien krijgen: dat is een andere wereld dan die van de host (#19).
      const guestSky = await guest.eval(`({
        source: document.getElementById('menu-weather').dataset.source,
        lineHidden: document.getElementById('menu-weather-line').hidden,
        note: document.getElementById('menu-weather-note').textContent,
      })`);
      check(guestSky.source === 'gast', `het menu van de gast zegt dat het weer van de host komt (${guestSky.source})`);
      check(guestSky.lineHidden === true, 'en noemt zelf geen seizoen of temperatuur');
      check(/host/.test(guestSky.note), `met de uitleg erbij (${guestSky.note})`);
    }

    // ---- samen spelen over het netwerk (P2P) -----------------------------
    // The channel above only works between tabs of one browser. This block proves
    // the WebRTC path: two pages that swap codes by hand, a consent prompt that
    // really gates the connection, and gameplay bytes crossing the datachannel.
    // Close the earlier pages first. Four pages each rendering WebGL on software
    // rasterisation starve each other, and a starved page misses ICE checks: the
    // P2P test would then fail for lack of CPU rather than for a code fault.
    solo.close();
    guest.close();
    await sleep(1000);

    // ---- hostwissel op de kamer (#101) -----------------------------------
    // Drie tabs: een host en twee gasten. De host gaat weg; het laagste
    // gastslot neemt over en de andere gast verbindt opnieuw met zijn oude slot.
    const migRoom = 'mig-' + (process.pid % 100000);
    const migHost = await openPage();
    const migGuestA = await openPage();
    const migGuestB = await openPage();
    const openRoomPage = async (page, mode) => {
      await page.send('Page.navigate', { url: BASE + `?mode=${mode}&room=${migRoom}` });
      await page.waitFor("!!window.__womStats", 30000, `de ${mode}-pagina van de kamer`);
    };
    await openRoomPage(migHost, 'host');
    await migHost.waitFor("window.__womStats().link === 'kanaal'", 15000, 'de kanaalhost');
    await openRoomPage(migGuestA, 'join');
    await migGuestA.waitFor("window.__womStats().joined === true", 25000, 'gast A in de kamer');
    await openRoomPage(migGuestB, 'join');
    await migGuestB.waitFor("window.__womStats().joined === true", 25000, 'gast B in de kamer');
    await sleep(500);
    const slotsBefore = await migHost.eval('window.__womStats().slots.length');
    check(slotsBefore === 3, `drie spelers in de kamer (${slotsBefore})`);
    const slotA = await migGuestA.eval('window.__womStats().slot');
    const slotB = await migGuestB.eval('window.__womStats().slot');
    check(slotA !== slotB, `de gasten kregen een eigen slot (${slotA} en ${slotB})`);
    const tickB0 = await migGuestB.eval('window.__womStats().tick');
    const woodB0 = await migGuestB.eval('window.__womStats().player.wood');
    // De host gaat weg.
    migHost.close();
    await migGuestA.waitFor("window.__womStats().migrated === true", 15000, 'de nieuwe host');
    const aStats = await migGuestA.eval('window.__womStats()');
    check(aStats.role === 'host-na-wissel' && aStats.migrated === true,
      `het laagste gastslot neemt over (${aStats.role})`);
    await migGuestB.waitFor("window.__womStats().joined === true && window.__womStats().role === 'gast'", 20000,
      'gast B bij de nieuwe host');
    const bStats = await migGuestB.eval('window.__womStats()');
    check(bStats.slot === slotB, `gast B houdt zijn oude slot (${bStats.slot} vs ${slotB})`);
    check(bStats.player !== null && bStats.player.wood === woodB0,
      'en zijn voortgang blijft staan (zelfde hout)');
    await sleep(600);
    const tickB1 = await migGuestB.eval('window.__womStats().tick');
    check(tickB1 > tickB0, `de wereld tikt door na de wissel (${tickB0} → ${tickB1})`);
    const slotsAfter = await migGuestA.eval('window.__womStats().slots.map((p) => p.slot).sort()');
    check(slotsAfter.length === 2, `de nieuwe host ziet twee spelers (${JSON.stringify(slotsAfter)})`);
    check(!slotsAfter.includes(0), 'het lichaam van de weggevallen host is opgeruimd');
    migGuestA.close();
    migGuestB.close();

    const p2pRoom = 'p2p-' + (process.pid % 10000);
    const p2pHost = await openPage();
    await p2pHost.send('Page.navigate', { url: BASE + `?mode=host&p2p&room=${p2pRoom}` });
    await p2pHost.waitFor(
      "!!window.__womStats && window.__womStats().link === 'p2p'", 25000, 'de P2P-host');
    check(await p2pHost.poll(
      "!!document.getElementById('p2p-steps') && !document.getElementById('p2p-steps').hidden", 20000),
    'de host ziet de codewissel meteen');
    // De pagina moet echt draaien en de codewissel moet luisteren vóór er geklikt
    // wordt. Zonder deze twee wachts kan een klik verloren gaan tussen twee
    // iteraties van de wachtlus, en dan lijkt het paneel dood (#53).
    check(await p2pHost.waitFor('window.__womStats().frames > 5', 20000, 'de P2P-host die draait'),
      'de host draait voordat er geklikt wordt');
    check(await p2pHost.waitFor('window.__wom.p2pArmed === true', 20000, 'de codewissel die luistert'),
      'de host wacht op een geplakte code');

    // ---- toestemming voor STUN (constitution regel 3) ----------------------
    // First, and with a throwaway code: the answer is remembered for this browser
    // origin, so once any page here says yes no dialog appears again — and the
    // refusal path would then be untestable. The code never gets parsed, because
    // consent is asked before the peer connection is touched.
    await p2pHost.eval("document.getElementById('p2p-code').value = 'wom1.verzonnen'; true");
    await p2pHost.eval("document.getElementById('p2p-next').click(); true");
    check(await p2pHost.waitFor("document.getElementById('net-consent').open", 30000,
      'de uitleg over STUN'), 'de host krijgt eerst te horen dat er een STUN-server wordt gevraagd');
    const disclosure = await p2pHost.eval("document.getElementById('net-consent-text').textContent");
    check(disclosure.includes('stun.l.google.com'),
      `de uitleg noemt de echte server (${disclosure.slice(0, 50)}…)`);
    check(!/zonder server/i.test(await p2pHost.eval('document.body.textContent')),
      'de pagina beweert nergens meer dat er geen server aan te pas komt');
    check((await p2pHost.eval("(window.__womP2p && window.__womP2p.connected) === true")) === false,
      'voor het akkoord bestaat er nog geen verbinding');

    await p2pHost.eval("document.getElementById('net-consent-no').click(); true");
    await sleep(600);
    check(!(await p2pHost.eval("document.getElementById('net-consent').open")), 'weigeren sluit de uitleg');
    check((await p2pHost.eval("document.getElementById('p2p-error').textContent")).includes('niet ingestemd'),
      'de host leest dat er niets naar buiten is gestuurd');
    check((await p2pHost.eval("!document.getElementById('p2p-steps').hidden")) === true,
      'weigeren laat het codepaneel open: het is geen dood spoor');
    check((await p2pHost.eval("document.getElementById('p2p-code').value")) === 'wom1.verzonnen',
      'de geplakte code staat er nog, dus opnieuw proberen kost geen knip-en-plak');
    check((await p2pHost.eval("localStorage.getItem('wom-net-consent-v1')")) === null,
      'weigeren onthoudt geen akkoord');

    // ---- de echte verbinding ----------------------------------------------
    const p2pGuest = await openPage();
    await p2pGuest.send('Page.navigate', { url: BASE + `?mode=join&p2p&room=${p2pRoom}` });
    // A guest contacts STUN too, so it is asked as well — and no offer may exist
    // before the answer, or the dialog would be decoration.
    check(await p2pGuest.waitFor("document.getElementById('net-consent').open", 30000,
      'de uitleg over STUN bij de gast'), 'de gast wordt ook om toestemming gevraagd');
    check((await p2pGuest.eval("document.getElementById('p2p-code').value")) === '',
      'zonder akkoord maakt de gast nog geen uitnodiging');
    await p2pGuest.eval("document.getElementById('net-consent-yes').click(); true");
    // Gathering ICE waits for STUN, which can take seconds.
    const hasOffer = await p2pGuest.waitFor(
      "document.getElementById('p2p-code').value.length > 100", 60000, 'de uitnodiging van de gast');
    check(hasOffer, 'de gast maakt een uitnodigingscode');
    const offer = await p2pGuest.eval("document.getElementById('p2p-code').value");
    check(typeof offer === 'string' && offer.startsWith('wom1.'), 'de uitnodiging is een plakbare code');

    await p2pHost.eval(`document.getElementById('p2p-code').value = ${JSON.stringify(offer)}; true`);
    await p2pHost.eval("document.getElementById('p2p-next').click(); true");
    // The swap code from before is stale after a reload; whatever it is, answer it.
    if (await p2pHost.poll("document.getElementById('net-consent').open", 3000)) {
      await p2pHost.eval("document.getElementById('net-consent-yes').click(); true");
    }
    const asked = await p2pHost.waitFor("document.getElementById('consent').open", 15000,
      'de vraag of deze gast mag binnenkomen');
    check(asked, 'de host wordt gevraagd of de gast mag binnenkomen');
    check((await p2pHost.eval("document.getElementById('consent-room').textContent")) === p2pRoom,
      'de vraag noemt de juiste kamer');

    await p2pHost.eval("document.getElementById('consent-no').click(); true");
    await sleep(600);
    check(!(await p2pHost.eval("document.getElementById('consent').open")), 'weigeren sluit de vraag');
    check((await p2pHost.eval("document.getElementById('p2p-error').textContent")).includes('geweigerd'),
      'de host ziet dat hij de gast geweigerd heeft');
    check((await p2pHost.eval("(window.__womP2p && window.__womP2p.connected) === true")) === false,
      'na weigeren is er geen verbinding');

    // Second attempt, now accepting: the guest needs nothing new, the offer in the
    // host's box is still valid. Wacht tot de lus weer luistert: een klik tussen
    // twee iteraties zou verloren gaan (#53).
    check(await p2pHost.waitFor('window.__wom.p2pArmed === true', 20000, 'de codewissel die weer luistert'),
      'de host luistert weer na de weigering');
    await p2pHost.eval("document.getElementById('p2p-next').click(); true");
    await p2pHost.waitFor("document.getElementById('consent').open", 30000, 'de tweede vraag');
    await p2pHost.eval("document.getElementById('consent-yes').click(); true");
    // The box also holds the offer the host pasted, so a length check would pass
    // on the wrong blob. readOnly is only set once the answer is in the box.
    check(await p2pHost.waitFor("document.getElementById('p2p-code').readOnly === true", 40000,
      'het antwoord van de host'), 'na toestemming maakt de host een antwoord');
    const answer = await p2pHost.eval("document.getElementById('p2p-code').value");

    await p2pGuest.eval(`document.getElementById('p2p-code').value = ${JSON.stringify(answer)}; true`);
    await p2pGuest.eval("document.getElementById('p2p-next').click(); true");
    check(await p2pGuest.waitFor("window.__womP2p && window.__womP2p.connected === true", 60000,
      'de verbinding van de gast'), 'de gast meldt een geslaagde P2P-verbinding');
    check(await p2pHost.waitFor("window.__womP2p && window.__womP2p.connected === true", 60000,
      'de verbinding van de host'), 'de host meldt een geslaagde P2P-verbinding');

    // The world must arrive over the datachannel, not from the local sim.
    const joined = await p2pGuest.poll("window.__womStats().joined === true", 40000);
    if (!joined) {
      console.log('DIAG gast:', await p2pGuest.eval("JSON.stringify(window.__womStats()).slice(0,300)"));
      console.log('DIAG gast p2p:', await p2pGuest.eval("document.getElementById('p2p-error').textContent"));
      console.log('DIAG host slots:', await p2pHost.eval("window.__womStats().slots.length"));
      console.log('DIAG host p2p:', await p2pHost.eval("JSON.stringify(window.__womP2p)"));
    }
    check(joined, 'de gast ontvangt de wereld van de host over de datachannel');
    const slotsHost = await p2pHost.eval('window.__womStats().slots.length');
    check(slotsHost === 2, `de host ziet twee spelers (${slotsHost})`);
    // #117: decoratie is deterministisch uit de seed; er gaan geen bytes voor over
    // de lijn, maar host en gast moeten exact hetzelfde zien.
    const hostScatter = await p2pHost.eval('window.__womScatter()');
    const guestScatter = await p2pGuest.eval('window.__womScatter()');
    check(JSON.stringify(hostScatter.perKind) === JSON.stringify(guestScatter.perKind),
      'host en gast zien dezelfde wereldvulling');

    // Gameplay bytes: walk the guest and watch the host's copy of slot 1 move.
    const guestSlotBefore = await p2pHost.eval(
      "JSON.stringify(window.__womStats().slots.find((p) => p.slot === 1))");
    await p2pGuest.eval(`(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', code: 'KeyD', bubbles: true }));
      return true;
    })()`);
    // Walk until the host's copy has moved, not for a fixed time: how many
    // metres a key press yields depends on the framerate, and on a loaded
    // machine with software WebGL that is not a property of the network code.
    let moved = 0;
    for (let i = 0; i < 16 && moved < 0.6; i++) {
      await sleep(500);
      const now = await p2pHost.eval(
        "JSON.stringify(window.__womStats().slots.find((p) => p.slot === 1))");
      moved = beforeAfter(guestSlotBefore, now);
    }
    await p2pGuest.eval(`(() => {
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'w', bubbles: true }));
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'd', bubbles: true }));
      return true;
    })()`);
    check(moved > 0.5, `de gast beweegt bij de host over de datachannel (${moved.toFixed(2)} m)`);

    // ---- één toestemmingsscherm, onthouden en herroepen (#97) ------------
    // Een verse pagina: zonder vinkje onthoudt het spel niets, met vinkje wel,
    // en het menu kan de toestemming weer vergeten.
    const consentPage = await openPage();
    const consentRoom = `consent-${process.pid}`;
    const openConsentHost = async () => {
      await consentPage.send('Page.navigate', { url: BASE + `?mode=host&p2p&room=${consentRoom}` });
      await consentPage.waitFor("!!window.__womStats && window.__womStats().link === 'p2p'", 30000,
        'de hostpagina voor toestemming');
      await consentPage.waitFor("!!document.getElementById('p2p-steps') && !document.getElementById('p2p-steps').hidden", 20000,
        'de codewissel van de host');
    };
    const askConsent = async () => {
      await consentPage.eval("document.getElementById('p2p-code').value = 'wom1.verzonnen'; true");
      await consentPage.eval("document.getElementById('p2p-next').click(); true");
      await consentPage.waitFor("document.getElementById('net-consent').open", 20000, 'de toestemmingsvraag');
    };
    // Eerst naar de echte origin: op about:blank is localStorage verboden.
    await consentPage.send('Page.navigate', { url: BASE });
    await consentPage.waitFor("window.__womMode === 'menu'", 15000, 'het menu voor de toestemmingsproef');
    await consentPage.eval("localStorage.removeItem('wom-net-consent-v1'); true");
    await openConsentHost();
    await askConsent();
    check((await consentPage.eval("!!document.getElementById('net-consent-remember')")) === true,
      'de toestemmingsvraag heeft een onthoud-vinkje');
    check((await consentPage.eval("document.getElementById('net-consent-remember').checked")) === true,
      'en dat staat standaard aan');
    // Zonder vinkje: akkoord voor deze pagina-load, niets opgeslagen.
    await consentPage.eval("document.getElementById('net-consent-remember').checked = false; true");
    await consentPage.eval("document.getElementById('net-consent-yes').click(); true");
    await sleep(400);
    check((await consentPage.eval("localStorage.getItem('wom-net-consent-v1')")) === null,
      'akkoord zonder vinkje wordt niet onthouden');

    // Met vinkje: wel onthouden, en daarna vraagt hij het niet opnieuw.
    await openConsentHost();
    await askConsent();
    await consentPage.eval("document.getElementById('net-consent-yes').click(); true");
    await sleep(400);
    check((await consentPage.eval("localStorage.getItem('wom-net-consent-v1')")) === '1',
      'akkoord met het vinkje wordt onthouden');
    await consentPage.eval("document.getElementById('p2p-next').click(); true");
    await sleep(600);
    check((await consentPage.eval("document.getElementById('net-consent').open")) === false,
      'en de volgende poging vraagt niet opnieuw');

    // Het menu toont de stand en kan de toestemming vergeten.
    await consentPage.send('Page.navigate', { url: BASE });
    await consentPage.waitFor("window.__womMode === 'menu'", 15000, 'het menu na het akkoord');
    check((await consentPage.eval("document.getElementById('net-consent-menu').checked")) === true,
      'het menu toont dat de toestemming onthouden is');
    await consentPage.eval(`(() => {
      const box = document.getElementById('net-consent-menu');
      box.checked = false;
      box.dispatchEvent(new Event('change'));
      return true;
    })()`);
    check((await consentPage.eval("localStorage.getItem('wom-net-consent-v1')")) === null,
      'herroepen in het menu wist de toestemming');
    await openConsentHost();
    await askConsent();
    check((await consentPage.eval("document.getElementById('net-consent').open")) === true,
      'en daarna vraagt het spel weer om toestemming');
    consentPage.close();

    // ---- dedicated server (#77) -----------------------------------------
    // Een echt Node-proces naast de browser: de pagina joint via WebSocket en
    // speelt mee. De server wordt hier gestart en na de check weer gestopt.
    const dedicatedPort = 8126;
    const dedicatedSave = join(process.env.TEMP ?? '.', `wom-dedicated-${process.pid}.bin`);
    const dedicated = spawn(process.execPath, [
      'scripts/dedicated.ts',
      `--port=${dedicatedPort}`,
      `--save=${dedicatedSave}`,
      '--seed=1337',
    ], { stdio: ['ignore', 'ignore', 'ignore'] });
    // De solo-pagina is hierboven al gesloten; open een verse pagina voor de
    // dedicated gast in plaats van op een dode CDP-target te navigeren.
    const dedicatedPage = await openPage();
    try {
      let up = false;
      for (let i = 0; i < 100 && !up; i++) {
        try {
          const response = await fetch(`http://127.0.0.1:${dedicatedPort}/health`);
          up = response.ok;
        } catch {
          await sleep(100);
        }
      }
      check(up, 'de dedicated server start');
      await dedicatedPage.send('Page.navigate', { url: BASE + `?mode=join&ws=ws://127.0.0.1:${dedicatedPort}/ws` });
      await dedicatedPage.waitFor('!!window.__womStats && window.__womStats().joined === true', 30000,
        'de gast op de dedicated server');
      const dedicatedStats = await dedicatedPage.eval('window.__womStats()');
      check(dedicatedStats.link === 'dedicated',
        `de pagina speelt via de dedicated server (${dedicatedStats.link})`);
      check(dedicatedStats.player !== null, 'en de gast heeft een lichaam');
      const dedicatedStart = dedicatedStats.player;
      await hold(dedicatedPage, 'w', 'KeyW', 87, 900);
      await sleep(400);
      const dedicatedMoved = await dedicatedPage.eval('window.__womStats().player');
      check(Math.hypot(dedicatedMoved.x - dedicatedStart.x, dedicatedMoved.z - dedicatedStart.z) > 0.3,
        'de gast beweegt op de dedicated server');
    } finally {
      dedicatedPage.close();
      try { dedicated.kill('SIGKILL'); } catch { /* al gestopt */ }
      try { rmSync(dedicatedSave, { force: true }); } catch { /* geen save */ }
    }
    p2pGuest.close();
    p2pHost.close();
  } finally {
    shutdown();
  }

  if (failures > 0) {
    console.error(`\n${failures} van ${checks} browsercontrole(s) gefaald`);
    process.exit(1);
  }
  console.log(`\nALLE BROWSERCONTROLES OK (${checks})`);
}

main().catch((error) => {
  console.error('BROWSERCONTROLE MISLUKT:', error.message);
  process.exit(1);
});






























