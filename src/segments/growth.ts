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

import { Layer, runNet } from './brain';
import { Fluid, Pose, SYRUP, Segment, SegmentMotion, Shape, Vec, forceFreeVelocity, pointForces, toWorld } from './swim-physics';

export interface ChildGene {
  symbol: number;
  angle: number;                  // Radians, relative to the parent's direction
}

// A muscle sits at the base of a segment and bends it against the segment it
// grew from. Each tick its net (see brain.ts) reads the muscle's own bend, its
// parent's bend, the mean bend of its children, and its own memory, and
// outputs a new memory and a bending step.
export interface MuscleGene {
  strength: number;               // Largest bending rate, radians per second
  net: Layer[];
}

export interface SymbolGene {
  name: string;
  maxLength: number;
  width: number;
  photosynthesis: number;         // 0 (none) to 1 (full leaf)
  growthRate: number;             // Length per second when well supplied
  sproutAt: number;               // Fraction of maxLength at which children sprout
  children: ChildGene[];
  muscle?: MuscleGene;            // Absent: the joint at its base is rigid
  mouth?: MouthGene;              // Absent: no mouth at its tip
}

// A mouth sits at the tip of a segment. It eats food and drains stored
// energy from other creatures' segments within its reach. It only exists
// while its segment is a tip of the tree, with no living children; a tip
// that has grown children is a joint, and its mouth is switched off and
// costs nothing until those children die. A mouth grows with its segment:
// its reach is the gene's size times how far the segment has grown, so a
// new bud has a tiny mouth.
export interface MouthGene {
  size: number;                   // Reach of the mouth around the tip
}

export interface GrowthGenome {
  seed: number;                   // Symbol of the first segment
  symbols: SymbolGene[];
}

export interface GrowthParams {
  maintenance: number;            // Upkeep per unit area per second
  photosynthesisUpkeep: number;   // Extra upkeep fraction per unit of photosynthesis
  buildCost: number;              // Energy per unit area of new tissue
  growthBudget: number;           // Largest share of its store a segment spends on growth per step
  budLength: number;              // Length a new child starts at; the parent pays to build it
  halfSaturation: number;         // Energy density at which growth runs at half speed
  transport: number;              // Diffusion rate between joined segments
  lightCell: number;              // Size of the patches that light is shared over
  remainsFraction: number;        // Share of a dead segment's building cost left as food
  jointStiffness: number;         // Spring stiffness per unit of the segment's area: energy = ½ k area bend²
  jointRelaxTime: number;         // Seconds for an unpushed muscled joint to relax about two thirds of the way back
  muscleHoldingCost: number;      // Energy per second per unit of torque a muscle exerts, moving or not
  muscleEfficiency: number;       // Share of a muscle's spent energy that becomes positive work
  mouthUpkeep: number;            // Energy per second per unit of mouth area (π size²), eating or not
  physicsSubsteps: number;        // Fluid solves per tick while muscles move
  maxSegments: number;
  seedEnergy: number;
  seedLength: number;
}

export const DEFAULT_GROWTH: GrowthParams = {
  maintenance: 0.25,
  photosynthesisUpkeep: 0.6,
  buildCost: 1.5,
  growthBudget: 0.5,
  budLength: 0.02,
  halfSaturation: 0.5,
  transport: 0.5,
  lightCell: 0.1,
  remainsFraction: 1,
  jointStiffness: 0.4,
  jointRelaxTime: 2,
  muscleHoldingCost: 1,
  muscleEfficiency: 0.25,
  mouthUpkeep: 0.5,
  physicsSubsteps: 5,
  maxSegments: 500,
  seedEnergy: 1,
  seedLength: 0.05,
};

// What a dead segment turns into: food lying where the segment was.
export interface Remains {
  position: Vec;
  energy: number;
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
  budded?: number;                // How many of its children it has sprouted so far
  sprouted: boolean;              // All of them
  alive: boolean;
  muscleState?: MuscleState;      // What its muscle did last tick, for display
}

// Last tick, a muscle pushed and paid for it (active), wanted to push but
// had no energy or ran out partway (broke), or its net asked for no push
// (idle).
export type MuscleState = 'active' | 'broke' | 'idle';

export interface EnergyLedger {
  seed: number;
  income: number;
  upkeep: number;
  building: number;
  muscle: number;                 // Work muscles did against the water
  eaten: number;                  // Energy mouths took in, after digestion
  bitten: number;                 // Stored energy other creatures' mouths drained from it
  tissueEaten: number;            // Building cost of its tissue other creatures' mouths ate
  lost: number;                   // Stored energy of segments that died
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
  lastJointPower = 0;             // Work joints did against the water per second, signed
  lastDissipation = 0;            // Energy lost to the fluid per second over the last tick
  remains: Remains[] = [];        // Food left by segments that died, until the tank collects it

