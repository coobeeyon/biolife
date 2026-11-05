// Food: pellets in a few fixed patches.
//
// A new world picks `patches` patch centres at random, at least patchMargin
// from the walls and, where the dice allow, patchSeparation from each other
// (after a few hundred tries the separation rule is relaxed). Each patch
// starts with pelletsPerPatch pellets scattered around its centre in a
// Gaussian blob of standard deviation patchSpread, kept inside the walls.
// A pellet is a point worth pelletEnergy.
//
// When a pellet is eaten it waits a uniform regrowMin..regrowMax ticks and
// then reappears at a fresh Gaussian spot in the same patch. So a patch that
// has been grazed stays thin for a while, and a creature that moves on to
// another patch eats better than one that circles the same spot.
//
// Pellets are filed in a grid of foodCell-sized cells, so eyes and mouths
// only test the pellets in the cells they reach.

import { Random } from '../biots/random';
import { ForageSettings } from './rules';

const PLACEMENT_TRIES = 400;

export interface Patch { x: number; y: number }

/** What an eye found: nearness (0 if nothing) and bearing (-1..1 across the cone, + to its right). */
export interface Sighting { nearness: number; bearing: number }

export class Food {
  readonly patches: Patch[] = [];
  readonly x: Float64Array;
  readonly y: Float64Array;
  readonly patchOf: Int32Array;
  /** Tick at which an eaten pellet reappears; -1 while it is lying. */
  readonly regrowAt: Int32Array;
  lying = 0;
  private readonly cells: number[][];
  private readonly cellOf: Int32Array;
  private readonly columns: number;
  private readonly rows: number;
  private readonly waiting: number[] = [];

  constructor(private readonly settings: ForageSettings, private readonly random: Random) {
    const { width, height, patches, patchMargin, patchSeparation, pelletsPerPatch, foodCell } = settings;
    for (let p = 0; p < patches; p++) {
      let best: Patch = { x: width / 2, y: height / 2 };
      for (let attempt = 0; attempt < PLACEMENT_TRIES; attempt++) {
        const candidate = {
          x: patchMargin + random.real() * (width - 2 * patchMargin),
          y: patchMargin + random.real() * (height - 2 * patchMargin),
        };
        best = candidate;
        if (this.patches.every((q) => Math.hypot(q.x - candidate.x, q.y - candidate.y) >= patchSeparation)) break;
      }
      this.patches.push(best);
    }
    const count = patches * pelletsPerPatch;
    this.x = new Float64Array(count);
    this.y = new Float64Array(count);
    this.patchOf = new Int32Array(count);
    this.regrowAt = new Int32Array(count).fill(-1);
    this.cellOf = new Int32Array(count);
    this.columns = Math.ceil(width / foodCell);
    this.rows = Math.ceil(height / foodCell);
    this.cells = Array.from({ length: this.columns * this.rows }, () => []);
    for (let i = 0; i < count; i++) {
      this.patchOf[i] = Math.floor(i / pelletsPerPatch);
      this.place(i);
    }
  }

  get count(): number {
    return this.x.length;
  }

  isLying(i: number): boolean {
    return this.regrowAt[i] < 0;
  }

  /** Puts pellet i at a fresh spot in its patch and files it. */
  private place(i: number): void {
    const { width, height, patchSpread, foodCell } = this.settings;
    const patch = this.patches[this.patchOf[i]];
    const x = Math.min(width - 1, Math.max(1, patch.x + this.random.normal() * patchSpread));
    const y = Math.min(height - 1, Math.max(1, patch.y + this.random.normal() * patchSpread));
    this.x[i] = x;
    this.y[i] = y;
    this.regrowAt[i] = -1;
    const cell = Math.floor(y / foodCell) * this.columns + Math.floor(x / foodCell);
    this.cellOf[i] = cell;
    this.cells[cell].push(i);
    this.lying++;
  }

