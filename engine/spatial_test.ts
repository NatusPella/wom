// Tests for spatial.ts. Run with: node engine/spatial_test.ts
import { SpatialGrid } from './spatial.ts';

let failures = 0;
function check(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; }
  else { console.log('ok:', msg); }
}

// Inserts a box of half-size r around (x, y).
function insertBox<T>(grid: SpatialGrid<T>, item: T, x: number, y: number, r: number): void {
  grid.insert(item, x - r, y - r, x + r, y + r);
}

function removeBox<T>(grid: SpatialGrid<T>, item: T, x: number, y: number, r: number): void {
  grid.remove(item, x - r, y - r, x + r, y + r);
}

{
  // insert + query: a point inside a small cell is found, a far one is not
  const grid = new SpatialGrid<string>(10);
  grid.insert('a', 1, 1, 2, 2);
  grid.insert('b', 100, 100, 101, 101);
  const near = grid.query(0, 0, 5, 5).sort();
  check(near.length === 1 && near[0] === 'a', 'query vindt alleen het item in het opgevraagde gebied');
  const all = grid.query(-1000, -1000, 1000, 1000).sort();
  check(all.length === 2 && all[0] === 'a' && all[1] === 'b', 'query over alles geeft beide items');
}

{
  // an item spanning several cells is returned once, never twice
  const grid = new SpatialGrid<{ id: string }>(10);
  const box = { id: 'big' };
  grid.insert(box, -25, -25, 25, 25); // 6x6 = 36 cells
  const hits = grid.query(-100, -100, 100, 100);
  check(hits.length === 1, 'item in meerdere cellen telt maar één keer');
  check(hits[0] === box, 'query geeft het item zelf terug (identiteit)');

  // a query that only touches a few of those cells still finds it once
  const partial = grid.query(24, 24, 26, 26);
  check(partial.length === 1 && partial[0] === box, 'query op één cel van een groot item geeft het één keer');
}

{
  // an item on a cell border lands in every cell it touches
  const grid = new SpatialGrid<number>(10);
  grid.insert(1, 10, 0, 10, 0); // exactly on the x = 10 boundary
  check(grid.query(9.5, -1, 10.5, 1).length === 1, 'item op celgrens is vindbaar vanaf beide kanten');
  check(grid.query(0, -1, 9.5, 1).length === 0, 'item op celgrens zit niet in de cel links van de grens');
}

{
  // remove takes the item out of every cell it was inserted in
  const grid = new SpatialGrid<string>(10);
  grid.insert('big', -25, -25, 25, 25);
  grid.insert('small', 0, 0, 1, 1);
  removeBox(grid, 'big', 0, 0, 25);
  const hits = grid.query(-100, -100, 100, 100);
  check(hits.length === 1 && hits[0] === 'small', 'remove haalt een item uit alle cellen');

  // removing the last item leaves nothing behind
  removeBox(grid, 'small', 0, 0, 1);
  check(grid.query(-100, -100, 100, 100).length === 0, 'remove van het laatste item maakt het gebied leeg');
}

{
  // remove of an unknown item, and remove twice, are no-ops
  const grid = new SpatialGrid<string>(10);
  grid.insert('a', 0, 0, 1, 1);
  removeBox(grid, 'missing', 0, 0, 5);
  removeBox(grid, 'a', 0, 0, 1);
  removeBox(grid, 'a', 0, 0, 1);
  check(grid.query(-10, -10, 10, 10).length === 0, 'dubbel of onbekend remove is een no-op');
}

{
  // double insert in the same cell does not leave a shadow copy after remove
  const grid = new SpatialGrid<string>(10);
  grid.insert('a', 0, 0, 1, 1);
  grid.insert('a', 0, 0, 1, 1);
  const before = grid.query(0, 0, 1, 1);
  check(before.length === 1, 'twee keer inserten geeft het item nog steeds één keer');
  removeBox(grid, 'a', 0, 0, 1);
  check(grid.query(0, 0, 1, 1).length === 0, 'na één remove is het item echt weg');
}

{
  // query on an empty area, and on a grid that never got anything
  const grid = new SpatialGrid<string>(10);
  check(grid.query(0, 0, 1, 1).length === 0, 'query op een lege grid geeft niets');
  grid.insert('a', 0, 0, 1, 1);
  check(grid.query(50, 50, 60, 60).length === 0, 'query op een leeg gebied geeft niets');
  check(grid.query(-100, -100, -90, -90).length === 0, 'query op leeg gebied met negatieve coördinaten geeft niets');
}

