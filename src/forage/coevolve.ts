// Co-evolution of forage bodies and brains, from a random start, in a world
// of food only (tools/coevolve.cjs runs it).
//
// An individual is a body genome (genome.ts) plus its own brain's weights
// (brain.ts: width 8, layer norm, sense gain 1, thinking every tick; see
// COEVO_BRAIN). The brain reads the body from its part tokens, so every
// individual's brain has the same number of weights whatever its body, and a
// child whose body gained or lost parts still has a working brain: nothing
// needs rewiring.
//
// Generation 0 is random: every individual gets a random body genome
// (randomGenome) and a fresh random brain (randomBrainWeights), nothing
// filtered out. After scoring (the tool's job), the next generation is made
// from the ranked population (best first) by nextGeneration:
//
//   - the best `elite` individuals go on unchanged (to be re-scored);
//   - the best `parents` individuals are the parents. Every child has two
//     different parents drawn uniformly from them. Its body is the genomes'
//     crossover (whole arms from either parent), then mutated (mostly small
//     nudges, rarely a structural change). Its brain is the brains'
//     crossover, then mutated (below).
//
// Brain crossover works in units: each row of each layer's weight matrix,
// each layer's bias vector, and each layer norm's gain vector and bias
// vector (brainUnits). Each unit is copied whole from either parent with
// chance one half.
//
// Brain mutation is Gaussian noise on every weight with a standard deviation
// sigma that each individual carries and passes on (self-adaptation): a
// child's sigma is the geometric mean of its parents', times exp(tau * N(0,1)),
// kept within sigmaMin..sigmaMax, and its weights get that sigma's noise. So
// children of parents that did well with larger (or smaller) steps take
// steps like theirs. Generation 0 starts everyone at sigma0.
//
// Scoring in groups (tanks): an individual can be scored alone in its world
// or in a tank shared with a few others. Then every generation the
// population is shuffled and dealt into groups of `size` (the last one
// smaller if the population does not divide), each group shares one world
// per seed, and each individual's fitness is its own energy eaten
// (groupJobs). The shuffle is drawn from the breeding stream just before
// scoring; groups of one need no draws, so solo runs replay as before.
// For held-out and final scores in a tank, a focal creature gets companions
// drawn at random, without replacement, from a population (drawCompanions).
//
// Everything is drawn from one random stream, in a fixed order, so the same
// seed and the same scores give the same generations.

import { Random } from '../biots/random';
import { growBody } from './body';
import { BRAIN_LAYER_NAMES, BRAIN_NORM_NAMES, brainShape, randomBrainWeights } from './brain';
import { BodyGenome, SYMMETRIES, Symmetry, copyGenome, crossover, mutate, randomGenome } from './genome';
import { DEFAULT_SETTINGS, EYE, PART_NAMES, PART_TYPES, RETINA } from './rules';

/** The brain every individual carries (the options it must run with). */
export const COEVO_BRAIN = { width: 8, layerNorm: true, senseGain: 1, thinkEvery: 1 } as const;

/** Number of brain weights of every individual (905). */
export const COEVO_BRAIN_GENES = brainShape(COEVO_BRAIN.width, COEVO_BRAIN.layerNorm).genes;

export interface Individual {
  id: number;
  born: number;                 // Generation it was made in
  parents: number[];            // Ids of its parents ([] for generation 0)
  genome: BodyGenome;
  weights: Float64Array;
  sigma: number;                // Its brain mutation step, passed on to its children
}

export interface BreedingOptions {
  parents: number;              // How many of the best are parents
  elite: number;                // How many of the best go on unchanged
  sigma0: number;               // Generation 0's brain mutation step
  tau: number;                  // Spread of the log-normal change of sigma per child
  sigmaMin: number;
  sigmaMax: number;
}

export const DEFAULT_BREEDING: BreedingOptions = {
  parents: 40,
  elite: 4,
  sigma0: 0.05,
  tau: 0.2,
  sigmaMin: 0.01,
  sigmaMax: 0.3,
};

/** A random individual: a random body genome and a fresh random brain. */
export function randomIndividual(random: Random, id: number, sigma0 = DEFAULT_BREEDING.sigma0): Individual {
  const genome = randomGenome(random);
  const weights = randomBrainWeights(random, COEVO_BRAIN.width, COEVO_BRAIN.layerNorm);
  return { id, born: 0, parents: [], genome, weights, sigma: sigma0 };
}

