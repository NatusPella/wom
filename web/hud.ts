// The DOM side of the HUD and the world prompts (#115, #116).
//
// main.ts owns the frame loop and the world; this module owns the elements it
// paints into: the hotbar slots, the dot → line → chip prompt, and the dev-hook
// snapshot that proves the design tokens are really applied. The rules live in
// `web/prompts.ts` (pure) and in `game/`; nothing here decides what a prompt
// means, only where it goes and what it looks like.

import {
  ACCENT,
  placePrompt,
  projectToScreen,
  type CameraView,
  type InteractionPrompt,
  type PromptLayout,
} from './prompts.ts';

// ---------------------------------------------------------------------------
// Hotbar (#70, #115): real slots with the active one marked.
// ---------------------------------------------------------------------------

export interface HotbarSlotView {
  label: string;
}

/**
 * Paint the hotbar slots. The active slot is the only one that changes while the
 * player plays, so the list is rebuilt only when that index moves; the visually
 * hidden line carries the old `[steen] …` text for screen readers and for the
 * browser check that reads `#hotbar.textContent`.
 */
export function paintHotbar(
  doc: Document,
  active: number,
  line: string,
  slots: ReadonlyArray<HotbarSlotView>,
): void {
  const root = doc.getElementById('hotbar');
  if (!root) return;
  const lineEl = root.querySelector('#hotbar-line');
  if (lineEl && lineEl.textContent !== line) lineEl.textContent = line;
  const list = root.querySelector('.hotbar-slots');
  if (!list) return;
  const index = Math.max(0, Math.min(slots.length - 1, Math.trunc(active)));
  if (list.getAttribute('data-active') === String(index)) return;
  list.setAttribute('data-active', String(index));
  list.replaceChildren();
  for (let i = 0; i < slots.length; i++) {
    const item = doc.createElement('li');
    item.className = i === index ? 'slot is-active' : 'slot';
    item.dataset.index = String(i);
    const key = doc.createElement('span');
    key.className = 'slot-key';
    key.textContent = String(i + 1);
    const label = doc.createElement('span');
    label.className = 'slot-label';
    label.textContent = slots[i].label;
    item.append(key, label);
    list.append(item);
  }
}

// ---------------------------------------------------------------------------
// World prompts (#116): dot → line → chip.
// ---------------------------------------------------------------------------

export interface PromptView {
  root: HTMLElement;
  dot: HTMLElement;
  line: HTMLElement;
  chip: HTMLElement;
  key: HTMLElement;
  label: HTMLElement;
  secondary: HTMLElement;
  secondaryKey: HTMLElement;
  secondaryLabel: HTMLElement;
}

/** Find the prompt elements once; null when the page has no prompt layer. */
export function promptView(doc: Document): PromptView | null {
  const root = doc.getElementById('prompt');
  const dot = root?.querySelector<HTMLElement>('.prompt-dot');
  const line = root?.querySelector<HTMLElement>('.prompt-line');
  const chip = root?.querySelector<HTMLElement>('.prompt-chip');
  const key = root?.querySelector<HTMLElement>('.prompt-key');
  const label = root?.querySelector<HTMLElement>('.prompt-label');
  const secondary = root?.querySelector<HTMLElement>('.prompt-secondary');
  const secondaryKey = secondary?.querySelector<HTMLElement>('.prompt-key');
  const secondaryLabel = secondary?.querySelector<HTMLElement>('.prompt-secondary-label');
  if (!root || !dot || !line || !chip || !key || !label || !secondary || !secondaryKey || !secondaryLabel) {
    return null;
  }
  return { root, dot, line, chip, key, label, secondary, secondaryKey, secondaryLabel };
}

/** The chip is hidden again: nothing is in reach or the anchor left the frame. */
export function hidePrompt(view: PromptView): void {
  view.root.hidden = true;
  view.root.classList.remove('is-entering');
}

export interface PromptPaint {
  /** The chip is on screen (it may be a dimmed hint). */
  visible: boolean;
  layout: PromptLayout | null;
}

/**
 * Put one prompt on screen: content first, then measure the chip, then place the
 * dot, line and chip with `placePrompt`. Returns the layout so the dev hook can
 * report the same numbers the page is showing.
 */
