// The shape of a biot: its lines, where they are, and how much of each is
// still alive. The genome is turned into geometry here.
//
// Each built limb walks its visible segments in order. A segment starts at
// the end of the segment it "grows from" when that one is earlier and
// visible, otherwise at the end of the previous visible segment; the first
// starts at the biot's origin. Angles are absolute (relative to the limb's
// base direction), so limbs are jagged zig-zags. Radial bodies spread the
// limbs evenly around the circle; mirrored bodies pair them up with flipped
// angles. A size ratio (1 = biggest adult, 20 = smallest newborn) divides
// every gene length; a segment's pixel length is that rounded, at least 1.
//
// Each line keeps a live state: equal to its length when whole, smaller when
// damaged, and at or below zero when severed (regrowing up from -length).
// Income, upkeep and combat use live lengths, so damage costs income until it
// regrows; re-laying out the body (on rotation or flexing) never restores it.
// Mass and the mass centre use full lengths: the centre is the mass-weighted
// average of the segment midpoints.
//
// Lines can flex (the brain bends them) and an arm's last visible segment can
// be retracted (nothing asks for retraction since the brain became a
// transformer; the support is kept). Geometry is kept in real numbers
// relative to the origin.

import { Genome } from './genome';
import {
  LEAF, LIMBS, LINE_TYPES, MASS_PER_PIXEL, MAX_RATIO, MIN_DRAWN_LENGTH, MIRROR_SIGN, MIRROR_TURN,
  MIRROR_TURN_SIX_ARMS, SEGMENTS, SIZE_SCALE, SLOTS, roundHalfUp,
} from './rules';

export interface Line {
  slot: number;           // limb + 8 * segment
  limb: number;
  segment: number;
  built: boolean;         // Limb is built and the segment is visible in its template
  type: number;           // Line type for this biot's sex
  parent: number;         // Slot this line starts at the end of, or -1 for the origin
  flexSign: number;       // Direction this line bends for a positive flex request
  length: number;         // Whole pixel length at the current layout
  sx: number; sy: number; // Start, relative to the origin
  ex: number; ey: number; // End, relative to the origin
  state: number;          // Live length: = length whole, < length damaged, <= 0 severed
  flex: number;           // Degrees added to the drawn angle by the brain
  flexLaidOut: number;    // Flex at the last layout; flex - flexLaidOut is pending
}

/** Base angle of every segment ignoring rotation and flex. */
export function segmentBaseAngle(genome: Genome, limb: number, segment: number): number {
  const gene = genome.templates[genome.armTemplate[limb]][segment];
  if (!genome.mirrored) return genome.offset + gene.angle + Math.floor((limb * 360) / genome.armCount);
  const turn = genome.armCount === 6 ? MIRROR_TURN_SIX_ARMS[limb] : MIRROR_TURN[limb];
  return genome.offset + gene.angle * MIRROR_SIGN[limb] + turn;
}

export function pixelLength(geneLength: number, ratio: number): { reach: number; length: number } {
  const reach = Math.max(geneLength / SIZE_SCALE[ratio], MIN_DRAWN_LENGTH);
  return { reach, length: roundHalfUp(reach) };
}

/** Total pixel length the genome builds at a ratio, without retraction. */
export function totalLengthAt(genome: Genome, ratio: number): number {
  let total = 0;
  for (let limb = 0; limb < genome.armCount; limb++) {
    for (const gene of genome.templates[genome.armTemplate[limb]]) {
      if (gene.visible) total += pixelLength(gene.length, ratio).length;
    }
  }
  return total;
}

export class Body {
  readonly genome: Genome;
  readonly lines: Line[];
  readonly builtSlots: number[];     // Built lines in slot order

  ratio = MAX_RATIO;
  rotation = 0;                      // Degrees, as laid out

  // Retraction, per limb: which slot (-1 if the template has < 2 visible
  // segments), the most it can retract (gene units), requested and applied.
  readonly retractSlot = new Int8Array(LIMBS).fill(-1);
  readonly retractMax = new Uint8Array(LIMBS);
  readonly retractRequested = new Uint8Array(LIMBS);
  readonly retractApplied = new Uint8Array(LIMBS);

