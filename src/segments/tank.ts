// A tank: a population of creatures sharing one patch of water.
//
// Creatures shade each other, since sunlight is shared among everything
// covering the same patch, whichever creature it belongs to. Full-grown tips
// bud seeds; each seed lands a short distance off in the direction its tip
// pointed and grows from a mutated copy of its parent's genome. The tank has
// a population limit to keep it fast; while it is full, nothing buds.
// Creatures do not collide or push each other through the water.
//
// When a segment dies, part of what it was built from, plus any energy it
// still held, becomes a food particle where it died. Food does not rot, and
// new food keeps appearing at random places, up to a limit. A
// segment with a mouth share eats food it touches and bites living segments
// of other creatures it touches, draining their stored energy. Food gives off a smell
// that segments with a nose share can sense; muscles hear what their two
// segments smell.

import { DEFAULT_GROWTH, GrowingBody, GrowthGenome, GrowthParams, Sunlight, absorbedLight } from './growth';
import { mutate } from './mutation';
import { seededRandom } from './plants';
import { Segment } from './swim-physics';

// A mouth or nose share smaller than this does nothing (and costs only upkeep).
export const MIN_SHARE = 0.05;

export interface TankOptions {
  width: number;                  // World units; edges wrap around
  height: number;
  maxCreatures: number;
  growth: GrowthParams;
  dispersal: number;              // Typical distance a seed lands from its tip
  deadLinger: number;             // Seconds a dead body stays in the creature list
  initialFood: number;            // Food particles scattered at the start
  initialFoodEnergy: number;
  foodRadius: number;             // Reach of a food particle for touching mouths
  foodSpawnRate: number;          // New food particles per second
  foodSpawnEnergy: number;
  maxFood: number;                // No new food appears while there is this much
  eatRate: number;                // Energy per second per unit of mouth area
  digestion: number;              // Share of eaten energy a mouth keeps
  smellRange: number;             // Distance over which a food's smell fades
  smellScale: number;             // Smell strength at which a nose saturates
}

export interface Food {
  x: number;
  y: number;
  energy: number;
}