export function paintPrompt(
  view: PromptView,
  prompt: InteractionPrompt,
  camera: CameraView,
): PromptPaint {
  const contentKey = `${prompt.id}|${prompt.label}|${prompt.key}|${prompt.actionable}|${prompt.secondaries.map((s) => `${s.label}:${s.key}`).join(',')}`;
  if (view.root.dataset.content !== contentKey) {
    view.root.dataset.content = contentKey;
    view.root.dataset.kind = prompt.id;
    view.root.dataset.accent = ACCENT[prompt.id] ?? 'wood';
    view.root.dataset.actionable = String(prompt.actionable);
    view.label.textContent = prompt.label;
    view.key.textContent = prompt.key;
    // A hint without a key (e.g. "Boom: eerst een bijl") keeps the chip readable
    // instead of showing an empty badge.
    view.root.classList.toggle('no-key', prompt.key === '');
    const secondary = prompt.secondaries[0];
    view.secondary.hidden = secondary === undefined;
    if (secondary) {
      view.secondaryKey.textContent = secondary.key;
      view.secondaryLabel.textContent = secondary.label;
    }
    // Staggered entrance, restarted per prompt: dot, then line, then chip.
    view.root.classList.remove('is-entering');
    void view.root.offsetWidth;
    view.root.classList.add('is-entering');
  }
  view.root.hidden = false;

  const screen = projectToScreen(prompt.at, camera);
  if (screen.behind) {
    view.root.hidden = true;
    return { visible: false, layout: null };
  }
  const layout = placePrompt(
    screen,
    { width: view.chip.offsetWidth, height: view.chip.offsetHeight },
    { width: camera.width, height: camera.height },
    prompt.weight,
  );
  if (!layout.visible) {
    view.root.hidden = true;
    return { visible: false, layout };
  }
  view.root.style.left = `${layout.dot.x}px`;
  view.root.style.top = `${layout.dot.y}px`;
  view.root.style.opacity = String(layout.opacity);
  view.chip.style.left = `${layout.chip.x - layout.dot.x}px`;
  view.chip.style.top = `${layout.chip.y - layout.dot.y}px`;
  const dx = layout.line.x2 - layout.line.x1;
  const dy = layout.line.y2 - layout.line.y1;
  view.line.style.width = `${Math.hypot(dx, dy)}px`;
  view.line.style.transform = `rotate(${(Math.atan2(dy, dx) * 180) / Math.PI}deg)`;
  view.root.classList.toggle('flip-x', layout.flipX);
  view.root.classList.toggle('flip-y', layout.flipY);
  return { visible: true, layout };
}

// ---------------------------------------------------------------------------
// Dev hook (#115): prove the design system, not just that it exists.
// ---------------------------------------------------------------------------

export interface UiSnapshot {
  /** The UI scale the page is using (1 = the designed size). */
  scale: number;
  tokens: {
    colour: Record<string, string>;
    typography: Record<string, string>;
    radius: Record<string, string>;
    shadow: Record<string, string>;
    space: Record<string, string>;
    accent: Record<string, string>;
  };
  a11y: { motion: string; colour: string; subtitleScale: number };
  probe: {
    hud: { fontFamily: string; fontSize: string; background: string; borderRadius: string; width: number };
    menu: { fontFamily: string; background: string; borderRadius: string; width: number };
    chip: { fontFamily: string; background: string; borderRadius: string; color: string };
    primary: { background: string; color: string; borderRadius: string };
    focus: { width: string; colour: string };
  };
  /** The HUD, the menu and the prompts share one typeface and one radius scale. */
  oneSystem: boolean;
  menu: { open: boolean; cards: number };
  hotbar: { slots: number; activeIndex: number; activeLabel: string };
}

function readStyle(view: Window | null, el: Element | null): CSSStyleDeclaration | null {
  return el && view ? view.getComputedStyle(el) : null;
}

function readVars(
  style: CSSStyleDeclaration | null,
  names: ReadonlyArray<string>,
  prefix: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of names) out[name.replace(prefix, '')] = (style?.getPropertyValue(name) ?? '').trim();
  return out;
}

