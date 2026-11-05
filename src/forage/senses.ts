// Eyes. Every eye is a one-dimensional retina: a line of pixels with depth.
// It casts a fan of rays out of its tip, one per angle in RETINA (rules.ts),
// measured off the eye's direction (+ to its right), packed close together
// in the middle and spread out at the edges, like a fovea. Every ray reaches
// eyeRangePerLength times the eye's length, at most eyeMaxRange.
//
// Each ray reports the first thing it meets: its hit class (nothing, wall,
// pellet, another creature's fin, eye, mouth or shield, or another
// creature's hub) and its nearness, 1 - distance / range (1 at the eye's
// tip, falling to 0 at the end of the ray; 0 when it meets nothing). Nearer
// things hide what is behind them along the same ray. A creature never sees
// its own body, and its body does not get in the way of its own eyes.
//
// What the rays can meet (sizes in rules.ts):
//
//   walls:    the arena's edges, found directly from the ray's line;
//   pellets:  discs of radius pelletRadius. Each eye asks the food grid for
//             the pellets in the cells under its whole fan (the box around
//             the rays, widened by a pellet radius) once, and tests each of
//             those against every ray;
//   parts:    segments PART_RADIUS thick either side (capsules), and the hub
//             as a disc of HUB_RADIUS. Only creatures whose bounding box
//             overlaps the fan's box are tested.
//
// The rays live on the creature (creature.rays, see controller.ts), so the
// controller gets one token per ray. Their directions are fixed in the body
// frame; here they are turned into the world by the creature's heading.

import type { RayToken } from './controller';
import type { Creature } from './creature';
import type { Food } from './food';
import { ForageSettings, HIT_HUB, HIT_NOTHING, HIT_PART, HIT_PELLET, HIT_WALL, HUB_RADIUS, PART_RADIUS, RETINA } from './rules';

const RAYS = RETINA.length;
const worldX = new Float64Array(RAYS), worldY = new Float64Array(RAYS);
const best = new Float64Array(RAYS);
const hits = new Int32Array(RAYS);
const nearby: number[] = [];

/** How far an eye of this length sees. */
export function eyeRange(length: number, settings: ForageSettings): number {
  return Math.min(settings.eyeMaxRange, settings.eyeRangePerLength * length);
}

/** Distance along a ray from (x, y) along unit (dx, dy) to a disc, or Infinity; 0 if it starts inside. */
export function rayDisc(x: number, y: number, dx: number, dy: number, cx: number, cy: number, radius: number): number {
  const px = cx - x, py = cy - y;
  const squared = px * px + py * py;
  const rr = radius * radius;
  if (squared <= rr) return 0;
  const along = px * dx + py * dy;
  if (along <= 0) return Infinity;
  const off = squared - along * along;
  if (off > rr) return Infinity;
  return along - Math.sqrt(rr - off);
}

/**
 * Distance along a ray to a segment from (ax, ay) to (bx, by) thickened by
 * radius on every side (a capsule), or Infinity; 0 if it starts inside.
 * The nearer of the two end discs and the near long side.
 */
export function rayCapsule(
  x: number, y: number, dx: number, dy: number, ax: number, ay: number, bx: number, by: number, radius: number,
): number {
  let t = Math.min(rayDisc(x, y, dx, dy, ax, ay, radius), rayDisc(x, y, dx, dy, bx, by, radius));
  const ex = bx - ax, ey = by - ay;
  const length = Math.sqrt(ex * ex + ey * ey);
  if (length === 0) return t;
  const ux = ex / length, uy = ey / length;
  const qx = x - ax, qy = y - ay;
  const along = qx * ux + qy * uy, side = qy * ux - qx * uy;      // Origin in the segment's frame
  const dAlong = dx * ux + dy * uy, dSide = dy * ux - dx * uy;
  if (Math.abs(side) <= radius && along >= 0 && along <= length) return 0;
  if (dSide !== 0) {
    const s = ((side > 0 ? radius : -radius) - side) / dSide;
    const at = along + s * dAlong;
    if (s >= 0 && s < t && at >= 0 && at <= length) t = s;
  }
  return t;
}

/** Distance along a ray from inside the arena to its edge. */
export function rayWall(x: number, y: number, dx: number, dy: number, width: number, height: number): number {
  let t = Infinity;
  if (dx > 0) t = (width - x) / dx; else if (dx < 0) t = -x / dx;
  if (dy > 0) t = Math.min(t, (height - y) / dy); else if (dy < 0) t = Math.min(t, -y / dy);
  return t > 0 ? t : 0;
}

