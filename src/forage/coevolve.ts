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
// Breeding from a champions list (the alternative to nextGeneration; the
// tool's --breeding archive). The list keeps the `size` best individuals
// ever seen, ranked by a running average: every generation all its members
// are scored again, on that generation's worlds, beside the new babies, and
// each one's average is over every scoring it has had, so a lucky score
// washes out. A baby enters if its one score beats the worst average on the
// list, and the list is cut back to `size` by dropping the worst
// (updateArchive). Every generation's babies come from the list
// (babiesFrom), each made like this (makeBaby):
//
//   - with chance `crossover`, two different parents drawn from the list by
//     rank (pickByRank: weight `size` for the best down to 1 for the
//     worst). The body is their genomes' crossover (whole arms); the brain
//     comes whole, with its sigma, from the parent that gave more of the
//     body's grown parts (the one chosen for symmetry on a tie), except
//     that with chance `brainMix` the brains are crossed over too (sigma
//     then the geometric mean of the parents'). Otherwise one parent drawn
//     by rank and the baby starts as its copy;
//   - then, decided separately: with chance `bodyMutation`, exactly one
//     change to the body (genome.ts mutateOnce: a small nudge, or now and
//     then one structural change), and with chance `brainMutation`, sigma
//     is changed (times exp(tau * N(0,1)), within sigmaMin..sigmaMax) and
//     every weight gets N(0, sigma^2) noise.
//
// With head-to-head entry (updateArchiveHeadToHead, the tool's --entry h2h)
// a baby gets onto the list only by beating a member on the same worlds in
// the same generation: the weakest member (lowest running average, the one
// that would be dropped) is its opponent, and the baby must score more than
// that member did this generation. Babies try in order of this generation's
// score, best first; after each entry the next-weakest member not yet
// displaced is the opponent. On a tie the member stays. A baby identical to
// a member (same body genome and brain weights) never enters. Only then do
// the members that stayed add this generation's score to their averages
// (entrants start with it).
//
// So about a quarter of the babies are exact copies of a parent (which only
// add one more scoring of that body and brain, under a new id). Every baby
// records how it was made (`origin`), and every individual its `founder`:
// the generation-0 individual at the head of its line through first parents
// (for a crossed baby, the parent that gave it its brain).
//
// Scoring in groups (tanks): an individual can be scored alone in its world
// or in a tank shared with a few others. Then every generation the
// population is shuffled and dealt into groups of `size` (the last one
// smaller if the population does not divide), each group shares one world
// per seed, and each individual's fitness is its own energy eaten
// (groupJobs). The shuffle is drawn from the breeding stream just before
// scoring; groups of one need no draws, so solo runs replay as before. With
// `fill`, a last group that came out short is topped up with fillers:
// individuals drawn from the other groups who play once more there (placed
// last) so that every tank is full, but whose results there do not count.
// For held-out and final scores in a tank, a focal creature gets companions
// drawn at random, without replacement, from a population (drawCompanions).
//
// Everything is drawn from one random stream, in a fixed order, so the same
// seed and the same scores give the same generations.

import { Random } from '../biots/random';
import { growBody } from './body';
import { BRAIN_LAYER_NAMES, BRAIN_NORM_NAMES, brainShape, randomBrainWeights } from './brain';
import {
  BodyChange, BodyGenome, DEFAULT_SINGLE_MUTATION, SYMMETRIES, SingleMutation, Symmetry, copyGenome, crossover, crossoverTraced, mutate, mutateOnce, randomGenome,
} from './genome';
import { DEFAULT_SETTINGS, EYE, PART_NAMES, PART_TYPES, RETINA } from './rules';

/** The brain every individual carries (the options it must run with). */
export const COEVO_BRAIN = { width: 8, layerNorm: true, senseGain: 1, thinkEvery: 1 } as const;

/** Number of brain weights of every individual (905). */
export const COEVO_BRAIN_GENES = brainShape(COEVO_BRAIN.width, COEVO_BRAIN.layerNorm).genes;

