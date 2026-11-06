// Adaptieve zichtafstand (#99). Pure regel: op basis van de gemeten frame-tijd
// schuift het detailniveau van de chunk-LOD mee — eerst afstand, dan pas
// resolutie, want een kortere view valt minder op dan een wazig beeld.
//
// De regel is bewust traag en met hysteresis: één hapering mag de wereld niet
// laten krimpen, en eenmaal gezakt komt hij pas terug als het lang rustig is.
// Zo kan de speler niet zien dat de wereld "flikkert" tussen twee standen.
//
// Niveau 0 = vol detail, 1 = ver, 2 = kort. Hoger nummer = minder ver kijken.
// Puur en deterministisch: geen DOM, geen klok; de caller geeft de frame-tijd.

export interface ViewSpec {
  /** Naam voor de HUD/dev-hook: vol, ver of kort. */
  name: string;
  /** Chunks dichterbij dan dit (m) krijgen vol detail. */
  nearM: number;
  /** Chunks verder dan dit (m) zakken naar het grove niveau. */
  farM: number;
  /** Chunks verder dan dit (m) worden helemaal niet getekend; Infinity = alles. */
  maxChunkM: number;
}

export const VIEW_LEVELS: ReadonlyArray<ViewSpec> = [
  { name: 'vol', nearM: 72, farM: 56, maxChunkM: Infinity },
  { name: 'ver', nearM: 52, farM: 40, maxChunkM: 150 },
  { name: 'kort', nearM: 34, farM: 26, maxChunkM: 105 },
];

/** Hoe langzaam het moet zijn voordat een niveau zakt, en hoe lang rustig om te stijgen. */
export const SLOW_FRAME_MS = 32;
export const FAST_FRAME_MS = 20;
/** Aantal frames achter elkaar voordat er iets verandert (bij 60 fps ~1 s en ~3 s). */
export const SLOW_SAMPLES_TO_DROP = 60;
export const FAST_SAMPLES_TO_RISE = 180;

export interface ViewState {
  level: number;
  slowSamples: number;
  fastSamples: number;
}

export function initialViewState(): ViewState {
  return { level: 0, slowSamples: 0, fastSamples: 0 };
}

/** Het niveau, geklemd binnen de lijst. */
export function clampLevel(level: number): number {
  if (!Number.isFinite(level)) return 0;
  return Math.max(0, Math.min(VIEW_LEVELS.length - 1, Math.trunc(level)));
}

/** De kenmerken van een niveau (geklemd, dus nooit undefined). */
export function viewSpec(level: number): ViewSpec {
  return VIEW_LEVELS[clampLevel(level)]!;
}

/**
 * Eén frame verder. Geeft de nieuwe stand terug; dezelfde waarde als niets
 * verandert, zodat de caller alleen bij een echt niveauverschil hoeft te
 * reageren.
 */
export function nextViewLevel(state: ViewState, frameMs: number): ViewState {
  const level = clampLevel(state.level);
  const slow = Number.isFinite(frameMs) && frameMs > SLOW_FRAME_MS;
  const fast = Number.isFinite(frameMs) && frameMs < FAST_FRAME_MS;
  const slowSamples = slow ? state.slowSamples + 1 : 0;
  const fastSamples = fast ? state.fastSamples + 1 : 0;

  if (slowSamples >= SLOW_SAMPLES_TO_DROP && level < VIEW_LEVELS.length - 1) {
    // Zakken: tellers wissen, anders zakt hij meteen nog een niveau.
    return { level: level + 1, slowSamples: 0, fastSamples: 0 };
  }
  if (fastSamples >= FAST_SAMPLES_TO_RISE && level > 0) {
    return { level: level - 1, slowSamples: 0, fastSamples: 0 };
  }
  return { level, slowSamples, fastSamples };
}