export const DEFAULT_TANK: TankOptions = {
  width: 48,
  height: 28,
  maxCreatures: 300,
  growth: { ...DEFAULT_GROWTH, maxSegments: 60, lightCell: 0.2 },
  dispersal: 2,
  deadLinger: 0,
  initialFood: 40,
  initialFoodEnergy: 2,
  foodRadius: 0.15,
  foodSpawnRate: 0.5,
  foodSpawnEnergy: 2,
  maxFood: 300,
  eatRate: 2,
  digestion: 0.8,
  smellRange: 3,
  smellScale: 2,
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
  food: Food[] = [];
  foodEaten = 0;
  bitten = 0;                     // Energy mouths have drained from living creatures
  private foodDue = 0;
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
    for (let k = 0; k < options.initialFood; k++) {
      this.food.push({ x: this.random() * options.width, y: this.random() * options.height, energy: options.initialFoodEnergy });
    }
  }

  // Shortest offset from b to a in the wrapping tank.
  private offset(ax: number, ay: number, bx: number, by: number): { dx: number; dy: number } {
    const { width, height } = this.options;
    let dx = ax - bx;
    let dy = ay - by;
    dx -= width * Math.round(dx / width);
    dy -= height * Math.round(dy / height);
    return { dx, dy };
  }

  // Smell at a point: every food particle contributes its energy, fading
  // with distance.
  smellAt(x: number, y: number): number {
    const range2 = 2 * this.options.smellRange * this.options.smellRange;
    let total = 0;
    for (const food of this.food) {
      const { dx, dy } = this.offset(x, y, food.x, food.y);
      const d2 = dx * dx + dy * dy;
      if (d2 < 9 * range2) {
        total += food.energy * Math.exp(-d2 / range2);
      }
    }
    return total;
  }

  private add(genome: GrowthGenome, parent: number, generation: number, x: number, y: number, heading: number, energy?: number): void {
    const body = new GrowingBody(genome, this.sunlight, this.options.growth, { x, y, heading }, undefined, energy);
    body.random = seededRandom(Math.floor(this.random() * 2 ** 31));
    this.creatures.push({ id: this.nextId++, parent, generation, genome, body, diedAt: null });
  }

  private bite(
    all: { index: number; segment: Segment }[],
    widths: number[],
    owners: { creature: number; module: number }[],
    living: TankCreature[],
    dt: number,
  ): void {
    // Bucket segments by the grid cells their bounding boxes cover.
    const cell = 1;
    const grid = new Map<number, number[]>();
    const key = (i: number, j: number) => (i + 1e4) * 4e4 + (j + 1e4);
    const cells = (k: number) => {
      const { a, b } = all[k].segment;
      const pad = widths[k] / 2;
      const result: number[] = [];
      for (let i = Math.floor((Math.min(a.x, b.x) - pad) / cell); i <= Math.floor((Math.max(a.x, b.x) + pad) / cell); i++) {
        for (let j = Math.floor((Math.min(a.y, b.y) - pad) / cell); j <= Math.floor((Math.max(a.y, b.y) + pad) / cell); j++) {
          result.push(key(i, j));
        }
      }
      return result;
    };
    all.forEach((_, k) => {
      for (const c of cells(k)) {
        const bucket = grid.get(c);
        if (bucket) bucket.push(k); else grid.set(c, [k]);
      }
    });

    all.forEach(({ segment }, k) => {
      const { creature, module } = owners[k];
      const predator = living[creature].body;
      const mouth = predator.shares(predator.modules[module]).mouth;
      if (mouth < MIN_SHARE) {
        return;
      }
      const victims = new Set<number>();
      for (const c of cells(k)) {
        for (const j of grid.get(c) ?? []) {
          if (owners[j].creature !== creature
            && segmentDistance(segment, all[j].segment) <= (widths[k] + widths[j]) / 2) {
            victims.add(j);
          }
        }
      }
      if (victims.size === 0) {
        return;
      }
      const length = Math.hypot(segment.b.x - segment.a.x, segment.b.y - segment.a.y);
      const each = (this.options.eatRate * mouth * length * widths[k] * dt) / victims.size;
      for (const j of victims) {
        const prey = living[owners[j].creature].body;
        const target = prey.modules[owners[j].module];
        const taken = Math.min(each, Math.max(0, target.energy));
        if (taken > 0) {
          prey.bite(owners[j].module, taken);
          predator.feed(module, taken * this.options.digestion);
          this.bitten += taken;
        }
      }
    });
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

    // 2. Mouths eat food they touch, sharing a particle in proportion to how
    // fast each could eat it. 3. Noses sense the smell at their segment.
    const smells = living.map(() => new Map<number, number>());
    const mouths: { k: number; rate: number }[][] = this.food.map(() => []);
    all.forEach(({ segment }, k) => {
      const { creature, module } = owners[k];
      const body = living[creature].body;
      const shares = body.shares(body.modules[module]);
      const length = Math.hypot(segment.b.x - segment.a.x, segment.b.y - segment.a.y);
      if (shares.nose >= MIN_SHARE) {
        const mid = { x: (segment.a.x + segment.b.x) / 2, y: (segment.a.y + segment.b.y) / 2 };
        smells[creature].set(module, shares.nose * Math.tanh(this.smellAt(mid.x, mid.y) / this.options.smellScale));
      }
      if (shares.mouth >= MIN_SHARE && length > 0) {
        const reach = widths[k] / 2 + this.options.foodRadius;
        this.food.forEach((food, f) => {
          // Distance from the food to the segment's centre line.
          const { dx, dy } = this.offset(food.x, food.y, segment.a.x, segment.a.y);
          const tx = (segment.b.x - segment.a.x) / length;
          const ty = (segment.b.y - segment.a.y) / length;
          const along = Math.max(0, Math.min(length, dx * tx + dy * ty));
          const distance = Math.hypot(dx - tx * along, dy - ty * along);
          if (distance <= reach) {
            mouths[f].push({ k, rate: this.options.eatRate * shares.mouth * length * widths[k] });
          }
        });
      }
    });
    this.food.forEach((food, f) => {
      const total = mouths[f].reduce((sum, mouth) => sum + mouth.rate, 0);
      if (total === 0) {
        return;
      }
      const eaten = Math.min(food.energy, total * dt);
      food.energy -= eaten;
      this.foodEaten += eaten;
      for (const mouth of mouths[f]) {
        const { creature, module } = owners[mouth.k];
        living[creature].body.feed(module, (eaten * mouth.rate / total) * this.options.digestion);
      }
    });

    // 3b. Mouths bite living segments of other creatures they touch,
    // draining stored energy. A segment with nothing stored has nothing to
    // give, but without it, it cannot pay its upkeep.
    this.bite(all, widths, owners, living, dt);

    // 4. Every creature takes its tick. Nothing buds while the tank is full.
    const room = this.living().length < maxCreatures;
    living.forEach((creature, c) => {
      const body = creature.body;
      body.canBud = room;
      body.step(dt, shares[c], smells[c]);
      body.pose.x = ((body.pose.x % width) + width) % width;
      body.pose.y = ((body.pose.y % height) + height) % height;
      if (!body.alive) {
        creature.diedAt = this.time + dt;
        this.deaths++;
      }
    });

    // 5. What died becomes food, and new food appears.
    for (const creature of living) {
      for (const remains of creature.body.remains) {
        this.food.push({
          x: ((remains.position.x % width) + width) % width,
          y: ((remains.position.y % height) + height) % height,
          energy: remains.energy,
        });
      }
      creature.body.remains = [];
    }
    const spawns = Math.floor(this.foodDue + this.options.foodSpawnRate * dt);
    this.foodDue += this.options.foodSpawnRate * dt - spawns;
    for (let k = 0; k < spawns && this.food.length < this.options.maxFood; k++) {
      this.food.push({ x: this.random() * width, y: this.random() * height, energy: this.options.foodSpawnEnergy });
    }
    this.food = this.food.filter(food => food.energy > 0.01);

    // 6. Seeds become creatures, as long as there is room. A seed that does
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

    // 7. Dead bodies are cleared away; their remains are already food.
    this.time += dt;
    this.creatures = this.creatures.filter(c => c.diedAt === null || this.time - c.diedAt < this.options.deadLinger);
  }
}