  constructor(
    readonly genome: GrowthGenome,
    readonly sunlight: Sunlight,
    readonly params: GrowthParams = DEFAULT_GROWTH,
    pose: Pose = { x: 0, y: 0, heading: 0 },
    readonly fluid: Fluid = SYRUP,
  ) {
    this.pose = { ...pose };
    this.modules = [{
      symbol: genome.seed,
      parent: -1,
      angle: 0,
      bend: 0,
      memory: 0,
      length: params.seedLength,
      energy: params.seedEnergy,
      sprouted: false,
      alive: true,
    }];
    this.ledger = { seed: params.seedEnergy, income: 0, upkeep: 0, building: 0, muscle: 0, eaten: 0, bitten: 0, tissueEaten: 0, lost: 0 };
  }

  get alive(): boolean {
    return this.modules[0].alive;
  }

  gene(module: Module): SymbolGene {
    return this.genome.symbols[module.symbol];
  }

  // Energy a mouth took in, delivered by the tank before the tick.
  feed(index: number, energy: number): void {
    this.modules[index].energy += energy;
    this.ledger.eaten += energy;
  }

  // Light this body absorbs. Working it out means sampling every segment's
  // footprint, so the result is reused until some segment end has moved
  // more than a hundredth of a unit, segments have been added or lost, or
  // the sunlight where the body sits has changed.
  private lightCache: { ends: number[]; sun: number; light: Map<number, number> } | null = null;

  private ownLight(): Map<number, number> {
    const segments = this.worldSegments();
    const ends = segments.flatMap(({ index, segment }) => [index, segment.a.x, segment.a.y, segment.b.x, segment.b.y]);
    const sun = this.sunlight(this.pose.x, this.pose.y);
    const cache = this.lightCache;
    if (cache && cache.sun === sun && cache.ends.length === ends.length
      && ends.every((value, k) => (k % 5 === 0 ? value === cache.ends[k] : Math.abs(value - cache.ends[k]) <= 0.01))) {
      return cache.light;
    }
    const light = absorbedLight(segments, this.modules.map(m => this.gene(m).width), this.sunlight, this.params.lightCell);
    this.lightCache = { ends, sun, light };
    return light;
  }

  // The mouth on a segment, if its gene has one and the segment currently
  // has no living children, scaled by how far the segment has grown.
  activeMouth(index: number): MouthGene | undefined {
    const m = this.modules[index];
    const gene = this.gene(m);
    if (!gene.mouth || !m.alive) {
      return undefined;
    }
    if (this.hasLivingChild(index)) {
      return undefined;
    }
    return { size: gene.mouth.size * Math.min(1, m.length / gene.maxLength) };
  }

  // What a segment can give to a mouth: its store, then its own tissue,
  // worth what it cost to build.
  edible(index: number): number {
    const m = this.modules[index];
    return Math.max(0, m.energy) + this.params.buildCost * this.area(m);
  }

  // Another creature's mouth eats from a segment: first its store, then its
  // tissue, which shrinks. A segment eaten to nothing dies at the end of
  // its next tick, with everything grown from it.
  bite(index: number, energy: number): void {
    const m = this.modules[index];
    const fromStore = Math.min(energy, Math.max(0, m.energy));
    m.energy -= fromStore;
    this.ledger.bitten += fromStore;
    const fromTissue = energy - fromStore;
    if (fromTissue > 0) {
      this.shapeVersion++;
      const width = this.gene(m).width;
      m.length = Math.max(0, m.length - fromTissue / (this.params.buildCost * width));
      this.ledger.tissueEaten += fromTissue;
      if (m.length <= 1e-6) {
        m.length = 0;
        m.energy = -1e-12;
      }
    }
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
    const pose = this.pose;
    const cached = this.worldCache;
    if (!includeDead && cached && cached.version === this.shapeVersion
      && cached.x === pose.x && cached.y === pose.y && cached.heading === pose.heading) {
      return cached.segments;
    }
    const { indices, shape } = this.bodySegments(this.placements(), includeDead);
    const segments = shape.map((segment, i) => ({
      index: indices[i],
      segment: { a: toWorld(segment.a, pose), b: toWorld(segment.b, pose) },
    }));
    if (!includeDead) {
      this.worldCache = { version: this.shapeVersion, x: pose.x, y: pose.y, heading: pose.heading, segments };
    }
    return segments;
  }

  // Shape bookkeeping is reused until the body changes: every tick and every
  // bite bumps the version. Callers must treat the returned arrays as
  // read-only.
  private shapeVersion = 0;
  private worldCache: { version: number; x: number; y: number; heading: number; segments: { index: number; segment: Segment }[] } | null = null;
  private tipCache: { version: number; hasLivingChild: boolean[] } | null = null;

