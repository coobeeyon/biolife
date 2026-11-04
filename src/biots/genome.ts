// A biot's genes. The body part says how many arms it has, whether they are
// laid out radially or as mirror pairs, and which of four limb templates each
// arm uses; each template lists ten segments (length, absolute angle,
// visibility, which earlier segment it grows from, and a line colour for each
// sex). Unused templates and invisible segments are carried silently and keep
// mutating, so one mutation can reveal a whole structure.
//
// The brain part is the weights and biases of a tiny transformer (see
// brain.ts): eight layers, 787 numbers in all, the same for every body shape,
// because the network is shared by all of a biot's lines rather than wired to
// particular limbs. Each layer is a weight matrix (rows x columns) and one
// bias per row. Random weights are normal with a standard deviation scaled by
// the layer's fan-in (1/sqrt(fan-in), or sqrt(2/fan-in) where a ReLU follows);
// biases are uniform within +-1/sqrt(fan-in), so a brain whose inputs are all
// zero still says something.
//
// Two more genes say how the brain learns during life (see brain.ts): the
// learning rate, log-uniform over 0.0001..0.1 in a random genome, and the
// trace decay, uniform over 0..0.99. Learning changes a copy of the brain
// weights, never the genome, so children inherit only these genes and the
// genome's own weights. A learning rate near the bottom of its range all but
// switches learning off, so evolution can choose not to learn.
//
// Mutation, with chance c/1024 per gene: a body gene is replaced by a fresh
// uniform draw; a brain number is nudged by a normal step of half its layer's
// starting standard deviation; the learning rate is multiplied by
// exp(N(0, 0.5)) and the trace decay nudged by N(0, 0.1), each kept within
// its range. Crossover (when the mother was fertilised) takes each gene group
// from the father with chance one half: a segment, an arm's template, a scalar
// gene, one row of a weight matrix or one whole bias vector.

import { Random } from './random';
import { LEAF, LIMBS, SEGMENTS, TEMPLATES } from './rules';

export interface SegmentGene {
  length: number;        // 2..16 gene units
  angle: number;         // Segment 0: 1..45; others -175..174 (degrees, absolute)
  visible: boolean;
  growsFrom: number;     // 0..9
  femaleType: number;    // 0..4
  maleType: number;      // 0..5 (adds injector)
}

/** Brain sizes: features per token, token width, feed-forward width, outputs per line. */
export const BRAIN_FEATURES = 15;
export const BRAIN_WIDTH = 8;
export const BRAIN_HIDDEN = 16;
export const BRAIN_OUTPUTS = 3;

export interface BrainLayer {
  readonly rows: number;
  readonly cols: number;
  weights: Float32Array;        // [rows * cols], row by row
  biases: Float32Array;         // [rows]
}

export interface BrainGenome {
  embed: BrainLayer;            // Features and last memory -> token (8 x 23)
  query: BrainLayer;            // 8 x 8
  key: BrainLayer;              // 8 x 8
  value: BrainLayer;            // 8 x 8
  mix: BrainLayer;              // Attention output projection, 8 x 8
  expand: BrainLayer;           // Feed-forward in, 16 x 8, ReLU after
  contract: BrainLayer;         // Feed-forward out, 8 x 16
  head: BrainLayer;             // Memory -> gate, amplitude, rate (3 x 8)
}

interface LayerShape {
  name: keyof BrainGenome;
  rows: number;
  cols: number;
  std: number;                  // Starting weight spread; mutation steps are half of it
}

const shape = (name: keyof BrainGenome, rows: number, cols: number, relu = false): LayerShape =>
  ({ name, rows, cols, std: Math.sqrt((relu ? 2 : 1) / cols) });

