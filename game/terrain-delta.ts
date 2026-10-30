// Terrain delta: the heightmap nodes that changed since the last snapshot. The
// terrain is static except for terraforming, so sending it in full 20 times a
// second would be waste; guests apply just the nodes that moved.

export interface TerrainNode {
  ix: number;
  iz: number;
  height: number;
}

export interface TerrainDelta {
  nodes: TerrainNode[];
}

/** Collects changed nodes and hands them out once per snapshot. */
export class TerrainTracker {
  private dirty = new Map<number, TerrainNode>();

  /** Record one changed node by grid index; later writes win. */
  mark(ix: number, iz: number, height: number, samples: number): void {
    this.dirty.set(iz * samples + ix, { ix, iz, height });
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
