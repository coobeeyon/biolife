// Growth: a body that builds itself from a seed in sunlight.
//
// The genome is a small continuous L-system. Each symbol describes one kind
// of segment: how long and wide it grows, how strongly it photosynthesizes,
// and which child segments sprout from its tip once it is nearly full grown.
// Growth itself is continuous: a segment lengthens at a rate set by how much
// energy it holds, and the discrete rewriting step (sprouting) fires when its
// length crosses a threshold. This follows differential L-systems
// (Prusinkiewicz, Hammel and Mjolsness, 1993).
//
// Energy is local. Each segment holds its own store, earns from sunlight in
// proportion to its exposed area and photosynthetic capacity, pays upkeep for
// its area, pays to build new length, and exchanges energy with the segment it
// grew from by diffusion. A segment whose store goes negative dies, along with
// everything that grew from it. Overlapping segments share the light falling
// on the same patch of water, so crowded growth starves itself.
//
// Bodies have no muscles yet: joints are rigid at their genome angles. The
// body still floats in the same syrup as the swimmers, so lengthening
// segments push it around a little.

import { Fluid, Pose, SYRUP, Segment, SegmentMotion, Shape, Vec, forceFreeVelocity, pointForces, toWorld } from './swim-physics';

export interface ChildGene {
  symbol: number;
  angle: number;                  // Radians, relative to the parent's direction
}

// A muscle sits at the base of a segment and bends it against the segment it
// grew from. Each tick a tiny net reads the muscle's own bend, its parent's
// bend, the mean bend of its children, its own memory, and the smell sensed
// by the two segments it joins, and outputs a new memory and a bending step.
// Weights are in input order:
// [own bend, parent bend, children's mean bend, memory, bias, smell].
// A missing smell weight counts as zero.
export interface MuscleGene {
  strength: number;               // Largest bending rate, radians per second
  memoryWeights: number[];
  stepWeights: number[];
}

export interface SymbolGene {
  name: string;
  maxLength: number;
  width: number;
  photosynthesis: number;         // 0 (none) to 1 (full leaf); used when traits is absent
  traits?: number[];              // Scores for [green, mouth, nose, plain]; softmax gives the shares
  growthRate: number;             // Length per second when well supplied
  sproutAt: number;               // Fraction of maxLength at which children sprout
  children: ChildGene[];
  budChance?: number;             // Chance it buds a seed instead of its children; defaults to the world's
  muscle?: MuscleGene;            // Absent: the joint at its base is rigid
}

export interface GrowthGenome {
  seed: number;                   // Symbol of the first segment
  symbols: SymbolGene[];
  seedEnergy?: number;            // Energy each seed carries; defaults to the world's
}

export interface GrowthParams {
  maintenance: number;            // Upkeep per unit area per second
  photosynthesisUpkeep: number;   // Extra upkeep fraction per unit of green share
  mouthUpkeep: number;            // Extra upkeep fraction per unit of mouth share
  noseUpkeep: number;             // Extra upkeep fraction per unit of nose share
  remainsFraction: number;        // Share of a dead segment's building cost left as food
  budChance: number;              // Default chance a segment buds a seed instead of its children
  buildCost: number;              // Energy per unit area of new tissue
  growthBudget: number;           // Largest share of its store a segment spends on growth per step
  budLength: number;              // Length a new child starts at; the parent pays to build it
  halfSaturation: number;         // Energy density at which growth runs at half speed
  transport: number;              // Diffusion rate between joined segments
  lightCell: number;              // Size of the patches that light is shared over
  starvationDebt: number;         // Energy debt per unit area at which a segment dies
  maxBend: number;                // Largest bend either way from a joint's genome angle
  physicsSubsteps: number;        // Fluid solves per tick while muscles move
  maxSegments: number;
  seedEnergy: number;
  seedLength: number;
}

export const DEFAULT_GROWTH: GrowthParams = {
  maintenance: 0.25,
  photosynthesisUpkeep: 0.6,
  mouthUpkeep: 0.6,
  noseUpkeep: 0.6,
  remainsFraction: 0.5,
  budChance: 0.1,
  buildCost: 1.5,
  growthBudget: 0.5,
  budLength: 0.02,
  halfSaturation: 0.5,
  transport: 0.5,
  lightCell: 0.1,
  starvationDebt: 0.5,
  maxBend: 1.2,
  physicsSubsteps: 5,
  maxSegments: 500,
  seedEnergy: 1,
  seedLength: 0.05,
};

