// A forage creature's body genes, and how they change between generations.
//
// The genome is a list of arms. Every arm grows out of the body's hub at its
// own angle and is a small tree of parts: each part gene says its type, its
// length, its angle relative to the part it grows from (or, for a part that
// grows from the hub, relative to the arm's angle), and which earlier part of
// the same arm it grows from (-1 for the hub). Because a part can only grow
// from an earlier one, any list of part genes is a valid tree.
//
// A symmetry gene says how many copies of each arm the body grows:
//
//   none:      each arm once;
//   bilateral: each arm as a mirror pair either side of the body's forward
//              axis (angles negated), except arms marked midline, which grow
//              once along the axis (their angle snapped to straight ahead or
//              straight back);
//   radial:    each arm `copies` times (2..5), evenly turned around the hub.
//
// The body (body.ts) never has more than MAX_PARTS parts: random genomes,
// mutation and crossover all keep the grown part count within it.
//
// Mutation is mostly small. Each part's length and angle, and each arm's
// angle, is nudged by a small normal step with a modest chance; rarely, one
// structural change happens: add a part, remove a part, change a part's type,
// switch symmetry, duplicate an arm, change the radial copy count or flip an
// arm's midline flag. A structural change that would break the part cap is
// skipped. Most children therefore have their parent's parts, slightly
// reshaped.
//
// mutateOnce is the sparing alternative (the champions-list breeding in
// coevolve.ts): it makes exactly one change. Usually that is a small nudge
// to one length or angle picked at random from the whole body (an arm's
// angle, a part's length, a part's angle); now and then (`structural` of
// the time) it is one structural change instead, picked with the
// structural rates above as relative weights, among the ones that can
// change this body (the radial copy count only for radial bodies, the
// midline flag only for bilateral ones). A structural change that would
// break the part cap or change nothing is drawn again; after 20 failures
// the change is a nudge.
//
// Crossover takes symmetry (and copy count) from one parent and then, arm by
// arm, takes each arm whole from either parent with chance one half; arms
// past the shorter parent's list come from the parent chosen for symmetry.
// Arms are kept whole because an arm is a working unit (a fin on a shoulder,
// an eye on a stalk).

import { Random } from '../biots/random';
import { EYE, FIN, MOUTH, PART_TYPES, SHIELD } from './rules';

export type Symmetry = 'none' | 'bilateral' | 'radial';
export const SYMMETRIES: readonly Symmetry[] = ['none', 'bilateral', 'radial'];

export interface PartGene {
  type: number;                 // FIN, EYE, MOUTH or SHIELD
  length: number;               // MIN_LENGTH..MAX_LENGTH units
  angle: number;                // Degrees, relative to what it grows from
  parent: number;               // Earlier part of the same arm, or -1 for the hub
}

export interface ArmGene {
  angle: number;                // Degrees from the body's forward axis, + toward its right
  midline: boolean;             // Bilateral bodies grow this arm once, on the axis
  parts: PartGene[];
}

export interface BodyGenome {
  symmetry: Symmetry;
  copies: number;               // Radial copies, MIN_COPIES..MAX_COPIES (kept, unused, otherwise)
  arms: ArmGene[];
}

export const MAX_PARTS = 24;
export const MAX_ARMS = 8;
export const MAX_ARM_PARTS = 6;
export const MIN_LENGTH = 3;
export const MAX_LENGTH = 24;
export const MIN_COPIES = 2;
export const MAX_COPIES = 5;

export interface MutationRates {
  nudge: number;                // Chance each length / angle is nudged
  lengthStep: number;           // Standard deviation of a length nudge, units
  angleStep: number;            // Standard deviation of an angle nudge, degrees
  addPart: number;              // Chances per child of each structural change
  removePart: number;
  changeType: number;
  switchSymmetry: number;
  duplicateArm: number;
  changeCopies: number;
  flipMidline: number;
}

export const DEFAULT_MUTATION: MutationRates = {
  nudge: 0.25,
  lengthStep: 1.2,
  angleStep: 8,
  addPart: 0.03,
  removePart: 0.03,
  changeType: 0.03,
  switchSymmetry: 0.01,
  duplicateArm: 0.015,
  changeCopies: 0.01,
  flipMidline: 0.01,
};

/** How many times an arm grows on the body. */
export function copiesOf(genome: BodyGenome, arm: ArmGene): number {
  if (genome.symmetry === 'radial') return genome.copies;
  if (genome.symmetry === 'bilateral') return arm.midline ? 1 : 2;
  return 1;
}

