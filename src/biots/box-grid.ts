// Broad phase for contact detection: biots' bounding boxes are dropped into a
// coarse grid, and only biots sharing a cell are tested line against line.
// The grid stays filled until the next contact pass, so eyes can ask it which
// biots are near the box their cones cover.

import { Biot } from './biot';

export class BoxGrid {
  private readonly cellSize: number;
  private readonly columns: number;
  private readonly rows: number;
  private readonly cells: number[][];
  private seenBy = new Int32Array(0);
  private markedBy = new Int32Array(0);       // Last query that collected each biot
  private queries = 0;

  constructor(width: number, height: number, cellSize = 96) {
    this.cellSize = cellSize;
    this.columns = Math.ceil(width / cellSize) + 1;
    this.rows = Math.ceil(height / cellSize) + 1;
    this.cells = Array.from({ length: this.columns * this.rows }, () => []);
  }

  private range(low: number, high: number, count: number): [number, number] {
    const first = Math.max(0, Math.min(count - 1, Math.floor(low / this.cellSize)));
    const last = Math.max(0, Math.min(count - 1, Math.floor(high / this.cellSize)));
    return [first, last];
  }

  /**
   * Calls visit(i, j) once for every pair of biots (i < j) whose boxes
   * overlap, edges touching included.
   */
  forEachOverlap(biots: readonly Biot[], visit: (i: number, j: number) => void): void {
    for (const cell of this.cells) cell.length = 0;
    if (this.seenBy.length < biots.length) this.seenBy = new Int32Array(biots.length * 2);
    if (this.markedBy.length < biots.length) this.markedBy = new Int32Array(biots.length * 2);
    this.seenBy.fill(-1);
    biots.forEach((biot, index) => {
      const [c0, c1] = this.range(biot.left, biot.right, this.columns);
      const [r0, r1] = this.range(biot.top, biot.bottom, this.rows);
      for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) this.cells[r * this.columns + c].push(index);
    });
    biots.forEach((a, i) => {
      const [c0, c1] = this.range(a.left, a.right, this.columns);
      const [r0, r1] = this.range(a.top, a.bottom, this.rows);
      for (let r = r0; r <= r1; r++) {
        for (let c = c0; c <= c1; c++) {
          for (const j of this.cells[r * this.columns + c]) {
            if (j <= i || this.seenBy[j] === i) continue;
            this.seenBy[j] = i;
            const b = biots[j];
            if (a.left <= b.right && a.right >= b.left && a.top <= b.bottom && a.bottom >= b.top) visit(i, j);
          }
        }
      }
    });
  }

  /**
   * Appends to out the index (in the list last given to forEachOverlap) of
   * every biot filed in a cell the box touches, each once. Boxes are as they
   * were then, so callers should pad the box and test current positions.
   */
  collect(left: number, top: number, right: number, bottom: number, out: number[]): void {
    if (++this.queries > 0x3fffffff) {
      this.markedBy.fill(0);
      this.queries = 1;
    }
    const query = this.queries;
    const [c0, c1] = this.range(left, right, this.columns);
    const [r0, r1] = this.range(top, bottom, this.rows);
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        for (const index of this.cells[r * this.columns + c]) {
          if (this.markedBy[index] === query) continue;
          this.markedBy[index] = query;
          out.push(index);
        }
      }
    }
  }
}
