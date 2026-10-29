// Accessibility configuration: subtitle scale, colour-blind palette, reduced
// motion. Pure: a11yClasses() returns the class names the game applies to the
// root element. No DOM here.

export interface A11yConfig {
  /** subtitle size multiplier (0.75 .. 2) */
  subtitleScale: number;
  colorBlind: 'none' | 'protanopia' | 'deuteranopia' | 'tritanopia';
  reducedMotion: boolean;
}

export function defaultA11y(): A11yConfig {
  return { subtitleScale: 1, colorBlind: 'none', reducedMotion: false };
}

/** The root-element classes that reflect this configuration. */
export function a11yClasses(c: A11yConfig): string[] {
  const out = [`sub-${Math.round(c.subtitleScale * 100)}`];
  if (c.colorBlind !== 'none') out.push(`cb-${c.colorBlind}`);
  if (c.reducedMotion) out.push('reduce-motion');
  return out;
}
