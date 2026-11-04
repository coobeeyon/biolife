// One biot: a body, a brain, energy, motion and a life cycle.
//
// Energy. A biot is born with a share of its mother's adult base energy (or,
// if created at random, its own). Its adult base energy is fixed at birth:
// 3200 per pixel of the body it would have as an adult. Each healthy tick it
// earns 2 per live leaf pixel, plus a bonus proportional to its bounding-box
// area (sprawling bodies earn more), and pays 1 per live pixel of any type.
// A sick biot instead loses 2000 a tick. It dies when energy or live length
// reaches zero, or when old-age dissolution has taken all its line slots.
// Everything it earns (leaf income and bonus) or eats is also tallied as
// energy gathered, never reduced by costs; the brain trainer scores by it.
//
// Growth. Newborns are small (a high size ratio). Every 16 ticks a juvenile
// with more than its step energy grows one ratio step, which re-lays out its
// body bigger and heals every line. Newborns also reveal one more ring of
// segments every 8 ticks; hidden lines still earn and pay.
//
// Motion. Velocity and spin persist (no drag unless friction is set) and are
// capped per axis. The biot spins about its mass centre. Flap kicks are the
// only thrust; collisions replace or nudge velocity. Walls bounce: a biot
// that pokes out is moved back inside and its velocity into the wall is
// reflected.

import { Body, totalLengthAt } from './body';
import { Brain, Surroundings, unflattenBrain } from './brain';
import { Genome, copyGenome } from './genome';
import { LIMBS, MAX_RATIO, SEGMENTS, SLOTS, WorldSettings, clamp } from './rules';

export interface PairMemory { ticks: number; seen: number }
export interface ContactMemory { ticks: number; seen: number; pairs: Map<number, PairMemory> }
export interface PendingHit { slot: number; lost: number; energy: number; flash: number }

export const FLASH_HIGHLIGHT = 6;
export const FLASH_FERTILISED = 7;

export interface BiotBirth {
  id: number;
  motherId: number;
  generation: number;
  genome: Genome;
  male: boolean;
  energy?: number;        // Defaults to the adult base energy (random biots)
  newborn: boolean;       // Newborns reveal their body ring by ring
  settings: WorldSettings;
  brainWeights?: Float64Array;   // Working brain weights to start from (default: the genome's)
  clonal?: boolean;              // Breeds true (see reproduction.ts); default false
}

export class Biot {
  readonly id: number;
  readonly motherId: number;
  readonly generation: number;
  readonly genome: Genome;
  readonly settings: WorldSettings;
  readonly male: boolean;
  readonly adultRatio: number;
  readonly adultBase: number;
  readonly lifespan: number;
  readonly body: Body;
  readonly brain: Brain;
  /** Belongs to a clonal lineage: its children are exact female copies of it, and clonal too. */
  readonly clonal: boolean;

  mate: Genome | null = null;      // Genome of the last male to fertilise her
  mateId = 0;
  mateGeneration = 0;

  x = 0; y = 0;                    // Origin in the world
  dx = 0; dy = 0;                  // Pixels per tick
  spin = 0;                        // Degrees per tick
  rotation = 0;                    // Degrees, within (-360, 360)

  energy: number;
  givenToYoung = 0;                // Energy spent on litters so far (learning does not count it as lost)
  gathered = 0;                    // Energy earned by leaves or eaten so far (inflows only)
  childBase = 0;
  stepEnergy = 0;
  age = 0;
  sick = 0;                        // Ticks of sickness left
  injured = false;
  dissolving = false;
  revealed: number;                // Line slots below this index are revealed

  // Contact bookkeeping, rebuilt each tick by contact.ts.
  touching = false;
  readonly contacts = new Map<number, ContactMemory>();
  hits: PendingHit[] = [];
  firstX = 0; firstY = 0; firstSpin = 0; firstCount = 0;
  ongoingX = 0; ongoingY = 0; ongoingSpin = 0; ongoingCount = 0;
  bumped: Biot[] = [];

  flash = -1;                      // Line type (or FLASH_*) to draw the whole biot in
  flashTick = -100;

