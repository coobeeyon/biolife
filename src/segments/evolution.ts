// Breeding: a newborn's two parents are picked from the living, weighted by
// how much energy each has stored. With the crossover chance its genome is
// spliced from both parents; otherwise it copies the first. Every newborn
// is then mutated: each number has a small per-number chance of a nudge
// (the literature's per-gene mutation rate), and rare structural changes
// happen at their own per-genome chances.

import { copyNet, pacemakerNet } from './brain';
import { DEFAULT_GROWTH, GrowthGenome, MuscleGene, SymbolGene } from './growth';

const MAX_CHILDREN = 4;
const MAX_TYPES = 8;

// A segment type read as a list of fields, in the order a crossover cut
// walks through them. Its children, its muscle, and its mouth each move as one piece.
const FIELDS = ['maxLength', 'width', 'photosynthesis', 'growthRate', 'sproutAt', 'children', 'muscle', 'mouth'] as const;

function clamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function wrapAngle(angle: number): number {
  return Math.atan2(Math.sin(angle), Math.cos(angle));
}

function copyMuscle(muscle: MuscleGene): MuscleGene {
  return { strength: muscle.strength, net: copyNet(muscle.net) };
}

export function copyGene(gene: SymbolGene): SymbolGene {
  const { muscle, mouth, ...rest } = gene;
  return {
    ...rest,
    children: gene.children.map(child => ({ ...child })),
    ...(muscle ? { muscle: copyMuscle(muscle) } : {}),
    ...(mouth ? { mouth: { ...mouth } } : {}),
  };
}

export function copyGenome(genome: GrowthGenome): GrowthGenome {
  return { seed: genome.seed, symbols: genome.symbols.map(copyGene) };
}

// Index of a creature picked with probability proportional to its weight.
// If every weight is zero, all are equally likely.
export function pickWeighted(weights: number[], random: () => number): number {
  const positive = weights.map(w => Math.max(0, w));
  const total = positive.reduce((a, b) => a + b, 0);
  if (total <= 0) {
    return Math.floor(random() * weights.length);
  }
  let target = random() * total;
  for (let i = 0; i < positive.length; i++) {
    target -= positive[i];
    if (target < 0) {
      return i;
    }
  }
  return positive.length - 1;
}

// Splice two genomes. Their segment types are lined up by position and read
// as one long list of fields; a cut falls at a random point in it, possibly
// in the middle of a segment type. The child takes everything before the
// cut from the first parent and everything after it from the second, so its
// length is the second parent's. Child references that point past the end
// wrap around.
export function crossover(a: GrowthGenome, b: GrowthGenome, random: () => number): GrowthGenome {
  const shared = Math.min(a.symbols.length, b.symbols.length);
  const cutType = Math.floor(random() * shared);
  const cutField = Math.floor(random() * (FIELDS.length + 1));

  const symbols: SymbolGene[] = b.symbols.map((gene, t) => {
    if (t < cutType) {
      return copyGene(a.symbols[t]);
    }
    if (t > cutType) {
      return copyGene(gene);
    }
    const fromA = copyGene(a.symbols[t]);
    const fromB = copyGene(gene);
    const spliced = { ...fromB, name: fromA.name } as SymbolGene;
    FIELDS.forEach((field, f) => {
      const source = f < cutField ? fromA : fromB;
      if (field === 'children') {
        spliced.children = source.children;
      } else if (field === 'muscle') {
        if (source.muscle) spliced.muscle = source.muscle; else delete spliced.muscle;
      } else if (field === 'mouth') {
        if (source.mouth) spliced.mouth = source.mouth; else delete spliced.mouth;
      } else {
        spliced[field] = source[field];
      }
    });
    return spliced;
  });

  for (const gene of symbols) {
    for (const child of gene.children) {
      child.symbol %= symbols.length;
    }
  }
  return { seed: 0, symbols };
}

export interface MutationRates {
  pointChance: number;            // Chance each number is nudged
  addChild: number;               // Chances per genome of each structural change
  removeChild: number;
  addMuscle: number;
  removeMuscle: number;
  addMouth: number;
  removeMouth: number;
  duplicateType: number;
}

// Per-number rate after the genetic-algorithm literature (De Jong 0.001 per
// bit; Grefenstette 0.01; Schaffer et al. 0.005-0.01; rule of thumb about one
// change per offspring, 1/L). 3% was set when a typical genome had about 30
// numbers (about one nudge per newborn); each muscle's net now adds 182, so
// a typical genome has about 200 to 300 and a newborn gets six to nine.
export const DEFAULT_MUTATION: MutationRates = {
  pointChance: 0.03,
  addChild: 0.05,
  removeChild: 0.05,
  addMuscle: 0.03,
  removeMuscle: 0.03,
  addMouth: 0.03,
  removeMouth: 0.03,
  duplicateType: 0.02,
};

export function randomMuscle(random: () => number): MuscleGene {
  const strength = 0.1 + random() * 0.9;
  return { strength, net: pacemakerNet(random, strength * DEFAULT_GROWTH.jointRelaxTime) };
}

// Every number has a small chance of a small nudge. Rarely, the structure
// changes: a child is added or removed, a muscle or mouth is gained or lost,
// or a segment type is duplicated so the two copies can later diverge.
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
    gene.growthRate = clamp(scale(gene.growthRate, 0.1), 0.01, 0.3);
    gene.sproutAt = clamp(nudge(gene.sproutAt, 0.05), 0.3, 1);
    for (const child of gene.children) {
      const nudged = nudge(child.angle, 0.15);
      // Wrap only a nudged angle, so untouched angles never drift by rounding.
      child.angle = nudged === child.angle ? child.angle : wrapAngle(nudged);
    }
    if (gene.mouth) {
      gene.mouth.size = clamp(scale(gene.mouth.size, 0.1), 0.02, 0.5);
    }
    if (gene.muscle) {
      gene.muscle.strength = clamp(scale(gene.muscle.strength, 0.1), 0.02, 2);
      // Net weights and biases start with spreads of about 0.3 to 0.7; a
      // nudge is a tenth of a unit.
      for (const layer of gene.muscle.net) {
        layer.weights = layer.weights.map(row => row.map(w => nudge(w, 0.1)));
        layer.biases = layer.biases.map(b => nudge(b, 0.1));
      }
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
    delete pick(symbols).muscle;
  }
  if (random() < rates.addMouth) {
    const gene = pick(symbols);
    if (!gene.mouth) {
      gene.mouth = { size: 0.05 + random() * 0.25 };
    }
  }
  if (random() < rates.removeMouth) {
    delete pick(symbols).mouth;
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
  return { seed: genome.seed, symbols };
}

// Crossover chance after the literature: De Jong 0.6, Schaffer et al.
// 0.75-0.95, Grefenstette 0.95.
export const DEFAULT_CROSSOVER = 0.75;

// A newborn genome from two parents, given the crossover chance and the
// mutation rates.
export function breed(
  a: GrowthGenome,
  b: GrowthGenome,
  crossoverChance: number,
  rates: MutationRates,
  random: () => number,
): GrowthGenome {
  const spliced = random() < crossoverChance ? crossover(a, b, random) : copyGenome(a);
  return mutate(spliced, random, rates);
}