// Shortest distance between two line segments.
function segmentDistance(p: Segment, q: Segment): number {
  const pointToSegment = (x: number, y: number, s: Segment) => {
    const dx = s.b.x - s.a.x;
    const dy = s.b.y - s.a.y;
    const length2 = dx * dx + dy * dy;
    const t = length2 === 0 ? 0 : Math.max(0, Math.min(1, ((x - s.a.x) * dx + (y - s.a.y) * dy) / length2));
    return Math.hypot(x - (s.a.x + t * dx), y - (s.a.y + t * dy));
  };
  const cross = (ax: number, ay: number, bx: number, by: number) => ax * by - ay * bx;
  const d1 = cross(q.a.x - p.a.x, q.a.y - p.a.y, p.b.x - p.a.x, p.b.y - p.a.y);
  const d2 = cross(q.b.x - p.a.x, q.b.y - p.a.y, p.b.x - p.a.x, p.b.y - p.a.y);
  const d3 = cross(p.a.x - q.a.x, p.a.y - q.a.y, q.b.x - q.a.x, q.b.y - q.a.y);
  const d4 = cross(p.b.x - q.a.x, p.b.y - q.a.y, q.b.x - q.a.x, q.b.y - q.a.y);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) {
    return 0;
  }
  return Math.min(
    pointToSegment(p.a.x, p.a.y, q), pointToSegment(p.b.x, p.b.y, q),
    pointToSegment(q.a.x, q.a.y, p), pointToSegment(q.b.x, q.b.y, p),
  );
}