export interface TraitShares {
  green: number;
  mouth: number;
  nose: number;
  plain: number;
}

// How a segment type divides its capacity. All shares sum to 1, so a segment
// cannot be fully everything at once. Genomes written before traits existed
// are part green, part plain.
export function traitShares(gene: SymbolGene): TraitShares {
  if (!gene.traits) {
    return { green: gene.photosynthesis, mouth: 0, nose: 0, plain: 1 - gene.photosynthesis };
  }
  const top = Math.max(...gene.traits);
  const weights = gene.traits.map(score => Math.exp(score - top));
  const total = weights.reduce((a, b) => a + b, 0);
  const [green, mouth, nose, plain] = weights.map(w => w / total);
  return { green, mouth, nose, plain };
}

// Sunlight in energy per unit area per second at a world position.
export type Sunlight = (x: number, y: number) => number;

export const uniformSun = (strength: number): Sunlight => () => strength;

export interface Module {
  symbol: number;
  parent: number;                 // Index of the segment it grew from, or -1
  angle: number;                  // Genome angle relative to the parent's direction
  bend: number;                   // Muscle's current bend away from that angle
  memory: number;                 // Muscle net's memory
  length: number;
  energy: number;
  sprouted: boolean;
  alive: boolean;
  fruiting?: boolean;             // Chose to bud seeds instead of its children
}

export interface EnergyLedger {
  seed: number;
  income: number;
  upkeep: number;
  building: number;
  muscle: number;                 // Work muscles did against the water
  seeds: number;                  // Energy given to seeds
  eaten: number;                  // Energy taken in by mouths
  bitten: number;                 // Energy other creatures' mouths took from it
  lost: number;                   // Stored energy of segments that died
}

// What a dead segment leaves behind, for the tank to turn into food.
export interface Remains {
  position: Vec;
  energy: number;
}

// A seed budded off a tip, waiting for the tank to turn it into a creature.
export interface Seed {
  position: Vec;                  // World position of the tip it budded from
  heading: number;                // World direction the tip was pointing
  energy: number;
}

interface Placement {
  base: Vec;
  direction: number;
}

export class GrowingBody {
  modules: Module[];
  pose: Pose;
  time = 0;
  deaths = 0;
  ledger: EnergyLedger;
  lastIncome: number[] = [];
  lastMusclePower = 0;            // Muscle work charged per second over the last tick
  lastNetMusclePower = 0;         // Same, counting negative work too
  lastDissipation = 0;            // Energy lost to the fluid per second over the last tick
  seeds: Seed[] = [];             // Budded since the tank last collected them
  remains: Remains[] = [];        // Left by segments that died since the tank last collected them
  canBud = false;                 // Only a tank with room for new creatures turns this on
  random: () => number = () => 1; // The tank supplies a seeded stream; alone, a body never fruits

  constructor(
    readonly genome: GrowthGenome,
    readonly sunlight: Sunlight,
    readonly params: GrowthParams = DEFAULT_GROWTH,
    pose: Pose = { x: 0, y: 0, heading: 0 },
    readonly fluid: Fluid = SYRUP,
    startEnergy?: number,           // What its parent actually paid, if it came from a seed
  ) {
    this.pose = { ...pose };
    const energy = startEnergy ?? this.seedEnergy;
    this.modules = [{
      symbol: genome.seed,
      parent: -1,
      angle: 0,
      bend: 0,
      memory: 0,
      length: params.seedLength,
      energy,
      sprouted: false,
      alive: true,
    }];
    this.ledger = { seed: energy, income: 0, upkeep: 0, building: 0, muscle: 0, seeds: 0, eaten: 0, bitten: 0, lost: 0 };
  }

  get seedEnergy(): number {
    return this.genome.seedEnergy ?? this.params.seedEnergy;
  }

  get alive(): boolean {
    return this.modules[0].alive;
  }

  gene(module: Module): SymbolGene {
    return this.genome.symbols[module.symbol];
  }

