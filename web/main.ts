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

import { WorldHost } from '../engine/host.ts';
import { InputState } from '../engine/input.ts';
import { SaveStore } from '../engine/save.ts';
import { a11yFromPreferences, applyA11y, devReadout, wantsDevOverlay } from './devtools.ts';
import { getFlag, hasFlag } from '../engine/devflags.ts';
import { ChannelTransport, HANDSHAKE_TIMEOUT_MS, MIN_ROOM_LENGTH, hostFromOffer, makeGuestOffer, withTimeout } from '../net/webrtc.ts';
import type { RtcPeer } from '../net/webrtc.ts';
import type { Transport } from '../contracts/transport.ts';
import { createRtcPeer, describeRtcError, webrtcSupported } from './webrtc-rtc.ts';
import { clearNetConsent, grantNetConsent, hasNetConsent, netDisclosureText, NET_CONSENT_KEY } from './net-consent.ts';
import { loadOnlineChoice, onlineAllowed, saveOnlineChoice, type OnlineChoice } from './online-choice.ts';
import { loadLookSettings, lookDelta, saveLookSettings } from './look-settings.ts';
import { HOST_LOST_MS, announceTakeover, electHost, watchTakeover } from './host-migration.ts';
import { initialViewState, nextViewLevel, viewSpec } from '../game/view-distance.ts';
import { workerMesher, type TerrainMesher } from '../game/terrain-mesh.ts';
import {
  TOUCH_BUTTONS, applyStick, loadBindings, pollGamepad, rebindKey, releaseTouch, saveBindings,
  stickVector,
} from './input-sources.ts';
import { connectWebSocket } from '../net/ws-client.ts';
import { SAVE_MIGRATIONS, SAVE_VERSION, browserStorage, bytesToBase64, loadInto, savedTick } from './save-game.ts';
import { createRenderBackend } from './render-three.ts';
import { AudioMixer } from '../engine/audio.ts';
import { CueWatcher } from '../game/cues.ts';
import { createAudioSink, type AudioSink } from './audio-web.ts';
import type { Storage } from '../engine/save.ts';
import { loadAudio, saveAudio } from './audio-settings.ts';
import { GUEST_WEATHER_NOTE, ownerSky, liveSky, type MenuSky } from './menu-weather.ts';
import { WetGround } from './wet-ground.ts';
import { skyLookAt } from '../game/sun.ts';
import {
  PARTICLE_LEVELS, loadParticles, particleScale, saveParticles, type ParticleLevel,
} from './particles-setting.ts';
import { GameWorld } from '../game/world-game.ts';
import { COLD_LIGHT, Season, WeatherKind, describeWeather, needExplanation, precipitationOf, slipExplanation, slipperiness, type WeatherState } from '../game/weather.ts';
import { describeSupply } from './nav.ts';
import { FIXED_DT, Input, TerrainSim, encodeInput } from '../game/sim.ts';
import type { PlayerState } from '../game/state.ts';
import { PlantKind } from '../game/state.ts';
import { plantCapacity } from '../game/plants.ts';
import { HOTBAR, HOTBAR_SLOTS, hotbarLine } from '../game/items.ts';
import { HINT_RANGE_M, collectInteractions, displayKey, nearestInteraction } from './prompts.ts';
import { hidePrompt, paintHotbar, paintPrompt, promptView, uiSnapshot } from './hud.ts';
import { HostSession, GuestSession } from '../net/session.ts';
import { hostRoom, joinRoom } from './transport-channel.ts';
import { kickedNotice, kickNotice, participantRows, participantsSummary } from './participants.ts';
import { WATER_LEVEL } from '../game/terrain-data.ts';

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
const hudWetFill = document.getElementById('wet-fill') as HTMLElement;
const hudWet = document.getElementById('wet') as HTMLElement;
const hudHealth = document.getElementById('health') as HTMLElement;
const hudHunger = document.getElementById('hunger') as HTMLElement;
const hudThirst = document.getElementById('thirst') as HTMLElement;
const hudStatus = document.getElementById('status') as HTMLElement;
const hudWeather = document.getElementById('weather') as HTMLElement;
const hudWhy = document.getElementById('why') as HTMLElement;
const hudDeaths = document.getElementById('deaths') as HTMLElement;
const meterHealth = document.getElementById('health-meter') as HTMLElement;
const meterHunger = document.getElementById('hunger-meter') as HTMLElement;
const meterThirst = document.getElementById('thirst-meter') as HTMLElement;
const meterWet = document.getElementById('wet-meter') as HTMLElement;
const hudNav = document.getElementById('nav') as HTMLElement;
const menu = document.getElementById('menu') as HTMLElement;
const roomInput = document.getElementById('room') as HTMLInputElement;
const errorBox = document.getElementById('error') as HTMLElement;

/**
 * What the world prompt (#116) showed on the last frame. The dev hook reads this
 * so a browser check sees exactly what is on screen; `visible` is false while
 * nothing is in reach or the anchor is behind the camera.
 */
interface PromptState {
  visible: boolean;
  id: string | null;
  label: string;
  key: string;
  secondaries: Array<{ label: string; key: string }>;
  actionable: boolean;
  distance: number;
  opacity: number;
}

const EMPTY_PROMPT: PromptState = {
  visible: false, id: null, label: '', key: '', secondaries: [], actionable: false, distance: 0, opacity: 0,
};
let promptState: PromptState = { ...EMPTY_PROMPT, secondaries: [] };

/** Dev hook (#116): the prompt that is on screen right now, for the browser check. */
(window as any).__womPrompt = () => ({
  ...promptState,
  secondaries: promptState.secondaries.map((secondary) => ({ ...secondary })),
});

/**
 * Dev hook (#115): the active design tokens, the computed material of the HUD,
 * the menu and a prompt chip, and the hotbar state. Defined before `start()` so
 * it also answers while the menu is still up.
 */
(window as any).__womUi = () => uiSnapshot(document);
/** Dev-hook (#168): de actieve kijkvoorkeuren. */
(window as any).__womLookSettings = () => ({ ...lookSettings });

// Accessibility first: a player who asked their system for less motion should
// not see a single eased frame before the setting kicks in.
const reducedMotionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
const a11y = a11yFromPreferences(reducedMotionQuery?.matches === true);
applyA11y(document.documentElement, a11y);

const SLOT_LOCAL = 0;
const SLOT_GUEST = 1;
const SEED = 1337;
/** #168: kijkvoorkeuren; het menu en de spellus delen deze stand. */
let lookSettings = loadLookSettings(browserStorage());
/** Akkoord zonder onthouden: geldt alleen voor deze pagina-load (#97). */
let netConsentThisLoad = false;

function readParams(): { mode: Mode; room: string; p2p: boolean; ws: string | null } {
  const params = new URLSearchParams(location.search);
  const mode = params.get('mode');
  const room = params.get('room') ?? '';
  // `p2p` picks the WebRTC transport instead of the same-browser channel. Two
  // players in one browser use the channel; two players on different machines
  // must use WebRTC, so this is a choice, not a setting.
  const p2p = params.has('p2p');
  // #77: met ws joint de gast een dedicated server in plaats van een tab.
  const wsParam = params.get('ws');
  const ws = wsParam && wsParam.startsWith('ws') ? wsParam : null;
  if (mode === 'host') return { mode: 'host', room: room || 'demo', p2p, ws };
  if (mode === 'join') return { mode: 'join', room, p2p, ws };
  if (mode === 'solo') return { mode: 'solo', room, p2p, ws };
  return { mode: 'menu', room, p2p, ws };
}

/**
 * Repaints the menu's sky for a world that is already running (#19). Set by
 * start() once a sim exists; null in the menu-only modes, where the menu was
 * painted on the saved tick and Escape cannot open it over a live world.
 */
let refreshMenuSky: (() => void) | null = null;

/** The sim the menu is covering, if any: a guest's copy is the host's world. */
let liveSim: { weather: WeatherState } | null = null;

/**
 * Show which world the player is about to enter, in the menu (#19).
 *
 * The line comes from menu-weather.ts, which uses the HUD's own functions on the
 * saved tick; this function only puts it on screen.
 */
function paintMenuWeather(saves: SaveStore): void {
  const tick = savedTick(saves);
  paintSky(ownerSky(SEED, tick ?? 0, tick !== null ? 'save' : 'nieuw'));
}

/**
 * The menu over a world that is already running (Escape). The weather comes from
 * that sim, not from the save and not from this page's seed: a guest sees the
 * host's sky, which is the only one it is actually standing in (#19).
 */
function paintLiveWeather(): void {
  if (!liveSim) return;
  paintSky(liveSky(liveSim.weather));
}

/** Put one sky on the menu, hiding whatever the previous one left behind. */
function paintSky(sky: MenuSky): void {
  const box = document.getElementById('menu-weather');
  const lineEl = document.getElementById('menu-weather-line');
  const whyEl = document.getElementById('menu-weather-why');
  const noteEl = document.getElementById('menu-weather-note');
  if (!box || !lineEl || !whyEl || !noteEl) return;

  lineEl.textContent = sky.line;
  lineEl.hidden = false;
  // The same explanation the HUD shows (#18), on its own line: repeating it under
  // a line that already contains it would read as a stutter.
  whyEl.textContent = sky.why ?? '';
  whyEl.hidden = sky.why === null;
  noteEl.textContent = sky.note;
  box.hidden = false;
  box.dataset.source = sky.source;
  (window as any).__womMenuWeather = { line: sky.line, why: sky.why, source: sky.source };
}

/**
 * The menu over a guest's session: the world, and with it the weather, belongs to
 * the host. Say that instead of naming a season from the guest's own save, which
 * is a different world (#19).
 */
function paintGuestWeather(): void {
  const box = document.getElementById('menu-weather');
  const lineEl = document.getElementById('menu-weather-line');
  const whyEl = document.getElementById('menu-weather-why');
  const noteEl = document.getElementById('menu-weather-note');
  if (!box || !lineEl || !whyEl || !noteEl) return;
  lineEl.hidden = true;
  whyEl.hidden = true;
  noteEl.textContent = GUEST_WEATHER_NOTE;
  box.hidden = false;
  box.dataset.source = 'gast';
  (window as any).__womMenuWeather = { line: null, why: null, source: 'gast' };
}

/**
 * The menu's particle select (#20). Returns nothing useful: the caller owns the
 * current level, because it also has to reach the renderer once that exists.
 * A player who picks a level in the menu before starting gets it applied when the
 * page starts the session; a player who opens the menu with Escape gets it applied
 * live, through `onChange`.
 */
function wireParticleSelect(storage: Storage, initial: ParticleLevel, onChange: (level: ParticleLevel) => void): void {
  const select = document.getElementById('particles') as HTMLSelectElement | null;
  if (!select) return;
  let current = initial;
  select.value = current;
  select.addEventListener('change', () => {
    const picked = select.value;
    if (!(PARTICLE_LEVELS as readonly string[]).includes(picked)) {
      // A value the renderer does not know must never reach the maths.
      select.value = current;
      return;
    }
    current = picked as ParticleLevel;
    saveParticles(storage, current);
    onChange(current);
  });
}