/** Number of parts the body grows from this genome. */
export function grownPartCount(genome: BodyGenome): number {
  let count = 0;
  for (const arm of genome.arms) count += copiesOf(genome, arm) * arm.parts.length;
  return count;
}

export function copyGenome(genome: BodyGenome): BodyGenome {
  return {
    symmetry: genome.symmetry,
    copies: genome.copies,
    arms: genome.arms.map(copyArm),
  };
}

function copyArm(arm: ArmGene): ArmGene {
  return { angle: arm.angle, midline: arm.midline, parts: arm.parts.map((part) => ({ ...part })) };
}

/** Angle in degrees brought into (-180, 180]. */
export function wrapDegrees(angle: number): number {
  let a = angle % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return a;
}

const clamp = (x: number, low: number, high: number) => (x < low ? low : x > high ? high : x);

/** Every rule a genome must keep; returns the first broken one, or null. */
export function genomeProblem(genome: BodyGenome): string | null {
  if (!SYMMETRIES.includes(genome.symmetry)) return `unknown symmetry ${genome.symmetry}`;
  if (genome.copies < MIN_COPIES || genome.copies > MAX_COPIES) return `copies ${genome.copies}`;
  if (genome.arms.length < 1 || genome.arms.length > MAX_ARMS) return `${genome.arms.length} arms`;
  for (const arm of genome.arms) {
    if (arm.parts.length < 1 || arm.parts.length > MAX_ARM_PARTS) return `an arm of ${arm.parts.length} parts`;
    for (let i = 0; i < arm.parts.length; i++) {
      const part = arm.parts[i];
      if (part.parent < -1 || part.parent >= i) return `part ${i} grows from ${part.parent}`;
      if (part.type < 0 || part.type >= PART_TYPES) return `part type ${part.type}`;
      if (!(part.length >= MIN_LENGTH && part.length <= MAX_LENGTH)) return `part length ${part.length}`;
      if (!Number.isFinite(part.angle)) return 'part angle';
    }
  }
  const count = grownPartCount(genome);
  if (count > MAX_PARTS) return `${count} parts`;
  return null;
}

// Random genomes ------------------------------------------------------------

/** Type of a random part: fins and shields commonest, then eyes, then mouths. */
function randomType(random: Random): number {
  const roll = random.real();
  if (roll < 0.34) return FIN;
  if (roll < 0.56) return EYE;
  if (roll < 0.72) return MOUTH;
  return SHIELD;
}

function randomPart(random: Random, index: number): PartGene {
  // Mostly chains (growing from the previous part), sometimes a branch.
  const parent = index === 0 ? -1 : random.real() < 0.65 ? index - 1 : random.below(index + 1) - 1;
  const spread = parent === -1 ? 15 : 45;
  return {
    type: randomType(random),
    length: MIN_LENGTH + 3 + random.real() * 13,
    angle: clamp(random.normal() * spread, -150, 150),
    parent,
  };
}

function randomArm(random: Random, midline: boolean): ArmGene {
  const parts: PartGene[] = [];
  const count = 1 + random.below(3);
  for (let i = 0; i < count; i++) parts.push(randomPart(random, i));
  return { angle: midline ? (random.coin() ? 0 : 180) : wrapDegrees(random.real() * 360), midline, parts };
}

/**
 * A random genome: varied but not absurd. Symmetry is bilateral half the
 * time, none or radial otherwise; one to four arms of one to three parts,
 * each 6..19 units long; never more than MAX_PARTS grown parts.
 */
export function randomGenome(random: Random): BodyGenome {
  const roll = random.real();
  const symmetry: Symmetry = roll < 0.5 ? 'bilateral' : roll < 0.75 ? 'none' : 'radial';
  const copies = MIN_COPIES + random.below(3);
  const armCount = symmetry === 'radial' ? 1 + random.below(2) : symmetry === 'bilateral' ? 1 + random.below(3) : 2 + random.below(3);
  const arms: ArmGene[] = [];
  for (let i = 0; i < armCount; i++) arms.push(randomArm(random, symmetry === 'bilateral' && random.real() < 0.3));
  const genome: BodyGenome = { symmetry, copies, arms };
  // Trim from the end until the body fits.
  while (grownPartCount(genome) > MAX_PARTS) {
    const arm = genome.arms[genome.arms.length - 1];
    if (arm.parts.length > 1) arm.parts.pop();
    else genome.arms.pop();
  }
  return genome;
}

// Mutation ------------------------------------------------------------------

