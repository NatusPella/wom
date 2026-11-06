// Adaptieve zichtafstand (#99). Pure regel: op basis van de gemeten frame-tijd
// schuift het detailniveau van de chunk-LOD mee — eerst afstand, dan pas
// resolutie, want een kortere view valt minder op dan een wazig beeld.
//
// De regel is bewust traag en met hysteresis: één hapering mag de wereld niet
// laten krimpen, en eenmaal gezakt komt hij pas terug als het lang rustig is.
// Zo kan de speler niet zien dat de wereld "flikkert" tussen twee standen.
//
// Sinds #155 telt de hysteresis **milliseconden** in plaats van frames: bij een
// trage machine van 40 ms/frame duurde "zestig samples" opeens 2,4 s, terwijl de
// bedoeling één seconde is. De tellers zijn daarom tijd, geen beeldjes.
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

/** Boven deze frame-tijd telt een frame als traag, eronder als snel. */
export const SLOW_FRAME_MS = 32;
export const FAST_FRAME_MS = 20;
/** Hoeveel milliseconden traag werk voordat het niveau één stap zakt (1 s). */
export const SLOW_MS_TO_DROP = 1000;
/** Hoeveel milliseconden rustig werk voordat het niveau één stap stijgt (3 s). */
export const FAST_MS_TO_RISE = 3000;
/**
 * Eén frame kan niet meer dan dit meetellen. Na een tab-wissel of een lange
 * pauze is de eerste frame-tijd enorm; die mag niet meteen twee niveaus kosten.
 */
export const MAX_FRAME_SAMPLE_MS = 250;

export interface ViewState {
  level: number;
  /** Milliseconden aan trage frames achter elkaar. */
  slowMs: number;
  /** Milliseconden aan snelle frames achter elkaar. */
  fastMs: number;
}

export function initialViewState(): ViewState {
  return { level: 0, slowMs: 0, fastMs: 0 };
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
  const measured = Number.isFinite(frameMs) && frameMs > 0
    ? Math.min(frameMs, MAX_FRAME_SAMPLE_MS)
    : 0;
  const slowMs = measured > SLOW_FRAME_MS ? state.slowMs + measured : 0;
  const fastMs = measured > 0 && measured < FAST_FRAME_MS ? state.fastMs + measured : 0;

  if (slowMs >= SLOW_MS_TO_DROP && level < VIEW_LEVELS.length - 1) {
    // Zakken: tellers wissen, anders zakt hij meteen nog een niveau.
    return { level: level + 1, slowMs: 0, fastMs: 0 };
  }
  if (fastMs >= FAST_MS_TO_RISE && level > 0) {
    return { level: level - 1, slowMs: 0, fastMs: 0 };
  }
  return { level, slowMs, fastMs };
}
