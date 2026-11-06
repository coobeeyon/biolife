// Single-creature episodes, for measurements and tests: one body with one
// kind of controller in a fresh world of a given seed, run for a number of
// ticks (or until it dies), and what it achieved. The same seed gives the
// same food and the same starting spot whatever the controller, so
// controllers can be compared seed by seed. runControllerEpisode takes any
// controller (say, a trained brain, brain.ts) made fresh for the world.
// Turning is counted too: a tick on which the body spins faster than
// TURN_SPIN radians per tick is a right turn (spin > 0, clockwise as drawn)
// or a left one.

import { Random } from '../biots/random';
import { ConstantThrust, Controller, NoThrust, RandomThrust } from './controller';
import { ScriptedForager } from './forager';
import type { BodyGenome } from './genome';
import { ForageSettings } from './rules';
import { ForageWorld } from './world';

export type ControllerKind = 'scripted' | 'none' | 'constant' | 'random';
export const CONTROLLER_KINDS: readonly ControllerKind[] = ['scripted', 'none', 'constant', 'random'];

export function makeController(kind: ControllerKind, random: Random, settings: ForageSettings): Controller {
  switch (kind) {
    case 'scripted': return new ScriptedForager(random);
    case 'none': return new NoThrust();
    case 'constant': return new ConstantThrust(1);
    case 'random': return new RandomThrust(random);
  }
}

/** Spin (radians per tick) beyond which a tick counts as turning. */
export const TURN_SPIN = 0.002;

export interface EpisodeResult {
  ticks: number;                // Ticks lived (= the episode length if it survived)
  survived: boolean;
  pelletsEaten: number;
  energyEaten: number;
  upkeepPaid: number;
  thrustPaid: number;
  finalEnergy: number;
  distance: number;             // Path length travelled by the centre of mass
  wallTicks: number;            // Ticks spent touching a wall
  wallTouches: number;          // Separate touches (see creature.ts)
  rightTicks: number;           // Ticks spinning right faster than TURN_SPIN
  leftTicks: number;            // Ticks spinning left faster than TURN_SPIN
}

export function runEpisode(
  seed: number, genome: BodyGenome, kind: ControllerKind, ticks: number, settings: Partial<ForageSettings> = {},
): EpisodeResult {
  return runControllerEpisode(seed, genome, (random, world) => makeController(kind, random, world), ticks, settings);
}

/** An episode with a controller made by `build` (given the controller's random stream and the world's settings). */
export function runControllerEpisode(
  seed: number, genome: BodyGenome, build: (random: Random, settings: ForageSettings) => Controller, ticks: number,
  settings: Partial<ForageSettings> = {},
): EpisodeResult {
  const world = new ForageWorld(seed, settings);
  const creature = world.add(genome, build(world.controllerRandom(0), world.settings));
  let distance = 0, rightTicks = 0, leftTicks = 0;
  while (world.tick < ticks && !creature.dead) {
    const x = creature.x, y = creature.y;
    world.step();
    distance += Math.hypot(creature.x - x, creature.y - y);
    if (creature.spin > TURN_SPIN) rightTicks++;
    else if (creature.spin < -TURN_SPIN) leftTicks++;
  }
  return {
    ticks: creature.age,
    survived: !creature.dead,
    pelletsEaten: creature.pelletsEaten,
    energyEaten: creature.energyEaten,
    upkeepPaid: creature.upkeepPaid,
    thrustPaid: creature.thrustPaid,
    finalEnergy: creature.energy,
    distance,
    wallTicks: creature.wallTicks,
    wallTouches: creature.wallTouches,
    rightTicks,
    leftTicks,
  };
}