  constructor(birth: BiotBirth) {
    const { genome, settings } = birth;
    this.id = birth.id;
    this.motherId = birth.motherId;
    this.generation = birth.generation;
    this.genome = genome;
    this.settings = settings;
    this.male = birth.male;
    this.clonal = birth.clonal ?? false;
    this.adultRatio = birth.male ? genome.adultSizeMale : genome.adultSizeFemale;
    this.adultBase = totalLengthAt(genome, this.adultRatio) * settings.startEnergyPerPixel;
    this.lifespan = 1280 * (genome.maxAge + 1);
    this.energy = birth.energy ?? this.adultBase;
    this.revealed = birth.newborn ? LIMBS : SLOTS;

    this.body = new Body(genome, birth.male);
    this.body.ratio = this.energy <= 0
      ? MAX_RATIO
      : Math.min(MAX_RATIO, Math.max(this.adultRatio, Math.floor((2 * this.adultBase) / this.energy) + this.adultRatio - 1));
    this.body.layout(true);
    this.childBase = this.body.totalLength * settings.startEnergyPerPixel;
    this.stepEnergy = this.computeStepEnergy();
    this.brain = new Brain(genome, this.body, birth.brainWeights);
  }

  private computeStepEnergy(): number {
    return Math.floor((2 * this.adultBase) / (this.body.ratio - this.adultRatio + 1));
  }

  get adult(): boolean { return this.body.ratio === this.adultRatio; }
  get dead(): boolean { return this.energy <= 0 || this.body.liveLength <= 0 || this.revealed <= 0; }

  get left(): number { return this.x + this.body.minX; }
  get right(): number { return this.x + this.body.maxX; }
  get top(): number { return this.y + this.body.minY; }
  get bottom(): number { return this.y + this.body.maxY; }
  get centreX(): number { return this.x + this.body.centreX; }
  get centreY(): number { return this.y + this.body.centreY; }

  /** Line slot is revealed and alive, so it collides, draws and flaps. */
  present(slot: number): boolean {
    const line = this.body.lines[slot];
    return line.built && slot < this.revealed && line.state > 0;
  }

  /** One live step (everything a biot does on its own in a tick, looking around included). */
  live(world: { reproduce(mother: Biot): void } & Surroundings): void {
    this.age++;
    const turned = this.move();

    if (this.dissolving) this.revealed = Math.max(0, this.revealed - 2);
    else if (this.revealed < SLOTS && this.age % 8 === 7) this.revealed = Math.min(SLOTS, this.revealed + LIMBS);

    if (turned || this.body.needsLayout) {
      this.body.rotation = this.rotation;
      this.body.layout(false);
    }

    this.metabolise();
    if (this.dead) return;

    if (this.age % 16 === 15) {
      world.reproduce(this);
      this.grow();
      if (this.age > this.lifespan) this.dissolving = true;
    }
    const mask = this.settings.regrowMask;
    if (this.injured && (this.age & mask) === mask) this.regenerate();

    this.bounceOffWalls();
    this.brain.think(this, world);
  }

  /** Spins about the mass centre and drifts; returns true if the body turned. */
  private move(): boolean {
    let shiftX = 0, shiftY = 0;
    if (this.spin !== 0) {
      const ox = -this.body.centreX, oy = -this.body.centreY;  // Origin relative to the mass centre
      const turn = (this.spin * Math.PI) / 180;
      const cos = Math.cos(turn), sin = Math.sin(turn);
      shiftX = ox * cos - oy * sin - ox;
      shiftY = ox * sin + oy * cos - oy;
    }
    this.x += this.dx + shiftX;
    this.y += this.dy + shiftY;
    const turned = this.spin !== 0;
    this.rotation = (this.rotation + this.spin) % 360;
    const keep = 1 - this.settings.friction;
    this.dx *= keep;
    this.dy *= keep;
    this.spin *= keep;
    return turned;
  }

  private metabolise(): void {
    const settings = this.settings;
    if (this.sick > 0) {
      this.energy -= settings.sickDrain;
      this.sick -= 1;
      return;
    }
    const leafIncome = settings.leafEnergy * this.body.liveLeaf;
    const bonus = Math.trunc((this.body.area / settings.areaBonusDivisor) * leafIncome);
    this.energy += leafIncome - this.body.liveLength + bonus;
    this.gathered += leafIncome + bonus;
  }

