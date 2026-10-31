// The brain: a fixed logic circuit that bends, flaps and retracts limbs.
//
// Each tick the biot composes a 16-bit sensor word (eight memory bits, then
// starving, hungry, sick, injured, male, touching, adult, old). A term is a
// mask and an invert pattern: it is true when every masked sensor bit differs
// from its invert bit. A sum looks at eight terms and returns its polarity if
// any is true, otherwise the opposite. Each of the four limb templates has a
// list of 16 (command, sum) slots; every one of the 8 limb positions runs its
// own copy of the list of the template its arm slot names, with private
// progress state, so the same command can be run several times per tick.
//
// Commands: flap a segment on one limb or on every arm of a template (swing
// between +A and -A, giving a thrust kick each time the segment passes its
// neutral angle - the only source of thrust); move a segment or a whole limb
// towards a target bend; retract or extend an arm's tip; do nothing; or drive
// a memory bit as a two-phase timer. Bending is capped at a few degrees per
// line per tick across all commands. Upper sensor bits (per-limb senses,
// vision) were never part of the design and stay zero, so eyes see nothing.

import type { Biot } from './biot';
import { Body } from './body';
import { Genome, LIST_SLOTS, TERMS_PER_SUM } from './genome';
import { LIMBS } from './rules';

export const SENSE_STARVING = 1 << 8;
export const SENSE_HUNGRY = 1 << 9;
export const SENSE_SICK = 1 << 10;
export const SENSE_INJURED = 1 << 11;
export const SENSE_MALE = 1 << 12;
export const SENSE_TOUCHING = 1 << 13;
export const SENSE_ADULT = 1 << 14;
export const SENSE_OLD = 1 << 15;

export const FLAP_LIMB = 0;
export const FLAP_TEMPLATE = 1;
export const MOVE_SEGMENT = 2;
export const MOVE_LIMB = 3;
export const MOVE_TEMPLATE_SEGMENT = 4;
export const MOVE_TEMPLATE = 5;
export const RETRACT_TEMPLATE = 6;
export const RETRACT_LIMB = 7;
export const NOTHING = 8;
export const MEMORY = 9;

/** Thrust multipliers for template flaps (linear, spin) relative to single-limb flaps. */
export const TEMPLATE_FLAP_THRUST = 20;
export const TEMPLATE_FLAP_SPIN = 10;

interface CommandSlot {
  kind: number;
  sum: number;
  rate: number;          // Degrees per tick (0..3)
  reach: number;         // Flap amplitude, or move target
  lines: number[];       // Lines bent (and, for flaps, kicked)
  limbs: number[];       // Limbs retracted
  bit: number;           // Memory bit
  setsFirst: boolean;    // Memory polarity: phase 1 ends by setting rather than clearing
  gated: [boolean, boolean];
  durations: [number, number];
  // Private runtime state, never reset after birth.
  progress: number;
  rising: boolean;
  phase: 0 | 1;
  timer: number;
}

export class Brain {
  memory = 0;
  private readonly slots: CommandSlot[] = [];
  private readonly genome: Genome;
  private readonly sumCache = new Int8Array(64);
  private cachedSensor = -1;

  constructor(genome: Genome, body: Body) {
    this.genome = genome;
    for (let position = 0; position < LIMBS; position++) {
      const list = genome.armTemplate[position] * LIST_SLOTS;
      for (let k = 0; k < LIST_SLOTS; k++) {
        const slot = compileSlot(genome, body, position, genome.brain.listCommand[list + k], genome.brain.listSum[list + k]);
        if (slot) this.slots.push(slot);
      }
    }
  }

  static sensorWord(biot: Biot, memory: number): number {
    let sensor = memory & 0xff;
    if (biot.energy < biot.adultBase / 2) sensor |= SENSE_STARVING;
    if (biot.energy < biot.adultBase) sensor |= SENSE_HUNGRY;
    if (biot.sick > 0) sensor |= SENSE_SICK;
    if (biot.injured) sensor |= SENSE_INJURED;
    if (biot.male) sensor |= SENSE_MALE;
    if (biot.touching) sensor |= SENSE_TOUCHING;
    if (biot.body.ratio === biot.adultRatio) sensor |= SENSE_ADULT;
    if (2 * biot.age > biot.lifespan) sensor |= SENSE_OLD;
    return sensor;
  }