  /** Takes pellet i off the ground and schedules its regrowth. */
  private take(i: number, tick: number): void {
    const cell = this.cells[this.cellOf[i]];
    const at = cell.indexOf(i);
    cell[at] = cell[cell.length - 1];
    cell.pop();
    const { regrowMin, regrowMax } = this.settings;
    this.regrowAt[i] = tick + regrowMin + Math.floor(this.random.real() * (regrowMax - regrowMin + 1));
    this.waiting.push(i);
    this.lying--;
  }

  /** Regrows every pellet whose time has come. */
  regrow(tick: number): void {
    for (let k = 0; k < this.waiting.length; k++) {
      const i = this.waiting[k];
      if (this.regrowAt[i] > tick) continue;
      this.waiting[k] = this.waiting[this.waiting.length - 1];
      this.waiting.pop();
      k--;
      this.place(i);
    }
  }

  private cellRange(low: number, high: number, count: number): [number, number] {
    const size = this.settings.foodCell;
    return [Math.max(0, Math.floor(low / size)), Math.min(count - 1, Math.floor(high / size))];
  }

  /** Eats every lying pellet within radius of (x, y); returns how many. */
  eat(x: number, y: number, radius: number, tick: number): number {
    const [c0, c1] = this.cellRange(x - radius, x + radius, this.columns);
    const [r0, r1] = this.cellRange(y - radius, y + radius, this.rows);
    const squared = radius * radius;
    let eaten = 0;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const cell = this.cells[r * this.columns + c];
        for (let k = cell.length - 1; k >= 0; k--) {
          const i = cell[k];
          const dx = this.x[i] - x, dy = this.y[i] - y;
          if (dx * dx + dy * dy > squared) continue;
          this.take(i, tick);
          eaten++;
        }
      }
    }
    return eaten;
  }

  /**
   * The nearest lying pellet in a cone from (x, y) along unit (dirX, dirY),
   * within range and within halfAngle radians of the direction. Writes its
   * nearness (1 - distance / range) and bearing (angle off the direction /
   * halfAngle, + to the cone's right) into out, or zeros if there is none.
   */
  look(x: number, y: number, dirX: number, dirY: number, range: number, halfAngle: number, out: Sighting): void {
    out.nearness = 0;
    out.bearing = 0;
    if (range <= 0) return;
    // The cone's bounding box is within the square of side 2 * range around the tip;
    // tighten it on the side the cone faces away from.
    const cosHalf = Math.cos(halfAngle);
    let left = x - range, right = x + range, top = y - range, bottom = y + range;
    const sinHalf = Math.sin(halfAngle);
    const ax = dirX * cosHalf - dirY * sinHalf, ay = dirX * sinHalf + dirY * cosHalf;
    const bx = dirX * cosHalf + dirY * sinHalf, by = -dirX * sinHalf + dirY * cosHalf;
    if (dirX < cosHalf) right = x + range * Math.max(0, ax, bx);
    if (-dirX < cosHalf) left = x + range * Math.min(0, ax, bx);
    if (dirY < cosHalf) bottom = y + range * Math.max(0, ay, by);
    if (-dirY < cosHalf) top = y + range * Math.min(0, ay, by);
    const [c0, c1] = this.cellRange(left, right, this.columns);
    const [r0, r1] = this.cellRange(top, bottom, this.rows);
    let best = range * range, bestX = 0, bestY = 0, found = false;
    for (let r = r0; r <= r1; r++) {
      for (let c = c0; c <= c1; c++) {
        const cell = this.cells[r * this.columns + c];
        for (let k = 0; k < cell.length; k++) {
          const i = cell[k];
          const dx = this.x[i] - x, dy = this.y[i] - y;
          const squared = dx * dx + dy * dy;
          if (squared > best) continue;
          const along = dx * dirX + dy * dirY;
          if (along < 0 || along * along < cosHalf * cosHalf * squared) continue;
          best = squared; bestX = dx; bestY = dy; found = true;
        }
      }
    }
    if (!found) return;
    const distance = Math.sqrt(best);
    out.nearness = 1 - distance / range;
    out.bearing = distance > 0 ? Math.atan2(dirX * bestY - dirY * bestX, dirX * bestX + dirY * bestY) / halfAngle : 0;
  }
}