  shares(module: Module): TraitShares {
    return traitShares(this.gene(module));
  }

  // Energy a mouth took in, delivered by the tank before the tick.
  feed(index: number, energy: number): void {
    this.modules[index].energy += energy;
    this.ledger.eaten += energy;
  }

  // Energy another creature's mouth drained from a segment.
  bite(index: number, energy: number): void {
    this.modules[index].energy -= energy;
    this.ledger.bitten += energy;
  }

  area(module: Module): number {
    return module.length * this.gene(module).width;
  }

  totalEnergy(): number {
    return this.modules.reduce((sum, m) => sum + (m.alive ? m.energy : 0), 0);
  }

  livingCount(): number {
    return this.modules.filter(m => m.alive).length;
  }

  // Base point and direction of every segment in the body frame. Parents
  // always precede their children in the module list.
  private placements(): Placement[] {
    const placed: Placement[] = [];
    this.modules.forEach((module, index) => {
      if (module.parent < 0) {
        placed[index] = { base: { x: 0, y: 0 }, direction: module.angle };
        return;
      }
      const parent = placed[module.parent];
      const parentModule = this.modules[module.parent];
      placed[index] = {
        base: {
          x: parent.base.x + Math.cos(parent.direction) * parentModule.length,
          y: parent.base.y + Math.sin(parent.direction) * parentModule.length,
        },
        direction: parent.direction + module.angle + module.bend,
      };
    });
    return placed;
  }

  private bodySegments(placed: Placement[], includeDead = false): { indices: number[]; shape: Shape } {
    const indices: number[] = [];
    const shape: Shape = [];
    this.modules.forEach((module, index) => {
      if (!module.alive && !includeDead) {
        return;
      }
      const { base, direction } = placed[index];
      indices.push(index);
      shape.push({
        a: base,
        b: { x: base.x + Math.cos(direction) * module.length, y: base.y + Math.sin(direction) * module.length },
      });
    });
    return { indices, shape };
  }

  // Segments in world coordinates, with their module indices. Dead segments
  // are included only on request, for drawing.
  worldSegments(includeDead = false): { index: number; segment: Segment }[] {
    const { indices, shape } = this.bodySegments(this.placements(), includeDead);
    return shape.map((segment, i) => ({
      index: indices[i],
      segment: { a: toWorld(segment.a, this.pose), b: toWorld(segment.b, this.pose) },
    }));
  }

