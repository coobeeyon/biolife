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
// Network (width 8, the same weights for every token):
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
// Choosing. The gate output is a chance, not a switch: with p = sigmoid(gate),
// a line flaps with probability p, drawn afresh at every brain step from the
// world's random stream (so a world still replays exactly from its seed).
// Amplitude and rate follow from their outputs directly.
//
// Learning during life. The network runs on working weights: a copy of the
// genome's brain weights made at birth, which the biot changes as it lives;
// its own genome never changes. With learning inherited (the default; see
// reproduction.ts), what a parent has learned by the time it breeds becomes
// its children's brain genes, so learning accumulates down the generations. Learning is REINFORCE with an eligibility
// trace, with energy as the reward:
//
//   reward     r = (energy now - energy at the last brain step) / adult base,
//              not counting energy handed to a litter (giving birth is not a
//              loss);
//   baseline   b, a running average of r (b += 0.01 (r - b));
//   trace      e, one number per weight: e = decay * e + the gradient of the
//              log chance of the gates just drawn (sum over live lines of
//              (gate - p) times the gradient of that line's gate output);
//   update     weights += rate * (r - b) * e.
//
// So when a brain step turns out better than usual, whatever the brain did
// recently (the trace remembers how recently, by the trace decay gene)
// becomes more likely, and less likely when it turns out worse. The gradient
// runs back through the head, the tanh memory, the feed-forward layer,
// attention (softmax, queries, keys, values and the output projection) and
// the embedding, so every weight learns; the memory a token brought into the
// step counts as a fixed input (no backpropagation through time). Each step
// rewards the interval since the last one first, then decides and extends the
// trace. For stability an update is shortened to at most 1% of the weights'
// length, and every weight stays within +-8. The learning rate and trace
// decay are genes (genome.ts); the world setting `learning` turns learning
// off for everyone, as if every learning rate were 0.
//
// Flapping. A line whose gate is on swings between +A and -A degrees
// (A = 10 + 80 sigmoid, rate 1..3 degrees per tick) and gets a single-segment
// thrust kick each time it passes its neutral angle - the only source of
// thrust. When its gate is off, or it is hidden or severed, it relaxes back to
// neutral. Bending is capped at a few degrees per line per tick. The brain
// steps every brainInterval ticks; in between, each line keeps its last gate,
// amplitude and rate and keeps swinging.

import type { Biot } from './biot';
import { Body, segmentBaseAngle } from './body';
import { BRAIN_FEATURES, BRAIN_GENES, BRAIN_HIDDEN, BRAIN_LAYERS, BRAIN_OUTPUTS, BRAIN_WIDTH, BrainGenome, Genome } from './genome';
import { Random } from './random';
import { EYE, SEGMENTS, SLOTS } from './rules';
import { SIGHTS } from './vision';

const F = BRAIN_FEATURES;
const D = BRAIN_WIDTH;
const H = BRAIN_HIDDEN;
const OUT = BRAIN_OUTPUTS;
const IN = F + D;                             // Embed input: features, then memory
const MAX_TOKENS = SLOTS + 1;
const ATTENTION_SCALE = 1 / Math.sqrt(D);
const HEALTH = 9;                             // Line features from here: health, then sight
const SIGHT = HEALTH + 1;
const GLOBAL_FLAG = F - 1;
if (SIGHT + SIGHTS > GLOBAL_FLAG - 1) throw new Error('the line features need room for sight, a spare slot and the global flag');
if (D !== 8) throw new Error('attend() and the fast path of affine() are written out for a brain width of 8');

const BASELINE_RATE = 0.01;                   // b += 0.01 (r - b)
const UPDATE_LIMIT = 0.01;                    // Longest update, as a fraction of the weights' length
const WEIGHT_LIMIT = 8;                       // Every working weight stays within +-8

/** One layer of working weights: views into the brain's flat weight array. */
interface Layer {
  readonly rows: number;
  readonly cols: number;
  readonly weights: Float64Array;             // [rows * cols], row by row
  readonly biases: Float64Array;              // [rows]
  readonly at: number;                        // Where its weights start in the flat array (biases follow)
}

