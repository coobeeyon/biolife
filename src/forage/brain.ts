// A forage creature's brain: a tiny transformer over the creature's tokens,
// of the same family as the biots brain (src/biots/brain.ts), that sets the
// thrust of every fin every tick.
//
// Tokens. One per row of encodeTokens (controller.ts): one per part, in body
// order, one per eye ray, and one global row, each TOKEN_FEATURES numbers.
// The network does not know the body in advance; it reads it from the part
// rows, so the same weights drive any body and their number is fixed.
//
// Network (width d, 8 by default; the same weights for every token):
//
//   x = embed(features, memory)            memory: the token's last result
//   x = x + mix(attention(x))              one head over this creature's tokens
//   x = x + contract(relu(expand(x)))      feed-forward d -> 2d -> d
//   memory = tanh(x)
//   o = head(memory)                       one number per token
//
// Attention is scaled dot-product: each token's query is compared with every
// token's key, the scores are softmaxed, and the token takes that blend of
// values. So a fin's token can gather what the rays see, and the rays' and
// parts' memories carry what happened on earlier ticks. Memory starts at zero
// when the creature is born.
//
// Output. A fin's thrust is u = sigmoid(o), 0..1; other tokens' outputs are
// not used. Nothing is drawn at random: the same weights, body and world give
// the same run. The brain thinks every thinkEvery ticks (1 by default) and
// holds its thrusts in between.
//
// Sense gain. With senseGain g, what each ray saw (its hit-class one-hot and
// nearness) is multiplied by g in the input rows before the embedding; the
// rest of the rows are as encodeTokens writes them. Training found it needed:
// with g = 1 a random brain's fin outputs move by about 0.01 (in sigmoid
// input) when a pellet comes into view, because a fin's token hears of it only
// as one of ~29 tokens averaged by attention, and CMA-ES settled on a blind
// circling gait; trained with g = 10 it learned to use its eyes (see
// training/README.md). A trained brain must run with the gain it was trained
// with (saved beside its weights).
//
// Weights are one flat Float64Array, layer by layer in BRAIN_LAYER_NAMES
// order, each layer's weights row by row and then its biases (as in the biots
// brain). Random weights are normal with standard deviation 1/sqrt(fan-in)
// (sqrt(2/fan-in) before the ReLU); biases uniform within +-1/sqrt(fan-in).

import { Random } from '../biots/random';
import { Controller, ControllerInput, ROW, TOKEN_FEATURES, encodeTokens, tokenRows } from './controller';
import { FIN } from './rules';

/** The default width of a token inside the network. */
export const BRAIN_WIDTH = 8;

export const BRAIN_LAYER_NAMES = ['embed', 'query', 'key', 'value', 'mix', 'expand', 'contract', 'head'] as const;
export type BrainLayerName = typeof BRAIN_LAYER_NAMES[number];

export interface BrainLayerShape {
  readonly name: BrainLayerName;
  readonly rows: number;
  readonly cols: number;
  readonly at: number;                        // Where its weights start in the flat array (biases follow)
  readonly std: number;                       // Spread of random weights
}

export interface BrainShape {
  readonly width: number;
  readonly hidden: number;
  readonly layers: Readonly<Record<BrainLayerName, BrainLayerShape>>;
  /** Number of weights and biases in all. */
  readonly genes: number;
}

/** The layers of a brain of this width, and where each sits in the flat weights. */
export function brainShape(width = BRAIN_WIDTH): BrainShape {
  const hidden = 2 * width;
  const sizes: Record<BrainLayerName, [number, number, boolean]> = {
    embed: [width, TOKEN_FEATURES + width, false],
    query: [width, width, false],
    key: [width, width, false],
    value: [width, width, false],
    mix: [width, width, false],
    expand: [hidden, width, true],
    contract: [width, hidden, false],
    head: [1, width, false],
  };
  const layers = {} as Record<BrainLayerName, BrainLayerShape>;
  let at = 0;
  for (const name of BRAIN_LAYER_NAMES) {
    const [rows, cols, relu] = sizes[name];
    layers[name] = { name, rows, cols, at, std: Math.sqrt((relu ? 2 : 1) / cols) };
    at += rows * (cols + 1);
  }
  return { width, hidden, layers, genes: at };
}