  private sumValue(index: number, sensor: number): boolean {
    if (sensor !== this.cachedSensor) {
      this.sumCache.fill(-1);
      this.cachedSensor = sensor;
    }
    const cached = this.sumCache[index];
    if (cached >= 0) return cached === 1;
    const brain = this.genome.brain;
    let any = false;
    for (let k = 0; k < TERMS_PER_SUM; k++) {
      const term = brain.sumTerms[index * TERMS_PER_SUM + k];
      const mask = brain.termMask[term];
      if ((((sensor ^ brain.termInvert[term]) & mask) >>> 0) === mask) { any = true; break; }
    }
    const value = any ? brain.sumPolarity[index] === 1 : brain.sumPolarity[index] === 0;
    this.sumCache[index] = value ? 1 : 0;
    return value;
  }

  /** Runs every command slot once. The sensor word is captured before any command runs. */
  think(biot: Biot): void {
    const sensor = Brain.sensorWord(biot, this.memory);
    for (const slot of this.slots) {
      const active = this.sumValue(slot.sum, sensor);
      switch (slot.kind) {
        case FLAP_LIMB:
        case FLAP_TEMPLATE: flap(biot, slot, active); break;
        case MOVE_SEGMENT:
        case MOVE_LIMB:
        case MOVE_TEMPLATE_SEGMENT:
        case MOVE_TEMPLATE: move(biot, slot, active); break;
        case RETRACT_TEMPLATE:
        case RETRACT_LIMB: retract(biot.body, slot, active); break;
        case MEMORY: this.memory = remember(this.memory, slot, active); break;
      }
    }
  }
}

/** Resolves a command for one limb position; null if it can never do anything. */
function compileSlot(genome: Genome, body: Body, position: number, command: number, sum: number): CommandSlot | null {
  const brain = genome.brain;
  const kind = brain.commandType[command];
  const limbField = brain.commandLimb[command];
  const segment = brain.commandSegment[command];
  const rateByte = brain.commandRate[command];
  const degrees = brain.commandDegrees[command];
  const rate = rateByte & 3;
  const slot: CommandSlot = {
    kind, sum, rate, reach: 0, lines: [], limbs: [],
    bit: limbField & 7, setsFirst: (limbField & 8) !== 0,
    gated: [(segment & 2) !== 0, (segment & 1) !== 0],
    durations: [4 * degrees, 4 * rateByte],
    progress: 0, rising: true, phase: 0, timer: 4 * degrees,
  };
  if (kind === NOTHING) return null;
  if (kind === MEMORY) return slot;

  const relativeLimb = ((limbField & 7) + position) % LIMBS;
  const template = limbField & 3;
  const templateArms: number[] = [];
  for (let limb = 0; limb < genome.armCount; limb++) if (genome.armTemplate[limb] === template) templateArms.push(limb);
  const limbLines = (limb: number) => body.builtSlots.filter((s) => s % LIMBS === limb);
  const perLimb = kind === FLAP_LIMB || kind === MOVE_SEGMENT || kind === MOVE_LIMB || kind === RETRACT_LIMB;
  if (perLimb && relativeLimb >= genome.armCount) return null;
  if (!perLimb && templateArms.length === 0) return null;

  switch (kind) {
    case FLAP_LIMB:
    case MOVE_SEGMENT: {
      const line = relativeLimb + LIMBS * segment;
      if (!body.lines[line].built) return null;
      slot.lines = [line];
      break;
    }
    case MOVE_LIMB:
      slot.lines = limbLines(relativeLimb);
      break;
    case FLAP_TEMPLATE:
    case MOVE_TEMPLATE_SEGMENT:
      if (!genome.templates[template][segment].visible) return null;
      slot.lines = templateArms.map((limb) => limb + LIMBS * segment);
      break;
    case MOVE_TEMPLATE:
      slot.lines = templateArms.flatMap(limbLines);
      break;
    case RETRACT_LIMB:
      if (body.retractSlot[relativeLimb] < 0) return null;
      slot.limbs = [relativeLimb];
      return slot;
    case RETRACT_TEMPLATE:
      if (body.retractSlot[templateArms[0]] < 0) return null;
      slot.limbs = templateArms;
      return slot;
  }
  if (rate === 0 || slot.lines.length === 0) return null;
  slot.reach = kind === FLAP_LIMB || kind === FLAP_TEMPLATE ? (degrees % 80) + 10 : degrees;
  return slot;
}

