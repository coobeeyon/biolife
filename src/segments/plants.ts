// Hand-written growth genomes. These are scaffolding for watching the growth
// rules work; later stages should evolve genomes rather than write them.

import { GrowthGenome, SymbolGene } from './growth';

// A zigzag stem that keeps extending, putting out a leaf on alternate sides.
export const FERN: GrowthGenome = {
  seed: 0,
  symbols: [
    { name: 'stem', maxLength: 1.0, width: 0.12, photosynthesis: 0.15, growthRate: 0.08, sproutAt: 1, children: [{ symbol: 1, angle: 0.25 }, { symbol: 2, angle: 1.1 }] },
    { name: 'stem', maxLength: 1.0, width: 0.12, photosynthesis: 0.15, growthRate: 0.08, sproutAt: 1, children: [{ symbol: 0, angle: -0.25 }, { symbol: 2, angle: -1.1 }] },
    { name: 'leaf', maxLength: 0.9, width: 0.4, photosynthesis: 1, growthRate: 0.06, sproutAt: 1, children: [] },
  ],
};

// Every branch forks in two, so the bush fills space until it shades itself.
export const BUSH: GrowthGenome = {
  seed: 0,
  symbols: [
    { name: 'branch', maxLength: 0.8, width: 0.15, photosynthesis: 0.6, growthRate: 0.08, sproutAt: 1, children: [{ symbol: 0, angle: 0.45 }, { symbol: 0, angle: -0.45 }] },
  ],
};

// A short stalk that puts out six narrow leaf stalks, each ending in a broad
// leaf blade, and then stops. The narrow stalks keep the blades from shading
// each other where they meet.
export const ROSETTE: GrowthGenome = {
  seed: 0,
  symbols: [
    {
      name: 'stalk',
      maxLength: 0.3,
      width: 0.2,
      photosynthesis: 0.3,
      growthRate: 0.05,
      sproutAt: 1,
      children: [-2.5, -1.5, -0.5, 0.5, 1.5, 2.5].map(angle => ({ symbol: 1, angle })),
    },
    { name: 'leaf stalk', maxLength: 0.5, width: 0.08, photosynthesis: 0.3, growthRate: 0.05, sproutAt: 1, children: [{ symbol: 2, angle: 0 }] },
    { name: 'leaf', maxLength: 1.0, width: 0.35, photosynthesis: 1, growthRate: 0.06, sproutAt: 1, children: [] },
  ],
};

// The same bush with pale, barely photosynthetic tissue.
export const PALE_BUSH: GrowthGenome = {
  seed: 0,
  symbols: [{ ...BUSH.symbols[0], name: 'pale branch', photosynthesis: 0.15 }],
};

export const PLANTS = [
  { genome: FERN, label: 'Fern', caption: 'Zigzag stem, a leaf at every joint' },
  { genome: BUSH, label: 'Bush', caption: 'Every branch forks in two' },
  { genome: ROSETTE, label: 'Rosette', caption: 'Six leaves on narrow stalks, then stops' },
  { genome: PALE_BUSH, label: 'Pale bush', caption: 'Same bush, barely photosynthetic' },
];

// Small seeded random number generator (mulberry32), so a random genome can
// be reproduced from its seed number.
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Hand-tuned swimmer: a three-segment chain with muscles in the middle and
// head segments. The middle muscle is a pacemaker: its memory flips between
// pushing one way and the other whenever its bend passes about 0.6 radians,
// so it swings steadily on its own. The head muscle has no rhythm of its
// own; it bends whichever way the middle joint is bent, so it trails a
// quarter beat behind. Two joints moving out of step is what swimming in
// syrup needs.
const SWIMMER_BODY = { maxLength: 1, width: 0.25, photosynthesis: 0.8, growthRate: 0.08, sproutAt: 1 };
export const HAND_TUNED_SWIMMER: GrowthGenome = {
  seed: 0,
  symbols: [
    { name: 'tail', ...SWIMMER_BODY, children: [{ symbol: 1, angle: 0 }] },
    {
      name: 'middle',
      ...SWIMMER_BODY,
      children: [{ symbol: 2, angle: 0 }],
      muscle: { strength: 0.5, memoryWeights: [-0.9, 0, 0, 2, 0.01], stepWeights: [0, 0, 0, 3, 0] },
    },
    {
      name: 'head',
      ...SWIMMER_BODY,
      children: [],
      muscle: { strength: 0.5, memoryWeights: [-1, 4, 0, 0, 0], stepWeights: [0, 0, 0, 3, 0] },
    },
  ],
};