  // One tick. A tank holding several creatures passes in the light each
  // segment absorbed (keyed by module index), so that creatures shade each
  // other; a lone body works out its own.
  step(dt: number, sharedLight?: Map<number, number>, smell?: Map<number, number>): void {
    if (!this.alive) {
      return;
    }
    const p = this.params;
    const count = this.modules.length;
    const area = this.modules.map(m => this.area(m));

    // 1. Sunlight, shared between segments that cover the same patch.
    const income = sharedLight ?? absorbedLight(this.worldSegments(), this.modules.map(m => this.gene(m).width), this.sunlight, p.lightCell);
    this.lastIncome = this.modules.map((m, i) => (m.alive ? (income.get(i) ?? 0) * this.shares(m).green : 0));
    this.modules.forEach((m, i) => {
      if (m.alive) {
        m.energy += this.lastIncome[i] * dt;
        this.ledger.income += this.lastIncome[i] * dt;
      }
    });

    // 2. Diffusion between each segment and the one it grew from. Fluxes come
    // from the start-of-step state so the result does not depend on order.
    const floorArea = (i: number) => Math.max(area[i], 0.05 * this.gene(this.modules[i]).width);
    const density = this.modules.map((m, i) => m.energy / floorArea(i));
    const flux = new Array(count).fill(0);
    this.modules.forEach((m, i) => {
      if (!m.alive || m.parent < 0) {
        return;
      }
      const j = m.parent;
      const flow = p.transport * Math.min(floorArea(i), floorArea(j)) * (density[j] - density[i]) * dt;
      flux[j] -= flow;
      flux[i] += flow;
    });
    this.modules.forEach((m, i) => {
      m.energy += flux[i];
    });

    // 3. Upkeep, then 4. growth paid from what is left.
    const growth = new Array(count).fill(0);
    this.modules.forEach((m, i) => {
      if (!m.alive) {
        return;
      }
      const gene = this.gene(m);
      const shares = this.shares(m);
      const upkeep = p.maintenance * area[i]
        * (1 + p.photosynthesisUpkeep * shares.green + p.mouthUpkeep * shares.mouth + p.noseUpkeep * shares.nose) * dt;
      m.energy -= upkeep;
      this.ledger.upkeep += upkeep;

      if (m.length < gene.maxLength && m.energy > 0) {
        const supply = Math.max(m.energy / floorArea(i), 0);
        let dl = Math.min(gene.growthRate * (supply / (supply + p.halfSaturation)) * dt, gene.maxLength - m.length);
        const affordable = (p.growthBudget * m.energy) / (p.buildCost * gene.width);
        dl = Math.min(dl, affordable);
        const cost = p.buildCost * gene.width * dl;
        m.length += dl;
        m.energy -= cost;
        this.ledger.building += cost;
        growth[i] = dl / dt;
      }
    });

    // 5. Sprouting: the discrete rewriting step. Like lengthening, it must
    // be funded: the parent pays to build every new bud on this tick, and
    // waits until it can.
    const sproutCount = this.modules.length;
    for (let i = 0; i < sproutCount; i++) {
      const m = this.modules[i];
      const gene = this.gene(m);
      if (!m.alive || m.sprouted || m.length < gene.sproutAt * gene.maxLength) {
        continue;
      }
      // Once, on reaching its sprouting point, a segment with children in
      // its gene may instead become a tip that buds seeds.
      if (m.fruiting === undefined && gene.children.length > 0) {
        m.fruiting = this.random() < (gene.budChance ?? p.budChance);
        if (m.fruiting) {
          m.sprouted = true;
          continue;
        }
      }
      const room = Math.max(0, p.maxSegments - this.livingCount());
      const buds = gene.children.slice(0, room);
      const cost = buds.reduce((sum, child) => sum + p.buildCost * this.genome.symbols[child.symbol].width * p.budLength, 0);
      if (cost > m.energy) {
        continue;
      }
      m.sprouted = true;
      m.energy -= cost;
      this.ledger.building += cost;
      for (const child of buds) {
        this.modules.push({ symbol: child.symbol, parent: i, angle: child.angle, bend: 0, memory: 0, length: p.budLength, energy: 0, sprouted: false, alive: true });
        growth.push(0);
      }
    }

    // 6. Budding: a full-grown tip (a segment whose gene has no children, or
    // that chose to fruit instead of growing its children) buds a seed
    // whenever it can pay the seed's energy.
    if (this.canBud) {
      const placed = this.placements();
      this.modules.forEach((m, i) => {
        const gene = this.gene(m);
        const isTip = gene.children.length === 0 || m.fruiting === true;
        if (!m.alive || !isTip || m.length < gene.maxLength || m.energy < this.seedEnergy) {
          return;
        }
        const { base, direction } = placed[i];
        const tip = { x: base.x + Math.cos(direction) * m.length, y: base.y + Math.sin(direction) * m.length };
        m.energy -= this.seedEnergy;
        this.ledger.seeds += this.seedEnergy;
        this.seeds.push({ position: toWorld(tip, this.pose), heading: this.pose.heading + direction, energy: this.seedEnergy });
      });
    }

    // 7. Muscles decide how far to bend, then 8. the body moves through the
    // water: bending and lengthening push on the fluid, the whole body moves
    // so it stays force-free, and each muscle pays for its work.
    const steps = this.muscleSteps(dt, smell);
    this.move(growth, steps, dt);

    // 9. Starvation: a segment whose energy debt grows too deep for its size
    // dies, with everything grown from it. Shallow debt is survivable, so a
    // young segment can be refilled by the segment it grew from.
    // What it built partly remains, with any energy it still held, as food.
    const placedNow = this.placements();
    for (let i = 0; i < this.modules.length; i++) {
      const m = this.modules[i];
      const parentDead = m.parent >= 0 && !this.modules[m.parent].alive;
      const debtLimit = -p.starvationDebt * floorArea(i);
      if (m.alive && (m.energy < debtLimit || parentDead)) {
        m.alive = false;
        this.deaths++;
        const { base, direction } = placedNow[i];
        const middle = { x: base.x + Math.cos(direction) * m.length / 2, y: base.y + Math.sin(direction) * m.length / 2 };
        const food = p.remainsFraction * p.buildCost * this.area(m) + Math.max(0, m.energy);
        if (food > 0) {
          this.remains.push({ position: toWorld(middle, this.pose), energy: food });
        }
        this.ledger.lost += m.energy;
        m.energy = 0;
      }
    }

    this.time += dt;
  }