type Layers = { [name in keyof BrainGenome]: Layer };

/** Where each layer starts in a flat weight array: its weights, then its biases, in BRAIN_LAYERS order. */
const LAYER_AT = new Map<keyof BrainGenome, number>();
{
  let at = 0;
  for (const { name, rows, cols } of BRAIN_LAYERS) { LAYER_AT.set(name, at); at += rows * (cols + 1); }
}

/** The genome's brain weights as one flat array, in the order of LAYER_AT. */
export function flattenBrain(brain: BrainGenome, to = new Float64Array(BRAIN_GENES)): Float64Array {
  for (const { name, rows, cols } of BRAIN_LAYERS) {
    const at = LAYER_AT.get(name)!;
    to.set(brain[name].weights, at);
    to.set(brain[name].biases, at + rows * cols);
  }
  return to;
}

/** Writes flat weights (say, a brain's learned working weights) back into a genome's brain. */
export function unflattenBrain(flat: Float64Array, brain: BrainGenome): void {
  for (const { name, rows, cols } of BRAIN_LAYERS) {
    const at = LAYER_AT.get(name)!;
    brain[name].weights.set(flat.subarray(at, at + rows * cols));
    brain[name].biases.set(flat.subarray(at + rows * cols, at + rows * (cols + 1)));
  }
}

function layerViews(flat: Float64Array): Layers {
  const layers = {} as Layers;
  for (const { name, rows, cols } of BRAIN_LAYERS) {
    const at = LAYER_AT.get(name)!;
    layers[name] = { rows, cols, at, weights: flat.subarray(at, at + rows * cols), biases: flat.subarray(at + rows * cols, at + rows * (cols + 1)) };
  }
  return layers;
}

// Scratch shared by every brain: biots think one at a time and nothing here
// outlives a brain step, so neither pass allocates. The forward pass keeps
// what the backward pass needs.
const inputs = new Float64Array(MAX_TOKENS * IN);       // Features and last memory, per token
const tokens = new Float64Array(MAX_TOKENS * D);        // After the embedding
const queries = new Float64Array(MAX_TOKENS * D);
const keys = new Float64Array(MAX_TOKENS * D);
const values = new Float64Array(MAX_TOKENS * D);
const attention = new Float64Array(MAX_TOKENS * MAX_TOKENS);   // Softmax weights, row i for token i
const attended = new Float64Array(MAX_TOKENS * D);
const mixed = new Float64Array(MAX_TOKENS * D);         // After attention and its residual
const hidden = new Float64Array(MAX_TOKENS * H);        // Feed-forward middle, after the ReLU
const fresh = new Float64Array(MAX_TOKENS * D);         // The new memory
const outputs = new Float64Array(MAX_TOKENS * OUT);     // Gate, amplitude, rate outputs per line
const step = new Float64Array(D);

// Scratch of the backward pass: gradients of the log chance of the gates.
const dTokens = new Float64Array(MAX_TOKENS * D);
const dQueries = new Float64Array(MAX_TOKENS * D);
const dKeys = new Float64Array(MAX_TOKENS * D);
const dValues = new Float64Array(MAX_TOKENS * D);
const dAttended = new Float64Array(MAX_TOKENS * D);
const learning = new Uint8Array(MAX_TOKENS);            // Tokens whose gate counts (live lines)
const dOutputs = new Float64Array(OUT);
const dFresh = new Float64Array(D);
const dHidden = new Float64Array(H);
const dMixed = new Float64Array(D);
const dScores = new Float64Array(MAX_TOKENS);

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/**
 * Scaled dot-product attention of every token over all of them:
 * attended[i] = sum over j of softmax_j(q_i . k_j / sqrt(8)) v_j, keeping the
 * softmax weights in row i of attention. Written out for width 8 because it
 * is the brain's innermost loop (count^2 per step).
 */
