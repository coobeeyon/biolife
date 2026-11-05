// Rigid-body motion for forage creatures.
//
// A creature's state is its centre of mass (x, y), heading (radians; the
// body's +x axis points along (cos, sin) in the world), velocity and spin.
// The world's y axis points down the screen, so positive heading and spin
// turn clockwise as drawn: toward the creature's right.
//
// One tick:
//
//   1. Every fin with thrust u pushes at its middle with force
//      u * finForce * length along the fin reversed (-direction), so a fin
//      pointing backward pushes forward. Summed in the body frame this gives
//      a force and a torque about the centre of mass (r x F for each fin).
//   2. Velocity gains force / mass (the force turned into the world frame)
//      and spin gains torque / inertia.
//   3. Friction: velocity loses linearDamping of itself and spin loses
//      angularDamping of itself, so a creature that stops pushing coasts to
//      rest; then speed and spin are capped at maxSpeed and maxSpin.
//   4. Position and heading advance by velocity and spin (semi-implicit
//      Euler with a step of one tick).
//   5. Walls: if any part pokes out of the arena, the body is moved straight
//      back in and the deepest point gets a bouncing impulse (see
//      keepInside), which also turns a body that hits a wall off-centre.
//
// The damping is the same in every direction, so a body's shape alone does
// not decide where it can go: steering comes only from fins pushing off
// centre.

import type { Body } from './body';
import { FIN, ForageSettings } from './rules';

export interface Motion {
  x: number;
  y: number;
  heading: number;
  vx: number;
  vy: number;
  spin: number;
}

/** Force (body frame) and torque from a body's fins at these thrusts. */
export interface Push { fx: number; fy: number; torque: number }

export function finPush(body: Body, thrust: ArrayLike<number>, settings: ForageSettings, out: Push): Push {
  let fx = 0, fy = 0, torque = 0;
  const parts = body.parts;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    const u = thrust[i];
    if (part.type !== FIN || !(u > 0)) continue;
    const size = (u > 1 ? 1 : u) * settings.finForce * part.length;
    const px = -part.dirX * size, py = -part.dirY * size;
    fx += px;
    fy += py;
    torque += part.midX * py - part.midY * px;
  }
  out.fx = fx; out.fy = fy; out.torque = torque;
  return out;
}

const scratch: Push = { fx: 0, fy: 0, torque: 0 };

/** Advances a body's motion one tick under these fin thrusts (see the header); true if it touched a wall. */
export function move(motion: Motion, body: Body, thrust: ArrayLike<number>, settings: ForageSettings): boolean {
  const push = finPush(body, thrust, settings, scratch);
  const cos = Math.cos(motion.heading), sin = Math.sin(motion.heading);
  let vx = motion.vx + (push.fx * cos - push.fy * sin) / body.mass;
  let vy = motion.vy + (push.fx * sin + push.fy * cos) / body.mass;
  let spin = motion.spin + push.torque / body.inertia;
  vx *= 1 - settings.linearDamping;
  vy *= 1 - settings.linearDamping;
  spin *= 1 - settings.angularDamping;
  const speed = Math.hypot(vx, vy);
  if (speed > settings.maxSpeed) { vx *= settings.maxSpeed / speed; vy *= settings.maxSpeed / speed; }
  if (spin > settings.maxSpin) spin = settings.maxSpin;
  else if (spin < -settings.maxSpin) spin = -settings.maxSpin;
  motion.vx = vx;
  motion.vy = vy;
  motion.spin = spin;
  motion.x += vx;
  motion.y += vy;
  motion.heading += spin;
  if (motion.heading > Math.PI) motion.heading -= 2 * Math.PI;
  else if (motion.heading < -Math.PI) motion.heading += 2 * Math.PI;
  return keepInside(motion, body, settings);
}

/** World-frame extents of a body's parts about its centre: [left, top, right, bottom] offsets. */
export function extents(body: Body, heading: number, out: number[] = [0, 0, 0, 0]): number[] {
  const cos = Math.cos(heading), sin = Math.sin(heading);
  let left = body.hubX * cos - body.hubY * sin, right = left;
  let top = body.hubX * sin + body.hubY * cos, bottom = top;
  for (const part of body.parts) {
    const x = part.tipX * cos - part.tipY * sin, y = part.tipX * sin + part.tipY * cos;
    if (x < left) left = x; if (x > right) right = x;
    if (y < top) top = y; if (y > bottom) bottom = y;
  }
  // Parts are a tree from the hub, so every base is the hub or another part's tip.
  out[0] = left; out[1] = top; out[2] = right; out[3] = bottom;
  return out;
}

/**
 * Pushes a body back inside the walls. For each wall it pokes through, the
 * deepest point (the hub or a part's tip) is the contact: the body moves
 * straight back by the overshoot, and if that point is still moving into the
 * wall it gets an impulse along the wall's normal that reverses its normal
 * speed, scaled by wallBounce. The impulse acts at the contact, so a body
 * that strikes a wall off-centre is also turned (j = -(1 + e) v.n /
 * (1/m + (r x n)^2 / I)). Returns true if it poked through any wall.
 */
function keepInside(motion: Motion, body: Body, settings: ForageSettings): boolean {
  const cos = Math.cos(motion.heading), sin = Math.sin(motion.heading);
  // Deepest point toward each wall: offsets from the centre, world frame.
  let leftX = body.hubX * cos - body.hubY * sin, leftY = body.hubX * sin + body.hubY * cos;
  let rightX = leftX, rightY = leftY, topX = leftX, topY = leftY, bottomX = leftX, bottomY = leftY;
  for (const part of body.parts) {
    const x = part.tipX * cos - part.tipY * sin, y = part.tipX * sin + part.tipY * cos;
    if (x < leftX) { leftX = x; leftY = y; }
    if (x > rightX) { rightX = x; rightY = y; }
    if (y < topY) { topX = x; topY = y; }
    if (y > bottomY) { bottomX = x; bottomY = y; }
  }
  let touched = false;
  if (motion.x + leftX < 0) { motion.x = -leftX; strike(motion, body, leftX, leftY, 1, 0, settings.wallBounce); touched = true; }
  else if (motion.x + rightX > settings.width) { motion.x = settings.width - rightX; strike(motion, body, rightX, rightY, -1, 0, settings.wallBounce); touched = true; }
  if (motion.y + topY < 0) { motion.y = -topY; strike(motion, body, topX, topY, 0, 1, settings.wallBounce); touched = true; }
  else if (motion.y + bottomY > settings.height) { motion.y = settings.height - bottomY; strike(motion, body, bottomX, bottomY, 0, -1, settings.wallBounce); touched = true; }
  return touched;
}

/** Impulse at contact offset (rx, ry) against a wall whose inward normal is (nx, ny). */
function strike(motion: Motion, body: Body, rx: number, ry: number, nx: number, ny: number, bounce: number): void {
  const pointVx = motion.vx - motion.spin * ry, pointVy = motion.vy + motion.spin * rx;
  const inward = pointVx * nx + pointVy * ny;
  if (inward >= 0) return;
  const lever = rx * ny - ry * nx;
  const j = (-(1 + bounce) * inward) / (1 / body.mass + (lever * lever) / body.inertia);
  motion.vx += (j * nx) / body.mass;
  motion.vy += (j * ny) / body.mass;
  motion.spin += (j * lever) / body.inertia;
}
