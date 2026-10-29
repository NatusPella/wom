// Graphics quality presets and the first-choice mapping from a GPU tier.
// Pure: no THREE, no DOM, no clock. A preset sets the render settings as a
// group; the game applies them to its own settings store.

export interface QualityPreset {
  name: string;
  shadows: boolean;
  drawDistance: 'kort' | 'normaal' | 'heelver';
  resolution: number; // render scale in [0.5, 1]
  autoResolution: boolean;
}

// "vlot" is the smooth preset: the look of "hoog" with the short view
// distance of "laag", which skips the far LOD and far terrain.
export const PRESETS: Record<string, QualityPreset> = {
  laag: { name: 'laag', shadows: false, drawDistance: 'kort', resolution: 0.75, autoResolution: true },
  middel: { name: 'middel', shadows: true, drawDistance: 'normaal', resolution: 1, autoResolution: true },
  vlot: { name: 'vlot', shadows: true, drawDistance: 'kort', resolution: 1, autoResolution: true },
  hoog: { name: 'hoog', shadows: true, drawDistance: 'heelver', resolution: 1, autoResolution: true },
};

// Pure: the preset name a GPU tier suggests. Always a key of PRESETS.
export function choosePreset(gpuTier: 'low' | 'mid' | 'high'): string {
  if (gpuTier === 'low') return 'laag';
  if (gpuTier === 'mid') return 'middel';
  return 'hoog';
}
