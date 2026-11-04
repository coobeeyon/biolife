// Episodes for training one biot's brain (tools/train-brain.cjs).
//
// An episode is the normal random start of a world plus one more biot, the
// test biot: a given body with a given brain, placed before the random biots
// (so it always gets its spot) with its box centred in the world, heading 0,
// its adult base energy, female and clonal, so that all its descendants are
// exact copies of it (see reproduction.ts). Learning during life should be
// off (settings.learning = false) so the brain is fixed for the episode.
//
// The episode runs for a number of ticks, or until the test lineage has died
// out (nothing it does can change the score after that). Its score is the
// energy the test biot and all its descendants gathered: leaf income and
// bonus plus energy eaten, never reduced by costs, and not counting the
// energy a mother hands to her children or anyone's starting energy.
//
// Everything random comes from the world's seed, so two episodes with the
// same seed differ only through what the test brain does.

import { Biot } from './biot';
import { unflattenBrain } from './brain';
import { BRAIN_GENES, BRAIN_LAYERS, Genome, NEW_WORLD_BODIES, copyGenome } from './genome';
import { DEFAULT_SETTINGS, WorldSettings } from './rules';
import { World } from './world';

export const TRAINING_SETTINGS: Partial<WorldSettings> = { learning: false };

/** A world that keeps every member of its clonal lineage, dead or alive. */
export class TrainingWorld extends World {
  readonly lineage: Biot[] = [];

  addChild(child: Biot): void {
    super.addChild(child);
    if (child.clonal) this.lineage.push(child);
  }

  /** Puts the test biot in an empty world, box centred, heading 0. */
  addTestBiot(body: Genome, weights: ArrayLike<number>): Biot {
    const genome = copyGenome(body);
    unflattenBrain(Float64Array.from(weights), genome.brain);
    genome.male = false;
    const biot = new Biot({
      id: this.nextId(), motherId: 0, generation: 0, genome, male: false, newborn: false, settings: this.settings, clonal: true,
    });
    biot.x = Math.round(this.settings.width / 2 - (biot.body.minX + biot.body.maxX) / 2);
    biot.y = Math.round(this.settings.height / 2 - (biot.body.minY + biot.body.maxY) / 2);
    this.biots.push(biot);
    this.lineage.push(biot);
    return biot;
  }

  get lineageGathered(): number {
    return this.lineage.reduce((sum, biot) => sum + biot.gathered, 0);
  }

  get lineageAlive(): number {
    return this.lineage.reduce((count, biot) => count + (biot.dead ? 0 : 1), 0);
  }
}

export interface EpisodeOptions {
  seed: number;
  body: Genome;                      // The test biot's genome; its brain genes are ignored
  weights: ArrayLike<number>;        // The test brain, flat (BRAIN_GENES numbers, in flattenBrain order)
  ticks: number;
  settings?: Partial<WorldSettings>; // On top of TRAINING_SETTINGS
}

export interface EpisodeResult {
  fitness: number;                   // Energy gathered by the test lineage
  ticks: number;                     // Ticks run (fewer than asked if the lineage died out)
  lineage: number;                   // Members ever, the test biot included
  alive: number;                     // Members alive at the end
}

/** Builds the episode's world: the test biot first, then the usual random population. */
export function episodeWorld(options: EpisodeOptions): TrainingWorld {
  const settings = { ...DEFAULT_SETTINGS, ...TRAINING_SETTINGS, ...options.settings };
  const population = settings.initialPopulation;
  const world = new TrainingWorld(options.seed, { ...settings, initialPopulation: 0 });
  world.settings.initialPopulation = population;   // Reseeds after an extinction refill as usual
  world.addTestBiot(options.body, options.weights);
  world.populate(NEW_WORLD_BODIES, population);
  return world;
}

export function runEpisode(options: EpisodeOptions): EpisodeResult {
  const world = episodeWorld(options);
  while (world.tick < options.ticks && world.lineageAlive > 0) world.step();
  return { fitness: world.lineageGathered, ticks: world.tick, lineage: world.lineage.length, alive: world.lineageAlive };
}

const HEAD = BRAIN_LAYERS.find((layer) => layer.name === 'head')!;
/** Where the head layer's weights start in a flat brain (its biases follow). */
const HEAD_AT = BRAIN_LAYERS.slice(0, BRAIN_LAYERS.indexOf(HEAD)).reduce((at, { rows, cols }) => at + rows * (cols + 1), 0);

/**
 * A copy of flat brain weights whose gate output is the constant `bias`
 * (gate row weights zeroed): +20 flaps always, -20 never. Amplitude and rate
 * still come from the brain.
 */
export function fixedGate(weights: ArrayLike<number>, bias: number): Float64Array {
  if (weights.length !== BRAIN_GENES) throw new Error(`a brain has ${BRAIN_GENES} numbers, not ${weights.length}`);
  const fixed = Float64Array.from(weights);
  fixed.fill(0, HEAD_AT, HEAD_AT + HEAD.cols);      // Row 0 is the gate
  fixed[HEAD_AT + HEAD.rows * HEAD.cols] = bias;
  return fixed;
}
