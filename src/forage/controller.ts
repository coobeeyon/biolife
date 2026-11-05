// The controller interface: what a creature's brain sees and what it says.
//
// Every tick a controller is handed one token per part, in body order, and
// the creature's global state, and fills in one thrust per token (0..1).
// Only fins act on their thrust; other tokens' outputs are ignored. A token
// describes its part in the body's own frame (x forward, y to the right, the
// origin at the centre of mass): type, length, middle, direction and, for
// eyes, what the eye sees this tick (nearness and bearing of the nearest
// pellet in its cone, and the same for the nearest other creature).
//
// The shape - a set of part tokens plus a global state in, one number per
// token out - is the one the biots transformer works on (src/biots/brain.ts):
// encodeTokens() turns a creature's tokens into fixed-length feature rows,
// one per part plus one global row, ready for such a network later.
//
// Baselines live here too: no thrust, constant thrust, and random thrust.
// Random thrust holds a fresh uniform 0..1 value per fin for a random
// 20..80 ticks before drawing again, so a body lurches about rather than
// buzzing (per-tick noise would average out to steady half thrust).

import { Random } from '../biots/random';
import { FIN, PART_TYPES } from './rules';

export interface PartToken {
  readonly type: number;
  readonly length: number;
  readonly x: number; readonly y: number;          // Middle, body frame
  readonly dirX: number; readonly dirY: number;    // Unit direction, body frame
  readonly tipX: number; readonly tipY: number;    // Tip, body frame
  // Eye senses, updated every tick (zero for parts that are not eyes):
  foodNearness: number;                            // 1 - d / range, 0 if no pellet in view
  foodBearing: number;                             // -1..1 across the cone, + to the eye's right
  creatureNearness: number;
  creatureBearing: number;
}

export interface ControllerInput {
  readonly tokens: readonly PartToken[];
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

/** Numbers per token row from encodeTokens. */
export const TOKEN_FEATURES = PART_TYPES + 13;
/** Body-frame distances are divided by this in token rows. */
export const TOKEN_SCALE = 30;

/**
 * Feature rows for a network: one per part, then one global row; returns the
 * number of rows. Part rows: type one-hot, x, y, dirX, dirY, length (lengths
 * over TOKEN_SCALE), the four eye senses, three zeros for global features,
 * global flag 0. Global row: zeros where part features go, then
 * energy / 1000, speed, spin * 10, global flag 1.
 */
export function encodeTokens(input: ControllerInput, out: Float64Array): number {
  const rows = input.tokens.length + 1;
  out.fill(0, 0, rows * TOKEN_FEATURES);
  input.tokens.forEach((token, i) => {
    const at = i * TOKEN_FEATURES;
    out[at + token.type] = 1;
    let k = at + PART_TYPES;
    out[k++] = token.x / TOKEN_SCALE;
    out[k++] = token.y / TOKEN_SCALE;
    out[k++] = token.dirX;
    out[k++] = token.dirY;
    out[k++] = token.length / TOKEN_SCALE;
    out[k++] = token.foodNearness;
    out[k++] = token.foodBearing;
    out[k++] = token.creatureNearness;
    out[k++] = token.creatureBearing;
  });
  const at = input.tokens.length * TOKEN_FEATURES + PART_TYPES + 9;
  out[at] = input.energy / 1000;
  out[at + 1] = input.speed;
  out[at + 2] = input.spin * 10;
  out[at + 3] = 1;
  return rows;
}
