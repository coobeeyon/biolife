// The brain: a tiny transformer that decides, line by line, when and how to
// flap.
//
// Tokens. Every built line of the body is one token, including lines not yet
// revealed and lines that are severed (their health says so), plus one global
// token for the whole biot. Each token is described by 15 numbers:
//
//   line:   line type (one-hot: leaf, shield, mouth, tooth, eye, injector),
//           cos and sin of the line's base direction in the body's own frame,
//           segment / 10, health (live length / length, 0 if hidden or
//           severed), sight (three nearnesses: leaf, threat, mate; see
//           vision.ts; 0 for lines that are not eyes), a spare 0 and the
//           global flag 0;
//   global: energy / adult base (0..3), age / lifespan (0..1), male,
//           touching, sick, injured, adult (each 0 or 1), seven spare zeros
//           and the global flag 1.
//
// The spare zeros leave room for new senses without changing the genome.
// Eyes look only on brain steps, just before the forward pass.
//
// Network (width 8, weights from the genome, the same for every token):
//
//   x = embed(features, memory)            memory: the token's last result
//   x = x + mix(attention(x))              one head over this biot's tokens
//   x = x + contract(relu(expand(x)))      feed-forward 8 -> 16 -> 8
//   memory = tanh(x)
//   gate, amplitude, rate = head(memory)   for line tokens only
//
// Attention is scaled dot-product: each token's query is compared with every
// token's key, the scores are softmaxed, and the token takes that blend of
// values. So a line knows what the rest of the body is and what it was doing.
// Memory starts at zero at birth and carries each token's state forward.
//
// Flapping. A line whose gate is above zero swings between +A and -A degrees
// (A = 10 + 80 sigmoid, rate 1..3 degrees per tick) and gets a single-segment
// thrust kick each time it passes its neutral angle - the only source of
// thrust. When its gate is off, or it is hidden or severed, it relaxes back to
// neutral. Bending is capped at a few degrees per line per tick. The brain
// steps every brainInterval ticks; in between, each line keeps its last gate,
// amplitude and rate and keeps swinging.

import type { Biot } from './biot';
import { Body, segmentBaseAngle } from './body';
import { BRAIN_FEATURES, BRAIN_HIDDEN, BRAIN_OUTPUTS, BRAIN_WIDTH, BrainLayer, Genome } from './genome';
import { EYE, SEGMENTS, SLOTS } from './rules';
import { SIGHTS } from './vision';

const F = BRAIN_FEATURES;
const D = BRAIN_WIDTH;
const IN = F + D;                             // Embed input: features, then memory
const MAX_TOKENS = SLOTS + 1;
const ATTENTION_SCALE = 1 / Math.sqrt(D);
const HEALTH = 9;                             // Line features from here: health, then sight
const SIGHT = HEALTH + 1;
const GLOBAL_FLAG = F - 1;
if (SIGHT + SIGHTS > GLOBAL_FLAG - 1) throw new Error('the line features need room for sight, a spare slot and the global flag');
if (D !== 8) throw new Error('attend() and the fast path of affine() are written out for a brain width of 8');

// Scratch shared by every brain: biots think one at a time and nothing here
// outlives a brain step, so the forward pass never allocates.
const inputs = new Float64Array(MAX_TOKENS * IN);
const tokens = new Float64Array(MAX_TOKENS * D);
const queries = new Float64Array(MAX_TOKENS * D);
const keys = new Float64Array(MAX_TOKENS * D);
const values = new Float64Array(MAX_TOKENS * D);
const attended = new Float64Array(MAX_TOKENS * D);
const weights = new Float64Array(MAX_TOKENS);
const step = new Float64Array(D);
const hidden = new Float64Array(BRAIN_HIDDEN);
const outputs = new Float64Array(BRAIN_OUTPUTS);

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/**
 * Scaled dot-product attention of every token over all of them:
 * attended[i] = sum over j of softmax_j(q_i . k_j / sqrt(8)) v_j. Written out
 * for width 8 because it is the brain's innermost loop (count^2 per step).
 */