const COLOUR_TOKENS = [
  '--wom-sand', '--wom-sand-light', '--wom-warm-white', '--wom-terracotta',
  '--wom-terracotta-deep', '--wom-moss', '--wom-moss-deep', '--wom-ink',
  '--wom-ink-soft', '--wom-focus',
];
const TYPOGRAPHY_TOKENS = ['--wom-font-display', '--wom-font-text', '--wom-text-base', '--wom-text-hud', '--wom-text-small'];
const RADIUS_TOKENS = ['--wom-radius-sm', '--wom-radius-md', '--wom-radius-lg', '--wom-radius-pill'];
const SHADOW_TOKENS = ['--wom-shadow-soft', '--wom-shadow-deep'];
const SPACE_TOKENS = ['--wom-space-1', '--wom-space-2', '--wom-space-3', '--wom-space-4'];
const ACCENT_TOKENS = [
  '--wom-accent-water', '--wom-accent-food', '--wom-accent-wood', '--wom-accent-tree',
  '--wom-accent-fire', '--wom-accent-build', '--wom-accent-break', '--wom-accent-plant',
];

/** Everything a browser check needs to prove the warm design system (#115). */
export function uiSnapshot(doc: Document): UiSnapshot {
  const view = doc.defaultView;
  const rootStyle = view ? view.getComputedStyle(doc.documentElement) : null;
  const read = (name: string): string => (rootStyle?.getPropertyValue(name) ?? '').trim();

  const hud = readStyle(view, doc.getElementById('hud'));
  const menu = readStyle(view, doc.querySelector('#menu .panel'));
  const chip = readStyle(view, doc.querySelector('#prompt .prompt-chip'));
  const primary = readStyle(view, doc.getElementById('start-solo'));
  const hudRoot = doc.getElementById('hud');
  const menuRoot = doc.querySelector('#menu .panel');
  const hotbar = doc.getElementById('hotbar');
  const slots = hotbar ? hotbar.querySelectorAll('.slot') : [];
  const active = hotbar?.querySelector('.slot.is-active') ?? null;

  return {
    scale: Number.parseFloat(read('--wom-ui-scale')) || 1,
    tokens: {
      colour: readVars(rootStyle, COLOUR_TOKENS, '--wom-'),
      typography: readVars(rootStyle, TYPOGRAPHY_TOKENS, '--wom-'),
      radius: readVars(rootStyle, RADIUS_TOKENS, '--wom-radius-'),
      shadow: readVars(rootStyle, SHADOW_TOKENS, '--wom-shadow-'),
      space: readVars(rootStyle, SPACE_TOKENS, '--wom-space-'),
      accent: readVars(rootStyle, ACCENT_TOKENS, '--wom-accent-'),
    },
    a11y: {
      motion: doc.documentElement.getAttribute('data-a11y-motion') ?? '',
      colour: doc.documentElement.getAttribute('data-a11y-colour') ?? '',
      subtitleScale: Number.parseFloat(doc.documentElement.getAttribute('data-a11y-subtitles') ?? '1') || 1,
    },
    probe: {
      hud: {
        fontFamily: hud?.fontFamily ?? '',
        fontSize: hud?.fontSize ?? '',
        background: hud?.backgroundColor ?? '',
        borderRadius: hud?.borderRadius ?? '',
        width: hudRoot?.getBoundingClientRect().width ?? 0,
      },
      menu: {
        fontFamily: menu?.fontFamily ?? '',
        background: menu?.backgroundColor ?? '',
        borderRadius: menu?.borderRadius ?? '',
        width: menuRoot?.getBoundingClientRect().width ?? 0,
      },
      chip: {
        fontFamily: chip?.fontFamily ?? '',
        background: chip?.backgroundColor ?? '',
        borderRadius: chip?.borderRadius ?? '',
        color: chip?.color ?? '',
      },
      primary: {
        background: primary?.backgroundColor ?? '',
        color: primary?.color ?? '',
        borderRadius: primary?.borderRadius ?? '',
      },
      focus: { width: read('--wom-focus-width'), colour: read('--wom-focus') },
    },
    oneSystem: Boolean(
      hud?.fontFamily
      && hud.fontFamily === menu?.fontFamily
      && menu?.fontFamily === chip?.fontFamily,
    ),
    menu: {
      open: doc.getElementById('menu')?.hidden === false,
      cards: doc.querySelectorAll('#menu .menu-card').length,
    },
    hotbar: {
      slots: slots.length,
      activeIndex: Number.parseInt(active?.getAttribute('data-index') ?? '-1', 10),
      activeLabel: active?.querySelector('.slot-label')?.textContent ?? '',
    },
  };
}