  flexDirty = false;                 // A flex is waiting for the next layout

  // Derived at each layout, relative to the origin.
  minX = 0; minY = 0; maxX = 0; maxY = 0;
  area = 1;
  totalLength = 0;                   // Sum of whole lengths
  mass = 1;
  centreX = 0; centreY = 0;          // Mass centre

  // Live totals, from line states.
  liveLength = 0;
  readonly liveByType = new Float64Array(LINE_TYPES);

  constructor(genome: Genome, male: boolean) {
    this.genome = genome;
    this.lines = [];
    this.builtSlots = [];
    for (let slot = 0; slot < SLOTS; slot++) {
      const limb = slot % LIMBS;
      const segment = Math.floor(slot / LIMBS);
      const gene = genome.templates[genome.armTemplate[limb]][segment];
      this.lines.push({
        slot, limb, segment,
        built: limb < genome.armCount && gene.visible,
        type: male ? gene.maleType : gene.femaleType,
        parent: -1, flexSign: 1,
        length: 0, sx: 0, sy: 0, ex: 0, ey: 0,
        state: 0, flex: 0, flexLaidOut: 0,
      });
    }
    for (let limb = 0; limb < genome.armCount; limb++) this.wireLimb(limb);
    for (const line of this.lines) if (line.built) this.builtSlots.push(line.slot);
    this.builtSlots.sort((a, b) => a - b);
  }

  /** Parent links, bend directions and the retractable tip of one limb. */
  private wireLimb(limb: number): void {
    const template = this.genome.templates[this.genome.armTemplate[limb]];
    const mirrorFlip = this.genome.mirrored && MIRROR_SIGN[limb] < 0 ? -1 : 1;
    let previous = -1;
    let visibleCount = 0;
    for (let segment = 0; segment < SEGMENTS; segment++) {
      const line = this.lines[limb + LIMBS * segment];
      if (!line.built) continue;
      visibleCount++;
      const from = template[segment].growsFrom;
      if (previous >= 0 && from < segment && template[from].visible) line.parent = limb + LIMBS * from;
      else line.parent = previous;
      // The 1st, 3rd, 5th... visible segment bends one way, the others the other.
      line.flexSign = (visibleCount % 2 === 1 ? -1 : 1) * mirrorFlip;
      previous = line.slot;
    }
    if (visibleCount >= 2) {
      this.retractSlot[limb] = previous;
      this.retractMax[limb] = template[Math.floor(previous / LIMBS)].length;
    }
  }

  /** Box centre, relative to the origin. */
  get boxCentreX(): number { return (this.minX + this.maxX) / 2; }
  get boxCentreY(): number { return (this.minY + this.maxY) / 2; }

  /**
   * Recomputes geometry and derived quantities. With heal, every line is set
   * whole (growth); otherwise live states are kept, and a line whose length
   * changed (retraction) keeps its damage rather than gaining or losing it.
   */
  layout(heal: boolean): void {
    const genome = this.genome;
    const scale = SIZE_SCALE[this.ratio];
    let minX = 0, minY = 0, maxX = 0, maxY = 0;
    let total = 0, mass = 0, momentX = 0, momentY = 0;

    for (const slot of this.builtSlots) {
      const line = this.lines[slot];
      const gene = genome.templates[genome.armTemplate[line.limb]][line.segment];
      const retracted = this.retractSlot[line.limb] === slot ? this.retractRequested[line.limb] : 0;
      const reach = Math.max((gene.length - retracted) / scale, MIN_DRAWN_LENGTH);
      const length = roundHalfUp(reach);

      if (heal) line.state = length;
      else if (length !== line.length) line.state = adjustedState(line.state, line.length, length);
      line.length = length;

      const angle = (segmentBaseAngle(genome, line.limb, line.segment) + this.rotation + line.flex) * Math.PI / 180;
      const parent = line.parent >= 0 ? this.lines[line.parent] : null;
      line.sx = parent ? parent.ex : 0;
      line.sy = parent ? parent.ey : 0;
      line.ex = line.sx + reach * Math.cos(angle);
      line.ey = line.sy + reach * Math.sin(angle);
      line.flexLaidOut = line.flex;

      if (line.ex < minX) minX = line.ex;
      if (line.ex > maxX) maxX = line.ex;
      if (line.ey < minY) minY = line.ey;
      if (line.ey > maxY) maxY = line.ey;

      const weight = length * MASS_PER_PIXEL[line.type];
      total += length;
      mass += weight;
      momentX += weight * (line.sx + line.ex) / 2;
      momentY += weight * (line.sy + line.ey) / 2;
    }
    for (let limb = 0; limb < LIMBS; limb++) this.retractApplied[limb] = this.retractRequested[limb];
    this.flexDirty = false;

    this.minX = minX; this.minY = minY; this.maxX = maxX; this.maxY = maxY;
    this.area = (maxX - minX + 1) * (maxY - minY + 1);
    this.totalLength = total;
    this.mass = mass > 0 ? mass : 1;
    this.centreX = mass > 0 ? momentX / mass : 0;
    this.centreY = mass > 0 ? momentY / mass : 0;
    this.refreshLiveTotals();
  }

