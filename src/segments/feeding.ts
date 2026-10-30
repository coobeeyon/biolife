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

export function feedMouths(
  bodies: GrowingBody[],
  food: Remains[],
  tank: Tank,
  dt: number,
  params: FeedingParams = DEFAULT_FEEDING,
): FeedingResult {
  const segments = bodies.map(body => (body.alive ? body.worldSegments() : []));
  const result = { eaten: 0, drained: 0 };

  bodies.forEach((body, c) => {
    for (const { index, segment } of segments[c]) {
      const mouth = body.activeMouth(index);
      if (!mouth) {
        continue;
      }
      const tip = segment.b;
      const foodTouched = food.filter(item => {
        const d = offset(item.position, tip, tank);
        return item.energy > 0 && Math.hypot(d.x, d.y) <= mouth.size;
      });
      const preyTouched: { body: GrowingBody; index: number }[] = [];
      bodies.forEach((other, o) => {
        if (o === c) {
          return;
        }
        for (const target of segments[o]) {
          const width = other.gene(other.modules[target.index]).width;
          if (other.modules[target.index].alive && distanceToSegment(tip, target.segment, tank) <= mouth.size + width / 2) {
            preyTouched.push({ body: other, index: target.index });
          }
        }
      });
      const targets = foodTouched.length + preyTouched.length;
      if (targets === 0) {
        continue;
      }
      const each = (params.eatRate * Math.PI * mouth.size * mouth.size * dt) / targets;
      for (const item of foodTouched) {
        const taken = Math.min(each, item.energy);
        item.energy -= taken;
        result.eaten += taken;
        body.feed(index, taken * params.digestion);
      }
      for (const prey of preyTouched) {
        const taken = Math.min(each, prey.body.edible(prey.index));
        if (taken > 0) {
          prey.body.bite(prey.index, taken);
          result.drained += taken;
          body.feed(index, taken * params.digestion);
        }
      }
    }
  });

  return result;
}
