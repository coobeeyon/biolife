// A muscle's net: a small multilayer perceptron. It reads four inputs (the
// muscle's own bend, its parent's bend, the mean bend of its children, and
// its memory), passes them through two hidden layers of ten ReLU units, and
// outputs two numbers through tanh: the new memory and the bending step,
// each between -1 and 1.

export interface Layer {
  weights: number[][];            // weights[output][input]
  biases: number[];
}

export const NET_INPUTS = 4;
export const NET_HIDDEN = [10, 10];
export const NET_OUTPUTS = 2;

export function runNet(layers: Layer[], inputs: number[]): number[] {
  let values = inputs;
  layers.forEach((layer, l) => {
    const last = l === layers.length - 1;
    values = layer.weights.map((row, o) => {
      let sum = layer.biases[o];
      for (let i = 0; i < row.length; i++) {
        sum += row[i] * values[i];
      }
      return last ? Math.tanh(sum) : Math.max(0, sum);
    });
  });
  return values;
}

// Initialised the standard way for each layer's activation: He (Kaiming)
// normal weights for the ReLU layers, standard deviation sqrt(2 / inputs);
// Glorot (Xavier) normal for the tanh output layer, sqrt(2 / (inputs +
// outputs)). Biases follow PyTorch's default for a linear layer, uniform in
// ±1 / sqrt(inputs), rather than zero: every input starts at zero (a new
// joint is unbent and its memory empty), so with zero biases every net would
// output exactly zero forever.
export function randomNet(random: () => number): Layer[] {
  const normal = () => Math.sqrt(-2 * Math.log(1 - random())) * Math.cos(2 * Math.PI * random());
  const sizes = [NET_INPUTS, ...NET_HIDDEN, NET_OUTPUTS];
  return sizes.slice(1).map((outputs, l) => {
    const inputs = sizes[l];
    const last = l === sizes.length - 2;
    const deviation = last ? Math.sqrt(2 / (inputs + outputs)) : Math.sqrt(2 / inputs);
    const bound = 1 / Math.sqrt(inputs);
    return {
      weights: Array.from({ length: outputs }, () => Array.from({ length: inputs }, () => normal() * deviation)),
      biases: Array.from({ length: outputs }, () => (random() * 2 - 1) * bound),
    };
  });
}

// A net whose memory and step are tanh of a weighted sum of the inputs,
// written as [own bend, parent bend, children's mean bend, memory, bias].
// Each sum x passes through the hidden layers as ReLU(x) and ReLU(-x), so
// the output is exactly tanh(x). Used for hand-built muscles.
export function linearNet(memory: number[], step: number[]): Layer[] {
  const width = NET_HIDDEN[0];
  const zeros = (n: number) => new Array(n).fill(0);
  const first: Layer = { weights: Array.from({ length: width }, () => zeros(NET_INPUTS)), biases: zeros(width) };
  [memory, step].forEach((w, k) => {
    first.weights[2 * k] = w.slice(0, NET_INPUTS);
    first.biases[2 * k] = w[NET_INPUTS];
    first.weights[2 * k + 1] = w.slice(0, NET_INPUTS).map(x => -x);
    first.biases[2 * k + 1] = -w[NET_INPUTS];
  });
  const second: Layer = {
    weights: Array.from({ length: NET_HIDDEN[1] }, (_, o) => zeros(width).map((_, i) => (o === i && o < 4 ? 1 : 0))),
    biases: zeros(NET_HIDDEN[1]),
  };
  const output: Layer = {
    weights: [
      zeros(NET_HIDDEN[1]).map((_, i) => (i === 0 ? 1 : i === 1 ? -1 : 0)),
      zeros(NET_HIDDEN[1]).map((_, i) => (i === 2 ? 1 : i === 3 ? -1 : 0)),
    ],
    biases: zeros(NET_OUTPUTS),
  };
  return [first, second, output];
}

export function copyNet(layers: Layer[]): Layer[] {
  return layers.map(layer => ({ weights: layer.weights.map(row => [...row]), biases: [...layer.biases] }));
}

// A starting net shaped like a pacemaker, with a random net mixed in. The
// pacemaker part is a relaxation oscillator: the memory feeds itself
// strongly enough to latch near +1 or -1, the step follows the memory so
// the joint bends that way, and the bend feeds back against the memory
// until it flips, so the joint swings back. The flip is set to happen at
// 30-70% of `reach`, the furthest the muscle can hold its joint (its
// strength times its spring's relaxation time), so the swing is one the
// muscle can make. On top, every weight and bias gets `noise` times a
// standard random net, so evolution starts near a rhythm without being
// held to one.
export const PACEMAKER_NOISE = 0.5;

export function pacemakerNet(random: () => number, reach: number, noise: number = PACEMAKER_NOISE): Layer[] {
  const self = 1.5 + random() * 1.5;
  const sign = random() < 0.5 ? -1 : 1;
  // A latch m = tanh(self * m + x) holds until |x| passes this much.
  const latched = Math.sqrt(1 - 1 / self);
  const release = self * latched - Math.atanh(latched);
  const flipAt = (0.3 + random() * 0.4) * reach;
  const feedback = -(release / flipAt) * sign;
  const drive = (1 + random() * 3) * sign;
  const net = linearNet([feedback, 0, 0, self, (random() - 0.5) * 0.1], [0, 0, 0, drive, 0]);
  const extra = randomNet(random);
  return net.map((layer, l) => ({
    weights: layer.weights.map((row, o) => row.map((w, i) => w + noise * extra[l].weights[o][i])),
    biases: layer.biases.map((b, o) => b + noise * extra[l].biases[o]),
  }));
}
