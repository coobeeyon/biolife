// Sight. Every live eye line looks out of its tip in a cone pointing the way
// the line points (base to tip, in the world, so rotation and bending turn
// it). The cone's half-angle is 30 degrees and its range is 10 times the
// eye's live length, at most 300 pixels, so a damaged eye sees less far and a
// severed or not yet revealed eye sees nothing.
//
// An eye senses three things, each as a nearness: 1 - distance / range, from
// 1 (touching its tip) down to 0 at the edge of range, and 0 when there is
// nothing of that kind in view:
//
//   leaf:   the nearest live leaf line of another biot;
//   threat: the nearest live mouth or tooth line of another biot;
//   mate:   the nearest live line, of any type, of another biot of the
//           opposite sex whose species tag is compatible (the mating rule).
//
// A biot never sees its own lines. Lines are tested exactly as segments: the
// part of a line inside the cone's wedge is found by clipping it against the
// wedge's two edges, and its distance is that of its point nearest the eye's
// tip. Biots look only on brain steps; candidates come from the world's box
// grid as it was filled at the start of the tick, searched a little beyond
// the cone in case they have moved since. A biot born this tick is not in the
// grid yet, so it cannot be seen until the next tick.

import type { Biot } from './biot';
import type { BoxGrid } from './box-grid';
import { compatibleSpecies } from './genome';
import { LEAF, MOUTH, SLOTS, TOOTH } from './rules';

export const EYE_HALF_ANGLE = 30;            // Degrees either side of the eye's direction
export const EYE_RANGE_PER_PIXEL = 10;       // Range per pixel of live eye length
export const EYE_MAX_RANGE = 300;

/** What an eye senses, in this order, per eye line. */
export const SIGHTS = 3;
export const SEE_LEAF = 0;
export const SEE_THREAT = 1;
export const SEE_MATE = 2;
export const SIGHT_NAMES = ['leaf', 'threat', 'mate'];

const GRID_SLACK = 16;                       // Pixels a biot may have moved since the grid was filled

const HALF = (EYE_HALF_ANGLE * Math.PI) / 180;
const COS_HALF = Math.cos(HALF);
const SIN_HALF = Math.sin(HALF);

export interface EyeCone {
  x: number; y: number;                      // The eye's tip, in the world
  dirX: number; dirY: number;                // Unit direction it looks in
  range: number;
}

/** The cone of a biot's eye line, or null if that line cannot see (not live, or no length). */
export function eyeCone(biot: Biot, slot: number): EyeCone | null {
  if (!biot.present(slot)) return null;
  const line = biot.body.lines[slot];
  const lx = line.ex - line.sx, ly = line.ey - line.sy;
  const length = Math.hypot(lx, ly);
  if (length === 0) return null;
  return {
    x: biot.x + line.ex, y: biot.y + line.ey,
    dirX: lx / length, dirY: ly / length,
    range: Math.min(EYE_MAX_RANGE, EYE_RANGE_PER_PIXEL * line.state),
  };
}

/**
 * Distance from a cone's tip to the nearest point of the segment (x1,y1)-(x2,y2)
 * that lies inside the cone's wedge, or Infinity if none does. The wedge is
 * where both edge normals (the direction turned inward by 90 - 30 degrees
 * either way) face the point; clipping the segment against both leaves the
 * part inside, and the nearest point of that part is the tip's projection
 * clamped to it. The caller compares the result with the range.
 */
export function distanceInCone(
  tipX: number, tipY: number, dirX: number, dirY: number,
  x1: number, y1: number, x2: number, y2: number,
): number {
  const px = x1 - tipX, py = y1 - tipY;
  const qx = x2 - x1, qy = y2 - y1;
  let low = 0, high = 1;
  // Edge normal one way: direction turned by +(90 - half-angle).
  let nx = dirX * SIN_HALF - dirY * COS_HALF, ny = dirX * COS_HALF + dirY * SIN_HALF;
  for (let edge = 0; edge < 2; edge++) {
    const start = nx * px + ny * py;
    const change = nx * qx + ny * qy;
    if (change === 0) {
      if (start < 0) return Infinity;
    } else {
      const t = -start / change;
      if (change > 0) { if (t > low) low = t; } else if (t < high) high = t;
      if (low > high) return Infinity;
    }
    // Edge normal the other way: direction turned by -(90 - half-angle).
    nx = dirX * SIN_HALF + dirY * COS_HALF;
    ny = -dirX * COS_HALF + dirY * SIN_HALF;
  }
  const squared = qx * qx + qy * qy;
  let t = squared > 0 ? -(px * qx + py * qy) / squared : low;
  if (t < low) t = low; else if (t > high) t = high;
  return Math.hypot(px + t * qx, py + t * qy);
}

// Scratch for one viewer's eyes: biots look one at a time, so nothing is allocated.
const eyeToken = new Int16Array(SLOTS);
const tipX = new Float64Array(SLOTS), tipY = new Float64Array(SLOTS);
const dirXs = new Float64Array(SLOTS), dirYs = new Float64Array(SLOTS);
const ranges = new Float64Array(SLOTS);
const coneLeft = new Float64Array(SLOTS), coneRight = new Float64Array(SLOTS);
const coneTop = new Float64Array(SLOTS), coneBottom = new Float64Array(SLOTS);
const nearest = new Float64Array(SLOTS * SIGHTS);
const facingEyes = new Int16Array(SLOTS);
const candidates: number[] = [];

