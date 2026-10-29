// A tank: a population of creatures sharing one patch of water.
//
// Creatures shade each other, since sunlight is shared among everything
// covering the same patch, whichever creature it belongs to. Full-grown tips
// bud seeds; each seed lands a short distance off in the direction its tip
// pointed and grows from a mutated copy of its parent's genome. The tank has
// a population limit to keep it fast; while it is full, nothing buds.
// Creatures do not collide or push each other through the water.

import { DEFAULT_GROWTH, GrowingBody, GrowthGenome, GrowthParams, Sunlight, absorbedLight } from './growth';
import { mutate } from './mutation';
import { seededRandom } from './plants';
import { Segment } from './swim-physics';

export interface TankOptions {
  width: number;                  // World units; edges wrap around
  height: number;
  maxCreatures: number;
  growth: GrowthParams;
  dispersal: number;              // Typical distance a seed lands from its tip
  deadLinger: number;             // Seconds a dead body stays visible
}

export const DEFAULT_TANK: TankOptions = {
  width: 48,
  height: 28,
  maxCreatures: 40,
  growth: { ...DEFAULT_GROWTH, maxSegments: 60, lightCell: 0.2 },
  dispersal: 2,
  deadLinger: 20,
};

export interface TankCreature {
  id: number;
  parent: number;                 // Id of the parent, or -1 for a founder
  generation: number;             // 0 for founders
  genome: GrowthGenome;
  body: GrowingBody;
  diedAt: number | null;
}

export class Tank {
  creatures: TankCreature[] = [];
  time = 0;
  births = 0;
  deaths = 0;
  private nextId = 1;
  private random: () => number;

  constructor(
    founders: GrowthGenome[],
    readonly sunlight: Sunlight,
    readonly options: TankOptions = DEFAULT_TANK,
    seed = 1,
  ) {
    this.random = seededRandom(seed);
    const columns = Math.ceil(Math.sqrt((founders.length * options.width) / options.height));
    const rows = Math.ceil(founders.length / columns);
    founders.forEach((genome, k) => {
      const x = ((k % columns) + 0.5 + (this.random() - 0.5) * 0.4) * (options.width / columns);
      const y = (Math.floor(k / columns) + 0.5 + (this.random() - 0.5) * 0.4) * (options.height / rows);
      this.add({ seedEnergy: options.growth.seedEnergy, ...genome }, -1, 0, x, y, this.random() * Math.PI * 2);
    });
  }

  private add(genome: GrowthGenome, parent: number, generation: number, x: number, y: number, heading: number, energy?: number): void {
    const body = new GrowingBody(genome, this.sunlight, this.options.growth, { x, y, heading }, undefined, energy);
    this.creatures.push({ id: this.nextId++, parent, generation, genome, body, diedAt: null });
  }

  living(): TankCreature[] {
    return this.creatures.filter(c => c.body.alive);
  }

  step(dt: number): void {
    const { width, height, maxCreatures } = this.options;

    // 1. Light, shared across all creatures: give every living segment a
    // tank-wide index, work out what each absorbs, then hand each creature
    // its own share keyed by its own module indices.
    const living = this.living();
    const all: { index: number; segment: Segment }[] = [];
    const widths: number[] = [];
    const owners: { creature: number; module: number }[] = [];
    living.forEach((creature, c) => {
      for (const { index, segment } of creature.body.worldSegments()) {
        all.push({ index: widths.length, segment });
        widths.push(creature.body.gene(creature.body.modules[index]).width);
        owners.push({ creature: c, module: index });
      }
    });
    const absorbed = absorbedLight(all, widths, this.sunlight, this.options.growth.lightCell);
    const shares = living.map(() => new Map<number, number>());
    absorbed.forEach((value, k) => shares[owners[k].creature].set(owners[k].module, value));

    // 2. Every creature takes its tick. Nothing buds while the tank is full.
    const room = this.living().length < maxCreatures;
    living.forEach((creature, c) => {
      const body = creature.body;
      body.canBud = room;
      body.step(dt, shares[c]);
      body.pose.x = ((body.pose.x % width) + width) % width;
      body.pose.y = ((body.pose.y % height) + height) % height;
      if (!body.alive) {
        creature.diedAt = this.time + dt;
        this.deaths++;
      }
    });

    // 3. Seeds become creatures, as long as there is room. A seed that does
    // not fit is lost.
    for (const parent of living) {
      for (const seed of parent.body.seeds) {
        if (this.living().length >= maxCreatures) {
          break;
        }
        const distance = this.options.dispersal * (0.5 + this.random());
        const direction = seed.heading + (this.random() - 0.5);
        const x = seed.position.x + Math.cos(direction) * distance;
        const y = seed.position.y + Math.sin(direction) * distance;
        this.add(
          mutate(parent.genome, this.random),
          parent.id,
          parent.generation + 1,
          ((x % width) + width) % width,
          ((y % height) + height) % height,
          this.random() * Math.PI * 2,
          seed.energy,
        );
        this.births++;
      }
      parent.body.seeds = [];
    }

    // 4. Dead bodies linger a while, then are cleared away.
    this.time += dt;
    this.creatures = this.creatures.filter(c => c.diedAt === null || this.time - c.diedAt < this.options.deadLinger);
  }
}
