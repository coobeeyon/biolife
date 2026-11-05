// Eyes. Every eye looks out of its tip in a cone along its direction (in the
// world, so the body's heading turns it). The cone's half-angle is
// eyeHalfAngle degrees and its range is eyeRangePerLength times the eye's
// length, at most eyeMaxRange. Each eye senses two pairs of numbers:
//
//   food:     the nearest lying pellet in the cone;
//   creature: the nearest point of another living creature in the cone (its
//             hub, or the middle or tip of any of its parts).
//
// For each, nearness is 1 - distance / range (1 at the tip, falling to 0 at
// the edge of range; 0 when nothing is in view) and bearing is the angle of
// the thing off the eye's direction divided by the half-angle, so -1 at the
// cone's left edge, +1 at its right edge, 0 dead ahead (or nothing seen).
// A creature never sees itself.

import type { Creature } from './creature';
import type { Food, Sighting } from './food';
import { EYE, ForageSettings } from './rules';

export interface EyeCone { x: number; y: number; dirX: number; dirY: number; range: number }

const DEGREES = Math.PI / 180;

/** The world-frame cone of part i of a creature (which should be an eye). */
export function eyeCone(creature: Creature, i: number, settings: ForageSettings, out: EyeCone = { x: 0, y: 0, dirX: 0, dirY: 0, range: 0 }): EyeCone {
  const part = creature.body.parts[i];
  const cos = Math.cos(creature.heading), sin = Math.sin(creature.heading);
  out.x = creature.x + part.tipX * cos - part.tipY * sin;
  out.y = creature.y + part.tipX * sin + part.tipY * cos;
  out.dirX = part.dirX * cos - part.dirY * sin;
  out.dirY = part.dirX * sin + part.dirY * cos;
  out.range = Math.min(settings.eyeMaxRange, settings.eyeRangePerLength * part.length);
  return out;
}

const cone: EyeCone = { x: 0, y: 0, dirX: 0, dirY: 0, range: 0 };
const sighting: Sighting = { nearness: 0, bearing: 0 };

/** Fills the eye senses of a creature's tokens from the food and the other creatures. */
export function see(viewer: Creature, food: Food, creatures: readonly Creature[], settings: ForageSettings): void {
  const half = settings.eyeHalfAngle * DEGREES;
  const parts = viewer.body.parts;
  for (let i = 0; i < parts.length; i++) {
    if (parts[i].type !== EYE) continue;
    const token = viewer.tokens[i];
    eyeCone(viewer, i, settings, cone);
    food.look(cone.x, cone.y, cone.dirX, cone.dirY, cone.range, half, sighting);
    token.foodNearness = sighting.nearness;
    token.foodBearing = sighting.bearing;
    lookAtCreatures(viewer, creatures, half, sighting);
    token.creatureNearness = sighting.nearness;
    token.creatureBearing = sighting.bearing;
  }
}

function lookAtCreatures(viewer: Creature, creatures: readonly Creature[], half: number, out: Sighting): void {
  out.nearness = 0;
  out.bearing = 0;
  const cosHalf = Math.cos(half);
  let best = cone.range * cone.range, bestX = 0, bestY = 0, found = false;
  const consider = (x: number, y: number) => {
    const dx = x - cone.x, dy = y - cone.y;
    const squared = dx * dx + dy * dy;
    if (squared > best) return;
    const along = dx * cone.dirX + dy * cone.dirY;
    if (along < 0 || along * along < cosHalf * cosHalf * squared) return;
    best = squared; bestX = dx; bestY = dy; found = true;
  };
  for (const other of creatures) {
    if (other === viewer || other.dead) continue;
    const reach = other.body.radius + cone.range;
    if (Math.abs(other.x - cone.x) > reach || Math.abs(other.y - cone.y) > reach) continue;
    consider(other.worldX(other.body.hubX, other.body.hubY), other.worldY(other.body.hubX, other.body.hubY));
    for (const part of other.body.parts) {
      consider(other.worldX(part.midX, part.midY), other.worldY(part.midX, part.midY));
      consider(other.worldX(part.tipX, part.tipY), other.worldY(part.tipX, part.tipY));
    }
  }
  if (!found) return;
  const distance = Math.sqrt(best);
  out.nearness = 1 - distance / cone.range;
  out.bearing = distance > 0 ? Math.atan2(cone.dirX * bestY - cone.dirY * bestX, cone.dirX * bestX + cone.dirY * bestY) / half : 0;
}
