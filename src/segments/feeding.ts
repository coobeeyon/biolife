// Mouths. A mouth sits at the tip of a segment whose gene has one, while
// that segment has no living children. Each tick
// it eats from food particles within its reach and eats living segments of
// other creatures within its reach (never its own creature): first their
// stored energy, then their tissue, worth what it cost to build, so eating
// a living thing takes the sunlight it banked by growing. It takes in energy
// at a rate set by its size, shared among everything it touches, and keeps
// a fixed share. A mouth also pays upkeep for its size, eating or not.

import { GrowingBody, Remains } from './growth';
import { Segment, Vec } from './swim-physics';

export interface FeedingParams {
  eatRate: number;                // Energy per second per unit of mouth area (π size²)
  digestion: number;              // Share of what a mouth takes that it keeps
}

export const DEFAULT_FEEDING: FeedingParams = { eatRate: 20, digestion: 0.8 };

export interface Tank {
  width: number;
  height: number;
}

// Shortest offset from b to a in a tank whose edges wrap around.
function offset(a: Vec, b: Vec, tank: Tank): Vec {
  let dx = a.x - b.x;
  let dy = a.y - b.y;
  dx -= tank.width * Math.round(dx / tank.width);
  dy -= tank.height * Math.round(dy / tank.height);
  return { x: dx, y: dy };
}

// Distance from a point to a segment's centre line, across wrapping edges.
function distanceToSegment(p: Vec, segment: Segment, tank: Tank): number {
  const d = offset(p, segment.a, tank);
  const ex = segment.b.x - segment.a.x;
  const ey = segment.b.y - segment.a.y;
  const length2 = ex * ex + ey * ey;
  const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, (d.x * ex + d.y * ey) / length2));
  return Math.hypot(d.x - t * ex, d.y - t * ey);
}

export interface FeedingResult {
  eaten: number;                  // Food energy taken from particles
  drained: number;                // Energy taken from living segments, store and tissue
}

// Bucket every living segment by the grid cells its padded bounding box
// covers, so a mouth only checks segments near it.
const CELL = 1;

function cellKey(i: number, j: number): number {
  return (i + 1e4) * 4e4 + (j + 1e4);
}

export function feedMouths(
  bodies: GrowingBody[],
  food: Remains[],
  tank: Tank,
  dt: number,
  params: FeedingParams = DEFAULT_FEEDING,
): FeedingResult {
  const segments = bodies.map(body => (body.alive ? body.worldSegments() : []));
  const result = { eaten: 0, drained: 0 };

  // Mouths first; if nothing has one, there is nothing to do.
  const mouths: { body: number; index: number; tip: Vec; size: number }[] = [];
  bodies.forEach((body, c) => {
    for (const { index, segment } of segments[c]) {
      const mouth = body.activeMouth(index);
      if (mouth && mouth.size > 0) {
        mouths.push({ body: c, index, tip: segment.b, size: mouth.size });
      }
    }
  });
  if (mouths.length === 0) {
    return result;
  }

  // Grid of prey segments. Positions near a wrapping edge are bucketed
  // where they are; a mouth checks the cells around its tip, wrapped.
  const columns = Math.ceil(tank.width / CELL);
  const rows = Math.ceil(tank.height / CELL);
  const wrapCell = (i: number, n: number) => ((i % n) + n) % n;
  const grid = new Map<number, { body: number; index: number; segment: Segment }[]>();
  bodies.forEach((body, c) => {
    for (const { index, segment } of segments[c]) {
      const pad = body.gene(body.modules[index]).width / 2;
      const i0 = Math.floor((Math.min(segment.a.x, segment.b.x) - pad) / CELL);
      const i1 = Math.floor((Math.max(segment.a.x, segment.b.x) + pad) / CELL);
      const j0 = Math.floor((Math.min(segment.a.y, segment.b.y) - pad) / CELL);
      const j1 = Math.floor((Math.max(segment.a.y, segment.b.y) + pad) / CELL);
      for (let i = i0; i <= i1; i++) {
        for (let j = j0; j <= j1; j++) {
          const key = cellKey(wrapCell(i, columns), wrapCell(j, rows));
          const bucket = grid.get(key);
          if (bucket) bucket.push({ body: c, index, segment }); else grid.set(key, [{ body: c, index, segment }]);
        }
      }
    }
  });

  // Food bucketed by cell too.
  const foodGrid = new Map<number, Remains[]>();
  for (const item of food) {
    const key = cellKey(wrapCell(Math.floor(item.position.x / CELL), columns), wrapCell(Math.floor(item.position.y / CELL), rows));
    const bucket = foodGrid.get(key);
    if (bucket) bucket.push(item); else foodGrid.set(key, [item]);
  }

  for (const mouth of mouths) {
    const body = bodies[mouth.body];
    const foodTouched: Remains[] = [];
    for (let i = Math.floor((mouth.tip.x - mouth.size) / CELL); i <= Math.floor((mouth.tip.x + mouth.size) / CELL); i++) {
      for (let j = Math.floor((mouth.tip.y - mouth.size) / CELL); j <= Math.floor((mouth.tip.y + mouth.size) / CELL); j++) {
        for (const item of foodGrid.get(cellKey(wrapCell(i, columns), wrapCell(j, rows))) ?? []) {
          const d = offset(item.position, mouth.tip, tank);
          if (item.energy > 0 && Math.hypot(d.x, d.y) <= mouth.size) {
            foodTouched.push(item);
          }
        }
      }
    }

    const preyTouched: { body: GrowingBody; index: number }[] = [];
    const seen = new Set<string>();
    const reach = mouth.size + 0.5;
    const i0 = Math.floor((mouth.tip.x - reach) / CELL);
    const i1 = Math.floor((mouth.tip.x + reach) / CELL);
    const j0 = Math.floor((mouth.tip.y - reach) / CELL);
    const j1 = Math.floor((mouth.tip.y + reach) / CELL);
    for (let i = i0; i <= i1; i++) {
      for (let j = j0; j <= j1; j++) {
        for (const target of grid.get(cellKey(wrapCell(i, columns), wrapCell(j, rows))) ?? []) {
          const id = `${target.body}:${target.index}`;
          if (target.body === mouth.body || seen.has(id)) {
            continue;
          }
          seen.add(id);
          const other = bodies[target.body];
          const width = other.gene(other.modules[target.index]).width;
          if (other.modules[target.index].alive && distanceToSegment(mouth.tip, target.segment, tank) <= mouth.size + width / 2) {
            preyTouched.push({ body: other, index: target.index });
          }
        }
      }
    }

    const targets = foodTouched.length + preyTouched.length;
    if (targets === 0) {
      continue;
    }
    const each = (params.eatRate * Math.PI * mouth.size * mouth.size * dt) / targets;
    for (const item of foodTouched) {
      const taken = Math.min(each, item.energy);
      item.energy -= taken;
      result.eaten += taken;
      body.feed(mouth.index, taken * params.digestion);
    }
    for (const prey of preyTouched) {
      const taken = Math.min(each, prey.body.edible(prey.index));
      if (taken > 0) {
        prey.body.bite(prey.index, taken);
        result.drained += taken;
        body.feed(mouth.index, taken * params.digestion);
      }
    }
  }

  return result;
}
