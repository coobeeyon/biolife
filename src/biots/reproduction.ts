// Reproduction. Every 16 ticks a female with at least twice her adult base
// energy keeps exactly her adult base and spends the other adult base on a
// litter: each child gets an equal share, starts from her genome (crossed with
// the stored genome of the last male to fertilise her, if any), is mutated,
// and is born small with only the first ring of its segments showing. Its
// sex is male with chance "chance male"/255. With learning inherited (the
// default), the brain genes passed on are what each parent has learned so
// far, so learning accumulates down the generations. Males never give birth; they pass
// genes only through injectors. What she spends on a litter is tallied, so
// that learning (brain.ts) does not count giving birth as a loss of energy.
//
// A child is placed one mother's box-width or box-height away in one of the
// eight neighbouring directions (tried in turn from a random start), and only
// where its whole box is inside the world and overlaps no other biot. If no
// spot is free the child is lost and so is the rest of the litter: crowding
// limits the population.
//
// A clonal mother (the brain trainer's test lineage) breeds true: every child
// is an exact copy of her genome, never crossed with a mate's or mutated,
// always female and clonal itself. A male may still fertilise her, but his
// genes are ignored.

import { Biot } from './biot';
import { copyGenome, crossover, hasBody, mutate } from './genome';
import { Random } from './random';
import { WorldSettings } from './rules';

const NEIGHBOURS = [[-1, -1], [-1, 0], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 0], [1, 1]];

export interface Nursery {
  readonly biots: Biot[];
  readonly random: Random;
  readonly settings: WorldSettings;
  readonly tick: number;
  nextId(): number;
  addChild(child: Biot): void;
}

/** True if a biot at its current position fits inside the world without overlapping any box. */
export function fitsAt(child: Biot, biots: readonly Biot[], settings: WorldSettings): boolean {
  if (child.left < 0 || child.top < 0 || child.right > settings.width || child.bottom > settings.height) return false;
  for (const other of biots) {
    if (other.left <= child.right && other.right >= child.left && other.top <= child.bottom && other.bottom >= child.top) return false;
  }
  return true;
}

/** Gives birth if the mother is ready; returns how many children were placed. */
export function reproduce(world: Nursery, mother: Biot): number {
  if (mother.male || mother.energy < 2 * mother.adultBase) return 0;
  const { random, settings } = world;
  const litter = mother.genome.children;
  mother.givenToYoung += mother.energy - mother.adultBase;
  mother.energy = mother.adultBase;
  const share = Math.trunc(mother.adultBase / litter);
  let placed = 0;

  for (let n = 0; n < litter; n++) {
    const clonal = mother.clonal;
    const genome = settings.inheritLearning && !clonal ? mother.learnedGenome() : copyGenome(mother.genome);
    let fathersLine = false;
    if (mother.mate && !clonal) {
      crossover(genome, mother.mate, random);
      fathersLine = random.coin();
    }
    if (!clonal) mutate(genome, random, settings.mutationChance);
    if (!hasBody(genome)) continue;              // Stillborn: no lines at all
    const male = !clonal && genome.chanceMale > random.below(255);
    genome.male = male;
    const child = new Biot({
      id: world.nextId(),
      motherId: mother.id,
      generation: 1 + (fathersLine ? mother.mateGeneration : mother.generation),
      genome, male, energy: share, newborn: true, settings, clonal,
    });
    if (!place(world, mother, child)) break;
    world.addChild(child);
    placed++;
  }
  if (placed > 0) {
    mother.mate = null;
    mother.mateId = 0;
  }
  return placed;
}

function place(world: Nursery, mother: Biot, child: Biot): boolean {
  const width = mother.body.maxX - mother.body.minX + 1;
  const height = mother.body.maxY - mother.body.minY + 1;
  const start = world.random.below(NEIGHBOURS.length);
  for (let i = 1; i <= NEIGHBOURS.length; i++) {
    const [dirX, dirY] = NEIGHBOURS[(start + i) % NEIGHBOURS.length];
    child.x = mother.x + dirX * width;
    child.y = mother.y + dirY * height;
    if (!fitsAt(child, world.biots, world.settings)) continue;
    if (mother.genome.disperse) {
      child.dx = dirX * Math.abs(mother.dx);
      child.dy = dirY * Math.abs(mother.dy);
    } else {
      child.dx = mother.dx;
      child.dy = mother.dy;
    }
    return true;
  }
  return false;
}