{
  // the returned array is a copy: mutating it does not touch the grid
  const grid = new SpatialGrid<string>(10);
  grid.insert('a', 0, 0, 1, 1);
  const out = grid.query(0, 0, 1, 1);
  out.push('ghost');
  out.length = 0;
  check(grid.query(0, 0, 1, 1).length === 1, 'query geeft een kopie van de interne lijst');
}

{
  // clear empties everything, and the grid stays usable afterwards
  const grid = new SpatialGrid<string>(10);
  grid.insert('a', -50, -50, 50, 50);
  grid.insert('b', 0, 0, 1, 1);
  grid.clear();
  check(grid.query(-1000, -1000, 1000, 1000).length === 0, 'clear maakt de grid leeg');
  grid.insert('c', 0, 0, 1, 1);
  check(grid.query(0, 0, 1, 1).length === 1, 'na clear kun je weer inserten');
}

{
  // negative coordinates and non-square boxes
  const grid = new SpatialGrid<string>(4);
  grid.insert('neg', -9, -1, -7, 1);
  grid.insert('wide', 0, 0, 20, 1);
  check(grid.query(-10, -2, -6, 2).length === 1, 'negatieve coördinaten worden correct bevraagd');
  check(grid.query(19, 0, 21, 1).length === 1, 'brede box is vindbaar aan zijn rechterkant');
  check(grid.query(10, 4, 11, 6).length === 0, 'cel boven een brede box is leeg');
}

{
  // inverted bounds are normalized instead of silently missing
  const grid = new SpatialGrid<string>(10);
  grid.insert('a', 5, 5, 1, 1); // max < min
  check(grid.query(0, 0, 8, 8).length === 1, 'omgekeerde bounds bij insert worden genormaliseerd');
  grid.remove('a', 5, 5, 1, 1);
  check(grid.query(0, 0, 8, 8).length === 0, 'omgekeerde bounds bij remove worden genormaliseerd');
}

{
  // an invalid cell size is rejected up front
  let threw = false;
  try {
    new SpatialGrid<string>(0);
  } catch {
    threw = true;
  }
  check(threw, 'cellSize 0 wordt geweigerd');
}

{
  // a small deterministic stress run: every item is found exactly once in a
  // full query, and removals shrink that set one by one
  const grid = new SpatialGrid<number>(8);
  const boxes: Array<[number, number, number, number]> = [];
  for (let i = 0; i < 200; i++) {
    const x = (i % 20) * 5 - 60;
    const y = Math.floor(i / 20) * 5 - 25;
    const box: [number, number, number, number] = [x, y, x + 3, y + 3];
    boxes.push(box);
    grid.insert(i, box[0], box[1], box[2], box[3]);
  }
  const all = grid.query(-200, -200, 200, 200);
  check(all.length === 200, 'volledige query geeft elk van de 200 items precies één keer');
  const unique = new Set(all);
  check(unique.size === 200, 'geen dubbele items in een volledige query');

  for (let i = 0; i < 200; i += 2) {
    const box = boxes[i];
    grid.remove(i, box[0], box[1], box[2], box[3]);
  }
  const left = grid.query(-200, -200, 200, 200);
  check(left.length === 100, 'na 100 removes blijven er 100 items over');
  check(left.every((n) => n % 2 === 1), 'alleen de niet-verwijderde items blijven over');
}

{
  // update moves an item: remove(old) then insert(new)
  const grid = new SpatialGrid<string>(10);
  grid.insert('a', 0, 0, 5, 5);
  grid.update('a', 0, 0, 5, 5, 50, 50, 55, 55);
  check(grid.query(0, 0, 4, 4).length === 0, 'update: item weg uit oude cellen');
  check(grid.query(50, 50, 54, 54).length === 1, 'update: item aanwezig in nieuwe cellen');
  check(grid.query(-100, -100, 200, 200).length === 1, 'update: item bestaat precies één keer');
}

console.log(failures === 0 ? 'ALLE TESTS OK' : `${failures} TEST(S) GEFAALD`);
process.exit(failures === 0 ? 0 : 1);