/**
 * Flapping: while active, swing from +A to -A and back, kicking each time
 * the segment passes its neutral angle; while inactive, relax to neutral.
 */
function flap(biot: Biot, slot: CommandSlot, active: boolean): void {
  const body = biot.body;
  const cap = biot.settings.maxFlexPerTick;
  const amplitude = slot.reach;
  let kick = false;
  if (!active) {
    if (slot.progress > 0) slot.progress += body.flexLines(slot.lines, -Math.min(slot.rate, slot.progress), cap);
    else if (slot.progress < 0) slot.progress += body.flexLines(slot.lines, Math.min(slot.rate, -slot.progress), cap);
    return;
  }
  if (slot.rising) {
    const wasNegative = slot.progress < 0;
    if (slot.progress < amplitude) slot.progress += body.flexLines(slot.lines, Math.min(slot.rate, amplitude - slot.progress), cap);
    if (slot.progress >= amplitude) slot.rising = false;
    kick = wasNegative && slot.progress >= 0;
  } else {
    const wasPositive = slot.progress > 0;
    if (slot.progress > -amplitude) slot.progress += body.flexLines(slot.lines, -Math.min(slot.rate, slot.progress + amplitude), cap);
    if (slot.progress <= -amplitude) slot.rising = true;
    kick = wasPositive && slot.progress <= 0;
  }
  if (!kick) return;
  if (slot.kind === FLAP_LIMB) biot.flapKick(slot.lines[0], 1, 1);
  else for (const line of slot.lines) biot.flapKick(line, TEMPLATE_FLAP_THRUST, TEMPLATE_FLAP_SPIN);
}

/** Moving: while active, bend towards the target; while inactive, relax back (no thrust). */
function move(biot: Biot, slot: CommandSlot, active: boolean): void {
  const cap = biot.settings.maxFlexPerTick;
  if (active) {
    if (slot.progress < slot.reach) slot.progress += biot.body.flexLines(slot.lines, Math.min(slot.rate, slot.reach - slot.progress), cap);
  } else if (slot.progress > 0) {
    slot.progress += biot.body.flexLines(slot.lines, -Math.min(slot.rate, slot.progress), cap);
  }
}

/** Retracting: one gene unit per laid-out step, all limbs of the slot together. */
function retract(body: Body, slot: CommandSlot, active: boolean): void {
  const ready = slot.limbs.every((limb) => body.retractRequested[limb] === body.retractApplied[limb]
    && (active ? body.retractApplied[limb] < body.retractMax[limb] : body.retractApplied[limb] > 0));
  if (!ready) return;
  for (const limb of slot.limbs) body.retractRequested[limb] += active ? 1 : -1;
}

/**
 * Memory: a two-phase timer on one bit. A gated phase restarts its timer
 * whenever the condition is false. Phase 1 ends by clearing the bit and phase
 * 2 by setting it, or the other way round when the polarity bit is set.
 */
function remember(memory: number, slot: CommandSlot, active: boolean): number {
  if (slot.gated[slot.phase] && !active) slot.timer = slot.durations[slot.phase];
  slot.timer -= 1;
  if (slot.timer > 0) return memory;
  const mask = 1 << slot.bit;
  const set = slot.phase === 0 ? slot.setsFirst : !slot.setsFirst;
  slot.phase = slot.phase === 0 ? 1 : 0;
  slot.timer = slot.durations[slot.phase];
  return set ? memory | mask : memory & ~mask;
}
