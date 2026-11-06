// The forage world: a walled rectangle with patches of food (food.ts) and a
// few creatures (creature.ts). Creatures do not touch one another yet; they
// only compete for the same pellets and can see each other.
//
// One tick:
//
//   1. pellets whose regrowth time has come reappear in their patches;
//   2. every living creature's eyes look (senses.ts), all before anyone
//      moves, so the order of creatures does not change what they see;
//   3. every living creature lives one step in turn: its controller fires
//      its fins, it moves, its mouths eat, it pays its costs;
//   4. the tick count advances.
//
// The dead stay in the list (marked dead, no longer drawn or seen) so their
// numbers can still be read. Everything random in the world - patch centres,
// pellet spots, regrowth delays and where creatures are placed - comes from
// one stream seeded by the world's seed; controllers that need randomness get
// their own stream (see controllerRandom), so swapping a controller does not
// move the food.
//
// Mirror worlds (settings.mirror, for studies of handedness): the same seed's
// world reflected top to bottom. Every patch centre and pellet spot is drawn
// as usual and then put at height - y, and a randomly placed creature at
// height - y with its heading negated, so what was on a creature's left is
// on its right. Top-to-bottom keeps the reflection exact in floating point
// (cos and sin of a negated heading are exactly the same and negated).
//
// Spreading creatures apart (for worlds of several, say a tank of four): a
// randomly placed creature can be asked to keep at least `apart` units from
// the creatures already there. Its spot is drawn as usual, again and again
// (up to APART_TRIES draws) until one is far enough; if none is, it takes
// the draw farthest from its nearest neighbour. The first creature of a
// world has no one to keep away from, so it goes exactly where it would
// alone, and with apart 0 (the default) nothing changes at all.

import { Random } from '../biots/random';
import type { Controller } from './controller';
import { Creature } from './creature';
import { Food } from './food';
import type { BodyGenome } from './genome';
import { extents } from './physics';
import { DEFAULT_SETTINGS, ForageSettings } from './rules';
import { see } from './senses';

const PLACEMENT_MARGIN = 20;
const APART_TRIES = 200;

export interface Placement { x: number; y: number; heading: number }

export class ForageWorld {
  readonly settings: ForageSettings;
  readonly seed: number;
  readonly random: Random;
  readonly food: Food;
  readonly creatures: Creature[] = [];
  tick = 0;
  private lastId = 0;

  constructor(seed = 1, settings: Partial<ForageSettings> = {}) {
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
    this.seed = seed;
    this.random = new Random(seed);
    this.food = new Food(this.settings, this.random);
  }

  /** A random stream for the n-th controller of this world, independent of the world's own. */
  controllerRandom(n = this.creatures.length): Random {
    return new Random((this.seed * 7919 + 104729 * (n + 1)) >>> 0);
  }

  /**
   * Adds a creature. Without a placement it goes at a random spot (the next
   * draws of the world's stream) with a random heading, clear of the walls,
   * and, if `apart` > 0, at least that far from the creatures already there
   * when the draws allow (see the header).
   */
  add(genome: BodyGenome, controller: Controller, placement?: Placement, apart = 0): Creature {
    const creature = new Creature(++this.lastId, genome, controller, this.settings);
    const { width, height } = this.settings;
    const margin = creature.body.radius + PLACEMENT_MARGIN;
    const draw = (): Placement => {
      const spot = {
        x: margin + this.random.real() * Math.max(0, width - 2 * margin),
        y: margin + this.random.real() * Math.max(0, height - 2 * margin),
        heading: (this.random.real() * 2 - 1) * Math.PI,
      };
      if (this.settings.mirror) { spot.y = height - spot.y; spot.heading = -spot.heading; }
      return spot;
    };
    const clearance = (spot: Placement) => this.creatures.reduce((nearest, other) => Math.min(nearest, Math.hypot(other.x - spot.x, other.y - spot.y)), Infinity);
    let spot = placement ?? draw();
    if (!placement && apart > 0) {
      let best = spot, bestClearance = clearance(spot);
      for (let tries = 1; bestClearance < apart && tries < APART_TRIES; tries++) {
        spot = draw();
        const c = clearance(spot);
        if (c > bestClearance) { best = spot; bestClearance = c; }
      }
      spot = best;
    }
    creature.x = spot.x;
    creature.y = spot.y;
    creature.heading = spot.heading;
    // Make sure it starts inside even if the placement was given by hand.
    const [left, top, right, bottom] = extents(creature.body, creature.heading);
    creature.x = Math.min(width - right, Math.max(-left, creature.x));
    creature.y = Math.min(height - bottom, Math.max(-top, creature.y));
    this.creatures.push(creature);
    return creature;
  }

  get living(): Creature[] {
    return this.creatures.filter((creature) => !creature.dead);
  }

  step(): void {
    const { creatures, settings, food } = this;
    food.regrow(this.tick);
    for (const creature of creatures) if (!creature.dead) see(creature, food, creatures, settings);
    for (const creature of creatures) creature.live(food, settings, this.tick);
    this.tick++;
  }

  /** The living creature nearest a world point, within its reach plus margin. */
  creatureAt(x: number, y: number, margin = 10): Creature | null {
    let best: Creature | null = null;
    let bestDistance = Infinity;
    for (const creature of this.creatures) {
      if (creature.dead) continue;
      const distance = Math.hypot(x - creature.x, y - creature.y);
      if (distance <= creature.body.radius + margin && distance < bestDistance) { best = creature; bestDistance = distance; }
    }
    return best;
  }
}