  private hasLivingChild(index: number): boolean {
    if (!this.tipCache || this.tipCache.version !== this.shapeVersion) {
      const hasLivingChild = new Array(this.modules.length).fill(false);
      for (const m of this.modules) {
        if (m.alive && m.parent >= 0) {
          hasLivingChild[m.parent] = true;
        }
      }
      this.tipCache = { version: this.shapeVersion, hasLivingChild };
    }
    return this.tipCache.hasLivingChild[index] ?? false;
  }

  // One tick. A tank passes in the light each segment absorbed (keyed by
  // module index) when creatures shade each other; a lone body works out its
  // own.
  step(dt: number, sharedLight?: Map<number, number>): void {
    if (!this.alive) {
      return;
    }
    const p = this.params;
    const count = this.modules.length;
    const area = this.modules.map(m => this.area(m));

    // 1. Sunlight, shared between segments that cover the same patch.
    const income = sharedLight ?? this.ownLight();
    this.lastIncome = this.modules.map((m, i) => (m.alive ? (income.get(i) ?? 0) * this.gene(m).photosynthesis : 0));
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
      const mouth = this.activeMouth(i);
      const mouthArea = mouth ? Math.PI * mouth.size * mouth.size : 0;
      const upkeep = (p.maintenance * area[i] * (1 + p.photosynthesisUpkeep * gene.photosynthesis) + p.mouthUpkeep * mouthArea) * dt;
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
    // waits until it can. If the creature is at its segment limit, the
    // parent sprouts only as many buds as there is room for and tries again
    // for the rest whenever the count drops below the limit.
    const sproutCount = this.modules.length;
    for (let i = 0; i < sproutCount; i++) {
      const m = this.modules[i];
      const gene = this.gene(m);
      if (!m.alive || m.sprouted || m.length < gene.sproutAt * gene.maxLength) {
        continue;
      }
      const room = Math.max(0, p.maxSegments - this.livingCount());
      const done = m.budded ?? 0;
      const buds = gene.children.slice(done, done + room);
      if (buds.length === 0 && done < gene.children.length) {
        continue;
      }
      const cost = buds.reduce((sum, child) => sum + p.buildCost * this.genome.symbols[child.symbol].width * p.budLength, 0);
      if (cost > m.energy) {
        continue;
      }
      m.budded = done + buds.length;
      m.sprouted = m.budded >= gene.children.length;
      m.energy -= cost;
      this.ledger.building += cost;
      for (const child of buds) {
        this.modules.push({ symbol: child.symbol, parent: i, angle: child.angle, bend: 0, memory: 0, length: p.budLength, energy: 0, sprouted: false, alive: true });
        growth.push(0);
      }
    }

    // 6. Muscles decide how far to bend, then 7. the body moves through the
    // water: bending and lengthening push on the fluid, the whole body moves
    // so it stays force-free, and each muscle pays for its work.
    // A muscled joint has a spring pulling it back toward its genome angle:
    // each tick the muscle's step is applied, then the bend relaxes part of
    // the way back. There is no hard limit; a muscle holds a bend only by
    // pushing again every tick.
    const steps = this.muscleSteps(dt);
    this.move(growth, steps, Math.exp(-dt / p.jointRelaxTime), dt);

    // 8. Starvation, last: a segment whose store has gone below zero dies,
    // with everything grown from it. A dead segment turns into food where it
    // was: what it cost to build, plus any energy it still held.
    const placed = this.placements();
    for (let i = 0; i < this.modules.length; i++) {
      const m = this.modules[i];
      const parentDead = m.parent >= 0 && !this.modules[m.parent].alive;
      if (m.alive && (m.energy < 0 || parentDead)) {
        m.alive = false;
        this.deaths++;
        const { base, direction } = placed[i];
        const middle = { x: base.x + (Math.cos(direction) * m.length) / 2, y: base.y + (Math.sin(direction) * m.length) / 2 };
        this.remains.push({
          position: toWorld(middle, this.pose),
          energy: p.remainsFraction * p.buildCost * this.area(m) + Math.max(0, m.energy),
        });
        this.ledger.lost += m.energy;
        m.energy = 0;
      }
    }

    this.shapeVersion++;
    this.time += dt;
  }

  hasMuscle(index: number): boolean {
    const m = this.modules[index];
    return m.parent >= 0 && this.gene(m).muscle !== undefined;
  }

