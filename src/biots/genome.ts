// A biot's genes. The body part says how many arms it has, whether they are
// laid out radially or as mirror pairs, and which of four limb templates each
// arm uses; each template lists ten segments (length, absolute angle,
// visibility, which earlier segment it grows from, and a line colour for each
// sex). The brain part is a fixed-size table of logic terms, sums and
// commands (see brain.ts). Unused templates and invisible segments are carried
// silently and keep mutating, so one mutation can reveal a whole structure.
//
// Mutation replaces a gene by a fresh uniform draw (not a nudge) with chance
// c/1024 per gene. Crossover (when the mother was fertilised) takes each gene
// group from the father with chance one half.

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

export const TERMS = 256;
export const SUMS = 64;
export const TERMS_PER_SUM = 8;
export const COMMANDS = 64;
export const LIST_SLOTS = 16;

export interface BrainGenome {
  termMask: Uint32Array;        // [TERMS]
  termInvert: Uint32Array;      // [TERMS]
  sumTerms: Uint8Array;         // [SUMS * TERMS_PER_SUM]
  sumPolarity: Uint8Array;      // [SUMS], 0 or 1
  commandType: Uint8Array;      // [COMMANDS], 0..9
  commandLimb: Uint8Array;      // 0..15: low 3 bits limb/bit, bit 3 memory polarity
  commandSegment: Uint8Array;   // 0..9
  commandRate: Uint8Array;      // byte
  commandDegrees: Uint8Array;   // byte
  listCommand: Uint8Array;      // [TEMPLATES * LIST_SLOTS], 0..63
  listSum: Uint8Array;          // [TEMPLATES * LIST_SLOTS], 0..63
}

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
  const brain: BrainGenome = {
    termMask: new Uint32Array(TERMS),
    termInvert: new Uint32Array(TERMS),
    sumTerms: new Uint8Array(SUMS * TERMS_PER_SUM),
    sumPolarity: new Uint8Array(SUMS),
    commandType: new Uint8Array(COMMANDS),
    commandLimb: new Uint8Array(COMMANDS),
    commandSegment: new Uint8Array(COMMANDS),
    commandRate: new Uint8Array(COMMANDS),
    commandDegrees: new Uint8Array(COMMANDS),
    listCommand: new Uint8Array(TEMPLATES * LIST_SLOTS),
    listSum: new Uint8Array(TEMPLATES * LIST_SLOTS),
  };
  for (let i = 0; i < TERMS; i++) {
    brain.termMask[i] = random.word32();
    brain.termInvert[i] = random.word32();
  }
  for (let i = 0; i < SUMS; i++) {
    for (let k = 0; k < TERMS_PER_SUM; k++) brain.sumTerms[i * TERMS_PER_SUM + k] = random.below(TERMS);
    brain.sumPolarity[i] = random.coin() ? 1 : 0;
  }
  for (let i = 0; i < COMMANDS; i++) {
    brain.commandType[i] = random.below(10);
    brain.commandLimb[i] = random.below(16);
    brain.commandSegment[i] = random.below(10);
    brain.commandRate[i] = random.byte();
    brain.commandDegrees[i] = random.byte();
  }
  for (let i = 0; i < TEMPLATES * LIST_SLOTS; i++) {
    brain.listCommand[i] = random.below(COMMANDS);
    brain.listSum[i] = random.below(SUMS);
  }
  return brain;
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
    };
    if (hasBody(genome)) return genome;
  }
}

function copyBrain(brain: BrainGenome): BrainGenome {
  return {
    termMask: brain.termMask.slice(),
    termInvert: brain.termInvert.slice(),
    sumTerms: brain.sumTerms.slice(),
    sumPolarity: brain.sumPolarity.slice(),
    commandType: brain.commandType.slice(),
    commandLimb: brain.commandLimb.slice(),
    commandSegment: brain.commandSegment.slice(),
    commandRate: brain.commandRate.slice(),
    commandDegrees: brain.commandDegrees.slice(),
    listCommand: brain.listCommand.slice(),
    listSum: brain.listSum.slice(),
  };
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
 * Mutates a genome in place: every gene is redrawn with chance c/1024.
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

  const brain = genome.brain;
  for (let i = 0; i < COMMANDS; i++) {
    if (hit()) brain.commandType[i] = random.below(10);
    if (hit()) brain.commandRate[i] = random.byte();
    if (hit()) brain.commandDegrees[i] = random.byte();
    if (hit()) brain.commandLimb[i] = random.below(16);
    if (hit()) brain.commandSegment[i] = random.below(10);
  }
  for (let i = 0; i < TERMS; i++) {
    if (hit()) brain.termMask[i] = random.word32();
    if (hit()) brain.termInvert[i] = random.word32();
  }
  for (let i = 0; i < SUMS; i++) {
    for (let k = 0; k < TERMS_PER_SUM; k++) if (hit()) brain.sumTerms[i * TERMS_PER_SUM + k] = random.below(TERMS);
    if (hit()) brain.sumPolarity[i] = random.coin() ? 1 : 0;
  }
  for (let i = 0; i < TEMPLATES * LIST_SLOTS; i++) {
    if (hit()) brain.listCommand[i] = random.below(COMMANDS);
    if (hit()) brain.listSum[i] = random.below(SUMS);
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

  const to = mother.brain;
  const from = father.brain;
  for (let i = 0; i < COMMANDS; i++) {
    if (!pick()) continue;
    to.commandType[i] = from.commandType[i];
    to.commandLimb[i] = from.commandLimb[i];
    to.commandSegment[i] = from.commandSegment[i];
    to.commandRate[i] = from.commandRate[i];
    to.commandDegrees[i] = from.commandDegrees[i];
  }
  for (let i = 0; i < TERMS; i++) {
    if (!pick()) continue;
    to.termMask[i] = from.termMask[i];
    to.termInvert[i] = from.termInvert[i];
  }
  for (let i = 0; i < SUMS; i++) {
    for (let k = 0; k < TERMS_PER_SUM; k++) {
      if (pick()) to.sumTerms[i * TERMS_PER_SUM + k] = from.sumTerms[i * TERMS_PER_SUM + k];
    }
    if (pick()) to.sumPolarity[i] = from.sumPolarity[i];
  }
  for (let i = 0; i < TEMPLATES * LIST_SLOTS; i++) {
    if (pick()) to.listCommand[i] = from.listCommand[i];
    if (pick()) to.listSum[i] = from.listSum[i];
  }
}

/** Mating compatibility: tags at most one apart. Far-apart tags never mate. */
export function compatibleSpecies(a: number, b: number): boolean {
  return Math.abs(a - b) <= 1;
}