/** Number of weights of a default-width brain. */
export const BRAIN_GENES = brainShape().genes;

/** Fresh random weights for a brain of this width. */
export function randomBrainWeights(random: Random, width = BRAIN_WIDTH): Float64Array {
  const shape = brainShape(width);
  const weights = new Float64Array(shape.genes);
  for (const name of BRAIN_LAYER_NAMES) {
    const { rows, cols, at, std } = shape.layers[name];
    for (let i = 0; i < rows * cols; i++) weights[at + i] = std * random.normal();
    const spread = 1 / Math.sqrt(cols);
    for (let i = 0; i < rows; i++) weights[at + rows * cols + i] = spread * (2 * random.real() - 1);
  }
  return weights;
}

/** Where the head's bias sits: adding to it raises every fin's thrust. */
export function headBiasIndex(width = BRAIN_WIDTH): number {
  const { at, rows, cols } = brainShape(width).layers.head;
  return at + rows * cols;
}

/** The width of a brain from its number of weights (throws if no width fits). */
export function widthForGenes(genes: number): number {
  for (let width = 1; width <= 64; width++) if (brainShape(width).genes === genes) return width;
  throw new Error(`no brain width has ${genes} weights`);
}

/** to[toAt..] = W from[fromAt..] + b, for a layer of the flat weights. */
function affine(weights: Float64Array, layer: BrainLayerShape, from: Float64Array, fromAt: number, to: Float64Array, toAt: number): void {
  const { rows, cols, at } = layer;
  const biasAt = at + rows * cols;
  for (let row = 0, w = at; row < rows; row++) {
    let sum = weights[biasAt + row];
    for (let col = 0; col < cols; col++, w++) sum += weights[w] * from[fromAt + col];
    to[toAt + row] = sum;
  }
}

export interface BrainOptions {
  /** Think every this many ticks, holding the thrusts in between (default 1). */
  thinkEvery?: number;
  /** Multiplies what each ray saw (its hit class one-hot and nearness) in the input rows (default 1). */
  senseGain?: number;
  name?: string;
}

export class BrainController implements Controller {
  readonly name: string;
  readonly weights: Float64Array;
  readonly shape: BrainShape;
  readonly thinkEvery: number;
  readonly senseGain: number;
  /** Per-token memory, [tokens * width]; sized when the brain first sees its body. */
  memory = new Float64Array(0);
  /** The last thrust it chose per part token (0 for parts that are not fins). */
  held = new Float64Array(0);
  private rows = 0;
  private parts = 0;
  private clock = 0;

  // Scratch, sized with the memory. Nothing is allocated after the first tick.
  private features = new Float64Array(0);
  private tokens = new Float64Array(0);
  private queries = new Float64Array(0);
  private keys = new Float64Array(0);
  private values = new Float64Array(0);
  private attended = new Float64Array(0);
  private scores = new Float64Array(0);
  private hidden = new Float64Array(0);
  private step = new Float64Array(0);
  private output = new Float64Array(1);

  constructor(weights: Float64Array, options: BrainOptions = {}) {
    this.shape = brainShape(widthForGenes(weights.length));
    this.weights = weights;
    this.thinkEvery = Math.max(1, Math.round(options.thinkEvery ?? 1));
    this.senseGain = options.senseGain ?? 1;
    this.name = options.name ?? 'brain';
  }