/** Removes part j from an arm: its children grow from its parent instead. */
function removePartAt(arm: ArmGene, j: number): void {
  const removed = arm.parts[j];
  arm.parts.splice(j, 1);
  for (let i = j; i < arm.parts.length; i++) {
    const part = arm.parts[i];
    if (part.parent === j) {
      part.parent = removed.parent;
      part.angle = wrapDegrees(part.angle + removed.angle);
    } else if (part.parent > j) {
      part.parent--;
    }
  }
}

type Structural = (genome: BodyGenome, random: Random) => void;

/** The structural changes, by the name of their rate. */
export type StructuralChange = 'addPart' | 'removePart' | 'changeType' | 'switchSymmetry' | 'duplicateArm' | 'changeCopies' | 'flipMidline';

const STRUCTURAL: { rate: StructuralChange; change: Structural }[] = [
  {
    rate: 'addPart',
    change: (genome, random) => {
      const arm = genome.arms[random.below(genome.arms.length)];
      if (arm.parts.length >= MAX_ARM_PARTS) return;
      arm.parts.push(randomPart(random, arm.parts.length));
    },
  },
  {
    rate: 'removePart',
    change: (genome, random) => {
      const a = random.below(genome.arms.length);
      const arm = genome.arms[a];
      if (arm.parts.length > 1) removePartAt(arm, random.below(arm.parts.length));
      else if (genome.arms.length > 1) genome.arms.splice(a, 1);
    },
  },
  {
    rate: 'changeType',
    change: (genome, random) => {
      const arm = genome.arms[random.below(genome.arms.length)];
      const part = arm.parts[random.below(arm.parts.length)];
      part.type = (part.type + 1 + random.below(PART_TYPES - 1)) % PART_TYPES;
    },
  },
  {
    rate: 'switchSymmetry',
    change: (genome, random) => {
      const others = SYMMETRIES.filter((s) => s !== genome.symmetry);
      genome.symmetry = others[random.below(others.length)];
    },
  },
  {
    rate: 'duplicateArm',
    change: (genome, random) => {
      if (genome.arms.length >= MAX_ARMS) return;
      const copy = copyArm(genome.arms[random.below(genome.arms.length)]);
      copy.angle = copy.midline ? wrapDegrees(copy.angle + 180) : wrapDegrees(copy.angle + 30 + random.real() * 300);
      genome.arms.push(copy);
    },
  },
  {
    rate: 'changeCopies',
    change: (genome, random) => {
      genome.copies = clamp(genome.copies + random.sign(), MIN_COPIES, MAX_COPIES);
    },
  },
  {
    rate: 'flipMidline',
    change: (genome, random) => {
      const arm = genome.arms[random.below(genome.arms.length)];
      arm.midline = !arm.midline;
      if (arm.midline) arm.angle = Math.abs(arm.angle) < 90 ? 0 : 180;
    },
  },
];

/**
 * A mutated copy of a parent genome (the parent is not changed). Small
 * nudges first, then each structural change with its own rate; a structural
 * change that would leave an invalid genome (too many parts) is undone.
 */
export function mutate(parent: BodyGenome, random: Random, rates: MutationRates = DEFAULT_MUTATION): BodyGenome {
  let child = copyGenome(parent);
  for (const arm of child.arms) {
    if (random.real() < rates.nudge && !arm.midline) arm.angle = wrapDegrees(arm.angle + random.normal() * rates.angleStep);
    for (const part of arm.parts) {
      if (random.real() < rates.nudge) part.length = clamp(part.length + random.normal() * rates.lengthStep, MIN_LENGTH, MAX_LENGTH);
      if (random.real() < rates.nudge) part.angle = wrapDegrees(part.angle + random.normal() * rates.angleStep);
    }
  }
  for (const { rate, change } of STRUCTURAL) {
    if (random.real() >= rates[rate]) continue;
    const before = copyGenome(child);
    change(child, random);
    if (genomeProblem(child) !== null) child = before;
  }
  return child;
}

/** A child genome that takes whole arms from either parent (see the header). */
export function crossover(a: BodyGenome, b: BodyGenome, random: Random): BodyGenome {
  return crossoverTraced(a, b, random).genome;
}

export interface Crossover {
  genome: BodyGenome;
  fromA: number;                // Grown parts of the child that came from parent a
  fromB: number;                // ...and from parent b
  leadIsA: boolean;             // Whether a was the parent chosen for symmetry
}