function attend(count: number): void {
  for (let i = 0; i < count; i++) {
    const qi = i * D;
    const q0 = queries[qi] * ATTENTION_SCALE, q1 = queries[qi + 1] * ATTENTION_SCALE;
    const q2 = queries[qi + 2] * ATTENTION_SCALE, q3 = queries[qi + 3] * ATTENTION_SCALE;
    const q4 = queries[qi + 4] * ATTENTION_SCALE, q5 = queries[qi + 5] * ATTENTION_SCALE;
    const q6 = queries[qi + 6] * ATTENTION_SCALE, q7 = queries[qi + 7] * ATTENTION_SCALE;
    let largest = -Infinity;
    for (let j = 0, kj = 0; j < count; j++, kj += D) {
      const score = q0 * keys[kj] + q1 * keys[kj + 1] + q2 * keys[kj + 2] + q3 * keys[kj + 3]
        + q4 * keys[kj + 4] + q5 * keys[kj + 5] + q6 * keys[kj + 6] + q7 * keys[kj + 7];
      weights[j] = score;
      if (score > largest) largest = score;
    }
    let total = 0;
    let a0 = 0, a1 = 0, a2 = 0, a3 = 0, a4 = 0, a5 = 0, a6 = 0, a7 = 0;
    for (let j = 0, vj = 0; j < count; j++, vj += D) {
      const w = Math.exp(weights[j] - largest);
      total += w;
      a0 += w * values[vj]; a1 += w * values[vj + 1]; a2 += w * values[vj + 2]; a3 += w * values[vj + 3];
      a4 += w * values[vj + 4]; a5 += w * values[vj + 5]; a6 += w * values[vj + 6]; a7 += w * values[vj + 7];
    }
    const norm = 1 / total;
    attended[qi] = a0 * norm; attended[qi + 1] = a1 * norm; attended[qi + 2] = a2 * norm; attended[qi + 3] = a3 * norm;
    attended[qi + 4] = a4 * norm; attended[qi + 5] = a5 * norm; attended[qi + 6] = a6 * norm; attended[qi + 7] = a7 * norm;
  }
}

/** to[toAt..] = layer.weights * from[fromAt..] + layer.biases (8-input layers written out). */
function affine(layer: BrainLayer, from: Float64Array, fromAt: number, to: Float64Array, toAt: number): void {
  const { rows, cols, weights: w, biases } = layer;
  if (cols === 8) {
    const x0 = from[fromAt], x1 = from[fromAt + 1], x2 = from[fromAt + 2], x3 = from[fromAt + 3];
    const x4 = from[fromAt + 4], x5 = from[fromAt + 5], x6 = from[fromAt + 6], x7 = from[fromAt + 7];
    for (let row = 0, base = 0; row < rows; row++, base += 8) {
      to[toAt + row] = biases[row] + w[base] * x0 + w[base + 1] * x1 + w[base + 2] * x2 + w[base + 3] * x3
        + w[base + 4] * x4 + w[base + 5] * x5 + w[base + 6] * x6 + w[base + 7] * x7;
    }
    return;
  }
  for (let row = 0; row < rows; row++) {
    let sum = biases[row];
    const base = row * cols;
    for (let col = 0; col < cols; col++) sum += w[base + col] * from[fromAt + col];
    to[toAt + row] = sum;
  }
}

/** Whatever lets a biot look around: the world, or nothing (then eyes see nothing). */
export interface Surroundings {
  look?(viewer: Biot): void;
}

export class Brain {
  /** Built line slots, in order; token i is line slots[i], the last token is global. */
  readonly slots: Int16Array;
  readonly lineCount: number;
  /** Per-token memory (tanh of the last result), [tokens * 8]. */
  readonly memory: Float64Array;

  // Per line: the last decision and the swing in progress.
  readonly gate: Uint8Array;
  readonly amplitude: Float64Array;
  readonly rate: Uint8Array;
  readonly progress: Float64Array;   // Degrees bent from neutral by flapping
  readonly rising: Uint8Array;

  /** Line type of each line token, and the token indices of the eye lines. */
  readonly lineTypes: Uint8Array;
  readonly eyeTokens: Int16Array;
  /** Per line: what it saw at the last brain step (leaf, threat, mate nearness), [lines * 3]. */
  readonly sight: Float64Array;

  private readonly genome: Genome;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly lineArrays: number[][];   // [slot] per line, for Body.flexLines
  private clock = 0;

  /** Lines that flapped this tick (gate on and able to move). */
  flapping = 0;

  constructor(genome: Genome, body: Body) {
    this.genome = genome;
    const lines = body.builtSlots.length;
    this.lineCount = lines;
    this.slots = Int16Array.from(body.builtSlots);
    this.memory = new Float64Array((lines + 1) * D);
    this.gate = new Uint8Array(lines);
    this.amplitude = new Float64Array(lines);
    this.rate = new Uint8Array(lines);
    this.progress = new Float64Array(lines);
    this.rising = new Uint8Array(lines).fill(1);
    this.lineTypes = new Uint8Array(lines);
    this.cos = new Float64Array(lines);
    this.sin = new Float64Array(lines);
    this.sight = new Float64Array(lines * SIGHTS);
    this.lineArrays = [];
    const eyes: number[] = [];
    for (let i = 0; i < lines; i++) {
      const line = body.lines[this.slots[i]];
      const angle = (segmentBaseAngle(genome, line.limb, line.segment) * Math.PI) / 180;
      this.lineTypes[i] = line.type;
      this.cos[i] = Math.cos(angle);
      this.sin[i] = Math.sin(angle);
      this.lineArrays.push([line.slot]);
      if (line.type === EYE) eyes.push(i);
    }
    this.eyeTokens = Int16Array.from(eyes);
  }