/** Generation 0: `size` random individuals, ids 1..size. */
export function randomPopulation(random: Random, size: number, sigma0 = DEFAULT_BREEDING.sigma0): Individual[] {
  return Array.from({ length: size }, (_, i) => randomIndividual(random, i + 1, sigma0));
}

/**
 * The crossover units of a brain's flat weights, as [start, length]: every
 * row of every layer's weight matrix, every layer's bias vector, and every
 * norm's gain vector and bias vector. Together they cover each weight once.
 */
export function brainUnits(width: number = COEVO_BRAIN.width, layerNorm: boolean = COEVO_BRAIN.layerNorm): [number, number][] {
  const shape = brainShape(width, layerNorm);
  const units: [number, number][] = [];
  for (const name of BRAIN_LAYER_NAMES) {
    const { rows, cols, at } = shape.layers[name];
    for (let row = 0; row < rows; row++) units.push([at + row * cols, cols]);
    units.push([at + rows * cols, rows]);
  }
  if (shape.norms) for (const name of BRAIN_NORM_NAMES) units.push([shape.norms[name], width], [shape.norms[name] + width, width]);
  return units;
}

const UNITS = brainUnits();

/** A child brain taking each unit (brainUnits) whole from either parent. */
export function crossoverBrain(a: Float64Array, b: Float64Array, random: Random): Float64Array {
  if (a.length !== COEVO_BRAIN_GENES || b.length !== COEVO_BRAIN_GENES) throw new Error('brains of the wrong size');
  const child = new Float64Array(COEVO_BRAIN_GENES);
  for (const [start, length] of UNITS) child.set((random.coin() ? a : b).subarray(start, start + length), start);
  return child;
}

/** A copy of a brain with N(0, sigma^2) noise added to every weight. */
export function mutateBrain(weights: Float64Array, sigma: number, random: Random): Float64Array {
  const child = Float64Array.from(weights);
  for (let i = 0; i < child.length; i++) child[i] += sigma * random.normal();
  return child;
}

const clamp = (x: number, low: number, high: number) => (x < low ? low : x > high ? high : x);

/** One child of two parents: body and brain crossed over, then mutated (see the header). */
export function breed(a: Individual, b: Individual, random: Random, id: number, generation: number, options: BreedingOptions = DEFAULT_BREEDING): Individual {
  const genome = mutate(crossover(a.genome, b.genome, random), random);
  const sigma = clamp(Math.sqrt(a.sigma * b.sigma) * Math.exp(options.tau * random.normal()), options.sigmaMin, options.sigmaMax);
  const weights = mutateBrain(crossoverBrain(a.weights, b.weights, random), sigma, random);
  return { id, born: generation, parents: [a.id, b.id], genome, weights, sigma };
}

/**
 * The next generation from a population ranked best first: the elite
 * unchanged, then children of pairs of different parents drawn uniformly
 * from the best `parents`, up to the same size. New ids start at nextId.
 */
export function nextGeneration(ranked: readonly Individual[], random: Random, nextId: number, generation: number, options: BreedingOptions = DEFAULT_BREEDING): Individual[] {
  const parents = ranked.slice(0, Math.max(2, Math.min(options.parents, ranked.length)));
  const next: Individual[] = ranked.slice(0, Math.min(options.elite, ranked.length)).map((elite) => ({
    ...elite, genome: copyGenome(elite.genome), weights: Float64Array.from(elite.weights), parents: [...elite.parents],
  }));
  while (next.length < ranked.length) {
    const i = random.below(parents.length);
    let j = random.below(parents.length - 1);
    if (j >= i) j++;
    next.push(breed(parents[i], parents[j], random, nextId++, generation, options));
  }
  return next;
}

// Groups ---------------------------------------------------------------------

/** The indices 0..count-1 shuffled (Fisher-Yates) and dealt in order into groups of `size`; no draws when size is 1. */
export function groupsOf(count: number, size: number, random: Random): number[][] {
  if (!(size >= 1)) throw new Error(`group size ${size}`);
  const order = Array.from({ length: count }, (_, i) => i);
  if (size > 1) {
    for (let i = count - 1; i > 0; i--) {
      const j = random.below(i + 1);
      [order[i], order[j]] = [order[j], order[i]];
    }
  }
  const groups: number[][] = [];
  for (let start = 0; start < count; start += size) groups.push(order.slice(start, start + size));
  return groups;
}

