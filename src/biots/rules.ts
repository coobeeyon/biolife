// Fixed numbers of the biots world. A biot is a creature made of straight
// coloured lines arranged in up to 8 limbs of up to 10 segments. Each colour
// is a line type with its own role: leaves earn energy from nowhere, mouths
// eat other biots' lines, teeth destroy them, shields defend, injectors
// (males only) fertilise females and eyes see other biots (and are prey).
// Every line costs one energy per pixel per tick to keep. The world is a
// walled rectangle with nothing in it but biots. Units are pixels, ticks and
// degrees, with y down.

export const LEAF = 0;
export const SHIELD = 1;
export const MOUTH = 2;
export const TOOTH = 3;
export const EYE = 4;
export const INJECTOR = 5;
export const LINE_TYPES = 6;
export const LINE_NAMES = ['leaf', 'shield', 'mouth', 'tooth', 'eye', 'injector'];

export const MASS_PER_PIXEL = [4, 2, 1, 2, 1, 1];

export const LINE_COLOUR = ['rgb(0,192,0)', 'rgb(200,183,40)', 'rgb(255,0,0)', 'rgb(255,255,255)', 'rgb(90,150,255)', 'rgb(7,223,215)'];
export const DAMAGED_COLOUR = ['rgb(0,128,0)', 'rgb(100,92,20)', 'rgb(128,0,0)', 'rgb(192,192,192)', 'rgb(40,80,200)', 'rgb(0,128,128)'];
export const SICK_COLOUR = ['rgb(255,0,255)', 'rgb(216,1,255)', 'rgb(192,0,192)', 'rgb(255,128,255)', 'rgb(128,0,128)', 'rgb(168,32,218)'];
export const HIGHLIGHT_COLOUR = 'rgb(255,255,0)';

export const LIMBS = 8;
export const SEGMENTS = 10;
export const SLOTS = LIMBS * SEGMENTS;   // Line slot = limb + 8 * segment
export const TEMPLATES = 4;

/** Pixel length = gene length / SIZE_SCALE[ratio]; ratio 1 is biggest. */
export const SIZE_SCALE = [
  NaN, 0.70, 0.76, 0.84, 0.92, 1.00, 1.10, 1.22, 1.34, 1.48, 1.70,
  1.94, 2.21, 2.47, 2.77, 3.11, 3.48, 3.90, 4.36, 4.89, 5.47,
];
export const MAX_RATIO = 20;
export const MIN_DRAWN_LENGTH = 1.42;

/** Mirrored bodies: per-limb angle sign and turn. */
export const MIRROR_SIGN = [1, -1, -1, 1, -1, 1, -1, 1];
export const MIRROR_TURN = [0, 180, 0, 180, 90, 90, 270, 270];
export const MIRROR_TURN_SIX_ARMS = [0, 120, 0, 120, 240, 240, 0, 0];

export interface WorldSettings {
  width: number;
  height: number;
  initialPopulation: number;
  mutationChance: number;          // Out of 1024, per gene per child
  leafEnergy: number;              // Energy per leaf pixel per tick
  startEnergyPerPixel: number;     // Base energy per pixel of body
  regrowCost: number;              // Energy per regrown pixel
  regrowMask: number;              // Regrow on ticks where (age & mask) === mask
  friction: number;                // Velocity loss per tick (0 = none)
  sickTicks: number;
  sickDrain: number;               // Energy lost per sick tick
  plagueInterval: number;
  plagueFreeFraction: number;      // Plague strikes when free area falls below this
  areaBonusDivisor: number;        // Leaf income bonus = box area / divisor
  maxSpeed: number;                // Per axis, pixels per tick
  maxSpin: number;                 // Degrees per tick
  maxFlexPerTick: number;          // Degrees a line may bend per tick
  brainInterval: number;           // Ticks between brain steps (lines keep swinging in between)
  learning: boolean;               // Brains learn during life (false: as if every learning rate were 0)
  inheritLearning: boolean;        // Children's brain genes are their parents' learned weights, not their genes
}

export const DEFAULT_SETTINGS: WorldSettings = {
  width: 1024,
  height: 768,
  initialPopulation: 20,
  mutationChance: 12,
  leafEnergy: 2,
  startEnergyPerPixel: 3200,
  regrowCost: 200,
  regrowMask: 7,
  friction: 0,
  sickTicks: 200,
  sickDrain: 2000,
  plagueInterval: 512,
  plagueFreeFraction: 0.5,
  areaBonusDivisor: 40000,
  maxSpeed: 3,
  maxSpin: 3,
  maxFlexPerTick: 3,
  brainInterval: 4,
  learning: true,
  inheritLearning: true,
};

export function clamp(value: number, limit: number): number {
  return value > limit ? limit : value < -limit ? -limit : value;
}

/** floor(x + 0.5), the rounding the rules use throughout. */
export function roundHalfUp(value: number): number {
  return Math.floor(value + 0.5);
}
