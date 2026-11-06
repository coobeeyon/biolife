// The forage world's fixed rules and tunable settings, in one place.
//
// A forage creature is a rigid tree of straight parts. Each part has one of
// four types, each with one clear job:
//
//   fin:    the only thing that pushes. Fired with thrust u (0..1) it pushes
//           at its midpoint with force u * finForce * length, along the fin
//           reversed (a fin pointing backward pushes the body forward).
//   eye:    a one-dimensional retina: casts a fan of rays out of its tip
//           around its direction, and each ray reports the first thing it
//           meets and how near it is (senses.ts).
//   mouth:  eats every pellet within mouthRadius of its tip.
//   shield: structure; for now it only adds mass.
//
// Every part costs upkeep each tick in proportion to its length (eyes and
// mouths a little more), and firing a fin costs energy in proportion to
// thrust times length. A creature lives only by eating and dies when its
// energy reaches zero.
//
// What an eye can see. Pellets are discs of radius pelletRadius, parts are
// segments PART_RADIUS thick either side, the hub is a disc of HUB_RADIUS and
// the walls are the arena's edges. A ray reports one of these hit classes:
// nothing, wall, pellet, a part of another creature (one class per part
// type, in part-type order) or another creature's hub.
//
// Units: lengths in world units, time in ticks, mass is length times the
// part's density. The settings below were tuned so that steering toward food
// clearly pays (see tools/measure-forage.cjs and the numbers it reports).

export const FIN = 0;
export const EYE = 1;
export const MOUTH = 2;
export const SHIELD = 3;
export const PART_TYPES = 4;
export const PART_NAMES = ['fin', 'eye', 'mouth', 'shield'];
export const PART_COLOUR = ['#ff9f1c', '#6fd3ff', '#ff4f6a', '#a3adb8'];
export const PELLET_COLOUR = '#7ddc5a';

/** Mass per unit length, by part type. Shields are heavier. */
export const DENSITY = [1, 1, 1, 1.5];
/** Upkeep per unit length relative to a fin, by part type. */
export const UPKEEP_FACTOR = [1, 1.5, 1.5, 1];
/** Mass of the hub every arm grows from, so even a tiny body has some. */
export const HUB_MASS = 4;
/** Half the thickness of a part, and the radius of the hub, as eyes see them. */
export const PART_RADIUS = 1.5;
export const HUB_RADIUS = 2.5;

/** The rays of an eye's retina: degrees off the eye's direction, + to its right, dense at the centre. */
export const RETINA = [-35, -20, -10, -4, 0, 4, 10, 20, 35];

export const HIT_NOTHING = 0;
export const HIT_WALL = 1;
export const HIT_PELLET = 2;
/** A part of another creature is HIT_PART + its type (fin, eye, mouth, shield). */
export const HIT_PART = 3;
export const HIT_HUB = HIT_PART + PART_TYPES;
export const HIT_CLASSES = HIT_HUB + 1;
export const HIT_NAMES = ['nothing', 'wall', 'pellet', 'fin', 'eye', 'mouth', 'shield', 'hub'];
/** One character per hit class, for text views of a retina (upper case can mark near hits). */
export const HIT_LETTERS = ['.', 'w', 'o', 'f', 'e', 'm', 's', 'h'];

export interface ForageSettings {
  // The arena.
  width: number;
  height: number;

  // Food: pellets in Gaussian patches around fixed centres.
  patches: number;
  patchSpread: number;          // Standard deviation of a patch, in units
  patchMargin: number;          // Patch centres keep this far from the walls
  patchSeparation: number;      // Patch centres keep this far apart (if they can)
  pelletsPerPatch: number;
  pelletEnergy: number;
  regrowMin: number;            // An eaten pellet reappears in its patch after
  regrowMax: number;            //   a uniform delay in this range (ticks)
  foodCell: number;             // Lookup grid cell size

  // Motion.
  finForce: number;             // Force per unit fin length at full thrust
  linearDamping: number;        // Fraction of velocity lost per tick
  angularDamping: number;       // Fraction of spin lost per tick
  maxSpeed: number;             // Units per tick
  maxSpin: number;              // Radians per tick
  wallBounce: number;           // Fraction of speed into a wall kept, reversed

  // Senses.
  eyeRangePerLength: number;    // An eye's rays reach this times its length...
  eyeMaxRange: number;          // ...but no farther than this
  pelletRadius: number;         // How big a pellet looks (and is drawn)
  mouthRadius: number;

  // Energy.
  startEnergy: number;
  baseUpkeep: number;           // Per tick for being alive at all
  upkeepPerLength: number;      // Per tick per unit length (times the type's factor)
  thrustCostPerLength: number;  // Per tick per unit fin length at full thrust
  immortal: boolean;            // For measurements only: creatures live on below zero energy
  mirror: boolean;              // For studies only: the world reflected top to bottom (see world.ts)
}

export const DEFAULT_SETTINGS: ForageSettings = {
  width: 1200,
  height: 800,

  patches: 5,
  patchSpread: 40,
  patchMargin: 110,
  patchSeparation: 280,
  pelletsPerPatch: 24,
  pelletEnergy: 30,
  regrowMin: 1500,
  regrowMax: 3000,
  foodCell: 40,

  finForce: 0.35,
  linearDamping: 0.06,
  angularDamping: 0.12,
  maxSpeed: 3,
  maxSpin: 0.2,
  wallBounce: 0.3,

  eyeRangePerLength: 12,
  eyeMaxRange: 220,
  pelletRadius: 3,
  mouthRadius: 7,

  startEnergy: 500,
  baseUpkeep: 0.02,
  upkeepPerLength: 0.0015,
  thrustCostPerLength: 0.003,
  immortal: false,
  mirror: false,
};
