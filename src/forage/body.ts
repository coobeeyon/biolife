// Growing a rigid body from a genome (genome.ts).
//
// Each arm copy starts at the hub. Its direction is the arm's angle, negated
// for the mirror copy of a bilateral pair, or turned by k * 360 / copies for
// radial copy k; midline arms of a bilateral body point straight ahead or
// straight back. Each part then starts where the part it grows from ends (or
// at the hub) and points at that part's direction plus its own relative
// angle (negated in a mirror copy). Angles are measured in the body's own
// frame: +x is forward, +y is the body's right (the world's y axis points
// down the screen, so positive angles turn clockwise as drawn).
//
// Mass. A part weighs its length times its type's density (rules.ts); the hub
// weighs HUB_MASS. Everything is then shifted so the centre of mass is the
// body's origin, which is where it turns about. The moment of inertia sums,
// for every part, a thin rod's m L^2 / 12 about its own middle plus m d^2 for
// the distance d of that middle from the centre of mass, and the hub's
// m d^2.
//
// Upkeep per tick is baseUpkeep plus upkeepPerLength times each part's length
// times its type's factor (eyes and mouths cost more than fins and shields).

import { BodyGenome, MAX_PARTS, copiesOf } from './genome';
import { DENSITY, ForageSettings, HUB_MASS, PART_TYPES, UPKEEP_FACTOR } from './rules';

const DEGREES = Math.PI / 180;

export interface Part {
  readonly type: number;
  readonly length: number;
  /** Base, tip and middle in the body frame (origin at the centre of mass). */
  readonly baseX: number; readonly baseY: number;
  readonly tipX: number; readonly tipY: number;
  readonly midX: number; readonly midY: number;
  /** Unit direction from base to tip, in the body frame. */
  readonly dirX: number; readonly dirY: number;
  readonly arm: number;          // Which arm gene it grew from
  readonly copy: number;         // Which copy of that arm
  readonly gene: number;         // Which part gene of that arm
}

export interface Body {
  readonly parts: readonly Part[];
  readonly mass: number;
  readonly inertia: number;
  /** The hub, in the body frame. */
  readonly hubX: number; readonly hubY: number;
  /** Farthest any part reaches from the centre of mass. */
  readonly radius: number;
  readonly lengthByType: readonly number[];
  readonly countByType: readonly number[];
  readonly totalLength: number;
  readonly upkeep: number;       // Energy per tick
}

interface Grown { type: number; length: number; baseX: number; baseY: number; tipX: number; tipY: number; angle: number; arm: number; copy: number; gene: number }

/** The body a genome grows, under these settings' upkeep costs. */
export function growBody(genome: BodyGenome, settings: ForageSettings): Body {
  const grown: Grown[] = [];
  genome.arms.forEach((arm, armIndex) => {
    const copies = copiesOf(genome, arm);
    for (let copy = 0; copy < copies; copy++) {
      let start: number;
      let sign = 1;
      if (genome.symmetry === 'radial') start = arm.angle + (copy * 360) / copies;
      else if (genome.symmetry === 'bilateral' && arm.midline) start = Math.abs(arm.angle) < 90 ? 0 : 180;
      else if (genome.symmetry === 'bilateral' && copy === 1) { start = -arm.angle; sign = -1; }
      else start = arm.angle;
      const first = grown.length;
      arm.parts.forEach((gene, geneIndex) => {
        if (grown.length >= MAX_PARTS) return;
        const from = gene.parent >= 0 ? grown[first + gene.parent] : null;
        const angle = (from ? from.angle : start) + sign * gene.angle;
        const baseX = from ? from.tipX : 0, baseY = from ? from.tipY : 0;
        const radians = angle * DEGREES;
        grown.push({
          type: gene.type, length: gene.length, angle,
          baseX, baseY,
          tipX: baseX + gene.length * Math.cos(radians), tipY: baseY + gene.length * Math.sin(radians),
          arm: armIndex, copy, gene: geneIndex,
        });
      });
    }
  });

  // Centre of mass.
  let mass = HUB_MASS, sumX = 0, sumY = 0;
  for (const g of grown) {
    const m = g.length * DENSITY[g.type];
    mass += m;
    sumX += m * (g.baseX + g.tipX) / 2;
    sumY += m * (g.baseY + g.tipY) / 2;
  }
  const cx = sumX / mass, cy = sumY / mass;

  let inertia = HUB_MASS * (cx * cx + cy * cy);
  let radius = Math.hypot(cx, cy);
  const lengthByType = new Array(PART_TYPES).fill(0);
  const countByType = new Array(PART_TYPES).fill(0);
  let upkeep = settings.baseUpkeep;
  const parts: Part[] = grown.map((g) => {
    const m = g.length * DENSITY[g.type];
    const baseX = g.baseX - cx, baseY = g.baseY - cy, tipX = g.tipX - cx, tipY = g.tipY - cy;
    const midX = (baseX + tipX) / 2, midY = (baseY + tipY) / 2;
    inertia += (m * g.length * g.length) / 12 + m * (midX * midX + midY * midY);
    radius = Math.max(radius, Math.hypot(baseX, baseY), Math.hypot(tipX, tipY));
    lengthByType[g.type] += g.length;
    countByType[g.type]++;
    upkeep += settings.upkeepPerLength * UPKEEP_FACTOR[g.type] * g.length;
    return {
      type: g.type, length: g.length, baseX, baseY, tipX, tipY, midX, midY,
      dirX: (tipX - baseX) / g.length, dirY: (tipY - baseY) / g.length,
      arm: g.arm, copy: g.copy, gene: g.gene,
    };
  });
  // A body of one short part through its centre would barely resist turning; keep a floor.
  inertia = Math.max(inertia, mass);
  const totalLength = lengthByType.reduce((a, b) => a + b, 0);
  return { parts, mass, inertia, hubX: -cx, hubY: -cy, radius, lengthByType, countByType, totalLength, upkeep };
}
