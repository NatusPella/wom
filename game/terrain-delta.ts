// Terrain delta: the terrain nodes that changed (#118). Two uses:
//
//  - the snapshot stream: the nodes that moved since the last snapshot, so the
//    static world is never resent;
//  - the full state: the sparse override map (seed + deltas), where a node is
//    present only when it differs from the generated base.
//
// Coordinates are unbounded since #118 (the old u8/u16 grid indices were the
// world border in disguise); the codec encodes them as i32.

export interface TerrainNode {
  ix: number;
  iz: number;
  /** Absolute quantised height (0..MAX_HEIGHT), not a difference. */
  height: number;
}

export interface TerrainDelta {
  nodes: TerrainNode[];
}

/** Collects changed nodes and hands them out once per snapshot. */
export class TerrainTracker {
  private dirty = new Map<string, TerrainNode>();

  /** Record one changed node by grid index; later writes win. */
  mark(ix: number, iz: number, height: number): void {
    this.dirty.set(`${ix},${iz}`, { ix, iz, height });
  }

  get size(): number {
    return this.dirty.size;
  }

  /** Take the accumulated delta and start a fresh one. */
  drain(): TerrainDelta {
    const nodes = [...this.dirty.values()].sort((a, b) => (a.iz - b.iz) || (a.ix - b.ix));
    this.dirty.clear();
    return { nodes };
  }
}
