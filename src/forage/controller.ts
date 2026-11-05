// The controller interface: what a creature's brain sees and what it says.
//
// Every tick a controller is handed one token per part, in body order, one
// token per eye ray, and the creature's global state, and fills in one
// thrust per part token (0..1). Only fins act on their thrust. Tokens are in
// the body's own frame (x forward, y to the right, the origin at the centre
// of mass):
//
//   part token: type, length, middle, direction and tip. Fixed for life.
//   ray token:  one pixel of an eye's retina (senses.ts): which eye, where
//               the ray starts (the eye's tip), its direction, its range,
//               and this tick what it met first (hit class, rules.ts) and
//               how near (1 - distance / range, 0 if nothing). An eye's rays
//               come together, left to right.
//
// The shape - a set of tokens plus a global state in, one number per token
// out - is the one the biots transformer works on (src/biots/brain.ts):
// encodeTokens() turns a creature's tokens into fixed-length feature rows,
// one per part, one per ray and one global row, ready for such a network.
//
// Baselines live here too: no thrust, constant thrust, and random thrust.
// Random thrust holds a fresh uniform 0..1 value per fin for a random
// 20..80 ticks before drawing again, so a body lurches about rather than
// buzzing (per-tick noise would average out to steady half thrust).

import { Random } from '../biots/random';
import { FIN, HIT_CLASSES, PART_TYPES } from './rules';

export interface PartToken {
  readonly type: number;
  readonly length: number;
  readonly x: number; readonly y: number;          // Middle, body frame
  readonly dirX: number; readonly dirY: number;    // Unit direction, body frame
  readonly tipX: number; readonly tipY: number;    // Tip, body frame
}

export interface RayToken {
  readonly eye: number;                            // Index of its eye's part token
  readonly offset: number;                         // Radians off the eye's direction, + to its right
  readonly x: number; readonly y: number;          // Where it starts (the eye's tip), body frame
  readonly dirX: number; readonly dirY: number;    // Unit direction, body frame
  readonly range: number;
  // Updated every tick:
  hit: number;                                     // Hit class of the first thing it meets
  nearness: number;                                // 1 - distance / range, 0 if it meets nothing
}

export interface ControllerInput {
  readonly tokens: readonly PartToken[];
  readonly rays: readonly RayToken[];
  readonly energy: number;
  readonly speed: number;                          // Units per tick
  readonly forwardSpeed: number;                   // Velocity along the body's +x axis (forward)
  readonly sideSpeed: number;                      // Velocity along the body's +y axis (to its right)
  readonly spin: number;                           // Radians per tick, + clockwise as drawn (turning right)
  readonly age: number;                            // Ticks lived
}

export interface Controller {
  readonly name: string;
  /** Fills thrust[i] (0..1) for token i; the array arrives zeroed. */
  act(input: ControllerInput, thrust: Float64Array): void;
}

export class NoThrust implements Controller {
  readonly name = 'no thrust';
  act(): void {}
}

export class ConstantThrust implements Controller {
  readonly name: string;
  constructor(private readonly level = 1) {
    this.name = level === 1 ? 'constant thrust' : `constant thrust ${level}`;
  }
  act(input: ControllerInput, thrust: Float64Array): void {
    input.tokens.forEach((token, i) => { if (token.type === FIN) thrust[i] = this.level; });
  }
}

export class RandomThrust implements Controller {
  readonly name = 'random thrust';
  private levels: number[] = [];
  private until: number[] = [];
  constructor(private readonly random: Random, private readonly minHold = 20, private readonly maxHold = 80) {}
  act(input: ControllerInput, thrust: Float64Array): void {
    input.tokens.forEach((token, i) => {
      if (token.type !== FIN) return;
      if (!(input.age < this.until[i])) {
        this.levels[i] = this.random.real();
        this.until[i] = input.age + this.minHold + this.random.below(this.maxHold - this.minHold + 1);
      }
      thrust[i] = this.levels[i];
    });
  }
}

/**
 * Where each feature sits in a token row from encodeTokens. Every row starts
 * with its kind (one-hot: part, ray, global). Part rows fill the part type
 * (one-hot), x, y (the middle), dirX, dirY and length. Ray rows fill x, y
 * (the eye's tip), dirX, dirY (the ray's direction), the hit class (one-hot,
 * nothing included) and nearness. The global row fills energy / 1000, speed
 * and spin * 10. Body-frame distances are over TOKEN_SCALE. Everything else
 * is zero, including two spare slots at the end for later senses.
 */
export const ROW = {
  kind: 0,                     // 3: part, ray, global
  type: 3,                     // PART_TYPES
  x: 3 + PART_TYPES,
  y: 4 + PART_TYPES,
  dirX: 5 + PART_TYPES,
  dirY: 6 + PART_TYPES,
  length: 7 + PART_TYPES,
  hit: 8 + PART_TYPES,         // HIT_CLASSES
  nearness: 8 + PART_TYPES + HIT_CLASSES,
  energy: 9 + PART_TYPES + HIT_CLASSES,
  speed: 10 + PART_TYPES + HIT_CLASSES,
  spin: 11 + PART_TYPES + HIT_CLASSES,
  spare: 12 + PART_TYPES + HIT_CLASSES,   // 2
} as const;
export const KIND_PART = 0;
export const KIND_RAY = 1;
export const KIND_GLOBAL = 2;
/** Numbers per token row from encodeTokens. */
export const TOKEN_FEATURES = ROW.spare + 2;
/** Body-frame distances are divided by this in token rows. */
export const TOKEN_SCALE = 30;

/** Rows encodeTokens writes for this input: parts, rays, then the global row. */
export function tokenRows(input: ControllerInput): number {
  return input.tokens.length + input.rays.length + 1;
}

/** Feature rows for a network (see ROW), into out; returns the number of rows. */
export function encodeTokens(input: ControllerInput, out: Float64Array): number {
  const rows = tokenRows(input);
  out.fill(0, 0, rows * TOKEN_FEATURES);
  let at = 0;
  for (const token of input.tokens) {
    out[at + ROW.kind + KIND_PART] = 1;
    out[at + ROW.type + token.type] = 1;
    out[at + ROW.x] = token.x / TOKEN_SCALE;
    out[at + ROW.y] = token.y / TOKEN_SCALE;
    out[at + ROW.dirX] = token.dirX;
    out[at + ROW.dirY] = token.dirY;
    out[at + ROW.length] = token.length / TOKEN_SCALE;
    at += TOKEN_FEATURES;
  }
  for (const ray of input.rays) {
    out[at + ROW.kind + KIND_RAY] = 1;
    out[at + ROW.x] = ray.x / TOKEN_SCALE;
    out[at + ROW.y] = ray.y / TOKEN_SCALE;
    out[at + ROW.dirX] = ray.dirX;
    out[at + ROW.dirY] = ray.dirY;
    out[at + ROW.hit + ray.hit] = 1;
    out[at + ROW.nearness] = ray.nearness;
    at += TOKEN_FEATURES;
  }
  out[at + ROW.kind + KIND_GLOBAL] = 1;
  out[at + ROW.energy] = input.energy / 1000;
  out[at + ROW.speed] = input.speed;
  out[at + ROW.spin] = input.spin * 10;
  return rows;
}
