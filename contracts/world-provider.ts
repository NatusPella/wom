// WorldProvider is the seam between the world-agnostic runtime (engine) and
// the world itself. The runtime only knows this interface: load, stream
// around the camera, hand out renderables and forward raycasts. GDE
// implements it with an OSM city; WoM with voxel chunks.
//
// Renderables carry plain geometry data, never GPU objects: the engine builds
// the GPU/THREE object from GeometryData. The game never imports THREE (the
// engine owns rendering).

export interface V3 {
  x: number;
  y: number;
  z: number;
}

export interface GeometryData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  indices: Uint32Array | Uint16Array;
  /** Optional per-vertex RGB (0..1) for painted, Tycoon-style ground. */
  colors?: Float32Array;
}

export interface Renderable {
  readonly id: number;
  /** Current LOD level (0 = full detail, higher = coarser). */
  readonly lod: number;
  /** Geometry as plain typed arrays (references, stable until next update). */
  readonly geometry: GeometryData;
  /** Material key the engine resolves to a material (color/texture/opacity). */
  readonly materialKey: string;
  /** Local-to-world transform (column-major 4x4); omitted = identity. */
  readonly matrix?: Float32Array;
}

export interface RaycastHit {
  point: V3;
  normal: V3;
  /** Game-owned handle to whatever was hit (block coord, entity id, ...). */
  target: unknown;
}

export interface WorldProvider {
  /** Load / build the world. */
  load(): Promise<void>;
  /** Stream around the camera: load/unload chunks or tiles. */
  update(dt: number, camera: V3): void;
  /** Renderables within the viewport (the runtime draws them). */
  renderables(): ReadonlyArray<Renderable>;
  /** A raycast into the world (build / mine / pick). */
  raycast(origin: V3, direction: V3): RaycastHit | null;
  dispose(): void;
}