  // Each muscle's bending step for this tick, from its net. All nets read
  // the start-of-tick state, so the result does not depend on order. A
  // muscle whose segment has no energy cannot move.
  private muscleSteps(dt: number): number[] {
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
      const [memory, step] = runNet(muscle.net, [m.bend, parentBend, childBend, m.memory]);
      memories[i] = memory;
      const wanted = muscle.strength * dt * step;
      if (wanted === 0) {
        m.muscleState = 'idle';
        return;
      }
      if (m.energy <= 0) {
        m.muscleState = 'broke';
        return;
      }
      m.muscleState = 'active';
      steps[i] = wanted;
    });
    this.modules.forEach((m, i) => {
      m.memory = memories[i];
    });
    return steps;
  }

  // Apply this tick's bending and growth in substeps. In each substep the
  // fluid solve gives the body's motion and the drag on every part. A
  // pushing muscle exerts a torque: against the drag on everything beyond
  // its joint, plus against its spring. Like real muscle, it pays twice:
  // for holding that torque at all, moving or not (as pushing on a wall
  // does), and for any positive work it does, at limited efficiency. It
  // cannot harvest energy when the water or the spring pushes it along. A
  // joint relaxing with its muscle idle is driven by its spring, and nobody
  // pays.
  // Over a tick a muscled joint's bend goes from b to (b + step) * relax:
  // the muscle's push contributes step * relax and the spring's pull back
  // b * (relax - 1). A muscle can only spend what its segment has stored;
  // if its store runs out partway through the tick, it stops pushing for
  // the rest of the tick and only the spring acts.
  private move(growth: number[], steps: number[], relax: number, dt: number): void {
    const muscled = this.modules.map((m, i) => m.alive && this.hasMuscle(i));
    // An idle joint that has relaxed to within a ten-thousandth of a radian
    // of its genome angle is treated as there, so it stops moving.
    this.modules.forEach((m, i) => {
      if (muscled[i] && steps[i] === 0 && Math.abs(m.bend) < 1e-4) {
        m.bend = 0;
      }
    });
    const push = steps.map((step, i) => (muscled[i] ? step * relax : 0));
    const pull = this.modules.map((m, i) => (muscled[i] ? m.bend * (relax - 1) : 0));
    const pushing = steps.map(step => step !== 0);
    const moving = push.some(x => x !== 0) || pull.some(x => x !== 0);
    // Nothing growing, bending, or pushing: the body stays exactly where it is.
    if (!moving && !pushing.some(Boolean) && growth.every(rate => rate === 0)) {
      this.lastMusclePower = 0;
      this.lastNetMusclePower = 0;
      this.lastJointPower = 0;
      this.lastDissipation = 0;
      return;
    }
    const substeps = moving ? this.params.physicsSubsteps : 1;
    const h = dt / substeps;
    const stiffness = this.params.jointStiffness;
    const { muscleHoldingCost, muscleEfficiency } = this.params;
    let muscleWork = 0;
    let netMuscleWork = 0;
    let jointWork = 0;
    let dissipated = 0;

    for (let sub = 0; sub < substeps; sub++) {
      const increments = this.modules.map((_, i) => ((pushing[i] ? push[i] : 0) + pull[i]) / substeps);
      const rates = increments.map(increment => increment / h);
      // Evaluate at the midpoint of the substep.
      this.modules.forEach((m, i) => { m.bend += increments[i] / 2; });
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

        if (rates.some(rate => rate !== 0) || pushing.some(Boolean)) {
          const torque = new Array(this.modules.length).fill(0);
          for (const { segment, r, f } of pointForces(shape, motion, v, this.fluid)) {
            for (let j = indices[segment]; j >= 0; j = this.modules[j].parent) {
              if (rates[j] !== 0 || pushing[j]) {
                const joint = placed[j].base;
                torque[j] += (r.x - joint.x) * f.y - (r.y - joint.y) * f.x;
              }
            }
          }
          this.modules.forEach((m, i) => {
            const fluidPower = -torque[i] * rates[i];
            jointWork += fluidPower * h;
            if (!pushing[i]) {
              return;
            }
            // The spring scales with the segment, so a tiny bud has a tiny spring.
            const muscleTorque = -torque[i] + stiffness * this.area(m) * m.bend;
            const power = muscleTorque * rates[i];
            netMuscleWork += power * h;
            let cost = (muscleHoldingCost * Math.abs(muscleTorque) + Math.max(0, power) / muscleEfficiency) * h;
            if (cost >= m.energy) {
              // Out of energy: spend what is left and stop pushing.
              cost = Math.max(0, m.energy);
              pushing[i] = false;
              m.muscleState = 'broke';
            }
            m.energy -= cost;
            this.ledger.muscle += cost;
            muscleWork += cost;
          });
        }

        const c = Math.cos(this.pose.heading);
        const s = Math.sin(this.pose.heading);
        this.pose.x += (c * v.vx - s * v.vy) * h;
        this.pose.y += (s * v.vx + c * v.vy) * h;
        this.pose.heading += v.omega * h;
      }
      this.modules.forEach((m, i) => { m.bend += increments[i] / 2; });
    }
    this.lastMusclePower = muscleWork / dt;
    this.lastNetMusclePower = netMuscleWork / dt;
    this.lastJointPower = jointWork / dt;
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
