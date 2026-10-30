// Mutation: a seed grows from a slightly changed copy of its parent's genome.
//
// Every number has a small chance of a small nudge. Rarely, the structure
// changes: a child is added or removed, a muscle is gained or lost, or a
// segment type is duplicated so the two copies can later diverge.

import { GrowthGenome, MuscleGene, SymbolGene } from './growth';

export interface MutationRates {
  pointChance: number;            // Chance each number is nudged
  addChild: number;               // Chances per genome of each structural change
  removeChild: number;
  addMuscle: number;
  removeMuscle: number;
  duplicateType: number;
}

export const DEFAULT_MUTATION: MutationRates = {
  pointChance: 0.1,
  addChild: 0.05,
  removeChild: 0.05,
  addMuscle: 0.03,
  removeMuscle: 0.03,
  duplicateType: 0.02,
};

const MAX_CHILDREN = 4;
const MAX_TYPES = 8;

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

export const MUSCLE_INPUTS = 6;

export function randomMuscle(random: () => number): MuscleGene {
  const weight = () => (random() * 2 - 1) * 3;
  return {
    strength: 0.1 + random() * 0.9,
    memoryWeights: Array.from({ length: MUSCLE_INPUTS }, weight),
    stepWeights: Array.from({ length: MUSCLE_INPUTS }, weight),
  };
}

// Trait scores for a gene written before traits existed: mostly its old
// green and plain split, with a little room for mouth and nose to evolve.
export function scoresFromGreen(green: number): number[] {
  return [Math.log(Math.max(green, 1e-3)), -3, -3, Math.log(Math.max(1 - green, 1e-3))];
}

// Pad weights from before the smell input existed.
function padWeights(weights: number[]): number[] {
  return [...weights, ...new Array(Math.max(0, MUSCLE_INPUTS - weights.length)).fill(0)];
}

function copyGene(gene: SymbolGene): SymbolGene {
  return {
    ...gene,
    children: gene.children.map(child => ({ ...child })),
    ...(gene.traits ? { traits: [...gene.traits] } : {}),
    ...(gene.muscle ? {
      muscle: {
        strength: gene.muscle.strength,
        memoryWeights: [...gene.muscle.memoryWeights],
        stepWeights: [...gene.muscle.stepWeights],
      },
    } : {}),
  };
}

export function mutate(genome: GrowthGenome, random: () => number, rates: MutationRates = DEFAULT_MUTATION): GrowthGenome {
  // Standard normal from two uniforms (Box-Muller).
  const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const nudge = (value: number, size: number) => (random() < rates.pointChance ? value + normal() * size : value);
  const scale = (value: number, size: number) => (random() < rates.pointChance ? value * Math.exp(normal() * size) : value);

  const symbols = genome.symbols.map(copyGene);
  for (const gene of symbols) {
    gene.maxLength = clamp(scale(gene.maxLength, 0.1), 0.1, 3);
    gene.width = clamp(scale(gene.width, 0.1), 0.02, 0.6);
    gene.photosynthesis = clamp(nudge(gene.photosynthesis, 0.05), 0, 1);
    if (gene.traits || random() < rates.pointChance) {
      gene.traits = (gene.traits ?? scoresFromGreen(gene.photosynthesis)).map(score => clamp(nudge(score, 0.3), -8, 8));
    }
    gene.growthRate = clamp(scale(gene.growthRate, 0.1), 0.01, 0.3);
    gene.sproutAt = clamp(nudge(gene.sproutAt, 0.05), 0.3, 1);
    if (gene.budChance !== undefined || random() < rates.pointChance) {
      gene.budChance = clamp(nudge(gene.budChance ?? 0.1, 0.05), 0, 1);
    }
    for (const child of gene.children) {
      child.angle = wrapAngle(nudge(child.angle, 0.15));
    }
    if (gene.muscle) {
      gene.muscle.strength = clamp(scale(gene.muscle.strength, 0.1), 0.02, 2);
      gene.muscle.memoryWeights = padWeights(gene.muscle.memoryWeights).map(w => clamp(nudge(w, 0.3), -6, 6));
      gene.muscle.stepWeights = padWeights(gene.muscle.stepWeights).map(w => clamp(nudge(w, 0.3), -6, 6));
    }
  }

  const pick = <T>(items: T[]): T => items[Math.floor(random() * items.length)];

  if (random() < rates.addChild) {
    const gene = pick(symbols);
    if (gene.children.length < MAX_CHILDREN) {
      gene.children.push({ symbol: Math.floor(random() * symbols.length), angle: (random() * 2 - 1) * Math.PI });
    }
  }
  if (random() < rates.removeChild) {
    const gene = pick(symbols);
    if (gene.children.length > 0) {
      gene.children.splice(Math.floor(random() * gene.children.length), 1);
    }
  }
  if (random() < rates.addMuscle) {
    const gene = pick(symbols);
    if (!gene.muscle) {
      gene.muscle = randomMuscle(random);
    }
  }
  if (random() < rates.removeMuscle) {
    const gene = pick(symbols);
    delete gene.muscle;
  }
  if (random() < rates.duplicateType && symbols.length < MAX_TYPES) {
    // Copy a type and point one existing reference at the copy, so the copy
    // is actually used and the two can drift apart.
    const original = Math.floor(random() * symbols.length);
    symbols.push({ ...copyGene(symbols[original]), name: `${symbols[original].name}'` });
    const references = symbols.flatMap(gene => gene.children.filter(child => child.symbol === original));
    if (references.length > 0) {
      pick(references).symbol = symbols.length - 1;
    }
  }

  const seedEnergy = genome.seedEnergy === undefined ? undefined : clamp(scale(genome.seedEnergy, 0.1), 0.2, 20);
  return { seed: genome.seed, symbols, ...(seedEnergy === undefined ? {} : { seedEnergy }) };
}