export const BRAIN_LAYERS: readonly LayerShape[] = [
  shape('embed', BRAIN_WIDTH, BRAIN_FEATURES + BRAIN_WIDTH),
  shape('query', BRAIN_WIDTH, BRAIN_WIDTH),
  shape('key', BRAIN_WIDTH, BRAIN_WIDTH),
  shape('value', BRAIN_WIDTH, BRAIN_WIDTH),
  shape('mix', BRAIN_WIDTH, BRAIN_WIDTH),
  shape('expand', BRAIN_HIDDEN, BRAIN_WIDTH, true),
  shape('contract', BRAIN_WIDTH, BRAIN_HIDDEN),
  shape('head', BRAIN_OUTPUTS, BRAIN_WIDTH),
];

/** Number of brain genes (weights and biases). */
export const BRAIN_GENES = BRAIN_LAYERS.reduce((sum, layer) => sum + layer.rows * (layer.cols + 1), 0);

/** Ranges of the two learning genes. */
export const MIN_LEARNING_RATE = 1e-4;
export const MAX_LEARNING_RATE = 1e-1;
export const MAX_TRACE_DECAY = 0.99;
const LEARNING_RATE_STEP = 0.5;               // Mutation: rate *= exp(N(0, 0.5))
const TRACE_DECAY_STEP = 0.1;                 // Mutation: decay += N(0, 0.1)

export interface Genome {
  armCount: number;             // 1..8
  armTemplate: number[];        // [8], 0..3
  mirrored: boolean;
  offset: number;               // 0..359
  children: number;             // 1..8 litter size
  disperse: boolean;
  attackChildren: boolean;
  attackSiblings: boolean;
  species: number;              // 0..255
  adultSizeFemale: number;      // 1..6 (smaller = bigger biot)
  adultSizeMale: number;        // 1..6
  male: boolean;                // Carried but overwritten at every birth
  chanceMale: number;           // 0..255
  maxAge: number;               // 0..255, lifespan = 1280 * (maxAge + 1)
  templates: SegmentGene[][];   // [4][10]
  brain: BrainGenome;
  learningRate: number;         // 0.0001..0.1, step size of learning during life
  traceDecay: number;           // 0..0.99, how long the brain remembers what it did
}

/** Shapes the random genomes of a new world. */
export interface RandomBodyOptions {
  arms: 'any' | '1-2' | '3-4' | '5-6' | '7-8';
  templateChoices: number;      // 1..4 templates the arms choose among
  segments: 'any' | '1-3' | '4-7' | '7-10';
}

export const NEW_WORLD_BODIES: RandomBodyOptions = { arms: 'any', templateChoices: 2, segments: 'any' };
export const RESEED_BODIES: RandomBodyOptions = { arms: 'any', templateChoices: 1, segments: 'any' };

const randomSegmentAngle = (random: Random, segment: number) =>
  segment === 0 ? 1 + random.below(45) : random.below(350) - 175;

/** Biased towards leaf: about 49% leaf, the other four 13% each. */
function randomFemaleType(random: Random): number {
  let type = random.below(5);
  if (type !== LEAF) type = random.below(5);
  if (type !== LEAF) type = random.below(5);
  return type;
}

/** About 44% leaf, the other five 11% each. */
function randomMaleType(random: Random): number {
  let type = random.below(6);
  if (type !== LEAF) type = random.below(5);
  if (type !== LEAF) type = random.below(6);
  return type;
}

function randomVisibility(random: Random, mode: RandomBodyOptions['segments'], segment: number): boolean {
  switch (mode) {
    case '1-3': return segment < 3 && random.coin();
    case '4-7': return segment < 4 || (segment < 7 && random.coin());
    case '7-10': return segment < 7 || random.coin();
    default: return random.coin();
  }
}

function randomArmCount(random: Random, mode: RandomBodyOptions['arms']): number {
  switch (mode) {
    case '1-2': return 1 + random.below(2);
    case '3-4': return 3 + random.below(2);
    case '5-6': return 5 + random.below(2);
    case '7-8': return 7 + random.below(2);
    default: return 1 + random.below(8);
  }
}

