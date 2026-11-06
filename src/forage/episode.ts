// Single-creature episodes, for measurements and tests: one body with one
// kind of controller in a fresh world of a given seed, run for a number of
// ticks (or until it dies), and what it achieved. The same seed gives the
// same food and the same starting spot whatever the controller, so
// controllers can be compared seed by seed. runControllerEpisode takes any
// controller (say, a trained brain, brain.ts) made fresh for the world.
// Turning is counted too: a tick on which the body spins faster than
// TURN_SPIN radians per tick is a right turn (spin > 0, clockwise as drawn)
// or a left one.
//
// Group episodes (runGroupEpisode) put several creatures in one world, each
// with its own controller, and report each one's results the same way. They
// are added in order, the first where it would go alone and each of the
// others at least `apart` units from those already there (world.ts), and
// the episode runs until the tick limit or until all of them have died. A
// single-creature episode is a group episode of one.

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

/** Builds a controller from the controller's random stream and the world's settings. */
export type ControllerBuilder = (random: Random, settings: ForageSettings) => Controller;

/** An episode with a controller made by `build` (given the controller's random stream and the world's settings). */
export function runControllerEpisode(
  seed: number, genome: BodyGenome, build: ControllerBuilder, ticks: number, settings: Partial<ForageSettings> = {},
): EpisodeResult {
  return runGroupEpisode(seed, [{ genome, build }], ticks, 0, settings)[0];
}

export interface GroupMember { genome: BodyGenome; build: ControllerBuilder }

/** Several creatures in one world (see the header): each one's results, in the order given. */
export function runGroupEpisode(
  seed: number, members: readonly GroupMember[], ticks: number, apart = 0, settings: Partial<ForageSettings> = {},
): EpisodeResult[] {
  const world = new ForageWorld(seed, settings);
  const creatures = members.map(({ genome, build }, i) => world.add(genome, build(world.controllerRandom(i), world.settings), undefined, apart));
  const distance = new Array(creatures.length).fill(0);
  const rightTicks = new Array(creatures.length).fill(0);
  const leftTicks = new Array(creatures.length).fill(0);
  const x = new Array(creatures.length).fill(0);
  const y = new Array(creatures.length).fill(0);
  while (world.tick < ticks && creatures.some((creature) => !creature.dead)) {
    creatures.forEach((creature, i) => { x[i] = creature.x; y[i] = creature.y; });
    const living = creatures.map((creature) => !creature.dead);
    world.step();
    creatures.forEach((creature, i) => {
      if (!living[i]) return;
      distance[i] += Math.hypot(creature.x - x[i], creature.y - y[i]);
      if (creature.spin > TURN_SPIN) rightTicks[i]++;
      else if (creature.spin < -TURN_SPIN) leftTicks[i]++;
    });
  }
  return creatures.map((creature, i) => ({
    ticks: creature.age,
    survived: !creature.dead,
    pelletsEaten: creature.pelletsEaten,
    energyEaten: creature.energyEaten,
    upkeepPaid: creature.upkeepPaid,
    thrustPaid: creature.thrustPaid,
    finalEnergy: creature.energy,
    distance: distance[i],
    wallTicks: creature.wallTicks,
    wallTouches: creature.wallTouches,
    rightTicks: rightTicks[i],
    leftTicks: leftTicks[i],
  }));
}