  /** One ratio step bigger, fully healed, if past the step energy. */
  private grow(): void {
    if (this.body.ratio <= this.adultRatio || this.energy <= this.stepEnergy) return;
    this.body.ratio -= 1;
    this.stepEnergy = this.computeStepEnergy();
    this.body.layout(true);
    this.childBase = this.body.totalLength * this.settings.startEnergyPerPixel;
    this.injured = false;
  }

  /**
   * Regrows one pixel of every damaged revealed line, limb by limb, while
   * energy stays above a quarter of the child base energy. A severed line
   * regrows from -length up to 0 before it counts again, and outer segments
   * of that limb wait for it.
   */
  private regenerate(): void {
    const threshold = this.childBase / 4;
    if (this.energy <= threshold) return;
    this.injured = false;
    const lines = this.body.lines;
    let changed = false;
    for (let limb = 0; limb < LIMBS; limb++) {
      if (this.energy <= threshold) break;
      for (let segment = 0; segment < SEGMENTS; segment++) {
        const slot = limb + LIMBS * segment;
        if (slot >= this.revealed) break;
        const line = lines[slot];
        if (!line.built || line.state >= line.length || line.length <= 0) continue;
        this.energy -= this.settings.regrowCost;
        line.state += 1;
        this.injured = true;
        changed = true;
        if (line.state <= 0) break;
      }
    }
    if (changed) this.body.refreshLiveTotals();
  }

  /** Keeps the bounding box inside the world, reflecting velocity into a wall. */
  bounceOffWalls(): void {
    const { width, height } = this.settings;
    let hit = false;
    if (this.left < 0) { this.x -= this.left; this.dx = Math.abs(this.dx); hit = true; }
    else if (this.right > width) { this.x -= this.right - width; this.dx = -Math.abs(this.dx); hit = true; }
    if (this.top < 0) { this.y -= this.top; this.dy = Math.abs(this.dy); hit = true; }
    else if (this.bottom > height) { this.y -= this.bottom - height; this.dy = -Math.abs(this.dy); hit = true; }
    if (hit) this.touching = true;
  }

  /**
   * Thrust from a flapping segment passing neutral. The kick follows the
   * segment, from tip to base, split into a part along the lever from the
   * box centre to the segment's start (pushing) and a part across it
   * (spinning). Only the body's own frame is involved.
   */
  flapKick(slot: number, thrust: number, spinScale: number): void {
    const line = this.body.lines[slot];
    if (line.state <= 0) return;
    const leverX = line.sx - this.body.boxCentreX;
    const leverY = line.sy - this.body.boxCentreY;
    const kickX = line.sx - line.ex;
    const kickY = line.sy - line.ey;
    const lever = Math.hypot(leverX, leverY);
    const across = lever > 0 ? (leverX * kickY - leverY * kickX) / lever : 0;
    let pushX = kickX, pushY = kickY;
    if (across !== 0) {
      const squared = kickX * kickX + kickY * kickY;
      const along = Math.abs(Math.sqrt(squared) - Math.abs(across)) < 0.0001 ? 0 : Math.sqrt(Math.max(0, squared - across * across));
      pushX = (along * Math.abs(leverX) / lever) * Math.sign(kickX);
      pushY = (along * Math.abs(leverY) / lever) * Math.sign(kickY);
    }
    const { maxSpeed, maxSpin } = this.settings;
    const mass = this.body.mass;
    this.dx = clamp(this.dx + (thrust * pushX) / mass, maxSpeed);
    this.dy = clamp(this.dy + (thrust * pushY) / mass, maxSpeed);
    this.spin = clamp(this.spin + (spinScale * across) / mass, maxSpin);
  }

  /** A copy of this biot's genome with its brain genes replaced by what it has learned so far. */
  learnedGenome(): Genome {
    const genome = copyGenome(this.genome);
    unflattenBrain(this.brain.weights, genome.brain);
    return genome;
  }

  fertilise(male: Biot, tick: number): void {
    this.mate = this.settings.inheritLearning ? male.learnedGenome() : male.genome;
    this.mateId = male.id;
    this.mateGeneration = male.generation;
    this.flash = FLASH_FERTILISED;
    this.flashTick = tick;
  }
}