function attend(count: number): void {
  for (let i = 0; i < count; i++) {
    const qi = i * D;
    const row = i * MAX_TOKENS;
    const q0 = queries[qi] * ATTENTION_SCALE, q1 = queries[qi + 1] * ATTENTION_SCALE;
    const q2 = queries[qi + 2] * ATTENTION_SCALE, q3 = queries[qi + 3] * ATTENTION_SCALE;
    const q4 = queries[qi + 4] * ATTENTION_SCALE, q5 = queries[qi + 5] * ATTENTION_SCALE;
    const q6 = queries[qi + 6] * ATTENTION_SCALE, q7 = queries[qi + 7] * ATTENTION_SCALE;
    let largest = -Infinity;
    for (let j = 0, kj = 0; j < count; j++, kj += D) {
      const score = q0 * keys[kj] + q1 * keys[kj + 1] + q2 * keys[kj + 2] + q3 * keys[kj + 3]
        + q4 * keys[kj + 4] + q5 * keys[kj + 5] + q6 * keys[kj + 6] + q7 * keys[kj + 7];
      attention[row + j] = score;
      if (score > largest) largest = score;
    }
    let total = 0;
    let a0 = 0, a1 = 0, a2 = 0, a3 = 0, a4 = 0, a5 = 0, a6 = 0, a7 = 0;
    for (let j = 0, vj = 0; j < count; j++, vj += D) {
      const w = Math.exp(attention[row + j] - largest);
      attention[row + j] = w;
      total += w;
      a0 += w * values[vj]; a1 += w * values[vj + 1]; a2 += w * values[vj + 2]; a3 += w * values[vj + 3];
      a4 += w * values[vj + 4]; a5 += w * values[vj + 5]; a6 += w * values[vj + 6]; a7 += w * values[vj + 7];
    }
    const norm = 1 / total;
    for (let j = 0; j < count; j++) attention[row + j] *= norm;
    attended[qi] = a0 * norm; attended[qi + 1] = a1 * norm; attended[qi + 2] = a2 * norm; attended[qi + 3] = a3 * norm;
    attended[qi + 4] = a4 * norm; attended[qi + 5] = a5 * norm; attended[qi + 6] = a6 * norm; attended[qi + 7] = a7 * norm;
  }
}

/**
 * Back through attention, for the tokens marked in `learning` (the others'
 * results get no gradient): from dAttended, adds into dQueries, dKeys and
 * dValues. With s_ij = q_i . k_j / sqrt(8) and P_ij its softmax over j:
 * dv_j += P_ij da_i, ds_ij = P_ij (da_i . v_j - sum over j' of P_ij' da_i . v_j'),
 * dq_i += ds_ij k_j / sqrt(8) and dk_j += ds_ij q_i / sqrt(8).
 */