/** Bounding box of eye k's cone (tip, both edge ends, and any axis the arc bulges across). */
function boundCone(k: number): void {
  const x = tipX[k], y = tipY[k], dx = dirXs[k], dy = dirYs[k], r = ranges[k];
  // Edge ends: the direction turned by +-half-angle.
  const ax = x + r * (dx * COS_HALF - dy * SIN_HALF), ay = y + r * (dx * SIN_HALF + dy * COS_HALF);
  const bx = x + r * (dx * COS_HALF + dy * SIN_HALF), by = y + r * (-dx * SIN_HALF + dy * COS_HALF);
  let left = Math.min(x, ax, bx), right = Math.max(x, ax, bx);
  let top = Math.min(y, ay, by), bottom = Math.max(y, ay, by);
  if (dx >= COS_HALF) right = x + r;
  if (-dx >= COS_HALF) left = x - r;
  if (dy >= COS_HALF) bottom = y + r;
  if (-dy >= COS_HALF) top = y - r;
  coneLeft[k] = left; coneRight[k] = right; coneTop[k] = top; coneBottom[k] = bottom;
}

/**
 * Fills viewer.brain.sight with what each of its eyes sees now (nearness per
 * kind, three numbers per line token; zero for non-eye lines). biots and grid
 * are the world's biots and its box grid, filled this tick from that list.
 */
export function see(viewer: Biot, biots: readonly Biot[], grid: BoxGrid): void {
  const brain = viewer.brain;
  const sight = brain.sight;
  sight.fill(0);
  let eyes = 0;
  let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity;
  for (const token of brain.eyeTokens) {
    const cone = eyeCone(viewer, brain.slots[token]);
    if (!cone || cone.range <= 0) continue;
    eyeToken[eyes] = token;
    tipX[eyes] = cone.x; tipY[eyes] = cone.y;
    dirXs[eyes] = cone.dirX; dirYs[eyes] = cone.dirY;
    ranges[eyes] = cone.range;
    boundCone(eyes);
    if (coneLeft[eyes] < left) left = coneLeft[eyes];
    if (coneRight[eyes] > right) right = coneRight[eyes];
    if (coneTop[eyes] < top) top = coneTop[eyes];
    if (coneBottom[eyes] > bottom) bottom = coneBottom[eyes];
    eyes++;
  }
  if (eyes === 0) return;
  nearest.fill(Infinity, 0, eyes * SIGHTS);

  candidates.length = 0;
  grid.collect(left - GRID_SLACK, top - GRID_SLACK, right + GRID_SLACK, bottom + GRID_SLACK, candidates);
  for (const index of candidates) {
    const other = biots[index];
    if (other === viewer || other.dead) continue;
    const live = other.body.liveByType;
    const mate = other.male !== viewer.male && compatibleSpecies(viewer.genome.species, other.genome.species);
    if (!mate && live[LEAF] <= 0 && live[MOUTH] <= 0 && live[TOOTH] <= 0) continue;
    const oLeft = other.left, oRight = other.right, oTop = other.top, oBottom = other.bottom;
    let facing = 0;                                 // Eyes whose cone box overlaps this biot's box
    for (let k = 0; k < eyes; k++) {
      if (oLeft > coneRight[k] || oRight < coneLeft[k] || oTop > coneBottom[k] || oBottom < coneTop[k]) continue;
      facingEyes[facing++] = k;
    }
    if (facing === 0) continue;
    const lines = other.body.lines;
    for (const slot of other.body.builtSlots) {
      const line = lines[slot];
      const type = line.type;
      const threat = type === MOUTH || type === TOOTH;
      if (!mate && type !== LEAF && !threat) continue;
      if (!other.present(slot)) continue;
      const x1 = other.x + line.sx, y1 = other.y + line.sy, x2 = other.x + line.ex, y2 = other.y + line.ey;
      const lowX = x1 < x2 ? x1 : x2, highX = x1 < x2 ? x2 : x1;
      const lowY = y1 < y2 ? y1 : y2, highY = y1 < y2 ? y2 : y1;
      for (let f = 0; f < facing; f++) {
        const k = facingEyes[f];
        if (highX < coneLeft[k] || lowX > coneRight[k] || highY < coneTop[k] || lowY > coneBottom[k]) continue;
        const distance = distanceInCone(tipX[k], tipY[k], dirXs[k], dirYs[k], x1, y1, x2, y2);
        if (distance > ranges[k]) continue;
        const at = k * SIGHTS;
        if (type === LEAF && distance < nearest[at + SEE_LEAF]) nearest[at + SEE_LEAF] = distance;
        if (threat && distance < nearest[at + SEE_THREAT]) nearest[at + SEE_THREAT] = distance;
        if (mate && distance < nearest[at + SEE_MATE]) nearest[at + SEE_MATE] = distance;
      }
    }
  }

  for (let k = 0; k < eyes; k++) {
    const to = eyeToken[k] * SIGHTS, at = k * SIGHTS;
    for (let kind = 0; kind < SIGHTS; kind++) {
      const distance = nearest[at + kind];
      if (distance <= ranges[k]) sight[to + kind] = 1 - distance / ranges[k];
    }
  }
}