async function start(): Promise<void> {
  // A save is a versioned envelope, not raw bytes: without a version there is no
  // way to ever change the state format without losing every existing world. The
  // key is unchanged so the saves written by the previous raw-btoa scheme are
  // found and discarded as unreadable instead of breaking the start-up.
  const saves = new SaveStore(browserStorage(), 'wom-save-v1', SAVE_VERSION, SAVE_MIGRATIONS);

  const config = readParams();
  // Set before anything else so the current mode is always observable, also
  // while the page is still loading (used by scripts/browser-check.mjs).
  (window as any).__womMode = config.mode;
  if (config.mode === 'menu') {
    menu.hidden = false;
    hudStatus.textContent = 'Kies een modus.';
    paintMenuWeather(saves);
    // Nothing renders yet, so the choice only has to be remembered; the next
    // start reads it back. Wiring it here still matters: otherwise picking a
    // level before playing would silently do nothing at all.
    wireParticleSelect(browserStorage(), loadParticles(browserStorage()), () => {});
    return;
  }
  if (config.mode === 'join' && !config.room && !config.ws) {
    menu.hidden = false;
    hudStatus.textContent = 'Vul een kamercode in om mee te doen.';
    paintMenuWeather(saves);
    wireParticleSelect(browserStorage(), loadParticles(browserStorage()), () => {});
    return;
  }

  const backend = createRenderBackend(GameWorld.palette());
  backend.mount(canvas);
  backend.resize(window.innerWidth, window.innerHeight);

  // Precipitation budget (#20). Applied before the first frame, so a machine that
  // cannot afford the rain never draws one full storm just to find out. The level
  // is a property of this machine and this player; it is never saved into the
  // world and never sent to anybody.
  const particleStorage = browserStorage();
  let particleLevel = loadParticles(particleStorage);
  backend.setParticleScale(particleScale(particleLevel));

  // Solo and host own the sim; a guest starts from a copy and receives the real
  // world from the host before it renders anything.
  const sim = new TerrainSim({ seed: SEED });

  // Bindings are per player and persisted, so a rebinding survives a reload.
  // Kept next to the InputState because the prompt chips name the same keys
  // (#116): one source, so a rebind changes the chip and the button together.
  const bindings = loadBindings(browserStorage());
  const input = new InputState(bindings);
  // The prompt layer is optional markup; without it the game still runs.
  const promptEls = promptView(document);

  // Audio: the mixer is pure and the sink is the only browser-aware part. The
  // mixer starts from the stored settings, so a muted game stays muted.
  const audioStorage = browserStorage();
  const mixer = new AudioMixer({ ...loadAudio(audioStorage), maxPerFrame: 6 });
  const sink = createAudioSink();
  const cues = new CueWatcher();
  // One watcher per remote player, keyed by slot: a burst of movements on the
  // host must not be replayed as a single giant step when a guest looks away.
  const remoteCues = new Map<number, CueWatcher>();
  let lastCueAt = 0;

  let yaw = 0;
  let pitch = -0.1;
  /** Gekozen hotbar-vak (#70); cijfertoetsen kiezen, de Vak-knop fietst. */
  let hotbarSlot = 0;
  /** Muur-modus (#67): Shift ingedrukt of de Muur-knop aan. */
  let shiftHeld = false;
  let wallToggle = false;
  let guestSession: GuestSession | null = null;
  // #101: een gast merkt aan de snapshots dat de host weg is en neemt dan als
  // laagste gastslot over (of verbindt opnieuw met de nieuwe host).
  let lastSnapshotAt = 0;
  let promoted = false;
  let guestLinkDispose: (() => void) | null = null;
  let stopTakeoverWatch: (() => void) | null = null;
  /** Een gast die na het wegvallen van de host al een keer opnieuw verbond. */
  let rejoinedAfterLoss = false;
  /** Set once the end-of-session notice has been shown, so it is not re-shown per frame. */
  let endedTold = false;
  let hostSession: HostSession | null = null;
  let localSlot = SLOT_LOCAL;
  // How the two sides reach each other. Same-browser play uses the channel; two
  // machines need WebRTC, and a WebRTC link only exists after the players have
  // swapped codes, so connecting is a separate step from starting the game.
  const linkKind: 'kanaal' | 'p2p' | 'dedicated' = config.ws ? 'dedicated' : config.p2p ? 'p2p' : 'kanaal';
  /** Set while a P2P handshake is in progress; null once connected or aborted. */
  let pendingHandshake: (() => void) | null = null;
  // Declared before use: a P2P guest is created after the world exists, and the
  // closure below must see the final binding, not a narrowed `null`.
  let worldRef: GameWorld | null = null;

  const adoptGuest = (transport: Transport, dispose: () => void, preferredSlot = -1): void => {
    const session = new GuestSession(transport, () => 0.5, `guest-${Date.now() % 1e6}`, sim, preferredSlot);
    guestSession = session;
    guestLinkDispose = dispose;
    const stamp = (bytes: Uint8Array): void => {
      lastSnapshotAt = performance.now();
      worldRef?.feedSnapshot(bytes);
    };
    session.onSnapshot = stamp;
    // The host decides which slot a guest gets; SLOT_GUEST is only what we ask
    // for. Following the assignment keeps the camera on the right body. Na een
    // hostwissel (#101) houdt de gast zijn oude slot tot de WELCOME er is:
    // anders ziet hij zichzelf even als laagste gast en wordt hij onterecht host.
    localSlot = preferredSlot >= 0 ? preferredSlot : SLOT_GUEST;
    (window as any).__womClose = dispose;
  };

  /**
   * Als gast op de kamer verbinden (#101). Een eigen link-id per tab: met een
   * vaste id zouden twee gasten elkaars berichten krijgen en kon er maar één
   * meespelen. `preferredSlot` vraagt na een hostwissel het oude lichaam terug.
   */
  const joinAsChannelGuest = (preferredSlot = -1): void => {
    guestLinkDispose?.();
    const linkId = 1 + Math.floor(Math.random() * 0x3fffffff);
    const link = joinRoom(config.room, linkId);
    adoptGuest(link.transport, () => link.dispose(), preferredSlot);
  };

  if (config.mode === 'host') {
    hostSession = new HostSession(sim);
    const session = hostSession;
    if (linkKind === 'p2p') {
      hudStatus.textContent = `Samen spelen — P2P-host van kamer ${config.room}`;
    } else {
      const listener = hostRoom(config.room, (transport) => session.accept(transport));
      hudStatus.textContent = `Samen spelen — host van kamer ${config.room}`;
      (window as any).__womClose = () => listener.close();
    }
  } else if (config.mode === 'join' && linkKind === 'dedicated' && config.ws) {
    // #77: een dedicated server is een host zonder tab. De gast krijgt een
    // gewone Transport (WebSocket) en dezelfde GuestSession als bij P2P.
    const transport = await connectWebSocket(config.ws, SLOT_GUEST);
    adoptGuest(transport, () => transport.close());
    localSlot = SLOT_GUEST;
    hudStatus.textContent = 'Samen spelen — dedicated server';
  } else if (config.mode === 'join' && linkKind === 'p2p') {
    localSlot = SLOT_GUEST;
    hudStatus.textContent = `Samen spelen — P2P-gast in kamer ${config.room}`;
  } else if (config.mode === 'join') {
    joinAsChannelGuest();
    localSlot = SLOT_GUEST;
    hudStatus.textContent = `Samen spelen — gast in kamer ${config.room}`;
  } else {
    hudStatus.textContent = 'Solo';
  }
  menu.hidden = true;
  // #168: zolang de muis niet vergrendeld is, doet rondkijken niets. Zeg dat.
  const lockHint = document.getElementById('lockhint');
  // #101: gasten op de kamer luisteren naar een overname. Wie het laagste
  // gastslot heeft, wordt zelf host; de anderen verbinden opnieuw met hun oude
  // slot, zodat hun lichaam en voortgang blijven staan.
  if (config.mode === 'join' && linkKind === 'kanaal') {
    stopTakeoverWatch = watchTakeover(config.room, (from) => {
      if (!guestSession || promoted || from === localSlot) return;
      hudStatus.textContent = `Samen spelen — de host is weg; slot ${from} neemt over`;
      joinAsChannelGuest(localSlot);
    });
  }
  // Escape brings the menu back over the running world; the sky there has to be
  // the live one, so the menu and the HUD keep saying the same thing (#19).
  liveSim = sim;
  refreshMenuSky = paintLiveWeather;
  wireEscape();
  wireAudio(mixer, sink, audioStorage);
  // The menu comes back on Escape, so a change there has to reach the renderer
  // that is already running (#20) - not only after a reload.
  wireParticleSelect(particleStorage, particleLevel, (level) => {
    particleLevel = level;
    backend.setParticleScale(particleScale(level));
  });

  // Only the owner of the world restores it: a guest's world belongs to the host.
  if (!guestSession) {
    const restored = loadInto(sim, saves);
    if (restored) {
      hudStatus.textContent = `${hudStatus.textContent} — wereld hersteld`;
      // #143: het gekozen hotbarvak hoort bij de speler, niet bij de pagina.
      const restoredPlayer = sim.playerAt(localSlot);
      if (restoredPlayer) hotbarSlot = Math.max(0, Math.min(HOTBAR_SLOTS - 1, restoredPlayer.hotbar));
    }
  }

  paintParticipants(hostSession, config.room ?? '');
  // A guest joining or leaving only shows up in the count, so repaint on a low
  // frequency instead of hooking every kernel event: one second is faster than a
  // human notices and far cheaper than a per-frame DOM write.
  if (hostSession) {
    const session = hostSession;
    setInterval(() => paintParticipants(session, config.room ?? ''), 1000);
  }

  const mesher = terrainMesher();
  const mesherOffloaded = mesher !== null;
  const world = new GameWorld(sim, {
    localSlot,
    interpolate: config.mode === 'join',
    mesher,
  });
  worldRef = world;
  // Through a helper on purpose: inside this scope every assignment to
  // guestSession happens in a closure, so TypeScript narrows the variable to
  // `never` and would reject the call.
  attachSnapshot(guestSession, world);
  // #101: de snapshot-tijd is het teken dat de host nog leeft. De wereld-hook
  // feedt de snapshot; deze wikkel eromheen zet de tijd. Een losse functie met
  // een eigen parametertype, omdat TypeScript `guestSession` in deze scope naar
  // `never` vernauwt (alle toewijzingen gebeuren in closures).
  const stampSnapshots = (session: GuestSession | null): void => {
    if (!session) return;
    const feed = session.onSnapshot;
    session.onSnapshot = (bytes: Uint8Array) => {
      lastSnapshotAt = performance.now();
      // Er komt weer een snapshot: de verbinding leeft, dus een volgende
      // hostwissel mag opnieuw een reconnect proberen (#101).
      rejoinedAfterLoss = false;
      feed?.(bytes);
    };
  };
  stampSnapshots(guestSession);

  // Start the handshake before the world finishes building. Exchanging codes is
  // waiting on a human, and a human should not have to wait for a mesh: with the
  // handshake gated behind world.load() a slow first frame delayed the codes.
  if (linkKind === 'p2p') {
    if (config.mode === 'host' && hostSession) {
      const session = hostSession;
      pendingHandshake = wireP2pHost(session, config.room);
    } else if (config.mode === 'join') {
      pendingHandshake = wireP2pGuest((transport, dispose) => adoptGuest(transport, dispose), config.room);
    }
  }

  /**
   * Where the eye is. The runtime asks for it before it updates the world, and
   * the presentation needs it again, so it is derived in one place.
   */
  function eyeNow(): { x: number; y: number; z: number } {
    // Follow the host's slot assignment first: the camera must be on the body the
    // player actually controls, not on the slot we asked for.
    if (guestSession && guestSession.assignedSlot >= 0 && guestSession.assignedSlot !== localSlot) {
      localSlot = guestSession.assignedSlot;
      world.setLocalSlot(localSlot);
      // #143: ook een gast neemt het hotbarvak van zijn lichaam over.
      const own = sim.playerAt(localSlot);
      if (own) hotbarSlot = Math.max(0, Math.min(HOTBAR_SLOTS - 1, own.hotbar));
    }
    const player = sim.playerAt(localSlot);
    return player
      ? { x: player.x / 100, y: player.y / 100, z: player.z / 100 }
      // #118: er is geen vaste rand meer; tot de eerste spawn staat de camera op
      // het oude centrum van het starteiland.
      : { x: 96, y: 14, z: 96 };
  }

  // ---- input plumbing ------------------------------------------------------
  function keyName(event: KeyboardEvent): string {
    return event.key.length === 1 ? event.key.toLowerCase() : event.key;
  }
  window.addEventListener('keydown', (event) => input.setKey(keyName(event), true));
  window.addEventListener('keyup', (event) => input.setKey(keyName(event), false));
  window.addEventListener('keydown', (event) => { if (event.key === 'Shift') shiftHeld = true; });
  window.addEventListener('keyup', (event) => { if (event.key === 'Shift') shiftHeld = false; });
  // De hotbar (#70): cijfertoetsen kiezen een vak. Dit is een keuze, geen
  // beweging, dus hij gaat niet via de bindings maar rechtstreeks naar de staat.
  window.addEventListener('keydown', (event) => {
    if (event.key.length !== 1) return;
    const digit = event.key.charCodeAt(0) - 48;
    // #143: de hotbar heeft HOTBAR_SLOTS vakken; cijfer 5 bestaat niet en mocht
    // de HUD laten afwijken van de sim (die naar 0 maskeert).
    if (digit >= 1 && digit <= HOTBAR_SLOTS) hotbarSlot = digit - 1;
  });

  // ---- gamepad and touch ---------------------------------------------------
  // Both feed the same InputState as the keyboard under namespaced keys, so an
  // action stays bound to every source at once (see web/input-sources.ts).
  const touchEnabled = touchMode(location.search);
  if (touchEnabled) document.documentElement.classList.add('touch-ui');
  const touchRelease = wireTouch(input, touchEnabled);
  // #168: niet elke context mag pointer-lock (een niet-actief document of een\n  // iframe geeft een fout). Dat is geen crash: de kijkhint legt uit wat je\n  // moet doen, en de klik mag niets breken.\n  canvas.addEventListener('click', () => {\n    try {\n      const request = canvas.requestPointerLock() as unknown as Promise<void> | undefined;\n      request?.catch?.(() => {});\n    } catch {\n      // Geen pointer-lock beschikbaar; de hint blijft staan.\n    }\n  });
  document.addEventListener('mousemove', (event) => {
    if (document.pointerLockElement !== canvas) return;
    // #168: de pure functie kent de grenzen en de Y-omkering; hier alleen
    // toepassen, zodat de instellingen unit-getest zijn.
    const delta = lookDelta(event.movementX, event.movementY, lookSettings);
    yaw += delta.yaw;
    pitch = Math.max(-1.4, Math.min(1.4, pitch + delta.pitch));
  });
  window.addEventListener('resize', () => backend.resize(window.innerWidth, window.innerHeight));

  // ---- the loop ------------------------------------------------------------
  // The local player is simulated by whoever owns the sim; a guest only sends
  // input up and reads the state back.
  // Spread first: the P2P panel may already have set `p2pArmed` before this line
  // (it is wired earlier in start()), and a check waits on that flag (#53).
  (window as any).__wom = {
    ...((window as any).__wom ?? {}),
    frames: 0,
    renderables: 0,
    mode: config.mode,
    joined: config.mode !== 'join',
  };
  (window as any).__womStats = () => {
    const player = sim.playerAt(localSlot);
    return {
      mode: config.mode,
      frames: (window as any).__wom.frames,
      renderables: (window as any).__wom.renderables,
      // Prestatie (#54): het gemiddelde van de frame-tijd, gemeten in de
      // present-hook, plus wat er getekend wordt. Alleen een meting, geen poort:
      // een trage machine hoort niet rood te worden van een getal.
      perf: {
        frameMs: Number(frameAvgMs.toFixed(2)),
        renderables: (window as any).__wom.renderables,
        frames: (window as any).__wom.frames,
        // #99: welk zichtniveau de automaat (of de check) koos, en hoeveel
        // chunks er nu getekend worden.
        view: {
          level: forcedViewLevel ?? viewState.level,
          name: viewSpec(forcedViewLevel ?? viewState.level).name,
          forced: forcedViewLevel !== null,
          chunks: world.renderables().filter((r) => r.materialKey === 'terrain').length,
        },
      },
      tick: sim.tick,
      // A guest that has no session yet has NOT joined: reporting true there made
      // a "wait until the guest sees the world" check pass before connecting.
      joined: config.mode === 'join' ? guestSession !== null && guestSession.joined : true,
      // Which path the terrain mesh took: the browser check uses this to prove
      // the worker really is a worker and not a silently accepted fallback.
      mesher: mesherOffloaded ? 'worker' : 'hoofdthread',
      link: linkKind,
      // #101: wie is deze tab, en is de hostwissel hier gebeurd?
      role: guestSession ? 'gast' : promoted ? 'host-na-wissel' : hostSession ? 'host' : 'solo',
      migrated: promoted,
      handshake: pendingHandshake !== null,
      meshes: world.terrainMeshCount,
      // #100: hoeveel mesh-resultaten nog over de frames verdeeld moeten worden.
      meshQueue: world.terrainQueueLength,
      // Het terrein-look (#37): een begrensd aantal driehoeken en het kleurbereik
      // dat de mesh echt draagt, zodat een controle het palet op de pagina kan
      // bewijzen zonder screenshot.
      terrain: (() => {
        // #75: het terrein bestaat uit chunks, elk met een eigen LOD. De check
        // telt ze op, zodat culling en LOD zichtbaar zijn in dezelfde cijfers.
        const meshes = world.renderables().filter((r) => r.materialKey === 'terrain');
        if (meshes.length === 0) return null;
        let triangles = 0;
        let vertices = 0;
        let min = 1;
        let max = 0;
        const lods = new Set<number>();
        for (const mesh of meshes) {
          triangles += mesh.geometry.indices.length / 3;
          vertices += mesh.geometry.positions.length / 3;
          lods.add(mesh.lod);
          const colours = mesh.geometry.colors;
          if (!colours) continue;
          for (let i = 0; i < colours.length; i++) {
            const value = colours[i];
            if (value < min) min = value;
            if (value > max) max = value;
          }
        }
        return {
          triangles,
          vertices,
          chunks: meshes.length,
          lods: [...lods].sort((a, b) => a - b),
          colours: max > 0 ? { min: Number(min.toFixed(3)), max: Number(max.toFixed(3)) } : null,
        };
      })(),
      slots: sim.playerList().map((p) => ({
        slot: p.slot, x: p.x / 100, z: p.z / 100, health: p.health, alive: p.alive,
      })),
      // #101: welk slot deze tab bestuurt (handig bij de hostwissel-check).
      slot: localSlot,
      // #101: voor de check na een hostwissel: luistert deze gast nog, hoe oud
      // is de laatste snapshot en is er al opnieuw verbonden?
      migration: {
        watching: stopTakeoverWatch !== null,
        lastSnapshotMs: Math.round(performance.now() - lastSnapshotAt),
        rejoined: rejoinedAfterLoss,
      },
      player: player
        ? { x: player.x / 100, y: player.y / 100, z: player.z / 100, health: player.health, hunger: player.hunger, thirst: player.thirst, alive: player.alive, wetness: player.wetness, wood: player.wood, tool: player.tool, toolWear: player.toolWear, hotbar: player.hotbar }
        : null,
      // Fires and the wet-clothes line (#27, #28): read from the sim, so a check
      // proves what the player actually feels, not a copy the HUD made up.
      fires: sim.fireStates.map((f) => ({ id: f.id, x: f.x / 100, z: f.z / 100, remainingMs: f.remainingMs })),
      // Which species are in the world (#35). The list, not a count, so a check
      // can prove the two new ones are actually there.
      animalSpecies: sim.animalStates.map((a) => a.species),
      // #71: hoeveel dieren er nu boven de grond hangen (de vogel).
      airborneAnimals: sim.animalStates.filter((a) => a.y > 0).length,
      // #72: het vlees dat de speler draagt.
      meat: player ? player.meat : 0,
      // #72: hoeveel dieren er nog zijn (een jacht laat er een verdwijnen).
      animals: sim.animalStates.length,
      // Planten (#36): soort en eetbaarheid uit dezelfde seizoensregel als het
      // eten, plus wat er getekend is. Zo bewijst een check dat paddenstoelen
      // alleen in de herfst bestaan.
      plants: (() => {
        const weather = sim.weather;
        let mushrooms = 0;
        let edibleMushrooms = 0;
        let trees = 0;
        let saplings = 0;
        for (const plant of sim.bushStates) {
          if (plant.kind === PlantKind.TREE) { trees++; continue; }
          if (plant.kind === PlantKind.SAPLING) { saplings++; continue; }
          if (plant.kind !== PlantKind.MUSHROOM) continue;
          mushrooms++;
          if (plant.berries > 0 && plantCapacity(plant.kind, weather) > 0) edibleMushrooms++;
        }
        return {
          mushrooms,
          edibleMushrooms,
          drawnMushrooms: world.renderables().filter((r) => r.materialKey === 'mushroom').length,
          // #74: bomen en zaailingen in de sim en in beeld.
          trees,
          saplings,
          drawnTrees: world.renderables().filter((r) => r.materialKey === 'tree').length,
          drawnSaplings: world.renderables().filter((r) => r.materialKey === 'sapling').length,
        };
      })(),
      // Proof that the fire reached the drawing and not only the sim (#28).
      drawnFires: world.renderables().filter((r) => r.materialKey === 'fire').length,
      // #76: hoeveel procedurele textures de renderer heeft gemaakt.
      textures: backend.textureCount(),
      // Bouwen (#39): de blokken uit de sim en wat er getekend is.
      blocks: sim.blockStates.length,
      drawnBlocks: world.renderables().filter((r) => r.materialKey.startsWith('block')).length,
      // Waar de blokken staan (#52): een check kan zo de muurcel vinden zonder
      // de coördinaten in de save te hoeven kennen.
      blockCells: sim.blockStates.map((block) => ({ bx: block.bx, bz: block.bz, by: block.by, kind: block.kind })),
      status: player ? sim.statusLine(player.slot) : '',
      // How much fire heat reaches the player (#34), 0..1. Derived, so it proves
      // the distance-and-weather rule on the page and not only in a unit test.
      warmth: player ? Number(sim.warmthAt(player.slot).toFixed(3)) : 0,
      // Beschutting (#40): afgeleid uit de blokken naast de speler, dus host en
      // gast rekenen dezelfde waarde uit.
      shelter: player ? Number(sim.shelterAt(player.slot).toFixed(2)) : 0,
      // What the sky is doing, so a check can prove the weather is visible and
      // that it is derived (not a second source of truth).
      weather: {
        kind: sim.weather.kind,
        season: sim.weather.season,
        precipitation: appliedSky.precipitation,
        intensity: appliedSky.intensity,
        // Proof for #16 and #17: the wetness the ground material actually has,
        // and the sun the renderer was told to place. Both come from the values
        // pushed to the backend, not recomputed a second way.
        wetness: Number(wetGround.wetness.toFixed(3)),
        sunDirection: appliedLook.direction,
        sunColour: appliedLook.colour,
        sunStrength: appliedLook.strength,
        sky: appliedLook.sky,
        // The two lines the HUD shows about the weather (#18/#25), read from the
        // same functions that produce them so a check can prove the player is
        // told *why* the ground is slipping under him.
        why: [needExplanation(sim.weather), slipExplanation(sim.weather)].filter(Boolean).join(' - '),
        slip: Number(slipperiness(sim.weather).toFixed(3)),
      },
    };
  };

  // Proof that the weather effects are *drawn* and that they move: a check can
  // read the buffer without a screenshot, and the numbers come from the same
  // object the GPU uploads (see stepPrecipitation).
  (window as any).__womDrawn = () => backend.drawnPrecipitation();
  /**
   * Dev-hook (#117): de wereldvulling. Aantallen per soort, wat er met de LOD van
   * het terrein getekend wordt, de driehoeken en de eerste ambient-vogel.
   */
  (window as any).__womScatter = () => world.scatterStats();
  /**
   * Proof that a fire in the sim becomes light on screen (#30): the count of
   * lamps with a brightness, next to the fires the sim knows. Both come from the
   * objects that do the work, so a check cannot pass on a stale copy.
   */
  (window as any).__womFireLights = () => ({
    fires: sim.fireStates.length,
    lit: backend.litFireLights(),
    lamps: backend.fireLampCount(),
  });
  /** The live brightness of the strongest lamp, so a check can see the flicker. */
  (window as any).__womFireLightBrightness = () => backend.fireLightBrightness();
  /**
   * Dev hook for the browser check: point the view at a pitch (#51), so a check
   * can prove "look up, place a roof" without faking mouse movement. Same kind
   * of hook as __womStats: for checks, not for gameplay.
   */
  (window as any).__womLook = (pitchRadians: number) => {
    pitch = Math.max(-1.4, Math.min(1.4, pitchRadians));
    return pitch;
  };
  /**
   * Dev-hook (#99): lees of forceer het adaptieve zichtniveau. Zonder argument
   * geeft hij de stand; met een getal forceer je een niveau (voor de check), met
   * null laat je de automaat weer werken.
   */
  (window as any).__womViewDistance = (force?: number | null) => {
    if (force !== undefined) {
      forcedViewLevel = force === null ? null : Math.max(0, Math.min(2, Math.trunc(force)));
      world.setViewLevel(forcedViewLevel ?? viewState.level);
    }
    const level = forcedViewLevel ?? viewState.level;
    return {
      level,
      name: viewSpec(level).name,
      forced: forcedViewLevel !== null,
      frameMs: Number(frameAvgMs.toFixed(2)),
      chunks: world.renderables().filter((r) => r.materialKey === 'terrain').length,
    };
  };
  (window as any).__womPrecip = () => {
    const b = backend.precipitationSample();
    return { count: backend.drawnPrecipitation(), sample: b };
  };
  // The quality knob (#20): what it is set to, and what it costs the renderer.
  (window as any).__womParticles = () => ({
    level: particleLevel,
    scale: particleScale(particleLevel),
    drawn: backend.drawnPrecipitation(),
  });

  const readout = devReadout(location.search);
  /** Only the full `?dev` readout names the chosen prompt; `?perf` stays a meter. */
  const showPromptInDev = hasFlag('dev', location.search);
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
  /**
   * Smoothed frame time (#54), in ms, measured every frame - not only when a
   * dev readout exists. Exponential smoothing keeps the number readable; the
   * raw value flickers too fast to say anything.
   */
  let frameAvgMs = 0;
  /** Adaptief zichtniveau (#99), en een override voor de controle. */
  let viewState = initialViewState();
  let forcedViewLevel: number | null = null;

  /**
   * Turn what the sim did since the last frame into sound. The sim emits no
   * events on purpose (its bytes must match on host and guest), so we compare
   * states: the local player is watched without a position (never attenuated),
   * and every other player is watched with one (fades and pans with distance).
   */
  function pumpAudio(
    player: PlayerState | undefined,
    eye: { x: number; y: number; z: number },
  ): void {
    lastCueAt += FIXED_DT;
    if (player) {
      for (const cue of cues.next(player, null)) mixer.play(cue, eye, yaw, lastCueAt);
    }
    for (const other of sim.playerList()) {
      if (other.slot === localSlot) continue;
      let watcher = remoteCues.get(other.slot);
      if (!watcher) { watcher = new CueWatcher(); remoteCues.set(other.slot, watcher); }
      const at = { x: other.x / 100, y: other.y / 100, z: other.z / 100 };
      for (const cue of watcher.next(other, at)) mixer.play(cue, eye, yaw, lastCueAt);
    }
    sink.play(mixer.drain());
    (window as any).__womAudio = {
      played: sink.played,
      state: sink.state,
      muted: mixer.config.muted,
      volume: mixer.config.volume,
    };
  }

  // The runtime owns the frame order (step → camera → world.update →
  // renderables → present); this game only fills in the hooks. Loading is the
  // runtime's job too, so `start()` is where the world comes alive.
  /**
   * #101: de hostwissel. Elke gast houdt de laatste snapshot; blijft die te lang
   * weg, dan neemt het laagste gastslot over en kondigt dat op de kamer aan.
   * De andere gasten verbinden opnieuw met hun oude slot.
   */
  function maybeTakeOverHost(): void {
    if (config.mode !== 'join' || linkKind !== 'kanaal' || promoted || !guestSession) return;
    // Alleen als de sessie echt verloren is (#101): een tijdelijk uitblijvende
    // snapshot mag geen overname triggeren, en een kick/weigering is definitief.
    if (guestSession.status !== 'lost') return;
    if (performance.now() - lastSnapshotAt < HOST_LOST_MS) return;
    if (!electHost(sim.playerSlots(), localSlot)) return;
    promoted = true;
    stopTakeoverWatch?.();
    stopTakeoverWatch = null;
    guestLinkDispose?.();
    guestLinkDispose = null;
    guestSession = null;
    // De oude host is weg; zijn lichaam hoort niet meer in de wereld.
    sim.removePlayer(0);
    hostSession = new HostSession(sim);
    const session = hostSession;
    const listener = hostRoom(config.room, (transport) => session.accept(transport));
    (window as any).__womClose = () => listener.close();
    worldRef?.setInterpolate(false);
    hudStatus.textContent = `Samen spelen — jij bent nu host van kamer ${config.room}`;
    (window as any).__womHostMigrated = { role: 'host', slot: localSlot, tick: sim.tick };
    announceTakeover(config.room, localSlot);
  }

  /**
   * #101: een gast die de overname-aankondiging mist (of er een te laat ziet)
   * verbindt na de time-out zelf opnieuw met zijn oude slot. De nieuwe host
   * luistert op dezelfde kamer, dus dat werkt ook zonder aankondiging.
   */
  function maybeRejoinRoom(): void {
    if (config.mode !== 'join' || linkKind !== 'kanaal' || promoted || rejoinedAfterLoss || !guestSession) return;
    if (guestSession.status !== 'lost') return;
    if (performance.now() - lastSnapshotAt < HOST_LOST_MS + 800) return;
    rejoinedAfterLoss = true;
    hudStatus.textContent = `Samen spelen — opnieuw verbinden met kamer ${config.room}`;
    joinAsChannelGuest(localSlot);
  }

  const host = new WorldHost({ fixedDt: FIXED_DT, maxSteps: 5 }, world, {
    step() {
      pollGamepad(input, firstGamepad());
      // Eerst kijken of de host nog leeft (#101), daarna pas stappen.
      maybeTakeOverHost();
      maybeRejoinRoom();
      if (guestSession) {
        // Send input; the host's snapshots already updated `sim`.
        guestSession.setInput(encodeInput({ buttons: buttons(), yaw: yawToCm(), pitch: pitchToCm(), slot: hotbarSlot, mode: shiftHeld || wallToggle }));
      } else {
        sim.applyInput(localSlot, encodeInput({ buttons: buttons(), yaw: yawToCm(), pitch: pitchToCm(), slot: hotbarSlot, mode: shiftHeld || wallToggle }));
        // #126: in host-modus stapt HostSession.tick de sim zelf. De host deed
        // hier ook nog een directe sim.step, waardoor needs, dieren en weer
        // twee keer zo snel liepen als in solo en op de dedicated server.
        if (hostSession) hostSession.tick(FIXED_DT);
        else sim.step(FIXED_DT);
      }
      guestSession?.tick(FIXED_DT);
      if (guestSession && !endedTold) {
        // A refusal is an answer, not a hiccup: kicked, a build that cannot read
        // this host's world, or a full room all end the session for good.
        const message = guestSession.status === 'kicked' ? kickedNotice()
          : guestSession.status === 'incompatible'
            ? 'Deze versie van het spel past niet bij de host. Herlaad de pagina en probeer opnieuw.'
            : guestSession.status === 'full'
              ? 'De kamer is vol. Er kunnen geen spelers meer bij.'
              : null;
        if (message) {
          endedTold = true;
          hudStatus.textContent = message;
          paintGuestWeather();
          menu.hidden = false;
          // The world is the host's; continuing to walk in a copy of it after
          // being refused would look like the refusal did not work.
          document.exitPointerLock?.();
        }
      }
    },
    camera: eyeNow,
    present(renderables, _alpha) {
      // #168: de hint verdwijnt zodra de muis echt vergrendeld is.
      if (lockHint) lockHint.hidden = touchEnabled || !menu.hidden || document.pointerLockElement === canvas;
      const player = sim.playerAt(localSlot);
      const frameNow = performance.now();
      const frameMs = frameNow - lastFrameStart;
      lastFrameStart = frameNow;
      frameAvgMs = frameAvgMs === 0 ? frameMs : frameAvgMs * 0.9 + frameMs * 0.1;
      if (forcedViewLevel === null) {
        const next = nextViewLevel(viewState, frameAvgMs);
        if (next.level !== viewState.level) {
          viewState = next;
          world.setViewLevel(viewState.level);
        } else {
          viewState = next;
        }
      }
      const eye = eyeNow();
      backend.setCamera(eye, yaw, pitch);
      updateSky();
      updateFires();
      backend.render(renderables);
      pumpAudio(player, eye);
      updateHud(player);
      updateNav(player);
      updatePrompt(player, eye);
      (window as any).__wom.frames++;
      (window as any).__wom.renderables = world.renderables().length;
      (window as any).__wom.joined = guestSession ? guestSession.joined : true;
      (window as any).__wom.netConsent = hasNetConsent(browserStorage());
      if (readout && devEl) {
        let text = readout.update({
          frames: (window as any).__wom.frames,
          tick: sim.tick,
          renderables: (window as any).__wom.renderables,
          frameMs,
          seed: SEED,
          slot: localSlot,
          // Only asked for when a readout exists: drawnPrecipitation() is cheap,
          // but the whole point is not to spend a frame on weather (#20).
          particles: backend.drawnPrecipitation(),
        });
        // #116: `?dev` also names the interaction the chip is showing, so a
        // developer can see the choice without hovering a DOM node.
        if (showPromptInDev) {
          text += promptState.visible
            ? ` · prompt ${promptState.id}${promptState.actionable ? '' : ' (hint)'}`
            : ' · prompt —';
        }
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
    // #28: the ninth bit does not fit in this byte; the frame carries it in a
    // trailing byte (see encodeInput in game/sim.ts).
    if (input.isDown('fire')) b |= Input.FIRE;
    // #38: the tenth bit, in the same trailing byte.
    if (input.isDown('craft')) b |= Input.CRAFT;
    // #39: blokken plaatsen en breken, elfde en twaalfde bit.
    if (input.isDown('place')) b |= Input.PLACE;
    if (input.isDown('break')) b |= Input.BREAK;
    // #70: de Vak-knop (gamepad/touch) fietst door de hotbar; de cijfertoetsen
    // kiezen rechtstreeks. Alleen op de rand, anders fietst hij 60× per seconde.
    if (input.wasPressed('slotcycle')) hotbarSlot = (hotbarSlot + 1) % HOTBAR_SLOTS;
    // #67: de Muur-knop is een schakelaar, niet vasthouden.
    if (input.wasPressed('buildmode')) wallToggle = !wallToggle;
    return b;
  }

  function yawToCm(): number {
    return Math.round(yaw * 100);
  }
  function pitchToCm(): number {
    return Math.round(pitch * 100);
  }

  function pinnedPrecipitation(): { kind: 'geen' | 'regen' | 'sneeuw'; intensity: number } | null {
    const want = getFlag('weer', location.search);
    if (want === 'regen') return { kind: 'regen', intensity: 0.9 };
    if (want === 'sneeuw') return { kind: 'sneeuw', intensity: 0.8 };
    if (want === 'storm') return { kind: 'regen', intensity: 1 };
    if (want === 'geen') return { kind: 'geen', intensity: 0 };
    return null;
  }

  let lastSky = '';
  // The last sky handed to the renderer. Kept so the debug hook can report what
  // is actually on screen instead of recomputing it a second way.
  let appliedSky = { precipitation: 'geen' as 'geen' | 'regen' | 'sneeuw', intensity: 0 };
  // The sky look last handed to the renderer, so the debug hook reports what is
  // on screen instead of computing a second one that might drift.
  let appliedLook = skyLookAt(sim.weather);
  // Wetness is the one weather effect with a memory: it lags the sky by a few
  // seconds in both directions, so a passing shower leaves a wet ground (#16).
  const wetGround = new WetGround();
  // Wall-clock delta for the wetness clock. `lastFrameStart` is only advanced
  // when a dev readout exists, so it cannot be reused here.
  let lastSkyAt = 0;
  function frameDt(): number {
    const now = performance.now();
    const dt = lastSkyAt === 0 ? 0 : (now - lastSkyAt) / 1000;
    lastSkyAt = now;
    return dt;
  }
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
    // `?weer=regen|sneeuw|geen|storm` pins the *sky only*, for looking at the
    // effects or for a browser check that cannot wait for a rainy day. It never
    // touches the sim: the weather the player feels stays derived from
    // (seed, tick), which is exactly the claim ADR 0005 makes.
    const pinned = pinnedPrecipitation();
    const falling = pinned ?? precipitationOf(weather);
    // Sun and sky colour are the world's business (ADR 0005): `skyLookAt` is a
    // pure function of the weather the sim already derived, and the renderer
    // copies its numbers. A pinned precipitation kind must not change the sky
    // colour - that would make a dev flag look like different weather.
    const look = skyLookAt(weather);
    appliedLook = look;
    wetGround.step(frameDt(), falling.kind !== 'geen', falling.intensity);
    // Intensity is rounded into the key: a storm that ticks up by 0.001 does not
    // need a new particle budget, and rebuilding the sky every frame would make
    // this a hot path for nothing. Wetness is rounded too, but finely: it is the
    // one value that changes while the weather stands still.
    // #140: `light` staat 's nachts vast op 0,2, dus zonder de dagfractie bleef
    // de zonsondergang de hele nacht staan. De fractie is fijn genoeg om de zon
    // te laten zakken en grof genoeg om niet elke frame de hemel te herbouwen.
    const key = `${weather.light.toFixed(2)}|${weather.dayFraction.toFixed(2)}|${gloom.toFixed(2)}|${falling.kind}|${falling.intensity.toFixed(2)}|${wetGround.wetness.toFixed(2)}`;
    if (key !== lastSky) {
      lastSky = key;
      appliedSky = { precipitation: falling.kind, intensity: Number(falling.intensity.toFixed(2)) };
      backend.setSky({
        light: weather.light,
        gloom,
        wetness: wetGround.wetness,
        precipitation: falling.kind,
        intensity: falling.intensity,
        sky: look.sky,
        sunDirection: look.direction,
        sunColour: look.colour,
        sunStrength: look.strength,
      });
    }
    const line = describeWeather(weather);
    if (hudWeather.textContent !== line) hudWeather.textContent = line;
    // Why a need is moving faster, in the player's words (#18). The reason sits
    // next to the weather line rather than in the bars: a bar that is empty
    // faster without saying why feels like an arbitrary punishment. The ground
    // slipping away (#25) goes on the same line, because it is the same kind of
    // message - "this is why the world feels different right now". Wet clothes
    // and fires (#27, #28) join them: the sim owns that sentence because it needs
    // the weather, the fires and the player at once.
    // De uitlegregel is één zin, dus hij mag niet eindeloos worden: hoogstens
    // twee redenen (#55). De sim-regel (vuur, bijl, beschutting) is de meest
    // concrete en staat daarom altijd tweede; de gladheid valt af als de kou al
    // een reden geeft. De volledige tekst blijft bereikbaar via title/aria-label.
    // #141: gladheid hoort niet achteraan te vallen. De volgorde is bewust:
    // eerst wat er met het lichaam aan de hand is (statusLine), dan waarom de
    // besturing anders voelt (gladheid), dan pas het weeradvies.
    const parts = [sim.statusLine(localSlot), slipExplanation(weather), needExplanation(weather)]
      .filter(Boolean);
    const why = parts.slice(0, 2).join(' - ');
    const full = parts.join(' - ');
    if (hudWhy.textContent !== why) hudWhy.textContent = why;
    if (hudWhy.title !== full) hudWhy.title = full;
    if (hudWhy.getAttribute('aria-label') !== full) hudWhy.setAttribute('aria-label', full);
    // Winter nights are the dangerous combination: cold and dark at once.
    const seasonNight = weather.season === Season.WINTER && weather.light < COLD_LIGHT;
    hudWeather.classList.toggle('koud', seasonNight);
  }

  /**
   * Tell the renderer where the burning fires are (#30).
   *
   * The fires are world state, so this is a read: the sim already knows, a guest
   * already got them in the snapshot, and nothing here decides anything. The
   * key keeps the per-frame cost at a comparison on an unchanged world.
   */
  let lastFiresKey = '';
  function updateFires(): void {
    const fires = sim.fireStates;
    let key = String(fires.length);
    for (const fire of fires) key += `|${fire.id}:${fire.x}:${fire.z}:${Math.round(fire.remainingMs / 1000)}`;
    if (key === lastFiresKey) return;
    lastFiresKey = key;
    backend.setFires(
      fires.map((fire) => ({
        id: fire.id,
        x: fire.x / 100,
        y: sim.heightAt(fire.x / 100, fire.z / 100),
        z: fire.z / 100,
        remainingMs: fire.remainingMs,
      })),
    );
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

  /**
   * The world prompt (#116): one chip at the nearest interaction.
   *
   * Read-only on the sim: the candidates come from the same world state host and
   * guest already have, so every client shows its own prompt without anything
   * travelling the wire. The chip itself is placed by web/prompts.ts (pure) and
   * painted by web/hud.ts; this function only gathers the data and the keys.
   */
  function updatePrompt(
    player: PlayerState | undefined,
    eye: { x: number; y: number; z: number },
  ): void {
    if (!player || !promptEls) {
      if (promptEls) hidePrompt(promptEls);
      promptState = { ...EMPTY_PROMPT, secondaries: [] };
      return;
    }
    const px = player.x / 100;
    const pz = player.z / 100;
    // The sim's own drink rule: dry feet at the waterline, not swimming.
    const atWater = !sim.map.isUnderWater(px, pz) && sim.heightAt(px, pz) <= WATER_LEVEL + 0.3;
    let waterAt: { x: number; z: number } | null = null;
    if (atWater) {
      const supply = sim.nearestSupplies(localSlot).water;
      if (supply) {
        waterAt = {
          x: px + Math.cos(supply.bearing) * supply.distance,
          z: pz + Math.sin(supply.bearing) * supply.distance,
        };
      }
    }
    const candidates = collectInteractions({
      player,
      weather: sim.weather,
      plants: sim.bushStates,
      fires: sim.fireStates,
      blocks: sim.blockStates,
      groundAt: (x, z) => sim.heightAt(x, z),
      atWater: waterAt !== null,
      waterAt,
    });
    // The chip names the key of the device the player is using right now.
    const device = touchEnabled ? 'touch' : firstGamepad() ? 'gamepad' : 'keyboard';
    const keys = {
      use: displayKey('use', bindings, device),
      fire: displayKey('fire', bindings, device),
      place: displayKey('place', bindings, device),
      break: displayKey('break', bindings, device),
    };
    const prompt = nearestInteraction(candidates, { keys, hintRange: HINT_RANGE_M });
    if (!prompt) {
      hidePrompt(promptEls);
      promptState = { ...EMPTY_PROMPT, secondaries: [] };
      return;
    }
    const painted = paintPrompt(promptEls, prompt, {
      x: eye.x, y: eye.y, z: eye.z, yaw, pitch,
      width: window.innerWidth, height: window.innerHeight,
    });
    promptState = {
      visible: painted.visible,
      id: painted.visible ? prompt.id : null,
      label: prompt.label,
      key: prompt.key,
      secondaries: prompt.secondaries.map((secondary) => ({ ...secondary })),
      actionable: prompt.actionable,
      distance: Number(prompt.distance.toFixed(2)),
      opacity: painted.layout?.opacity ?? 0,
    };
  }

  let lastDeaths = 0;
  let lastHud = '';
  function updateHud(player: { health: number; hunger: number; thirst: number; wetness: number; alive: boolean } | undefined): void {
    if (!player) return;
    // De hotbar (#70) verandert niet mee met de meters, dus hij staat vóór de
    // vroege return: een cijfertoets moet meteen zichtbaar zijn. De slots zijn
    // echte vakken (#115); de verborgen regel houdt de leesbare tekst gelijk.
    const bar = hotbarLine(hotbarSlot) + (shiftHeld || wallToggle ? ' · muur' : '');
    paintHotbar(document, hotbarSlot, bar, HOTBAR);
    const thirstPct = Math.round((1 - player.thirst / 1000) * 100);
    const hungerPct = Math.round((1 - player.hunger / 1000) * 100);
    // Wetness runs 0 (dry) .. 1000 (soaked), and unlike the needs it is *good*
    // at 0, so the bar grows as the player gets wetter (#27).
    const wetPct = Math.round((player.wetness / 1000) * 100);
    const key = `${player.health}|${hungerPct}|${thirstPct}|${wetPct}|${player.alive}`;
    if (key === lastHud) return;
    lastHud = key;
    hudHealthFill.style.width = `${player.health}%`;
    hudHungerFill.style.width = `${hungerPct}%`;
    hudThirstFill.style.width = `${thirstPct}%`;
    hudWetFill.style.width = `${wetPct}%`;
    hudHealth.textContent = `${player.health}`;
    hudHunger.textContent = `${hungerPct}%`;
    hudThirst.textContent = `${thirstPct}%`;
    hudWet.textContent = `${wetPct}%`;
    // The bars are visual only; a screen reader reads these values instead.
    meterHealth.setAttribute('aria-valuenow', String(player.health));
    meterHunger.setAttribute('aria-valuenow', String(hungerPct));
    meterThirst.setAttribute('aria-valuenow', String(thirstPct));
    meterWet.setAttribute('aria-valuenow', String(wetPct));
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

  (window as any).__womTick = (dt: number) => host.frame(dt);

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
    host.frame(dt);
    requestAnimationFrame(frame);
  }
  // Load through the runtime, not around it: WorldHost.start() is what makes the
  // world presentable, and draws nothing before it resolves.
  await host.start();
  requestAnimationFrame(frame);

  setInterval(() => {
    const now = performance.now();
    if (now - lastFrameAt < RAF_ALIVE_MS) return;
    const dt = Math.min(HIDDEN_DT_CAP, (now - last) / 1000);
    last = now;
    lastFrameAt = now;
    host.frame(dt);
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



/** Send a guest's raw snapshots to the world so it can blend them. */
function attachSnapshot(session: GuestSession | null, world: GameWorld): void {
  if (!session) return;
  session.onSnapshot = (bytes: Uint8Array) => world.feedSnapshot(bytes);
}

// ---- P2P: hand-carried signalling -----------------------------------------

/**
 * Ask the player to accept an incoming peer.
 *
 * A real modal `<dialog>`: consent that can be scrolled past is not consent, and
 * the whole point of this message is that the host decides. The promise resolves
 * false when the dialog is dismissed in any other way (Escape, backdrop), because
 * a question that was not answered is not a yes.
 */
/**
 * Ask the player to allow the one thing that leaves the machine: a STUN lookup
 * so two browsers can find each other. Shown before the peer connection exists,
 * so "no" really means nothing was contacted.
 *
 * Remembered for the session: asking again for every reconnect would train the
 * player to click through it, which is worse than not asking.
 */
function askNetConsent(room: string): Promise<boolean> {
  const storage = browserStorage();
  // Een akkoord zonder "onthouden" geldt voor deze pagina-load (#97); daarna
  // vraagt het spel weer. Een opgeslagen akkoord geldt tot de speler het in het
  // menu herroept.
  if (netConsentThisLoad || hasNetConsent(storage)) return Promise.resolve(true);
  const dialog = document.getElementById('net-consent') as HTMLDialogElement | null;
  const body = document.getElementById('net-consent-text');
  const remember = document.getElementById('net-consent-remember') as HTMLInputElement | null;
  const yes = document.getElementById('net-consent-yes') as HTMLButtonElement | null;
  const no = document.getElementById('net-consent-no') as HTMLButtonElement | null;
  if (!dialog || !body || !yes || !no) return Promise.resolve(false);
  body.textContent = netDisclosureText(room);
  // Een eerdere weigering laat geen "niet onthouden"-stand achter: het vinkje
  // staat weer aan, zodat een volgend akkoord gewoon onthouden kan worden.
  if (remember) remember.checked = true;
  return new Promise((resolve) => {
    let answered = false;
    const finish = (value: boolean) => {
      if (answered) return;
      answered = true;
      yes.removeEventListener('click', onYes);
      no.removeEventListener('click', onNo);
      dialog.removeEventListener('close', onClose);
      if (dialog.open) dialog.close();
      if (value) {
        if (remember && remember.checked) grantNetConsent(storage);
        else netConsentThisLoad = true;
      }
      resolve(value);
    };
    const onYes = () => finish(true);
    const onNo = () => finish(false);
    // Escape or a backdrop click is not a yes.
    const onClose = () => finish(false);
    yes.addEventListener('click', onYes);
    no.addEventListener('click', onNo);
    dialog.addEventListener('close', onClose);
    dialog.showModal();
  });
}

function askConsent(room: string): Promise<boolean> {
  const dialog = document.getElementById('consent') as HTMLDialogElement | null;
  const roomLabel = document.getElementById('consent-room');
  const yes = document.getElementById('consent-yes') as HTMLButtonElement | null;
  const no = document.getElementById('consent-no') as HTMLButtonElement | null;
  if (!dialog || !roomLabel || !yes || !no) return Promise.resolve(false);
  roomLabel.textContent = room;
  return new Promise((resolve) => {
    let answered = false;
    const finish = (value: boolean) => {
      if (answered) return;
      answered = true;
      yes.removeEventListener('click', onYes);
      no.removeEventListener('click', onNo);
      dialog.removeEventListener('close', onClose);
      if (dialog.open) dialog.close();
      resolve(value);
    };
    const onYes = () => finish(true);
    const onNo = () => finish(false);
    const onClose = () => finish(false);
    yes.addEventListener('click', onYes);
    no.addEventListener('click', onNo);
    dialog.addEventListener('close', onClose);
    dialog.showModal();
  });
}

interface P2pPanel {
  steps: HTMLElement;
  instruction: HTMLElement;
  code: HTMLTextAreaElement;
  copy: HTMLButtonElement;
  next: HTMLButtonElement;
  error: HTMLElement;
}

function p2pPanel(): P2pPanel | null {
  const steps = document.getElementById('p2p-steps');
  const instruction = document.getElementById('p2p-instruction');
  const code = document.getElementById('p2p-code') as HTMLTextAreaElement | null;
  const copy = document.getElementById('p2p-copy') as HTMLButtonElement | null;
  const next = document.getElementById('p2p-next') as HTMLButtonElement | null;
  const error = document.getElementById('p2p-error');
  if (!steps || !instruction || !code || !copy || !next || !error) return null;
  return { steps, instruction, code, copy, next, error };
}

function showP2pError(message: string): void {
  const panel = p2pPanel();
  if (!panel) return;
  panel.error.textContent = message;
  panel.error.hidden = false;
}

/**
 * Host side of the handshake: wait for a pasted offer, ask consent, and hand back
 * an answer for the guest to paste.
 *
 * The answer is shown to the host to copy, which is unavoidable without a
 * signalling server — and is also the honest interface: the host can see exactly
 * what it hands out.
 */
function wireP2pHost(session: HostSession, room: string): () => void {
  let peer: RtcPeer | null = null;
  let closed = false;

  // The whole flow is one loop, not one pass: refusing the STUN question must
  // leave the player at the paste box with the answer still in hand, not at a
  // dead panel with no button that does anything.
  const run = async (): Promise<void> => {
    const panel = p2pPanel();
    if (!panel || !webrtcSupported()) {
      showP2pError('deze browser kan geen directe verbinding opzetten');
      return;
    }
    panel.steps.hidden = false;
    panel.instruction.textContent =
      'Plak hier de uitnodigingscode van je medespeler. Daarna krijg je een antwoord dat je terugstuurt.';
    panel.copy.hidden = true;

    // One loop over both questions. Every "no" — to STUN, or to the guest — is an
    // answer, not the end of the panel: the player stays at the paste box with the
    // code still in it, so trying again costs one click instead of a reload.
    for (;;) {
      // Say when the panel is ready for a click. A check (and a very fast player)
      // can click between two iterations; the click would be lost and the panel
      // would look dead. `__wom.p2pArmed` is the observable "it is listening".
      const armed = waitForNextClick(panel);
      const w = window as any;
      w.__wom = w.__wom ?? {};
      w.__wom.p2pArmed = true;
      const offer = await armed;
      w.__wom.p2pArmed = false;
      if (closed || !offer) return;
      if (!(await askNetConsent(room))) {
        showP2pError('je hebt niet ingestemd met het opzoeken van je adres; er is niets naar buiten gestuurd. De code hierboven is nog geldig: klik op Verder om het opnieuw te proberen, of speel lokaal met twee tabbladen.');
        if (closed) return;
        continue;
      }
      if (closed) return;

      try {
        peer = createRtcPeer(false);
        const link = await hostFromOffer(peer, offer, (askedRoom) => {
          // A blob carries its own room code; connecting two different rooms is
          // almost always a paste error, so ask and show it.
          return askConsent(askedRoom);
        }, SLOT_GUEST);
        if (!link) {
          showP2pError('je hebt het verzoek geweigerd; er is niets gedeeld. De code hierboven is nog geldig: klik op Verder om het opnieuw te proberen.');
          peer.close();
          peer = null;
          if (closed) return;
          continue;
        }
          panel.instruction.textContent =
          `Antwoord voor kamer "${link.room}". Stuur dit terug naar je medespeler; daarna ben je verbonden.`;
        panel.code.value = link.answer;
        panel.code.readOnly = true;
        panel.copy.hidden = false;
        panel.next.disabled = true;

        const transport = await withTimeout(link.connected, HANDSHAKE_TIMEOUT_MS);
        session.accept(transport);
        hudStatus.textContent = `Samen spelen — gast verbonden via P2P in kamer ${link.room}`;
        panel.steps.hidden = true;
        (window as any).__womP2p = { role: 'host', connected: true };
      } catch (error) {
        showP2pError(describeRtcError(error));
        (window as any).__womP2p = { role: 'host', connected: false };
        peer?.close();
        peer = null;
        if (closed) return;
      }
    }
  };

  void run();

  return () => {
    closed = true;
    peer?.close();
  };
}

/**
 * Guest side: produce an offer, then finish with the host's answer.
 *
 * The offer is put in the box already, so the player's first action is copying it
 * rather than wondering what to do.
 */
function wireP2pGuest(
  adopt: (transport: Transport, dispose: () => void) => void,
  room: string,
): () => void {
  let peer: RtcPeer | null = null;
  let closed = false;

  const run = async (): Promise<void> => {
    const panel = p2pPanel();
    if (!panel || !webrtcSupported()) {
      showP2pError('deze browser kan geen directe verbinding opzetten');
      return;
    }
    panel.steps.hidden = false;
    // Refusing is an answer, not a dead end: stay on the panel so the player can
    // change their mind without reloading the page.
    while (!(await askNetConsent(room))) {
      showP2pError('je hebt niet ingestemd met het opzoeken van je adres; er is niets naar buiten gestuurd. Klik op Verder om het alsnog toe te staan, of speel lokaal met twee tabbladen.');
      panel.instruction.textContent = 'Klaar om te verbinden?';
      await waitForNextClick(panel);
      if (closed) return;
    }
    if (closed) return;
    try {
      peer = createRtcPeer(true);
      const guest = await makeGuestOffer(peer, room);
      panel.instruction.textContent =
        `Stuur deze code naar de host van kamer "${room}". Plak daarna het antwoord hieronder en klik op Verder.`;
      panel.code.value = guest.offer;
      panel.copy.hidden = false;

      const answer = await waitForNextClick(panel);
      if (closed || !answer) return;
      await guest.finish(answer);
      const channel = await withTimeout(guest.connected, HANDSHAKE_TIMEOUT_MS);
      const transport = new ChannelTransport(channel, SLOT_GUEST);
      adopt(transport, () => { transport.close(); peer?.close(); });
      hudStatus.textContent = `Samen spelen — verbonden via P2P met de host van kamer ${room}`;
      panel.steps.hidden = true;
      (window as any).__womP2p = { role: 'gast', connected: true };
    } catch (error) {
      showP2pError(describeRtcError(error));
      (window as any).__womP2p = { role: 'gast', connected: false };
      peer?.close();
    }
  };

  void run();

  return () => {
    closed = true;
    peer?.close();
  };
}

/**
 * Wait for the player to click Verder and return the code in the box.
 *
 * Returns null when the panel is gone (mode switched): the caller must stop
 * instead of waiting on a button that no longer exists.
 */
function waitForNextClick(panel: P2pPanel): Promise<string | null> {
  return new Promise((resolve) => {
    const onClick = () => {
      const text = panel.code.value.trim();
      if (text.length === 0) {
        panel.error.textContent = 'plak eerst de code van de andere speler';
        panel.error.hidden = false;
        return;
      }
      panel.error.hidden = true;
      panel.next.removeEventListener('click', onClick);
      resolve(text);
    };
    panel.next.addEventListener('click', onClick);
  });
}

/** The copy button, wired once, so the code can actually leave the page. */
function wireCopyButton(): void {
  const copy = document.getElementById('p2p-copy') as HTMLButtonElement | null;
  const code = document.getElementById('p2p-code') as HTMLTextAreaElement | null;
  const error = document.getElementById('p2p-error');
  if (!copy || !code) return;
  copy.addEventListener('click', () => {
    const text = code.value;
    if (!text) return;
    // navigator.clipboard needs a secure context; falling back to selecting the
    // text is the difference between "copy this" working and not, on http.
    navigator.clipboard?.writeText(text).then(
      () => { copy.textContent = 'Gekopieerd'; },
      () => { code.select(); copy.textContent = 'Geselecteerd — druk Ctrl+C'; },
    );
    if (error) error.hidden = true;
  });
}

/**
 * The menu buttons that start a P2P session: they switch the mode, and the mode
 * decides the transport (see readParams).
 */
function wireP2pMenu(): void {
  const toHost = document.getElementById('p2p-host');
  const toGuest = document.getElementById('p2p-guest');
  const wrong = document.getElementById('p2p-error');
  const tell = (message: string) => {
    if (!wrong) return;
    wrong.textContent = message;
    wrong.hidden = false;
  };
  toHost?.addEventListener('click', () => {
    const room = roomInput.value.trim();
    if (room.length < MIN_ROOM_LENGTH) {
      tell(`een kamercode heeft minstens ${MIN_ROOM_LENGTH} tekens`);
      return;
    }
    location.search = `?mode=host&p2p&room=${encodeURIComponent(room)}`;
  });
  toGuest?.addEventListener('click', () => {
    const room = roomInput.value.trim();
    if (room.length < MIN_ROOM_LENGTH) {
      tell(`een kamercode heeft minstens ${MIN_ROOM_LENGTH} tekens`);
      return;
    }
    location.search = `?mode=join&p2p&room=${encodeURIComponent(room)}`;
  });
}

// ---- terrain mesh offload ------------------------------------------------

/**
 * Offload terrain meshing to a worker, unless the player asked not to or the
 * browser cannot.
 *
 * Falls back to the synchronous path rather than failing: a game that refuses to
 * start because Worker is missing would be worse than one that stutters while
 * terraforming.
 */
function terrainMesher(): TerrainMesher | null {
  if (hasFlag('noworker', location.search)) return null;
  if (typeof Worker !== 'function') return null;
  try {
    return workerMesher(() => new Worker(new URL('../game/terrain-mesh.worker.js', import.meta.url), { type: 'module' }));
  } catch (error) {
    // Some browsers refuse module workers; the game must still run.
    console.warn('geen worker voor het terrein, ik mesh op de hoofdthread', error);
    return null;
  }
}

// ---- touch and gamepad plumbing -------------------------------------------

/**
 * Is touch control active? `?touch` forces it on, which is what makes the touch
 * UI testable on a desktop (and is how the browser check covers it). A device
 * that only has a touchscreen gets it automatically.
 */
function touchMode(search: string): boolean {
  if (new URLSearchParams(search).has('touch')) return true;
  const coarse = window.matchMedia?.('(pointer: coarse)')?.matches === true;
  return coarse && 'ontouchstart' in window;
}

/**
 * A virtual stick plus four action buttons.
 *
 * The stick appears where the finger lands (on the left half) rather than at a
 * fixed spot: a fixed spot is nearly impossible to hit without looking, and this
 * is a game you play with your eyes on the world.
 */
function wireTouch(input: InputState, enabled: boolean): () => void {
  if (!enabled) return () => {};

  const layer = document.createElement('div');
  layer.id = 'touch';
  layer.setAttribute('aria-hidden', 'true');
  document.body.appendChild(layer);

  const stickBase = document.createElement('div');
  stickBase.className = 'stick-base';
  const stickKnob = document.createElement('div');
  stickKnob.className = 'stick-knob';
  stickBase.appendChild(stickKnob);
  layer.appendChild(stickBase);

  // 44 px minimum: smaller than a fingertip and you cannot hit it reliably.
  for (const action of TOUCH_BUTTONS) {
    const el = document.createElement('button');
    el.className = `touch-btn touch-${action}`;
    el.textContent = { jump: 'Spring', use: 'Gebruik', raise: 'Omhoog', lower: 'Omlaag', fire: 'Vuur', craft: 'Bijl', place: 'Bouw', break: 'Breek', slot: 'Vak', buildmode: 'Muur' }[action];
    el.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      input.setKey(`touch:${action}`, true);
    });
    const off = () => input.setKey(`touch:${action}`, false);
    el.addEventListener('pointerup', off);
    el.addEventListener('pointercancel', off);
    el.addEventListener('pointerleave', off);
    layer.appendChild(el);
  }

  let stickId: number | null = null;
  let origin = { x: 0, y: 0 };

  const moveStick = (event: PointerEvent) => {
    const dx = event.clientX - origin.x;
    const dy = event.clientY - origin.y;
    const radius = 60;
    const v = stickVector(dx, dy, radius);
    applyStick(input, v);
    stickKnob.style.transform = `translate(${Math.max(-radius, Math.min(radius, dx))}px, ${Math.max(-radius, Math.min(radius, dy))}px)`;
  };

  layer.addEventListener('pointerdown', (event) => {
    // The left half drives movement; the right half is for looking, which the
    // pointer-lock mouse look already handles on desktop.
    if (event.clientX > window.innerWidth / 2) return;
    stickId = event.pointerId;
    origin = { x: event.clientX, y: event.clientY };
    stickBase.style.left = `${origin.x}px`;
    stickBase.style.top = `${origin.y}px`;
    stickBase.classList.add('active');
    stickKnob.style.transform = 'translate(0, 0)';
    // setPointerCapture throws when the pointer is already gone (a fast tap, or
    // a pointer this element never owned). Losing the capture only costs us
    // moves outside the element, so it must never break the input.
    try {
      layer.setPointerCapture?.(event.pointerId);
    } catch {
      /* geen capture: de stick werkt nog, alleen niet buiten de laag */
    }
  });
  layer.addEventListener('pointermove', (event) => {
    if (stickId === event.pointerId) moveStick(event);
  });
  const endStick = (event: PointerEvent) => {
    if (stickId !== event.pointerId) return;
    stickId = null;
    stickBase.classList.remove('active');
    stickKnob.style.transform = 'translate(0, 0)';
    releaseTouch(input);
  };
  layer.addEventListener('pointerup', endStick);
  layer.addEventListener('pointercancel', endStick);

  return () => {
    releaseTouch(input);
    layer.remove();
  };
}

/** The first connected pad, or null. The Gamepad API is polled, not evented. */
function firstGamepad(): Gamepad | null {
  const pads = navigator.getGamepads?.() ?? [];
  for (const pad of pads) if (pad) return pad;
  return null;
}

// ---- rebinding UI ---------------------------------------------------------

/** Human labels for the actions, and a readable name for a key. */
const ACTION_LABELS: Record<string, string> = {
  forward: 'Vooruit', back: 'Achteruit', left: 'Links', right: 'Rechts',
  jump: 'Springen', use: 'Gebruiken', raise: 'Grond omhoog', lower: 'Grond omlaag',
  fire: 'Vuur maken',
  craft: 'Bijl maken',
  place: 'Blok plaatsen',
  break: 'Blok breken',
  slotcycle: 'Vak kiezen (hotbar)',
  buildmode: 'Muur-modus (drie breed)',
};

function keyLabel(key: string): string {
  if (key === ' ') return 'spatie';
  if (key.startsWith('Arrow')) return key.replace('Arrow', 'pijl ');
  return key.length === 1 ? key.toUpperCase() : key;
}

/**
 * Build the rebind list. Only keyboard keys are listed and editable: the gamepad
 * and touch keys are not the player's to change, and are kept automatically.
 */
/**
 * De eerste-startvraag (#98) en de schakelaar in het menu.
 *
 * De vraag komt één keer (tenzij de opslag hem niet kan bewaren) en "alleen"
 * zet de Samen-spelen-knoppen uit met een uitleg erbij. Dat is iets anders dan
 * de toestemming voor het opzoeken van je adres (#97): eerst *of* je meedoet,
 * pas bij het verbinden *wat* er naar buiten gaat.
 */
function wireOnlineChoice(): void {
  const storage = browserStorage();
  const dialog = document.getElementById('first-start') as HTMLDialogElement | null;
  const join = document.getElementById('first-start-join') as HTMLButtonElement | null;
  const alone = document.getElementById('first-start-alone') as HTMLButtonElement | null;
  const checkbox = document.getElementById('online-choice-menu') as HTMLInputElement | null;
  const hint = document.getElementById('online-choice-hint');
  const onlineButtons = ['start-host', 'start-join', 'p2p-host', 'p2p-guest']
    .map((id) => document.getElementById(id) as HTMLButtonElement | null);

  const apply = (choice: OnlineChoice | null): void => {
    const allowed = onlineAllowed(choice);
    if (checkbox) checkbox.checked = allowed;
    for (const button of onlineButtons) if (button) button.disabled = !allowed;
    if (hint) {
      hint.hidden = allowed;
      hint.textContent = allowed
        ? ''
        : 'Samen spelen staat uit. Vink "Meedoen met andere spelers" aan om het aan te zetten.';
    }
  };

  apply(loadOnlineChoice(storage));

  if (checkbox) {
    checkbox.addEventListener('change', () => {
      const choice: OnlineChoice = checkbox.checked ? 'meedoen' : 'alleen';
      saveOnlineChoice(storage, choice);
      apply(choice);
    });
  }

  if (!dialog || !join || !alone) return;
  const decide = (choice: OnlineChoice): void => {
    saveOnlineChoice(storage, choice);
    apply(choice);
    if (dialog.open) dialog.close();
  };
  join.addEventListener('click', () => decide('meedoen'));
  alone.addEventListener('click', () => decide('alleen'));
  // Alleen op de menupagina vragen; een directe ?mode=solo is al een keuze.
  const mode = new URLSearchParams(location.search).get('mode') ?? 'menu';
  if (mode === 'menu' && loadOnlineChoice(storage) === null) dialog.showModal();
}

/**
 * De schakelaar in het menu (#97): laat zien of de toestemming van dit apparaat
 * onthouden is en laat de speler die vergeten. Zo is "niet meer vragen" niet
 * definitief: uitzetten betekent dat het spel het de volgende keer weer vraagt.
 */
function wireNetConsentMenu(): void {
  const box = document.getElementById('net-consent-menu') as HTMLInputElement | null;
  if (!box) return;
  const storage = browserStorage();
  box.checked = hasNetConsent(storage);
  box.addEventListener('change', () => {
    if (box.checked) {
      grantNetConsent(storage);
    } else {
      clearNetConsent(storage);
      netConsentThisLoad = false;
    }
  });
}

/**
 * #168: de kijkvoorkeuren uit het menu. Dezelfde stand wordt door de
 * pointer-lock-handler gebruikt, dus een wijziging geldt meteen.
 */
function wireLookSettings(): void {
  const storage = browserStorage();
  const slider = document.getElementById('look-sensitivity') as HTMLInputElement | null;
  const value = document.getElementById('look-sensitivity-value');
  const invert = document.getElementById('look-invert') as HTMLInputElement | null;
  const paint = (): void => {
    if (slider) slider.value = String(lookSettings.sensitivity);
    if (value) value.textContent = `${lookSettings.sensitivity.toFixed(1)}×`;
    if (invert) invert.checked = lookSettings.invertY;
  };
  const apply = (next: { sensitivity: number; invertY: boolean }): void => {
    lookSettings = { sensitivity: next.sensitivity, invertY: next.invertY };
    saveLookSettings(storage, lookSettings);
    paint();
  };
  paint();
  slider?.addEventListener('input', () => {
    apply({ sensitivity: Number(slider.value), invertY: lookSettings.invertY });
  });
  invert?.addEventListener('change', () => {
    apply({ sensitivity: lookSettings.sensitivity, invertY: invert.checked });
  });
}

function wireRebinding(): void {
  const list = document.getElementById('bindlist');
  if (!list) return;
  const storage = browserStorage();
  let bindings = loadBindings(storage);
  let listening: string | null = null;

  const render = () => {
    list.textContent = '';
    for (const action of Object.keys(ACTION_LABELS)) {
      const row = document.createElement('div');
      row.className = 'bind-row';
      const name = document.createElement('span');
      name.textContent = ACTION_LABELS[action];
      const button = document.createElement('button');
      const keyboardKey = (bindings[action] ?? []).find((k) => !k.startsWith('pad:') && !k.startsWith('touch:'));
      button.textContent = listening === action ? 'druk op een toets…' : keyLabel(keyboardKey ?? '—');
      if (listening === action) button.classList.add('listening');
      button.addEventListener('click', () => {
        listening = action;
        render();
      });
      row.append(name, button);
      list.appendChild(row);
    }
  };

  window.addEventListener('keydown', (event) => {
    if (listening === null) return;
    event.preventDefault();
    // Escape cancels instead of binding, so a player who changed their mind is
    // not stuck with Escape as their jump key.
    if (event.key !== 'Escape') {
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      bindings = rebindKey(bindings, listening, key);
      saveBindings(storage, bindings);
    }
    listening = null;
    render();
  }, true);

  render();
}

/**
 * The menu is only reachable when it is also the way back: without a way out of
 * a session, the room code of a host can never be retyped in the same tab.
 */
/**
 * Volume, muting and the `M` shortcut.
 *
 * The unlock is tied to the first real gesture in the *session*, not to page
 * load: Chrome starts an AudioContext suspended, and resuming without a gesture
 * silently does nothing. Clicking "Alleen spelen" already counts, so in practice
 * the game is audible from the first step; the listeners stay for the paths that
 * get here without a click (a stored ?mode= link).
 */
function wireAudio(mixer: AudioMixer, sink: AudioSink, storage: Storage): void {
  const slider = document.getElementById('volume') as HTMLInputElement | null;
  const value = document.getElementById('volume-value');
  const toggle = document.getElementById('mute-toggle');

  const paint = () => {
    const cfg = mixer.config;
    if (slider) slider.value = String(Math.round(cfg.volume * 100));
    if (value) value.textContent = `${Math.round(cfg.volume * 100)}%`;
    if (toggle) {
      toggle.textContent = cfg.muted ? 'Geluid aan' : 'Geluid uit';
      toggle.setAttribute('aria-pressed', String(cfg.muted));
    }
  };

  const apply = (patch: { volume?: number; muted?: boolean }) => {
    const cfg = mixer.configure(patch);
    sink.setVolume(cfg.volume);
    saveAudio(storage, cfg);
    paint();
  };

  if (slider) {
    slider.addEventListener('input', () => {
      const v = Number(slider.value) / 100;
      // Dragging to a volume while muted is a clear "I want to hear it again".
      apply({ volume: v, muted: v === 0 ? mixer.config.muted : false });
    });
  }
  toggle?.addEventListener('click', () => apply({ muted: !mixer.config.muted }));

  window.addEventListener('keydown', (event) => {
    if (event.key.toLowerCase() !== 'm' || event.repeat) return;
    // Not while the player is typing a room code or a P2P code.
    const target = event.target as HTMLElement | null;
    if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
    apply({ muted: !mixer.config.muted });
  });

  // Starting a session always follows a click, and that click gives the document
  // "sticky activation", which is enough for resume() even now. Try immediately,
  // and keep the one-shot listeners for the paths that get here without a click.
  void sink.unlock();
  const unlock = () => { void sink.unlock(); };
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });

  // A hidden tab stops producing frames, so drop whatever was queued: replaying
  // that on return would be a burst of sounds from minutes ago.
  document.addEventListener('visibilitychange', () => { if (document.hidden) mixer.clear(); });
  window.addEventListener('pagehide', () => sink.close(), { once: true });

  // The stored volume is the one the mixer already holds; push it to the sink.
  paint();
  sink.setVolume(mixer.config.volume);
}

/**
 * The host's participant list: who is here, and a button to remove a guest.
 *
 * Written as one painter over the kernel's current state instead of patching the
 * DOM per event, so the list cannot drift from the session (that drift is how a
 * "removed" player stays visible forever).
 *
 * The panel only exists for a host: a guest neither sees the list nor can remove
 * anyone, which is the whole point of the host being the host.
 */
interface PeoplePanel {
  details: HTMLElement;
  summary: HTMLElement;
  list: HTMLElement;
  note: HTMLElement;
}

function peoplePanel(): PeoplePanel | null {
  const details = document.getElementById('people');
  const summary = document.getElementById('people-summary');
  const list = document.getElementById('people-list');
  const note = document.getElementById('people-note');
  if (!details || !summary || !list || !note) return null;
  return { details, summary, list, note };
}

function paintParticipants(session: HostSession | null, room: string): void {
  const panel = peoplePanel();
  if (!panel) return;
  panel.details.hidden = session === null;
  if (!session) return;
  const slots = session.guestSlots;
  panel.summary.textContent = participantsSummary(slots.length);
  panel.list.replaceChildren();
  for (const row of participantRows(slots, room)) {
    const li = document.createElement('li');
    const who = document.createElement('span');
    who.className = 'who';
    who.textContent = row.label;
    const what = document.createElement('span');
    what.className = 'what';
    what.textContent = row.state;
    li.append(who, what);
    if (row.removable) {
      const remove = document.createElement('button');
      remove.textContent = 'Verwijderen';
      remove.setAttribute('aria-label', `${row.label} verwijderen uit de kamer`);
      remove.addEventListener('click', () => {
        if (!session.kick(row.slot)) return;
        // The host pressed this seconds ago; a confirm dialog for an action that
        // is already reversible by re-inviting would only slow the right decision.
        panel.note.textContent = kickNotice(row.slot);
        panel.note.hidden = false;
        paintParticipants(session, room);
      });
      li.append(remove);
    }
    panel.list.append(li);
  }
}

/**
 * Escape does two different things, and confusing them loses the session.
 *
 * While the pointer is locked, Escape releases the mouse (the browser does that
 * itself; we must not also navigate). While the menu is closed, Escape opens it —
 * that is where the participants list and the host's remove button live, so
 * "reload the page" would mean losing the room exactly when the host needs it.
 * From the menu, Escape leaves the session.
 */
function wireEscape(): void {
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (document.pointerLockElement !== null) return;
    const open = !document.getElementById('menu')?.hidden;
    if (open) { location.search = ''; return; }
    menu.hidden = false;
    // The menu previews the sky "now" when a world is already running (#19):
    // showing the save on disk would name a different moment than the one the
    // player just left.
    refreshMenuSky?.();
    (window as any).__womMenu = 'open';
  });
}

// The rebind list lives in the menu, which exists whether or not a session runs.
wireRebinding();
wireLookSettings();
wireOnlineChoice();
wireNetConsentMenu();
wireP2pMenu();
wireCopyButton();

start().catch((error: unknown) => {
  // Never leave the player with a silent black screen.
  console.error('wom: start mislukt', error);
  hudStatus.textContent = 'Starten mislukte. Zie de console.';
});




