function attendBack(count: number): void {
  for (let i = 0; i < count; i++) {
    if (learning[i] === 0) continue;
    const ai = i * D;
    const row = i * MAX_TOKENS;
    const d0 = dAttended[ai], d1 = dAttended[ai + 1], d2 = dAttended[ai + 2], d3 = dAttended[ai + 3];
    const d4 = dAttended[ai + 4], d5 = dAttended[ai + 5], d6 = dAttended[ai + 6], d7 = dAttended[ai + 7];
    let expected = 0;
    for (let j = 0, vj = 0; j < count; j++, vj += D) {
      const dp = d0 * values[vj] + d1 * values[vj + 1] + d2 * values[vj + 2] + d3 * values[vj + 3]
        + d4 * values[vj + 4] + d5 * values[vj + 5] + d6 * values[vj + 6] + d7 * values[vj + 7];
      dScores[j] = dp;
      expected += attention[row + j] * dp;
    }
    const q0 = queries[ai], q1 = queries[ai + 1], q2 = queries[ai + 2], q3 = queries[ai + 3];
    const q4 = queries[ai + 4], q5 = queries[ai + 5], q6 = queries[ai + 6], q7 = queries[ai + 7];
    let g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0;
    for (let j = 0, kj = 0; j < count; j++, kj += D) {
      const p = attention[row + j];
      const ds = p * (dScores[j] - expected) * ATTENTION_SCALE;
      g0 += ds * keys[kj]; g1 += ds * keys[kj + 1]; g2 += ds * keys[kj + 2]; g3 += ds * keys[kj + 3];
      g4 += ds * keys[kj + 4]; g5 += ds * keys[kj + 5]; g6 += ds * keys[kj + 6]; g7 += ds * keys[kj + 7];
      dKeys[kj] += ds * q0; dKeys[kj + 1] += ds * q1; dKeys[kj + 2] += ds * q2; dKeys[kj + 3] += ds * q3;
      dKeys[kj + 4] += ds * q4; dKeys[kj + 5] += ds * q5; dKeys[kj + 6] += ds * q6; dKeys[kj + 7] += ds * q7;
      dValues[kj] += p * d0; dValues[kj + 1] += p * d1; dValues[kj + 2] += p * d2; dValues[kj + 3] += p * d3;
      dValues[kj + 4] += p * d4; dValues[kj + 5] += p * d5; dValues[kj + 6] += p * d6; dValues[kj + 7] += p * d7;
    }
    dQueries[ai] += g0; dQueries[ai + 1] += g1; dQueries[ai + 2] += g2; dQueries[ai + 3] += g3;
    dQueries[ai + 4] += g4; dQueries[ai + 5] += g5; dQueries[ai + 6] += g6; dQueries[ai + 7] += g7;
  }
}