/** crossover, also saying how much of the child's grown body came from each parent (the same draws as crossover). */
export function crossoverTraced(a: BodyGenome, b: BodyGenome, random: Random): Crossover {
  const leadIsA = random.coin();
  const [lead, other] = leadIsA ? [a, b] : [b, a];
  const arms: ArmGene[] = [];
  const fromLead: boolean[] = [];
  for (let i = 0; i < lead.arms.length; i++) {
    const fromOther = i < other.arms.length && random.coin();
    arms.push(copyArm((fromOther ? other : lead).arms[i]));
    fromLead.push(!fromOther);
  }
  let child: BodyGenome = { symmetry: lead.symmetry, copies: lead.copies, arms };
  while (grownPartCount(child) > MAX_PARTS && child.arms.length > 1) { child.arms.pop(); fromLead.pop(); }
  // A single arm grown too many times: fall back to the lead parent's whole genome.
  if (genomeProblem(child) !== null) {
    child = copyGenome(lead);
    fromLead.length = 0;
    for (let i = 0; i < child.arms.length; i++) fromLead.push(true);
  }
  let leadParts = 0, otherParts = 0;
  child.arms.forEach((arm, i) => {
    if (fromLead[i]) leadParts += copiesOf(child, arm) * arm.parts.length;
    else otherParts += copiesOf(child, arm) * arm.parts.length;
  });
  return { genome: child, fromA: leadIsA ? leadParts : otherParts, fromB: leadIsA ? otherParts : leadParts, leadIsA };
}

// Exactly one change ---------------------------------------------------------

export interface SingleMutation {
  structural: number;           // Share of changes that are structural (the rest are nudges)
  lengthStep: number;           // Standard deviation of a length nudge, units
  angleStep: number;            // Standard deviation of an angle nudge, degrees
}

export const DEFAULT_SINGLE_MUTATION: SingleMutation = { structural: 0.2, lengthStep: 0.6, angleStep: 5 };

/** What mutateOnce changed: a nudge ('arm angle', 'length', 'angle') or the name of a structural change. */
export type BodyChange = 'arm angle' | 'length' | 'angle' | StructuralChange;

/** Whether a structural change can alter this body at all. */
function structuralApplies(genome: BodyGenome, rate: StructuralChange): boolean {
  if (rate === 'changeCopies') return genome.symmetry === 'radial';
  if (rate === 'flipMidline') return genome.symmetry === 'bilateral';
  return true;
}

/** A copy of a parent genome with exactly one change (see the header): mostly a small nudge, sometimes one structural change. */
export function mutateOnce(
  parent: BodyGenome, random: Random, options: SingleMutation = DEFAULT_SINGLE_MUTATION, rates: MutationRates = DEFAULT_MUTATION,
): { genome: BodyGenome; change: BodyChange } {
  if (random.real() < options.structural) {
    const choices = STRUCTURAL.filter(({ rate }) => structuralApplies(parent, rate));
    const total = choices.reduce((sum, { rate }) => sum + rates[rate], 0);
    const before = JSON.stringify(parent);
    for (let attempt = 0; attempt < 20 && total > 0; attempt++) {
      let roll = random.real() * total;
      const choice = choices.find(({ rate }) => (roll -= rates[rate]) < 0) ?? choices[choices.length - 1];
      const child = copyGenome(parent);
      choice.change(child, random);
      if (genomeProblem(child) === null && JSON.stringify(child) !== before) return { genome: child, change: choice.rate };
    }
  }
  return nudgeOnce(parent, random, options);
}

/** A copy with one length or angle, picked uniformly from all of them, nudged by a small normal step. */
function nudgeOnce(parent: BodyGenome, random: Random, options: SingleMutation): { genome: BodyGenome; change: BodyChange } {
  const child = copyGenome(parent);
  const slots: { arm: ArmGene; part?: PartGene; what: BodyChange }[] = [];
  for (const arm of child.arms) {
    if (!(child.symmetry === 'bilateral' && arm.midline)) slots.push({ arm, what: 'arm angle' });
    for (const part of arm.parts) slots.push({ arm, part, what: 'length' }, { arm, part, what: 'angle' });
  }
  const { arm, part, what } = slots[random.below(slots.length)];
  if (what === 'arm angle') arm.angle = wrapDegrees(arm.angle + random.normal() * options.angleStep);
  else if (what === 'angle') part!.angle = wrapDegrees(part!.angle + random.normal() * options.angleStep);
  else {
    // At a limit, a step that would be clamped away goes the other way, so the length always changes.
    const step = random.normal() * options.lengthStep;
    const old = part!.length;
    part!.length = clamp(old + step, MIN_LENGTH, MAX_LENGTH);
    if (part!.length === old) part!.length = clamp(old - step, MIN_LENGTH, MAX_LENGTH);
  }
  return { genome: child, change: what };
}