// The hand-tuned swimmer with a rosette of five broad, fully green leaves
// fanned out from the tip of its head, to see whether its muscles can live
// off the leaves' sap.
export const LEAFY_SWIMMER: GrowthGenome = {
  seed: 0,
  symbols: [
    HAND_TUNED_SWIMMER.symbols[0],
    HAND_TUNED_SWIMMER.symbols[1],
    { ...HAND_TUNED_SWIMMER.symbols[2], children: [-1.2, -0.6, 0, 0.6, 1.2].map(angle => ({ symbol: 3, angle })) },
    { name: 'leaf', maxLength: 1, width: 0.6, photosynthesis: 1, growthRate: 0.08, sproutAt: 1, children: [] },
  ],
};

// A random genome: one to four segment types with random sizes, greenness,
// growth rates, and up to three children each at random angles. With
// muscles, each type has a 60% chance of a muscle with random strength and
// net weights; muscles are drawn from a separate random stream, so the body
// is the same one the growth page shows for that seed.
export function randomGenome(seed: number, options: { muscles?: boolean; mouths?: boolean } = {}): GrowthGenome {
  const random = seededRandom(seed);
  const between = (low: number, high: number) => low + (high - low) * random();
  const typeCount = 1 + Math.floor(random() * 4);
  const symbols: SymbolGene[] = Array.from({ length: typeCount }, (_, i) => ({
    name: `type ${i}`,
    maxLength: between(0.2, 1.2),
    width: between(0.05, 0.4),
    photosynthesis: random(),
    growthRate: between(0.03, 0.1),
    sproutAt: 1,
    children: Array.from({ length: Math.floor(random() * 4) }, () => ({
      symbol: Math.floor(random() * typeCount),
      angle: between(-Math.PI, Math.PI),
    })),
  }));
  if (options.muscles) {
    const muscleRandom = seededRandom(seed + 1_000_003);
    const weight = () => (muscleRandom() * 2 - 1) * 3;
    for (const gene of symbols) {
      if (muscleRandom() < 0.6) {
        gene.muscle = {
          strength: 0.1 + muscleRandom() * 0.9,
          memoryWeights: Array.from({ length: 5 }, weight),
          stepWeights: Array.from({ length: 5 }, weight),
        };
      }
    }
  }
  if (options.mouths) {
    // A 30% chance of a mouth per type, from a third stream so the body and
    // muscles match the same seed without mouths.
    const mouthRandom = seededRandom(seed + 3_000_017);
    for (const gene of symbols) {
      if (mouthRandom() < 0.3) {
        gene.mouth = { size: 0.05 + mouthRandom() * 0.25 };
      }
    }
  }
  return { seed: 0, symbols };
}

// One line per segment type, for showing a genome next to what it grew.
export function describeGenome(genome: GrowthGenome): string[] {
  return genome.symbols.map((gene, i) => {
    const children = gene.children.length === 0
      ? 'no children'
      : gene.children.map(c => `${c.symbol}@${c.angle >= 0 ? '+' : ''}${c.angle.toFixed(1)}`).join(' ');
    const muscle = (gene.muscle ? ` · muscle ${gene.muscle.strength.toFixed(2)} rad/s` : '')
      + (gene.mouth ? ` · mouth ${gene.mouth.size.toFixed(2)}` : '');
    return `${i}: len ${gene.maxLength.toFixed(2)} wid ${gene.width.toFixed(2)} green ${gene.photosynthesis.toFixed(2)}${muscle} → ${children}`;
  });
}