export function randomBrain(random: Random): BrainGenome {
  const brain = {} as BrainGenome;
  for (const { name, rows, cols, std } of BRAIN_LAYERS) {
    const layer: BrainLayer = { rows, cols, weights: new Float32Array(rows * cols), biases: new Float32Array(rows) };
    for (let i = 0; i < layer.weights.length; i++) layer.weights[i] = std * random.normal();
    const spread = 1 / Math.sqrt(cols);
    for (let i = 0; i < rows; i++) layer.biases[i] = spread * (2 * random.real() - 1);
    brain[name] = layer;
  }
  return brain;
}

export const clampLearningRate = (rate: number) => Math.min(MAX_LEARNING_RATE, Math.max(MIN_LEARNING_RATE, rate));
export const clampTraceDecay = (decay: number) => Math.min(MAX_TRACE_DECAY, Math.max(0, decay));

/** Fresh random learning genes, written into the genome. */
export function randomLearning(genome: Genome, random: Random): void {
  const low = Math.log(MIN_LEARNING_RATE), high = Math.log(MAX_LEARNING_RATE);
  genome.learningRate = Math.exp(low + (high - low) * random.real());
  genome.traceDecay = MAX_TRACE_DECAY * random.real();
}

/** True if at least one built arm has at least one visible segment. */
export function hasBody(genome: Genome): boolean {
  for (let limb = 0; limb < genome.armCount; limb++) {
    if (genome.templates[genome.armTemplate[limb]].some((segment) => segment.visible)) return true;
  }
  return false;
}

/** A random genome; re-rolled until it has at least one line. */
export function randomGenome(random: Random, options: RandomBodyOptions = NEW_WORLD_BODIES): Genome {
  for (;;) {
    const armCount = randomArmCount(random, options.arms);
    const armTemplate = Array.from({ length: LIMBS }, () => random.below(options.templateChoices));
    const mirrored = random.coin() && armCount % 2 === 0;
    const templates = Array.from({ length: TEMPLATES }, () =>
      Array.from({ length: SEGMENTS }, (_, segment): SegmentGene => ({
        length: 2 + random.below(15),
        angle: randomSegmentAngle(random, segment),
        visible: randomVisibility(random, options.segments, segment),
        growsFrom: random.below(SEGMENTS),
        femaleType: randomFemaleType(random),
        maleType: randomMaleType(random),
      })));
    const genome: Genome = {
      armCount,
      armTemplate,
      mirrored,
      offset: random.below(360),
      children: 1 + random.below(8),
      disperse: random.coin(),
      attackChildren: random.coin(),
      attackSiblings: random.coin(),
      species: random.below(2),
      adultSizeFemale: 1 + random.below(6),
      adultSizeMale: 1 + random.below(6),
      male: random.coin(),
      chanceMale: 64 + (random.below(256) >> 1),
      maxAge: random.below(256),
      templates,
      brain: randomBrain(random),
      learningRate: 0,
      traceDecay: 0,
    };
    randomLearning(genome, random);
    if (hasBody(genome)) return genome;
  }
}

function copyBrain(brain: BrainGenome): BrainGenome {
  const copy = {} as BrainGenome;
  for (const { name } of BRAIN_LAYERS) {
    const layer = brain[name];
    copy[name] = { rows: layer.rows, cols: layer.cols, weights: layer.weights.slice(), biases: layer.biases.slice() };
  }
  return copy;
}

export function copyGenome(genome: Genome): Genome {
  return {
    ...genome,
    armTemplate: genome.armTemplate.slice(),
    templates: genome.templates.map((template) => template.map((segment) => ({ ...segment }))),
    brain: copyBrain(genome.brain),
  };
}

/**
 * Mutates a genome in place: every gene changes with chance c/1024 (body
 * genes are redrawn, brain numbers nudged).
 * Species moves by one step instead, and stays within 0..255 (no wrap, so
 * tags that drift apart stay apart). Returns how many genes changed.
 */
