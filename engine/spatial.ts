// Uniform spatial grid over 2D bounding boxes on the XY plane (Y is world Z).
// An item that spans several cells is stored in each of them; queries return
// every item at most once. Pure data structure: no clock, no randomness, no
// rendering, so the sim can use it headless and deterministically.

/** One cell's item list, keyed by cell index pair packed into a string. */
type CellKey = string;

function cellKey(cx: number, cy: number): CellKey {
  return cx + ',' + cy;
}

/** Inclusive cell index range covering a box. Inverted boxes are normalized. */
interface CellRange {
  cx0: number;
  cy0: number;
  cx1: number;
  cy1: number;
}

export class SpatialGrid<T> {
  private cellSize: number;
  private cells: Map<CellKey, T[]>;

  constructor(cellSize: number) {
    if (!Number.isFinite(cellSize) || cellSize <= 0) {
      throw new RangeError('SpatialGrid: cellSize must be a finite number > 0');
    }
    this.cellSize = cellSize;
    this.cells = new Map();
  }

  insert(item: T, minX: number, minY: number, maxX: number, maxY: number): void {
    const range = this.rangeFor(minX, minY, maxX, maxY);
    for (let cx = range.cx0; cx <= range.cx1; cx++) {
      for (let cy = range.cy0; cy <= range.cy1; cy++) {
        const key = cellKey(cx, cy);
        let list = this.cells.get(key);
        if (list === undefined) {
          list = [];
          this.cells.set(key, list);
        }
        // Inserting the same item twice in the same cell would leave a stale
        // copy behind on a single remove, so keep each cell free of duplicates.
        if (list.indexOf(item) < 0) list.push(item);
      }
    }
  }

  // Removes one occurrence of item from every cell its bounds touch, which is
  // the same set of cells insert() filled.
  remove(item: T, minX: number, minY: number, maxX: number, maxY: number): void {
    const range = this.rangeFor(minX, minY, maxX, maxY);
    for (let cx = range.cx0; cx <= range.cx1; cx++) {
      for (let cy = range.cy0; cy <= range.cy1; cy++) {
        const key = cellKey(cx, cy);
        const list = this.cells.get(key);
        if (list === undefined) continue;
        const index = list.indexOf(item);
        if (index >= 0) list.splice(index, 1);
        if (list.length === 0) this.cells.delete(key);
      }
    }
  }

  // Moves item from old bounds to new bounds. Use this for moving items: calling
  // insert(new) before remove(old) would delete the item from cells the two
  // boxes share (the dedupe leaves only one copy there).
  update(
    item: T,
    oldMinX: number, oldMinY: number, oldMaxX: number, oldMaxY: number,
    newMinX: number, newMinY: number, newMaxX: number, newMaxY: number,
  ): void {
    this.remove(item, oldMinX, oldMinY, oldMaxX, oldMaxY);
    this.insert(item, newMinX, newMinY, newMaxX, newMaxY);
  }

  // All items stored in a cell that overlaps the box, at most once each. This
  // is a superset: the caller still does the exact overlap test.
  query(minX: number, minY: number, maxX: number, maxY: number): T[] {
    const range = this.rangeFor(minX, minY, maxX, maxY);
    const out: T[] = [];
    if (range.cx0 === range.cx1 && range.cy0 === range.cy1) {
      // One cell: its list cannot contain duplicates, so a copy is enough.
      const list = this.cells.get(cellKey(range.cx0, range.cy0));
      return list === undefined ? out : list.slice();
    }
    const seen = new Set<T>();
    for (let cx = range.cx0; cx <= range.cx1; cx++) {
      for (let cy = range.cy0; cy <= range.cy1; cy++) {
        const list = this.cells.get(cellKey(cx, cy));
        if (list === undefined) continue;
        for (let i = 0; i < list.length; i++) {
          const item = list[i];
          if (!seen.has(item)) {
            seen.add(item);
            out.push(item);
          }
        }
      }
    }
    return out;
  }

  clear(): void {
    this.cells.clear();
  }

  private rangeFor(minX: number, minY: number, maxX: number, maxY: number): CellRange {
    if (!Number.isFinite(minX) || !Number.isFinite(minY) ||
        !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
      throw new RangeError('SpatialGrid: bounds must be finite numbers');
    }
    const loX = minX <= maxX ? minX : maxX;
    const hiX = minX <= maxX ? maxX : minX;
    const loY = minY <= maxY ? minY : maxY;
    const hiY = minY <= maxY ? maxY : minY;
    return {
      cx0: Math.floor(loX / this.cellSize),
      cy0: Math.floor(loY / this.cellSize),
      cx1: Math.floor(hiX / this.cellSize),
      cy1: Math.floor(hiY / this.cellSize),
    };
  }
}