  hasMuscle(index: number): boolean {
    const m = this.modules[index];
    return m.parent >= 0 && this.gene(m).muscle !== undefined;
  }

  // Each muscle's bending step for this tick, from its net. All nets read
  // the start-of-tick state, so the result does not depend on order. A
  // muscle whose segment has no energy cannot move.
  private muscleSteps(dt: number, smell?: Map<number, number>): number[] {
    const p = this.params;
    const childSum = new Array(this.modules.length).fill(0);
    const childCount = new Array(this.modules.length).fill(0);
    this.modules.forEach((m, i) => {
      if (m.alive && this.hasMuscle(i)) {
        childSum[m.parent] += m.bend;
        childCount[m.parent] += 1;
      }
    });

    const steps = new Array(this.modules.length).fill(0);
    const memories = this.modules.map(m => m.memory);
    this.modules.forEach((m, i) => {
      if (!m.alive || !this.hasMuscle(i)) {
        return;
      }
      const muscle = this.gene(m).muscle!;
      const parentBend = this.hasMuscle(m.parent) ? this.modules[m.parent].bend : 0;
      const childBend = childCount[i] > 0 ? childSum[i] / childCount[i] : 0;
      const smelled = (smell?.get(i) ?? 0) + (smell?.get(m.parent) ?? 0);
      const dot = (w: number[], memory: number) =>
        w[0] * m.bend + w[1] * parentBend + w[2] * childBend + w[3] * memory + w[4] + (w[5] ?? 0) * smelled;
      const memory = Math.tanh(dot(muscle.memoryWeights, m.memory));
      memories[i] = memory;
      if (m.energy <= 0) {
        return;
      }
      const step = muscle.strength * dt * Math.tanh(dot(muscle.stepWeights, memory));
      steps[i] = Math.max(-p.maxBend, Math.min(p.maxBend, m.bend + step)) - m.bend;
    });
    this.modules.forEach((m, i) => {
      m.memory = memories[i];
    });
    return steps;
  }

  // Apply this tick's bending and growth in substeps. In each substep the
  // fluid solve gives the body's motion and the drag on every part; a
  // muscle's power is the torque it must supply against the drag on
  // everything beyond it, times its bending rate. Muscles are charged only
  // for positive work: they cannot harvest energy when the water pushes
  // them along.
  private move(growth: number[], steps: number[], dt: number): void {
    const substeps = steps.some(step => step !== 0) ? this.params.physicsSubsteps : 1;
    const h = dt / substeps;
    const rates = steps.map(step => step / dt);
    let muscleWork = 0;
    let netMuscleWork = 0;
    let dissipated = 0;

    for (let k = 0; k < substeps; k++) {
      // Evaluate at the midpoint of the substep.
      this.modules.forEach((m, i) => { m.bend += (steps[i] / substeps) / 2; });
      const placed = this.placements();
      const { indices, shape } = this.bodySegments(placed);
      if (shape.length > 0) {
        const tipVelocity: Vec[] = [];
        const baseVelocity: Vec[] = [];
        const spin: number[] = [];
        this.modules.forEach((m, i) => {
          const parentSpin = m.parent < 0 ? 0 : spin[m.parent];
          spin[i] = parentSpin + (m.alive ? rates[i] : 0);
          const base = m.parent < 0 ? { x: 0, y: 0 } : tipVelocity[m.parent];
          const dx = Math.cos(placed[i].direction) * m.length;
          const dy = Math.sin(placed[i].direction) * m.length;
          const grow = m.alive ? growth[i] : 0;
          baseVelocity[i] = base;
          tipVelocity[i] = {
            x: base.x - spin[i] * dy + Math.cos(placed[i].direction) * grow,
            y: base.y + spin[i] * dx + Math.sin(placed[i].direction) * grow,
          };
        });
        const motion: SegmentMotion[] = indices.map(i => ({ a: baseVelocity[i], b: tipVelocity[i] }));
        const v = forceFreeVelocity(shape, motion, this.fluid);
        dissipated += v.power * h;

        if (rates.some(rate => rate !== 0)) {
          const torque = new Array(this.modules.length).fill(0);
          for (const { segment, r, f } of pointForces(shape, motion, v, this.fluid)) {
            for (let j = indices[segment]; j >= 0; j = this.modules[j].parent) {
              if (rates[j] !== 0) {
                const joint = placed[j].base;
                torque[j] += (r.x - joint.x) * f.y - (r.y - joint.y) * f.x;
              }
            }
          }
          this.modules.forEach((m, i) => {
            const power = -torque[i] * rates[i];
            netMuscleWork += power * h;
            if (power > 0) {
              m.energy -= power * h;
              this.ledger.muscle += power * h;
              muscleWork += power * h;
            }
          });
        }

        const c = Math.cos(this.pose.heading);
        const s = Math.sin(this.pose.heading);
        this.pose.x += (c * v.vx - s * v.vy) * h;
        this.pose.y += (s * v.vx + c * v.vy) * h;
        this.pose.heading += v.omega * h;
      }
      this.modules.forEach((m, i) => { m.bend += (steps[i] / substeps) / 2; });
    }
    this.lastMusclePower = muscleWork / dt;
    this.lastNetMusclePower = netMuscleWork / dt;
    this.lastDissipation = dissipated / dt;
  }
}