export function mutate(genome: Genome, random: Random, chance: number): number {
  let changes = 0;
  const hit = () => {
    if (!random.chance1024(chance)) return false;
    changes++;
    return true;
  };

  if (hit()) genome.disperse = random.coin();
  if (hit()) genome.children = 1 + random.below(8);
  if (hit()) genome.attackChildren = random.coin();
  if (hit()) genome.attackSiblings = random.coin();
  if (hit()) genome.species = Math.min(255, Math.max(0, genome.species + random.sign()));
  if (hit()) genome.adultSizeFemale = 1 + random.below(6);
  if (hit()) genome.adultSizeMale = 1 + random.below(6);
  if (hit()) genome.armCount = 1 + random.below(8);
  if (hit()) genome.mirrored = random.coin();
  if (hit()) genome.offset = random.below(360);
  for (const template of genome.templates) {
    template.forEach((segment, index) => {
      if (hit()) segment.length = 2 + random.below(15);
      if (hit()) segment.angle = randomSegmentAngle(random, index);
      if (hit()) segment.growsFrom = random.below(SEGMENTS);
      if (hit()) segment.visible = !segment.visible;
      if (hit()) segment.femaleType = random.below(5);
      if (hit()) segment.maleType = random.below(6);
    });
  }
  if (hit()) genome.male = random.coin();
  if (hit()) genome.chanceMale = random.byte();
  if (hit()) genome.maxAge = random.byte();
  for (let arm = 0; arm < LIMBS; arm++) if (hit()) genome.armTemplate[arm] = random.below(TEMPLATES);
  if (hit()) genome.learningRate = clampLearningRate(genome.learningRate * Math.exp(LEARNING_RATE_STEP * random.normal()));
  if (hit()) genome.traceDecay = clampTraceDecay(genome.traceDecay + TRACE_DECAY_STEP * random.normal());

  for (const { name, std } of BRAIN_LAYERS) {
    const { weights, biases } = genome.brain[name];
    const step = std / 2;
    for (let i = 0; i < weights.length; i++) if (hit()) weights[i] += step * random.normal();
    for (let i = 0; i < biases.length; i++) if (hit()) biases[i] += step * random.normal();
  }
  return changes;
}

/**
 * Crossover in place: the mother's genome is the base and each gene group is
 * taken from the father with chance one half. Lifespan stays maternal; sex is
 * decided at birth anyway.
 */
export function crossover(mother: Genome, father: Genome, random: Random): void {
  const pick = () => random.coin();
  for (let t = 0; t < TEMPLATES; t++) {
    for (let s = 0; s < SEGMENTS; s++) {
      if (pick()) mother.templates[t][s] = { ...father.templates[t][s] };
    }
  }
  for (let arm = 0; arm < LIMBS; arm++) if (pick()) mother.armTemplate[arm] = father.armTemplate[arm];
  if (pick()) mother.offset = father.offset;
  if (pick()) mother.disperse = father.disperse;
  if (pick()) mother.children = father.children;
  if (pick()) mother.attackChildren = father.attackChildren;
  if (pick()) mother.attackSiblings = father.attackSiblings;
  if (pick()) mother.species = father.species;
  if (pick()) mother.adultSizeFemale = father.adultSizeFemale;
  if (pick()) mother.adultSizeMale = father.adultSizeMale;
  if (pick()) mother.armCount = father.armCount;
  if (pick()) mother.mirrored = father.mirrored;
  if (pick()) mother.chanceMale = father.chanceMale;
  if (pick()) mother.learningRate = father.learningRate;
  if (pick()) mother.traceDecay = father.traceDecay;

  for (const { name, rows, cols } of BRAIN_LAYERS) {
    const to = mother.brain[name];
    const from = father.brain[name];
    for (let row = 0; row < rows; row++) {
      if (pick()) to.weights.set(from.weights.subarray(row * cols, (row + 1) * cols), row * cols);
    }
    if (pick()) to.biases.set(from.biases);
  }
}

/** Mating compatibility: tags at most one apart. Far-apart tags never mate. */
export function compatibleSpecies(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1;
}
