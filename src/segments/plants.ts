// Hand-written growth genomes. These are scaffolding for watching the growth
// rules work; later stages should evolve genomes rather than write them.

import { GrowthGenome } from './growth';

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