  /** True if a flex or retraction is waiting to be laid out. */
  get needsLayout(): boolean {
    if (this.flexDirty) return true;
    for (let limb = 0; limb < LIMBS; limb++) if (this.retractRequested[limb] !== this.retractApplied[limb]) return true;
    return false;
  }

  refreshLiveTotals(): void {
    this.liveByType.fill(0);
    let live = 0;
    for (const slot of this.builtSlots) {
      const line = this.lines[slot];
      if (line.state > 0) {
        live += line.state;
        this.liveByType[line.type] += line.state;
      }
    }
    this.liveLength = live;
  }

  get liveLeaf(): number {
    return this.liveByType[LEAF];
  }

  /**
   * How much live length a line would lose if x were taken from it: up to its
   * state, plus every higher segment of the same limb if it is cut through.
   */
  lossIfCut(slot: number, x: number): number {
    const line = this.lines[slot];
    let loss = Math.min(x, line.state);
    if (line.state - loss <= 0) {
      for (let segment = line.segment + 1; segment < SEGMENTS; segment++) {
        const outer = this.lines[line.limb + LIMBS * segment];
        if (outer.built && outer.state > 0) loss += outer.state;
      }
    }
    return Math.max(0, loss);
  }

  /** Takes length off a line; cutting through severs it and every higher segment of its limb. */
  cut(slot: number, lost: number): void {
    const line = this.lines[slot];
    if (line.state <= 0 || lost <= 0) return;
    line.state -= Math.min(lost, line.state);
    if (line.state <= 0) {
      line.state = -line.length;
      for (let segment = line.segment + 1; segment < SEGMENTS; segment++) {
        const outer = this.lines[line.limb + LIMBS * segment];
        if (outer.built && outer.state > 0) outer.state = -outer.length;
      }
    }
    this.refreshLiveTotals();
  }

  /**
   * Bends a set of lines by a signed rate (each in its own direction) and
   * returns the amount actually applied: the largest that keeps every line's
   * pending bend within the per-tick cap.
   */
  flexLines(slots: readonly number[], rate: number, cap: number): number {
    if (rate === 0 || slots.length === 0) return 0;
    const direction = rate > 0 ? 1 : -1;
    let amount = Math.abs(rate);
    for (const slot of slots) {
      const line = this.lines[slot];
      const pending = line.flex - line.flexLaidOut;
      const room = line.flexSign * direction > 0 ? cap - pending : cap + pending;
      if (room < amount) amount = Math.max(0, room);
    }
    if (amount === 0) return 0;
    for (const slot of slots) {
      const line = this.lines[slot];
      line.flex += line.flexSign * direction * amount;
    }
    this.flexDirty = true;
    return direction * amount;
  }
}

/** Live state of a line whose whole length changes without healing. */
function adjustedState(state: number, oldLength: number, newLength: number): number {
  if (state <= 0) return Math.max(state, -newLength);
  if (state >= oldLength) return newLength;
  return Math.min(newLength, Math.max(1, state + newLength - oldLength));
}