// Light absorbed by each segment (before photosynthetic efficiency), keyed by
// module index. Each segment's footprint is sampled into small square
// patches. Where k different segments cover the same patch, each receives
// 1/k of the sunlight on its own sampled area there. A lone segment
// therefore absorbs exactly the light on its area, and stacked segments
// split it evenly.
export function absorbedLight(
  segments: { index: number; segment: Segment }[],
  widths: number[],
  sunlight: Sunlight,
  cell: number,
): Map<number, number> {
  const footprints: { index: number; patches: Map<number, { area: number; x: number; y: number }> }[] = [];
  const occupants = new Map<number, number>();

  for (const { index, segment } of segments) {
    const length = Math.hypot(segment.b.x - segment.a.x, segment.b.y - segment.a.y);
    if (length === 0) {
      continue;
    }
    // Sample the whole footprint, along the length and across the width, so
    // shade falls where the segment actually is.
    const width = widths[index];
    const along = Math.max(1, Math.ceil(length / (cell / 2)));
    const across = Math.max(1, Math.ceil(width / (cell / 2)));
    const sampleArea = (length * width) / (along * across);
    const tx = (segment.b.x - segment.a.x) / length;
    const ty = (segment.b.y - segment.a.y) / length;
    const patches = new Map<number, { area: number; x: number; y: number }>();
    for (let k = 0; k < along; k++) {
      const s = (k + 0.5) / along;
      for (let w = 0; w < across; w++) {
        const offset = ((w + 0.5) / across - 0.5) * width;
        const x = segment.a.x + (segment.b.x - segment.a.x) * s - ty * offset;
        const y = segment.a.y + (segment.b.y - segment.a.y) * s + tx * offset;
        const i = Math.floor(x / cell);
        const j = Math.floor(y / cell);
        const key = (i + 1e5) * 2e5 + (j + 1e5);
        const patch = patches.get(key);
        if (patch) {
          patch.area += sampleArea;
        } else {
          patches.set(key, { area: sampleArea, x: (i + 0.5) * cell, y: (j + 0.5) * cell });
        }
      }
    }
    for (const key of patches.keys()) {
      occupants.set(key, (occupants.get(key) ?? 0) + 1);
    }
    footprints.push({ index, patches });
  }

  const absorbed = new Map<number, number>();
  for (const { index, patches } of footprints) {
    let total = 0;
    for (const [key, patch] of patches) {
      total += (patch.area * sunlight(patch.x, patch.y)) / occupants.get(key)!;
    }
    absorbed.set(index, (absorbed.get(index) ?? 0) + total);
  }
  return absorbed;
}