/** Fills every ray of a creature's eyes from the walls, the food and the other creatures. */
export function see(viewer: Creature, food: Food, creatures: readonly Creature[], settings: ForageSettings): void {
  const rays = viewer.rays;
  const cos = Math.cos(viewer.heading), sin = Math.sin(viewer.heading);
  // The rays of one eye are consecutive; RAYS of them per eye.
  for (let first = 0; first < rays.length; first += RAYS) {
    const eye = rays[first];
    const x = viewer.x + eye.x * cos - eye.y * sin;
    const y = viewer.y + eye.x * sin + eye.y * cos;
    const range = eye.range;
    let left = x, right = x, top = y, bottom = y;
    for (let k = 0; k < RAYS; k++) {
      const ray = rays[first + k];
      const dx = ray.dirX * cos - ray.dirY * sin, dy = ray.dirX * sin + ray.dirY * cos;
      worldX[k] = dx; worldY[k] = dy;
      const ex = x + dx * range, ey = y + dy * range;
      if (ex < left) left = ex; if (ex > right) right = ex;
      if (ey < top) top = ey; if (ey > bottom) bottom = ey;
      // Walls first: the arena is closed, so a ray meets one unless it ends sooner.
      const wall = rayWall(x, y, dx, dy, settings.width, settings.height);
      best[k] = wall < range ? wall : range;
      hits[k] = wall < range ? HIT_WALL : HIT_NOTHING;
    }

    // Pellets in the cells under the fan.
    const r = settings.pelletRadius;
    const count = food.gather(left - r, top - r, right + r, bottom + r, nearby);
    const reach = (range + r) * (range + r);
    for (let n = 0; n < count; n++) {
      const i = nearby[n];
      const px = food.x[i] - x, py = food.y[i] - y;
      if (px * px + py * py > reach) continue;
      for (let k = 0; k < RAYS; k++) {
        const t = rayDisc(x, y, worldX[k], worldY[k], food.x[i], food.y[i], r);
        if (t < best[k]) { best[k] = t; hits[k] = HIT_PELLET; }
      }
    }

    // Other creatures whose bounding box overlaps the fan's.
    for (const other of creatures) {
      if (other === viewer || other.dead) continue;
      const reachOther = other.body.radius + PART_RADIUS;
      if (other.x + reachOther < left || other.x - reachOther > right || other.y + reachOther < top || other.y - reachOther > bottom) continue;
      const oc = Math.cos(other.heading), os = Math.sin(other.heading);
      const hub = other.body;
      const hx = other.x + hub.hubX * oc - hub.hubY * os, hy = other.y + hub.hubX * os + hub.hubY * oc;
      for (let k = 0; k < RAYS; k++) {
        const t = rayDisc(x, y, worldX[k], worldY[k], hx, hy, HUB_RADIUS);
        if (t < best[k]) { best[k] = t; hits[k] = HIT_HUB; }
      }
      for (const part of other.body.parts) {
        const ax = other.x + part.baseX * oc - part.baseY * os, ay = other.y + part.baseX * os + part.baseY * oc;
        const bx = other.x + part.tipX * oc - part.tipY * os, by = other.y + part.tipX * os + part.tipY * oc;
        for (let k = 0; k < RAYS; k++) {
          const t = rayCapsule(x, y, worldX[k], worldY[k], ax, ay, bx, by, PART_RADIUS);
          if (t < best[k]) { best[k] = t; hits[k] = HIT_PART + part.type; }
        }
      }
    }

    for (let k = 0; k < RAYS; k++) {
      const ray: RayToken = rays[first + k];
      ray.hit = hits[k];
      ray.nearness = hits[k] === HIT_NOTHING ? 0 : 1 - best[k] / range;
    }
  }
}

/** Where a ray of a creature ends in the world: its hit point, or its far end if it met nothing. */
export function rayEnd(creature: Creature, ray: RayToken): { x: number; y: number; fromX: number; fromY: number } {
  const distance = (1 - ray.nearness) * ray.range;
  const bx = ray.x + ray.dirX * distance, by = ray.y + ray.dirY * distance;
  return { x: creature.worldX(bx, by), y: creature.worldY(bx, by), fromX: creature.worldX(ray.x, ray.y), fromY: creature.worldY(ray.x, ray.y) };
}
