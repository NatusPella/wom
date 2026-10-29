# Intent: engine-runtime (wereld-agnostische 3D-runtime)

> Epic: #3 · Repo: `engine` (voorlopig `engine/` in deze repo).

## Doel

De wereld-agnostische runtime bouwen die elke game via de `WorldProvider`-
interface draait: de loop, spatial grid, input, save/migratie, quality-presets,
a11y en dev-tools. De pure delen staan hier en zijn in Node getest; de
THREE-render-glue volgt in een aparte, browser-geverifieerde stap (de `Engine`
krijgt een geïnjecteerde render-backend, dus geen THREE in de kern).

## Waarom

Zie epic #3. De runtime is het deel dat WoM en GDE delen en dat niets van een
specifieke wereld weet.

## Succescriteria

- Pure modules (loop, spatial, input, save, quality) met node-tests.
- `Engine` orkestreert loop + input + `WorldProvider` + een geïnjecteerde
  render-backend.
- Geen THREE/DOM in de pure modules; de engine importeert alleen types uit
  `contracts/`.

## Werkitems

1. `wi-loop` — `engine/loop.ts`: vaste-stap timing.
2. `wi-spatial` — `engine/spatial.ts`: uniforme spatial grid.
3. `wi-input` — `engine/input.ts`: herbindbare input-state.
4. `wi-save` — `engine/save.ts`: versie-vaste save + migratie.
5. `wi-quality` — `engine/quality.ts`: kwaliteitspresets + keuze.

## API-contracten (per module)

- **loop**: `advanceLoop(accumulator, dt, fixedDt, maxSteps): { steps, alpha, accumulator }`.
- **spatial**: `class SpatialGrid<T> { constructor(cellSize); insert(item, minX, minY, maxX, maxY); remove(item, minX, minY, maxX, maxY); query(minX, minY, maxX, maxY): T[]; clear(); }` (XY-vlak; Y is de wereld-Z, zoals Three.js).
- **input**: `class InputState { constructor(bindings: Record<string, string[]>); setKey(key, down); isDown(action); wasPressed(action); bind(action, keys); endFrame(); }` (pure logica; de game koppelt keydown/keyup aan `setKey`).
- **save**: `interface Storage { get(key): string | null; set(key, value); remove(key); }`, `class SaveStore { constructor(storage, key, currentVersion, migrations: Record<number, (data) => unknown>); save(data); load(): unknown | null; clear(); }`.
- **quality**: `interface QualityPreset { name; shadows; drawDistance: 'kort'|'normaal'|'heelver'; resolution; autoResolution; }`, `PRESETS: Record<string, QualityPreset>`, `choosePreset(gpuTier: 'low'|'mid'|'high'): string`.

## Buiten scope

- De THREE-render-backend (scene/camera/renderer) en de browser-verificatie.
- De echte `WorldProvider`-implementatie (voxel/OSM); die komt in de game.
