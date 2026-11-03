// The biots world: a walled rectangle of biots and nothing else. One tick:
//
//   1. find every line crossing between biots and work out its consequences;
//   2. forget contacts that ended;
//   3. apply the consequences (energy, cut lines, bounces, infection);
//   4. let every biot live one step, newborns of this tick included (on its
//      brain steps a biot first looks around, see vision.ts);
//   5. every 512 ticks, if biots' boxes cover more than half the world, make
//      one random biot sick (plague);
//   6. remove the dead, and reseed a fresh random population on extinction.
//
// Everything random comes from one seeded stream, so a world is reproducible
// from its seed.

import { Biot } from './biot';
import { BoxGrid } from './box-grid';
import { applyContacts, findCrossings, forgetStale, recordContact } from './contact';
import { NEW_WORLD_BODIES, RESEED_BODIES, RandomBodyOptions, randomGenome } from './genome';
import { Random } from './random';
import { Nursery, fitsAt, reproduce } from './reproduction';
import { DEFAULT_SETTINGS, LINE_TYPES, WorldSettings } from './rules';
import { see } from './vision';

const PLACEMENT_TRIES = 200;

export class World implements Nursery {
  readonly settings: WorldSettings;
  readonly seed: number;
  readonly random: Random;
  biots: Biot[] = [];
  tick = 0;
  births = 0;
  deaths = 0;
  reseeds = 0;
  plagues = 0;
  private lastId = 0;
  private readonly grid: BoxGrid;
  private readonly crossings: number[] = [];

  constructor(seed = 1, settings: Partial<WorldSettings> = {}) {
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
    this.seed = seed;
    this.random = new Random(seed);
    this.grid = new BoxGrid(this.settings.width, this.settings.height);
    this.populate(NEW_WORLD_BODIES);
  }

  nextId(): number {
    return ++this.lastId;
  }

  addChild(child: Biot): void {
    this.biots.push(child);
    this.births++;
  }

  reproduce(mother: Biot): void {
    reproduce(this, mother);
  }

  /** Fills a biot's sight from the biots around it (the grid was filled at the start of this tick). */
  look(viewer: Biot): void {
    see(viewer, this.biots, this.grid);
  }

  /** Adds random biots at random free spots. */
  populate(options: RandomBodyOptions, count = this.settings.initialPopulation): void {
    for (let n = 0; n < count; n++) {
      const genome = randomGenome(this.random, options);
      const biot = new Biot({ id: this.nextId(), motherId: 0, generation: 0, genome, male: genome.male, newborn: false, settings: this.settings });
      for (let attempt = 0; attempt < PLACEMENT_TRIES; attempt++) {
        biot.x = this.random.real() * this.settings.width;
        biot.y = this.random.real() * this.settings.height;
        if (fitsAt(biot, this.biots, this.settings)) {
          this.biots.push(biot);
          break;
        }
      }
    }
  }

  step(): void {
    const { biots, settings, tick } = this;

    for (const biot of biots) biot.touching = false;
    this.grid.forEachOverlap(biots, (i, j) => {
      const a = biots[i], b = biots[j];
      this.crossings.length = 0;
      findCrossings(a, b, this.crossings);
      if (this.crossings.length === 0) return;
      recordContact(a, b, this.crossings, true, tick, this.random);
      recordContact(b, a, this.crossings, false, tick, this.random);
    });
    for (const biot of biots) forgetStale(biot, tick);
    for (const biot of biots) applyContacts(biot, settings, tick);

    for (let i = 0; i < this.biots.length; i++) this.biots[i].live(this);

    if (tick % settings.plagueInterval === settings.plagueInterval - 1) this.plague();
    this.tick++;

    const living = this.biots.filter((biot) => !biot.dead);
    this.deaths += this.biots.length - living.length;
    this.biots = living;
    if (living.length === 0) {
      this.reseeds++;
      this.populate(RESEED_BODIES);
    }
  }

  private plague(): void {
    const worldArea = this.settings.width * this.settings.height;
    const covered = this.biots.reduce((sum, biot) => sum + biot.body.area, 0);
    if (this.biots.length === 0 || (worldArea - covered) / worldArea >= this.settings.plagueFreeFraction) return;
    const victim = this.biots[this.random.below(this.biots.length)];
    victim.sick = this.settings.sickTicks;
    this.plagues++;
  }

  /** The biot under a world point, preferring the one whose centre is nearest. */
  biotAt(x: number, y: number, margin = 4): Biot | null {
    let best: Biot | null = null;
    let bestDistance = Infinity;
    for (const biot of this.biots) {
      if (x < biot.left - margin || x > biot.right + margin || y < biot.top - margin || y > biot.bottom + margin) continue;
      const distance = Math.hypot(x - biot.centreX, y - biot.centreY);
      if (distance < bestDistance) { best = biot; bestDistance = distance; }
    }
    return best;
  }
}

/** The line type a biot has most live length of. */
export function dominantType(biot: Biot): number {
  let best = 0;
  for (let type = 1; type < LINE_TYPES; type++) if (biot.body.liveByType[type] > biot.body.liveByType[best]) best = type;
  return best;
}