export interface GroupJob { seed: number; members: number[] }

/** One generation's episodes: every group (groupsOf) on every seed, so each index plays once per seed. */
export function groupJobs(count: number, size: number, seeds: readonly number[], random: Random): GroupJob[] {
  const groups = groupsOf(count, size, random);
  return groups.flatMap((members) => seeds.map((seed) => ({ seed, members })));
}

/** For every seed, `n` different members of `candidates` drawn without replacement (all of them if there are no more). */
export function drawCompanions<T>(candidates: readonly T[], n: number, seeds: readonly number[], random: Random): T[][] {
  return seeds.map(() => {
    const pool = [...candidates];
    const take = Math.min(n, pool.length);
    for (let i = 0; i < take; i++) {
      const j = i + random.below(pool.length - i);
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    return pool.slice(0, take);
  });
}

// Body statistics ------------------------------------------------------------

export interface BodyStats {
  count: number;
  meanParts: number;
  meanTokens: number;           // Parts + eye rays + 1: what the brain attends over
  meanUpkeep: number;           // Per tick
  meanLength: number;           // Total part length
  /** Share of bodies with at least one part of each type, by type. */
  shareWith: number[];
  /** Mean number of parts of each type, by type. */
  meanByType: number[];
  /** Share of bodies with each symmetry. */
  symmetry: Record<Symmetry, number>;
  /** Distinct body plans (symmetry and count of each part type), and the commonest plan's share. */
  plans: number;
  topPlanShare: number;
}

/** Statistics of a population's grown bodies (default world settings for upkeep). */
export function bodyStats(genomes: readonly BodyGenome[]): BodyStats {
  const shareWith = new Array(PART_TYPES).fill(0);
  const meanByType = new Array(PART_TYPES).fill(0);
  const symmetry = Object.fromEntries(SYMMETRIES.map((s) => [s, 0])) as Record<Symmetry, number>;
  const plans = new Map<string, number>();
  let parts = 0, tokens = 0, upkeep = 0, length = 0;
  for (const genome of genomes) {
    const body = growBody(genome, DEFAULT_SETTINGS);
    const plan = `${genome.symmetry} ${body.countByType.join(' ')}`;
    plans.set(plan, (plans.get(plan) ?? 0) + 1);
    parts += body.parts.length;
    tokens += tokenCount(genome);
    upkeep += body.upkeep;
    length += body.totalLength;
    for (let type = 0; type < PART_TYPES; type++) {
      meanByType[type] += body.countByType[type];
      if (body.countByType[type] > 0) shareWith[type]++;
    }
    symmetry[genome.symmetry]++;
  }
  const n = Math.max(1, genomes.length);
  for (const s of SYMMETRIES) symmetry[s] /= n;
  return {
    count: genomes.length,
    meanParts: parts / n,
    meanTokens: tokens / n,
    meanUpkeep: upkeep / n,
    meanLength: length / n,
    shareWith: shareWith.map((x) => x / n),
    meanByType: meanByType.map((x) => x / n),
    symmetry,
    plans: plans.size,
    topPlanShare: Math.max(0, ...plans.values()) / n,
  };
}

/** How many tokens the brain of this body attends over: one per part, one per eye ray, one global. */
export function tokenCount(genome: BodyGenome): number {
  const body = growBody(genome, DEFAULT_SETTINGS);
  return body.parts.length + body.countByType[EYE] * RETINA.length + 1;
}

/** A body in a few words, say "bilateral, 7 parts: 2 fin, 2 eye, 1 mouth, 2 shield". */
export function describeBody(genome: BodyGenome): string {
  const body = growBody(genome, DEFAULT_SETTINGS);
  const counts = PART_NAMES.map((name, type) => [name, body.countByType[type]] as const).filter(([, n]) => n > 0);
  return `${genome.symmetry}${genome.symmetry === 'radial' ? ` x${genome.copies}` : ''}, ${body.parts.length} parts: ${counts.map(([name, n]) => `${n} ${name}`).join(', ')}`;
}
