const test = require('node:test');
const assert = require('node:assert/strict');

const { NET_HIDDEN, linearNet, randomNet, runNet } = require('../node_modules/.cache/biolife-tests/segments/brain.js');
const { seededRandom } = require('../node_modules/.cache/biolife-tests/segments/plants.js');

test('a muscle net has four inputs, two hidden layers of ten, and two outputs', () => {
  const net = randomNet(seededRandom(1));
  assert.deepEqual(net.map(l => [l.weights.length, l.weights[0].length, l.biases.length]), [[10, 4, 10], [10, 10, 10], [2, 10, 2]]);
  assert.deepEqual(NET_HIDDEN, [10, 10]);
  const out = runNet(net, [0.3, -0.2, 0.1, 0.5]);
  assert.equal(out.length, 2);
  assert.ok(out.every(x => x > -1 && x < 1));
});

test('random nets use He weights for ReLU layers, Glorot for the output, and small nonzero biases', () => {
  const random = seededRandom(2);
  const nets = Array.from({ length: 400 }, () => randomNet(random));
  const spread = l => {
    const w = nets.flatMap(n => n[l].weights.flat());
    return Math.sqrt(w.reduce((a, x) => a + x * x, 0) / w.length);
  };
  assert.ok(Math.abs(spread(0) - Math.sqrt(2 / 4)) < 0.03, `layer 0 ${spread(0)}`);
  assert.ok(Math.abs(spread(1) - Math.sqrt(2 / 10)) < 0.02, `layer 1 ${spread(1)}`);
  assert.ok(Math.abs(spread(2) - Math.sqrt(2 / 12)) < 0.02, `layer 2 ${spread(2)}`);
  for (const [l, inputs] of [[0, 4], [1, 10], [2, 10]]) {
    const b = nets.flatMap(n => n[l].biases);
    assert.ok(b.every(x => Math.abs(x) <= 1 / Math.sqrt(inputs)));
    assert.ok(b.some(x => x !== 0));
  }
  // With all inputs at zero, as for a new unbent joint, nets still push.
  assert.ok(nets.filter(n => runNet(n, [0, 0, 0, 0])[1] !== 0).length === nets.length);
});

test('a linear net outputs exactly tanh of its weighted sums', () => {
  const memory = [-0.9, 0.4, 0.2, 2, 0.01];
  const step = [0.5, -1, 0, 3, -0.2];
  const net = linearNet(memory, step);
  const random = seededRandom(3);
  for (let k = 0; k < 50; k++) {
    const x = Array.from({ length: 4 }, () => random() * 4 - 2);
    const sum = w => w[0] * x[0] + w[1] * x[1] + w[2] * x[2] + w[3] * x[3] + w[4];
    const [m, s] = runNet(net, x);
    assert.ok(Math.abs(m - Math.tanh(sum(memory))) < 1e-12);
    assert.ok(Math.abs(s - Math.tanh(sum(step))) < 1e-12);
  }
});

test('most pacemaker-shaped nets keep a lone arm swinging', () => {
  const { pacemakerNet } = require('../node_modules/.cache/biolife-tests/segments/brain.js');
  const { GrowingBody } = require('../node_modules/.cache/biolife-tests/segments/growth.js');
  const random = seededRandom(11);
  let swinging = 0;
  const arms = 40;
  for (let k = 0; k < arms; k++) {
    const genome = { seed: 0, symbols: [
      { name: 'base', maxLength: 0.5, width: 0.2, photosynthesis: 1, growthRate: 0.5, sproutAt: 1, children: [{ symbol: 1, angle: 0 }] },
      { name: 'arm', maxLength: 0.5, width: 0.2, photosynthesis: 1, growthRate: 0.5, sproutAt: 1, children: [], muscle: { strength: 0.5, net: pacemakerNet(random, 0.5 * 2) } },
    ] };
    const body = new GrowingBody(genome, () => 1);
    let low = Infinity, high = -Infinity;
    for (let t = 0; t < 1200; t++) {
      for (const m of body.modules) if (m.alive) m.energy = Math.max(m.energy, 5);
      body.step(0.1);
      if (t >= 900) { low = Math.min(low, body.modules[1].bend); high = Math.max(high, body.modules[1].bend); }
    }
    if (high - low > 0.1) swinging++;
  }
  assert.ok(swinging >= arms * 0.2, `${swinging} of ${arms} swing`);
});
