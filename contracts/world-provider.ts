// WorldProvider is the seam between the world-agnostic runtime (engine) and
// the world itself. The runtime only knows this interface: load, stream
// around the camera, hand out renderables and forward raycasts. GDE
// implements it with an OSM city; WoM with voxel chunks.

export interface V3 {
  x: number;
  y: number;
  z: number;
}

/** A mesh (or merged batch) the renderer must draw this frame. */
export interface Renderable {
  readonly id: number;
  /** Current LOD level (0 = full detail, higher = coarser). */
  readonly lod: number;
  /** Geometry handle owned by the renderer (THREE object in practice). */
  readonly object: unknown;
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