  /**
   * Called once per tick: a brain step every brainInterval ticks (eyes look
   * first, if there is a world to look at), then every line swings.
   */
  think(biot: Biot, surroundings?: Surroundings): void {
    if (this.clock++ % biot.settings.brainInterval === 0) {
      if (this.eyeTokens.length > 0) {
        if (surroundings?.look) surroundings.look(biot);
        else this.sight.fill(0);
      }
      this.decide(biot);
    }
    let flapping = 0;
    for (let i = 0; i < this.lineCount; i++) if (this.flap(biot, i)) flapping++;
    this.flapping = flapping;
  }

  /** The features of every token, written into the shared input rows. */
  private sense(biot: Biot): void {
    const lines = biot.body.lines;
    for (let i = 0; i < this.lineCount; i++) {
      const at = i * IN;
      inputs.fill(0, at, at + F);
      const line = lines[this.slots[i]];
      inputs[at + this.lineTypes[i]] = 1;
      inputs[at + 6] = this.cos[i];
      inputs[at + 7] = this.sin[i];
      inputs[at + 8] = line.segment / SEGMENTS;
      inputs[at + HEALTH] = biot.present(line.slot) ? Math.min(1, Math.max(0, line.state / line.length)) : 0;
      for (let kind = 0; kind < SIGHTS; kind++) inputs[at + SIGHT + kind] = this.sight[i * SIGHTS + kind];
    }
    const at = this.lineCount * IN;
    inputs.fill(0, at, at + F);
    inputs[at] = Math.min(3, Math.max(0, biot.energy / biot.adultBase));
    inputs[at + 1] = Math.min(1, Math.max(0, biot.age / biot.lifespan));
    inputs[at + 2] = biot.male ? 1 : 0;
    inputs[at + 3] = biot.touching ? 1 : 0;
    inputs[at + 4] = biot.sick > 0 ? 1 : 0;
    inputs[at + 5] = biot.injured ? 1 : 0;
    inputs[at + 6] = biot.adult ? 1 : 0;
    inputs[at + GLOBAL_FLAG] = 1;
  }

  /** One forward pass: new memory for every token and a new decision for every line. */
  private decide(biot: Biot): void {
    const brain = this.genome.brain;
    const count = this.lineCount + 1;
    const memory = this.memory;
    this.sense(biot);
    for (let t = 0; t < count; t++) {
      for (let k = 0; k < D; k++) inputs[t * IN + F + k] = memory[t * D + k];
      affine(brain.embed, inputs, t * IN, tokens, t * D);
    }
    for (let t = 0; t < count; t++) {
      affine(brain.query, tokens, t * D, queries, t * D);
      affine(brain.key, tokens, t * D, keys, t * D);
      affine(brain.value, tokens, t * D, values, t * D);
    }

    attend(count);

    for (let t = 0; t < count; t++) {
      const at = t * D;
      affine(brain.mix, attended, at, step, 0);
      for (let k = 0; k < D; k++) tokens[at + k] += step[k];
      affine(brain.expand, tokens, at, hidden, 0);
      for (let k = 0; k < BRAIN_HIDDEN; k++) if (hidden[k] < 0) hidden[k] = 0;
      affine(brain.contract, hidden, 0, step, 0);
      for (let k = 0; k < D; k++) memory[at + k] = Math.tanh(tokens[at + k] + step[k]);
      if (t === this.lineCount) continue;            // The global token's output is unused
      affine(brain.head, memory, at, outputs, 0);
      this.gate[t] = outputs[0] > 0 ? 1 : 0;
      this.amplitude[t] = 10 + 80 * sigmoid(outputs[1]);
      this.rate[t] = 1 + Math.round(2 * sigmoid(outputs[2]));
    }
  }

  /**
   * One line's swing: while the gate is on, from +A to -A and back, kicking
   * each time it passes neutral; while off (or if the line is hidden or
   * severed), relax towards neutral. Returns true if the line is flapping.
   */
  private flap(biot: Biot, i: number): boolean {
    const body = biot.body;
    const cap = biot.settings.maxFlexPerTick;
    const lines = this.lineArrays[i];
    const rate = this.rate[i];
    let progress = this.progress[i];
    if (this.gate[i] === 0 || !biot.present(this.slots[i])) {
      if (progress > 0) this.progress[i] = progress + body.flexLines(lines, -Math.min(rate, progress), cap);
      else if (progress < 0) this.progress[i] = progress + body.flexLines(lines, Math.min(rate, -progress), cap);
      return false;
    }
    const amplitude = this.amplitude[i];
    let kick: boolean;
    if (this.rising[i] === 1) {
      const wasNegative = progress < 0;
      if (progress < amplitude) progress += body.flexLines(lines, Math.min(rate, amplitude - progress), cap);
      if (progress >= amplitude) this.rising[i] = 0;
      kick = wasNegative && progress >= 0;
    } else {
      const wasPositive = progress > 0;
      if (progress > -amplitude) progress += body.flexLines(lines, -Math.min(rate, progress + amplitude), cap);
      if (progress <= -amplitude) this.rising[i] = 1;
      kick = wasPositive && progress <= 0;
    }
    this.progress[i] = progress;
    if (kick) biot.flapKick(this.slots[i], 1, 1);
    return true;
  }
}