export interface Individual {
  id: number;
  born: number;                 // Generation it was made in
  parents: number[];            // Ids of its parents ([] for generation 0)
  founder: number;              // Id of the generation-0 individual at the head of its line through first parents
  genome: BodyGenome;
  weights: Float64Array;
  sigma: number;                // Its brain mutation step, passed on to its children
  origin?: Origin;              // How a champions-list baby was made
}

/** How a baby was made from the champions list (makeBaby). */
export interface Origin {
  crossover: boolean;           // Two parents, body crossed over
  brainMix: boolean;            // ...and brains crossed over too
  body: BodyChange | null;      // The one body change, or null
  brain: boolean;               // Brain mutated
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
  return { id, born: 0, parents: [], founder: id, genome, weights, sigma: sigma0 };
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
  return { id, born: generation, parents: [a.id, b.id], founder: a.founder, genome, weights, sigma };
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

// Champions list -------------------------------------------------------------

export interface ArchiveOptions {
  size: number;                 // Members kept
  babies: number;               // Babies per generation
  crossover: number;            // Chance a baby has two parents (body crossed over)
  brainMix: number;             // Chance, given crossover, that the brains are crossed over too
  bodyMutation: number;         // Chance of exactly one body change
  brainMutation: number;        // Chance of a brain mutation
  mutation: SingleMutation;     // The body change's sizes (genome.ts)
  tau: number;                  // Spread of the log-normal change of sigma
  sigmaMin: number;
  sigmaMax: number;
}

export const DEFAULT_ARCHIVE: ArchiveOptions = {
  size: 50,
  babies: 200,
  crossover: 0.5,
  brainMix: 0.2,
  bodyMutation: 0.5,
  brainMutation: 0.5,
  mutation: DEFAULT_SINGLE_MUTATION,
  tau: DEFAULT_BREEDING.tau,
  sigmaMin: DEFAULT_BREEDING.sigmaMin,
  sigmaMax: DEFAULT_BREEDING.sigmaMax,
};

/** A member of the champions list: an individual, every score it has had (one per generation), their mean, and when it entered. */
export interface Champion {
  individual: Individual;
  scores: number[];
  average: number;
  entered: number;
}

/**
 * The index (0 = best) of a member of a ranked list of `count`, drawn with
 * weight count for the best down to 1 for the worst; `exclude` (an index)
 * is never drawn.
 */
export function pickByRank(count: number, random: Random, exclude = -1): number {
  const weight = (i: number) => count - i;
  const total = (count * (count + 1)) / 2 - (exclude >= 0 && exclude < count ? weight(exclude) : 0);
  if (total <= 0) throw new Error(`nothing to pick from ${count}${exclude >= 0 ? ` without ${exclude}` : ''}`);
  let roll = random.below(total);
  for (let i = 0; i < count; i++) {
    if (i === exclude) continue;
    roll -= weight(i);
    if (roll < 0) return i;
  }
  throw new Error('unreachable');
}

/** One baby of the champions list, ranked best first (see "Breeding from a champions list" in the header). */
export function makeBaby(ranked: readonly Individual[], random: Random, id: number, generation: number, options: ArchiveOptions = DEFAULT_ARCHIVE): Individual {
  const crossed = ranked.length > 1 && random.real() < options.crossover;
  let genome: BodyGenome, weights: Float64Array, sigma: number, parents: Individual[], brainMix = false;
  if (crossed) {
    const i = pickByRank(ranked.length, random);
    const j = pickByRank(ranked.length, random, i);
    const [a, b] = [ranked[i], ranked[j]];
    const cross = crossoverTraced(a.genome, b.genome, random);
    const brainFromA = cross.fromA > cross.fromB || (cross.fromA === cross.fromB && cross.leadIsA);
    const [major, minor] = brainFromA ? [a, b] : [b, a];
    genome = cross.genome;
    parents = [major, minor];
    brainMix = random.real() < options.brainMix;
    if (brainMix) {
      weights = crossoverBrain(major.weights, minor.weights, random);
      sigma = Math.sqrt(major.sigma * minor.sigma);
    } else {
      weights = Float64Array.from(major.weights);
      sigma = major.sigma;
    }
  } else {
    const parent = ranked[pickByRank(ranked.length, random)];
    genome = copyGenome(parent.genome);
    weights = Float64Array.from(parent.weights);
    sigma = parent.sigma;
    parents = [parent];
  }
  let body: BodyChange | null = null;
  if (random.real() < options.bodyMutation) ({ genome, change: body } = mutateOnce(genome, random, options.mutation));
  const brain = random.real() < options.brainMutation;
  if (brain) {
    sigma = clamp(sigma * Math.exp(options.tau * random.normal()), options.sigmaMin, options.sigmaMax);
    weights = mutateBrain(weights, sigma, random);
  }
  return {
    id, born: generation, parents: parents.map((p) => p.id), founder: parents[0].founder, genome, weights, sigma,
    origin: { crossover: crossed, brainMix, body, brain },
  };
}

/** A generation's babies from the champions list ranked best first; ids from nextId. */
export function babiesFrom(ranked: readonly Individual[], random: Random, nextId: number, generation: number, options: ArchiveOptions = DEFAULT_ARCHIVE): Individual[] {
  return Array.from({ length: options.babies }, (_, k) => makeBaby(ranked, random, nextId + k, generation, options));
}

/** A first champions list: the best `size` of a scored population (fitness by index), one scoring each. */
export function startArchive(population: readonly Individual[], fitness: readonly number[], size: number, generation: number): Champion[] {
  return population.map((individual, i) => ({ individual, scores: [fitness[i]], average: fitness[i], entered: generation }))
    .map((member, i) => ({ member, i }))
    .sort((x, y) => y.member.average - x.member.average || x.i - y.i)
    .slice(0, size)
    .map(({ member }) => member);
}

/**
 * The champions list after a generation: every member's new score (by
 * list position) joins its running average, then babies whose score beats
 * the worst average enter and the worst are dropped down to `size`. Ranked
 * by average, best first; on a tie a member stays above a baby (a baby must
 * beat a member to replace it). Also returns the babies that entered and
 * the members that left. The old list is not changed.
 */
export function updateArchive(
  list: readonly Champion[], listScores: readonly number[], babies: readonly Individual[], babyScores: readonly number[], size: number, generation: number,
): { list: Champion[]; entered: Champion[]; left: Champion[] } {
  if (listScores.length !== list.length || babyScores.length !== babies.length) throw new Error('one score per member and per baby');
  const members = list.map((member, i) => {
    const scores = [...member.scores, listScores[i]];
    return { ...member, scores, average: scores.reduce((sum, x) => sum + x, 0) / scores.length };
  });
  const newcomers = babies.map((individual, i): Champion => ({ individual, scores: [babyScores[i]], average: babyScores[i], entered: generation }));
  const all = [...members, ...newcomers].map((member, order) => ({ member, order }))
    .sort((x, y) => y.member.average - x.member.average || x.order - y.order);
  const kept = all.slice(0, size).map(({ member }) => member);
  const keptSet = new Set(kept);
  return {
    list: kept,
    entered: kept.filter((member) => newcomers.includes(member)),
    left: members.filter((member) => !keptSet.has(member)),
  };
}

/** One bout of head-to-head entry: a baby against the weakest member left, on this generation's scores. */
export interface Bout {
  baby: number;                 // Ids
  member: number;
  babyScore: number;
  memberScore: number;
  won: boolean;                 // The baby scored more and took the member's place
}

/** A key that two body genomes share exactly when they are identical. */
export function genomeKey(genome: BodyGenome): string {
  const arms = genome.arms.map((arm) => `${arm.angle} ${arm.midline ? 1 : 0} ${arm.parts.map((p) => `${p.type},${p.length},${p.angle},${p.parent}`).join(';')}`);
  return `${genome.symmetry} ${genome.copies} [${arms.join('|')}]`;
}

/** A key that two individuals share exactly when their body genomes and brain weights are identical. */
export function individualKey(individual: Individual): string {
  return `${genomeKey(individual.genome)} ${individual.weights.join(',')}`;
}

/**
 * The champions list after a generation, by head-to-head entry (see the
 * header): babies (best score first, on a tie the earlier) each meet the
 * weakest member not yet displaced (lowest running average before this
 * generation; on a tie the lower placed), and enter in its place if they
 * scored strictly more this generation. A baby identical to a member on the
 * list at that moment (individualKey) is skipped. Since the babies come best
 * first, the first lost bout ends the entries. Then the members that stayed
 * add their new scores (by list position) to their averages, entrants start
 * with theirs, and the list is ranked by average, best first (on a tie the
 * members in their old order, then the entrants in order of entry). Also
 * returns the entrants (in order of entry), the displaced members (with
 * this generation's score), the bouts and how many duplicates were skipped.
 * The old list is not changed.
 */
export function updateArchiveHeadToHead(
  list: readonly Champion[], listScores: readonly number[], babies: readonly Individual[], babyScores: readonly number[], generation: number,
): { list: Champion[]; entered: Champion[]; left: Champion[]; bouts: Bout[]; duplicates: number } {
  if (listScores.length !== list.length || babyScores.length !== babies.length) throw new Error('one score per member and per baby');
  const opponents = list.map((_, i) => i).sort((a, b) => list[a].average - list[b].average || b - a);
  const order = babies.map((_, k) => k).sort((a, b) => babyScores[b] - babyScores[a] || a - b);
  const onList = new Map<string, number>();
  const add = (key: string, n: number) => { const count = (onList.get(key) ?? 0) + n; if (count > 0) onList.set(key, count); else onList.delete(key); };
  const memberKeys = list.map((member) => individualKey(member.individual));
  for (const key of memberKeys) add(key, 1);
  const displaced = new Set<number>();
  const entrants: Champion[] = [];
  const bouts: Bout[] = [];
  let duplicates = 0;
  for (const k of order) {
    if (displaced.size === opponents.length) break;
    const key = individualKey(babies[k]);
    if (onList.has(key)) { duplicates++; continue; }
    const opponent = opponents[displaced.size];
    const won = babyScores[k] > listScores[opponent];
    bouts.push({ baby: babies[k].id, member: list[opponent].individual.id, babyScore: babyScores[k], memberScore: listScores[opponent], won });
    if (!won) break;
    displaced.add(opponent);
    add(memberKeys[opponent], -1);
    add(key, 1);
    entrants.push({ individual: babies[k], scores: [babyScores[k]], average: babyScores[k], entered: generation });
  }
  const members = list.map((member, i) => {
    const scores = [...member.scores, listScores[i]];
    return { ...member, scores, average: scores.reduce((sum, x) => sum + x, 0) / scores.length };
  });
  const kept = [...members.filter((_, i) => !displaced.has(i)), ...entrants].map((member, place) => ({ member, place }))
    .sort((x, y) => y.member.average - x.member.average || x.place - y.place).map(({ member }) => member);
  return { list: kept, entered: entrants, left: members.filter((_, i) => displaced.has(i)), bouts, duplicates };
}

// Groups ---------------------------------------------------------------------

/**
 * The indices 0..count-1 shuffled (Fisher-Yates) and dealt in order into
 * groups of `size`; no draws when size is 1. With `fill`, a short last group
 * gets fillers (see the header): returned separately, by group (empty for
 * full groups).
 */
export function groupsWithFillers(count: number, size: number, random: Random, fill = false): { groups: number[][]; fillers: number[][] } {
  const groups = groupsOf(count, size, random);
  const fillers = groups.map(() => [] as number[]);
  const last = groups.length - 1;
  if (fill && last > 0 && groups[last].length < size) {
    const inLast = new Set(groups[last]);
    const others = Array.from({ length: count }, (_, i) => i).filter((i) => !inLast.has(i));
    fillers[last] = drawCompanions(others, size - groups[last].length, [0], random)[0];
  }
  return { groups, fillers };
}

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

export interface GroupJob { seed: number; members: number[]; fillers: number[] }

/**
 * One generation's episodes: every group (groupsOf) on every seed, so each
 * index plays once per seed as a member; with `fill`, a short last group is
 * topped up with fillers (groupsWithFillers), placed after its members.
 */
export function groupJobs(count: number, size: number, seeds: readonly number[], random: Random, fill = false): GroupJob[] {
  const { groups, fillers } = groupsWithFillers(count, size, random, fill);
  return groups.flatMap((members, g) => seeds.map((seed) => ({ seed, members, fillers: fillers[g] })));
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