/** to[toAt..] = layer.weights * from[fromAt..] + layer.biases (8-input layers written out). */
function affine(layer: Layer, from: Float64Array, fromAt: number, to: Float64Array, toAt: number): void {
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

/**
 * Back through affine(): given d = the gradient at its result (d[dAt..]),
 * adds d times the input to the layer's weight gradient, d to its bias
 * gradient (both in `gradient`, at the layer's place), and, if `back` is
 * given, the transposed weights times d to the gradient at its input.
 */
function affineBack(
  layer: Layer, d: Float64Array, dAt: number, from: Float64Array, fromAt: number,
  gradient: Float64Array, back: Float64Array | null, backAt: number,
): void {
  const { rows, cols, weights: w, at } = layer;
  const biasAt = at + rows * cols;
  if (cols === 8) {
    const x0 = from[fromAt], x1 = from[fromAt + 1], x2 = from[fromAt + 2], x3 = from[fromAt + 3];
    const x4 = from[fromAt + 4], x5 = from[fromAt + 5], x6 = from[fromAt + 6], x7 = from[fromAt + 7];
    let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0, b7 = 0;
    for (let row = 0, base = 0; row < rows; row++, base += 8) {
      const g = d[dAt + row];
      if (g === 0) continue;
      gradient[biasAt + row] += g;
      const wAt = at + base;
      gradient[wAt] += g * x0; gradient[wAt + 1] += g * x1; gradient[wAt + 2] += g * x2; gradient[wAt + 3] += g * x3;
      gradient[wAt + 4] += g * x4; gradient[wAt + 5] += g * x5; gradient[wAt + 6] += g * x6; gradient[wAt + 7] += g * x7;
      b0 += g * w[base]; b1 += g * w[base + 1]; b2 += g * w[base + 2]; b3 += g * w[base + 3];
      b4 += g * w[base + 4]; b5 += g * w[base + 5]; b6 += g * w[base + 6]; b7 += g * w[base + 7];
    }
    if (back) {
      back[backAt] += b0; back[backAt + 1] += b1; back[backAt + 2] += b2; back[backAt + 3] += b3;
      back[backAt + 4] += b4; back[backAt + 5] += b5; back[backAt + 6] += b6; back[backAt + 7] += b7;
    }
    return;
  }
  for (let row = 0; row < rows; row++) {
    const g = d[dAt + row];
    if (g === 0) continue;
    gradient[biasAt + row] += g;
    const base = row * cols;
    for (let col = 0; col < cols; col++) gradient[at + base + col] += g * from[fromAt + col];
    if (back) for (let col = 0; col < cols; col++) back[backAt + col] += g * w[base + col];
  }
}

/** Whatever lets a biot look around and draw its chances: the world, or nothing. */
export interface Surroundings {
  look?(viewer: Biot): void;
  /** The random stream gates are drawn from; without one a brain uses its own, seeded by the biot's id. */
  readonly random?: Random;
}

export class Brain {
  /** Built line slots, in order; token i is line slots[i], the last token is global. */
  readonly slots: Int16Array;
  readonly lineCount: number;
  /** Per-token memory (tanh of the last result), [tokens * 8]. */
  readonly memory: Float64Array;

  // Per line: the last decision and the swing in progress.
  readonly gate: Uint8Array;
  /** Chance the gate was on at the last brain step, sigmoid of the gate output. */
  readonly gateChance: Float64Array;
  readonly amplitude: Float64Array;
  readonly rate: Uint8Array;
  readonly progress: Float64Array;   // Degrees bent from neutral by flapping
  readonly rising: Uint8Array;

  /** Line type of each line token, and the token indices of the eye lines. */
  readonly lineTypes: Uint8Array;
  readonly eyeTokens: Int16Array;
  /** Per line: what it saw at the last brain step (leaf, threat, mate nearness), [lines * 3]. */
  readonly sight: Float64Array;

  // Learning: working weights (flat, in the order of LAYER_AT), the weights
  // they started from at birth, and the eligibility trace.
  readonly weights: Float64Array;
  readonly startWeights: Float64Array;
  readonly trace: Float64Array;
  readonly learningRate: number;
  readonly traceDecay: number;
  /** Reward of the last interval between brain steps, and the running average of rewards. */
  reward = 0;
  baseline = 0;
  /** Brain steps that have been rewarded so far. */
  rewardedSteps = 0;

  private readonly layers: Layers;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;
  private readonly lineArrays: number[][];   // [slot] per line, for Body.flexLines
  private clock = 0;
  private lastEnergy = NaN;                  // Energy (litters counted back in) at the last brain step
  private ownRandom: Random | null = null;

  /** Lines that flapped this tick (gate on and able to move). */
  flapping = 0;

  /**
   * startWeights, if given, are flat working weights to start from instead
   * of the genome's (say, a mother's learned weights).
   */
  constructor(genome: Genome, body: Body, startWeights?: Float64Array) {
    const lines = body.builtSlots.length;
    this.lineCount = lines;
    this.slots = Int16Array.from(body.builtSlots);
    this.memory = new Float64Array((lines + 1) * D);
    this.gate = new Uint8Array(lines);
    this.gateChance = new Float64Array(lines);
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

    this.startWeights = startWeights ? Float64Array.from(startWeights) : flattenBrain(genome.brain);
    this.weights = Float64Array.from(this.startWeights);
    this.trace = new Float64Array(BRAIN_GENES);
    this.layers = layerViews(this.weights);
    this.learningRate = genome.learningRate;
    this.traceDecay = genome.traceDecay;
  }

  /**
   * Called once per tick: a brain step every brainInterval ticks (eyes look
   * first, if there is a world to look at; the interval since the last step
   * is rewarded; then the brain decides), then every line swings.
   */
  think(biot: Biot, surroundings?: Surroundings): void {
    if (this.clock++ % biot.settings.brainInterval === 0) {
      if (this.eyeTokens.length > 0) {
        if (surroundings?.look) surroundings.look(biot);
        else this.sight.fill(0);
      }
      const energy = biot.energy + biot.givenToYoung;
      if (!Number.isNaN(this.lastEnergy)) this.reinforce((energy - this.lastEnergy) / biot.adultBase, biot.settings.learning);
      this.lastEnergy = energy;
      const random = surroundings?.random ?? (this.ownRandom ??= new Random(biot.id));
      this.decide(biot, random, biot.settings.learning);
    }
    let flapping = 0;
    for (let i = 0; i < this.lineCount; i++) if (this.flap(biot, i)) flapping++;
    this.flapping = flapping;
  }

  /**
   * Rewards what the brain has been doing: weights += rate * (r - b) * trace,
   * shortened to at most 1% of the weights' length and kept within +-8; then
   * the baseline moves towards r. With learn false only the reward and
   * baseline are kept up.
   */
  reinforce(reward: number, learn = true): void {
    const advantage = reward - this.baseline;
    this.reward = reward;
    this.baseline += BASELINE_RATE * advantage;
    this.rewardedSteps++;
    const scale = this.learningRate * advantage;
    if (!learn || scale === 0) return;
    const weights = this.weights, trace = this.trace;
    let traceSquared = 0, weightsSquared = 0;
    for (let i = 0; i < BRAIN_GENES; i++) { traceSquared += trace[i] * trace[i]; weightsSquared += weights[i] * weights[i]; }
    const length = Math.abs(scale) * Math.sqrt(traceSquared);
    if (length === 0) return;
    const limit = UPDATE_LIMIT * Math.sqrt(weightsSquared);
    const step = length > limit ? (scale * limit) / length : scale;
    for (let i = 0; i < BRAIN_GENES; i++) {
      const w = weights[i] + step * trace[i];
      weights[i] = w > WEIGHT_LIMIT ? WEIGHT_LIMIT : w < -WEIGHT_LIMIT ? -WEIGHT_LIMIT : w;
    }
  }

  /**
   * One brain step: a forward pass, gates drawn from their chances, new
   * memory; and, when learning, trace = decay * trace + the gradient of the
   * log chance of the gates drawn.
   */
  decide(biot: Biot, random: Random, learn = true): void {
    this.forward(biot);
    for (let t = 0; t < this.lineCount; t++) {
      const at = t * OUT;
      const chance = sigmoid(outputs[at]);
      this.gateChance[t] = chance;
      this.gate[t] = random.real() < chance ? 1 : 0;
      this.amplitude[t] = 10 + 80 * sigmoid(outputs[at + 1]);
      this.rate[t] = 1 + Math.round(2 * sigmoid(outputs[at + 2]));
    }
    if (learn) {
      const trace = this.trace, decay = this.traceDecay;
      for (let i = 0; i < BRAIN_GENES; i++) trace[i] *= decay;
      this.backward(biot, this.gate, trace);
    }
    this.memory.set(fresh.subarray(0, (this.lineCount + 1) * D));
  }

  /**
   * Log chance of these gates, sum over live lines of log p (gate on) or
   * log (1 - p) (gate off), from the brain's present memory and weights.
   * Changes nothing but scratch.
   */
  logChance(biot: Biot, gates: ArrayLike<number>): number {
    this.forward(biot);
    let total = 0;
    for (let t = 0; t < this.lineCount; t++) {
      if (!biot.present(this.slots[t])) continue;
      const chance = sigmoid(outputs[t * OUT]);
      total += Math.log(gates[t] ? chance : 1 - chance);
    }
    return total;
  }

  /** Adds the gradient of logChance(biot, gates) with respect to the flat weights into `gradient`. */
  logChanceGradient(biot: Biot, gates: ArrayLike<number>, gradient: Float64Array): void {
    this.forward(biot);
    this.backward(biot, gates, gradient);
  }

  /** How far learning has moved the weights: |weights - start| / |start|. */
  learnedChange(): number {
    let moved = 0, start = 0;
    for (let i = 0; i < BRAIN_GENES; i++) {
      const d = this.weights[i] - this.startWeights[i];
      moved += d * d;
      start += this.startWeights[i] * this.startWeights[i];
    }
    return start > 0 ? Math.sqrt(moved / start) : 0;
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

  /**
   * The forward pass, from the present memory: fills the scratch arrays,
   * the new memory in `fresh` and every line's outputs; memory is untouched.
   */
  private forward(biot: Biot): void {
    const layers = this.layers;
    const count = this.lineCount + 1;
    const memory = this.memory;
    this.sense(biot);
    for (let t = 0; t < count; t++) {
      for (let k = 0; k < D; k++) inputs[t * IN + F + k] = memory[t * D + k];
      affine(layers.embed, inputs, t * IN, tokens, t * D);
    }
    for (let t = 0; t < count; t++) {
      affine(layers.query, tokens, t * D, queries, t * D);
      affine(layers.key, tokens, t * D, keys, t * D);
      affine(layers.value, tokens, t * D, values, t * D);
    }

    attend(count);

    for (let t = 0; t < count; t++) {
      const at = t * D, hiddenAt = t * H;
      affine(layers.mix, attended, at, step, 0);
      for (let k = 0; k < D; k++) mixed[at + k] = tokens[at + k] + step[k];
      affine(layers.expand, mixed, at, hidden, hiddenAt);
      for (let k = hiddenAt; k < hiddenAt + H; k++) if (hidden[k] < 0) hidden[k] = 0;
      affine(layers.contract, hidden, hiddenAt, step, 0);
      for (let k = 0; k < D; k++) fresh[at + k] = Math.tanh(mixed[at + k] + step[k]);
      if (t === this.lineCount) continue;            // The global token's output is unused
      affine(layers.head, fresh, at, outputs, t * OUT);
    }
  }

  /**
   * The backward pass after forward(): adds into `gradient` the gradient of
   * the log chance of `gates` over live lines. A line's gate output gets
   * (gate - p); that runs back through the head, tanh, the feed-forward layer
   * and the attention projection of that line's token, then through
   * attention to every token's query, key and value, and on to the embedding.
   * The global token's own result is unused, so it is reached only as a key
   * and value. The memory brought in is a fixed input.
   */
  private backward(biot: Biot, gates: ArrayLike<number>, gradient: Float64Array): void {
    const layers = this.layers;
    const count = this.lineCount + 1;
    const used = count * D;
    dTokens.fill(0, 0, used);
    dQueries.fill(0, 0, used);
    dKeys.fill(0, 0, used);
    dValues.fill(0, 0, used);
    learning.fill(0, 0, count);
    let any = false;

    for (let t = 0; t < this.lineCount; t++) {
      if (!biot.present(this.slots[t])) continue;
      const at = t * D, hiddenAt = t * H;
      dOutputs[0] = (gates[t] ? 1 : 0) - sigmoid(outputs[t * OUT]);
      if (dOutputs[0] === 0) continue;
      learning[t] = 1;
      any = true;
      dFresh.fill(0);
      affineBack(layers.head, dOutputs, 0, fresh, at, gradient, dFresh, 0);
      for (let k = 0; k < D; k++) { const m = fresh[at + k]; dFresh[k] *= 1 - m * m; }   // Now at tanh's input
      dHidden.fill(0);
      affineBack(layers.contract, dFresh, 0, hidden, hiddenAt, gradient, dHidden, 0);
      for (let k = 0; k < H; k++) if (hidden[hiddenAt + k] <= 0) dHidden[k] = 0;
      dMixed.set(dFresh);                                                               // The residual
      affineBack(layers.expand, dHidden, 0, mixed, at, gradient, dMixed, 0);
      dAttended.fill(0, at, at + D);
      affineBack(layers.mix, dMixed, 0, attended, at, gradient, dAttended, at);
      for (let k = 0; k < D; k++) dTokens[at + k] += dMixed[k];                         // The residual
    }
    if (!any) return;

    attendBack(count);

    for (let t = 0; t < count; t++) {
      const at = t * D;
      affineBack(layers.query, dQueries, at, tokens, at, gradient, dTokens, at);
      affineBack(layers.key, dKeys, at, tokens, at, gradient, dTokens, at);
      affineBack(layers.value, dValues, at, tokens, at, gradient, dTokens, at);
      affineBack(layers.embed, dTokens, at, inputs, t * IN, gradient, null, 0);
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