  /** Sizes memory and scratch for this many token rows, memory at zero. */
  private fit(rows: number, parts: number): void {
    const { width: d, hidden: h } = this.shape;
    this.rows = rows;
    this.parts = parts;
    this.memory = new Float64Array(rows * d);
    this.held = new Float64Array(parts);
    this.features = new Float64Array(rows * TOKEN_FEATURES);
    this.tokens = new Float64Array(rows * d);
    this.queries = new Float64Array(rows * d);
    this.keys = new Float64Array(rows * d);
    this.values = new Float64Array(rows * d);
    this.attended = new Float64Array(rows * d);
    this.scores = new Float64Array(rows);
    this.hidden = new Float64Array(h);
    this.step = new Float64Array(d);
  }

  act(input: ControllerInput, thrust: Float64Array): void {
    const rows = tokenRows(input);
    if (rows !== this.rows || input.tokens.length !== this.parts) this.fit(rows, input.tokens.length);
    if (this.clock++ % this.thinkEvery === 0) this.think(input);
    thrust.set(this.held);
  }

  /** One forward pass: new memory for every token, and a thrust for every fin. */
  private think(input: ControllerInput): void {
    const { weights, features, tokens, queries, keys, values, attended, scores, hidden, step, memory, held } = this;
    const { width: d, hidden: h, layers } = this.shape;
    const rows = encodeTokens(input, features);
    const F = TOKEN_FEATURES;
    if (this.senseGain !== 1) {
      const gain = this.senseGain;
      for (let t = input.tokens.length, at = t * F; t < input.tokens.length + input.rays.length; t++, at += F) {
        for (let k = ROW.hit; k <= ROW.nearness; k++) features[at + k] *= gain;
      }
    }
    const scale = 1 / Math.sqrt(d);

    // Embed [features, memory] -> d, then queries, keys and values.
    const embed = layers.embed;
    for (let t = 0; t < rows; t++) {
      const fAt = t * F, mAt = t * d;
      for (let row = 0; row < d; row++) {
        const w = embed.at + row * embed.cols;
        let sum = weights[embed.at + embed.rows * embed.cols + row];
        for (let k = 0; k < F; k++) sum += weights[w + k] * features[fAt + k];
        for (let k = 0; k < d; k++) sum += weights[w + F + k] * memory[mAt + k];
        tokens[mAt + row] = sum;
      }
      affine(weights, layers.query, tokens, mAt, queries, mAt);
      affine(weights, layers.key, tokens, mAt, keys, mAt);
      affine(weights, layers.value, tokens, mAt, values, mAt);
    }

    // Single-head attention of every token over all of them.
    for (let i = 0; i < rows; i++) {
      const qAt = i * d;
      let largest = -Infinity;
      for (let j = 0; j < rows; j++) {
        const kAt = j * d;
        let score = 0;
        for (let k = 0; k < d; k++) score += queries[qAt + k] * keys[kAt + k];
        score *= scale;
        scores[j] = score;
        if (score > largest) largest = score;
      }
      let total = 0;
      for (let k = 0; k < d; k++) attended[qAt + k] = 0;
      for (let j = 0; j < rows; j++) {
        const p = Math.exp(scores[j] - largest);
        total += p;
        const vAt = j * d;
        for (let k = 0; k < d; k++) attended[qAt + k] += p * values[vAt + k];
      }
      for (let k = 0; k < d; k++) attended[qAt + k] /= total;
    }

    // Mix and residual, feed-forward and residual, tanh into memory; fins read the head.
    const output = this.output;
    for (let t = 0; t < rows; t++) {
      const at = t * d;
      affine(weights, layers.mix, attended, at, step, 0);
      for (let k = 0; k < d; k++) tokens[at + k] += step[k];
      affine(weights, layers.expand, tokens, at, hidden, 0);
      for (let k = 0; k < h; k++) if (hidden[k] < 0) hidden[k] = 0;
      affine(weights, layers.contract, hidden, 0, step, 0);
      for (let k = 0; k < d; k++) memory[at + k] = Math.tanh(tokens[at + k] + step[k]);
      if (t >= this.parts) continue;
      if (input.tokens[t].type !== FIN) { held[t] = 0; continue; }
      affine(weights, layers.head, memory, at, output, 0);
      held[t] = 1 / (1 + Math.exp(-output[0]));
    }
  }
}
