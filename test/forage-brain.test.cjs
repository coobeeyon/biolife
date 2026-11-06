// The forage creatures' transformer brain (src/forage/brain.ts) and its
// CMA-ES trainer (tools/train-forage.cjs): a fixed weight count for every
// body, a deterministic forward pass, thrusts in range, a head bias that
// drives every fin, layer norms that normalise, old brains that run as they
// always did, and a tiny end-to-end training run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const out = '../node_modules/.cache/biolife-tests/';
const { Random } = require(out + 'biots/random.js');
const { BRAIN_GENES, BrainController, brainShape, headBiasIndex, layerNorm, randomBrainWeights, widthForGenes } = require(out + 'forage/brain.js');
const { TOKEN_FEATURES } = require(out + 'forage/controller.js');
const { runControllerEpisode } = require(out + 'forage/episode.js');
const { foragerGenome } = require(out + 'forage/forager.js');
const { randomGenome } = require(out + 'forage/genome.js');
const { EYE, FIN, HIT_NOTHING, HIT_PELLET } = require(out + 'forage/rules.js');
const { ForageWorld } = require(out + 'forage/world.js');

/** Runs a world with this body and controller, calling look(creature) after every tick. */
function watch(genome, controller, ticks, look, seed = 3) {
  const world = new ForageWorld(seed);
  const creature = world.add(genome, controller);
  for (let t = 0; t < ticks && !creature.dead; t++) { world.step(); look(creature); }
  return creature;
}

test('a width-8 brain has 857 weights, whatever the body', () => {
  const d = 8, h = 16;
  const expected = d * (TOKEN_FEATURES + d + 1) + 4 * d * (d + 1) + h * (d + 1) + d * (h + 1) + (d + 1);
  assert.equal(BRAIN_GENES, expected);
  assert.equal(BRAIN_GENES, 857);
  assert.equal(widthForGenes(brainShape(12).genes), 12);
  const weights = randomBrainWeights(new Random(1));
  assert.equal(weights.length, BRAIN_GENES);
  const random = new Random(5);
  const bodies = [foragerGenome(), ...Array.from({ length: 6 }, () => randomGenome(random))];
  const counts = new Set();
  for (const genome of bodies) {
    const brain = new BrainController(weights);
    const creature = watch(genome, brain, 5, () => {});
    counts.add(creature.tokens.length + creature.rays.length);
    assert.equal(brain.weights.length, 857);
    assert.equal(brain.memory.length, (creature.tokens.length + creature.rays.length + 1) * 8);
  }
  assert.ok(counts.size > 1, 'the bodies differ in token count');
});

test('with layer norm a width-8 brain has 905 weights: the same layers, then 3 norms of 8 gains and 8 biases', () => {
  const shape = brainShape(8, true);
  assert.equal(shape.genes, 857 + 3 * 2 * 8);
  assert.equal(widthForGenes(905, true), 8);
  assert.deepEqual(Object.values(shape.norms), [857, 873, 889]);
  assert.equal(brainShape(8).norms, null);
  const plain = randomBrainWeights(new Random(1)), normed = randomBrainWeights(new Random(1), 8, true);
  assert.deepEqual(Array.from(normed.subarray(0, 857)), Array.from(plain), 'same random layers as without norms');
  for (const at of [857, 873, 889]) {
    assert.ok(normed.subarray(at, at + 8).every((g) => g === 1), 'gains start at 1');
    assert.ok(normed.subarray(at + 8, at + 16).every((b) => b === 0), 'biases start at 0');
  }
  assert.throws(() => new BrainController(plain, { layerNorm: true }), /no brain width/);
});

test('a layer norm gives each token zero mean and unit variance before its gain and bias', () => {
  const random = new Random(12);
  const d = 8;
  const unit = new Float64Array(2 * d).fill(1, 0, d);              // Gain 1, bias 0
  const from = new Float64Array(3 * d), to = new Float64Array(3 * d);
  for (const scale of [0.01, 1, 50]) {
    for (let i = 0; i < from.length; i++) from[i] = scale * random.normal() + 3;
    for (let t = 0; t < 3; t++) {
      layerNorm(unit, 0, d, from, t * d, to, t * d);
      const stats = (xs) => {
        const mean = xs.reduce((a, v) => a + v) / d;
        return { mean, variance: xs.reduce((a, v) => a + (v - mean) ** 2, 0) / d };
      };
      const { mean, variance } = stats(Array.from(to.subarray(t * d, t * d + d)));
      const raw = stats(Array.from(from.subarray(t * d, t * d + d))).variance;
      assert.ok(Math.abs(mean) < 1e-12, `mean ${mean}`);
      assert.ok(Math.abs(variance - raw / (raw + 1e-5)) < 1e-9, `scale ${scale}: variance ${variance}`);   // Unit but for epsilon 1e-5
      if (scale >= 1) assert.ok(Math.abs(variance - 1) < 1e-4);
    }
  }
  const gained = new Float64Array(2 * d);
  for (let k = 0; k < d; k++) { gained[k] = k + 1; gained[d + k] = -k; }
  layerNorm(unit, 0, d, from, 0, to, 0);
  const plain = Array.from(to.subarray(0, d));
  layerNorm(gained, 0, d, from, 0, to, 0);
  plain.forEach((v, k) => assert.ok(Math.abs(to[k] - ((k + 1) * v - k)) < 1e-12));
});

/** Steps a world with this brain, summing every fin's thrust weighted by tick and part, and where it ends up. */
function fingerprint(brain, seed, ticks) {
  const world = new ForageWorld(seed);
  const creature = world.add(foragerGenome(), brain);
  let check = 0;
  for (let t = 0; t < ticks && !creature.dead; t++) {
    world.step();
    for (let i = 0; i < creature.thrust.length; i++) check += creature.thrust[i] * ((t % 97) + i + 1);
  }
  return { check, x: creature.x, y: creature.y, eaten: creature.energyEaten };
}

test('brains without layer norm run exactly as before it was added (golden runs)', () => {
  // Numbers recorded with brain.ts as it was before layer norm.
  const saved = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/forage/trained-brain-gain10.json'), 'utf8'));
  assert.equal(saved.run, 'd8-gain10-cont3');
  const bundled = new BrainController(Float64Array.from(saved.weights), { thinkEvery: saved.thinkEvery, senseGain: saved.senseGain, layerNorm: saved.layerNorm });
  assert.deepEqual(fingerprint(bundled, 5, 2000), { check: 205603.36693666424, x: 225.39122064057997, y: 558.5881595566166, eaten: 930 });
  const old = JSON.parse(fs.readFileSync(path.join(__dirname, '../training/forage-d8-gain10-cont3/mean-brain.json'), 'utf8'));
  assert.equal(old.layerNorm, undefined);
  const gain10 = new BrainController(Float64Array.from(old.weights), { thinkEvery: old.thinkEvery, senseGain: old.senseGain, layerNorm: old.layerNorm });
  assert.equal(gain10.layerNorm, false);
  assert.deepEqual(fingerprint(gain10, 5, 2000), { check: 205603.36693666424, x: 225.39122064057997, y: 558.5881595566166, eaten: 930 });
  assert.deepEqual(fingerprint(new BrainController(randomBrainWeights(new Random(7))), 5, 1000),
    { check: 99533.40118929282, x: 921.8168020754717, y: 416.04462985657847, eaten: 0 });
});

test('a layer-norm brain is deterministic, keeps thrusts in 0..1 and memory in -1..1, and differs from the same layers without norms', () => {
  for (const seed of [1, 2, 3]) {
    const weights = randomBrainWeights(new Random(seed), 8, true);
    const a = fingerprint(new BrainController(weights, { layerNorm: true }), 4, 800);
    const b = fingerprint(new BrainController(Float64Array.from(weights), { layerNorm: true }), 4, 800);
    assert.deepEqual(a, b);
    assert.notDeepEqual(a, fingerprint(new BrainController(weights.slice(0, 857)), 4, 800));
    const brain = new BrainController(weights, { layerNorm: true });
    const seen = new Set();
    watch(foragerGenome(), brain, 300, (creature) => {
      creature.body.parts.forEach((part, i) => {
        const u = creature.thrust[i];
        if (part.type !== FIN) assert.equal(u, 0);
        else { assert.ok(u >= 0 && u <= 1 && Number.isFinite(u), `thrust ${u}`); seen.add(u.toFixed(3)); }
      });
      assert.ok(brain.memory.every((m) => m > -1 && m < 1));
    });
    assert.ok(seen.size > 4, 'thrusts vary');
  }
});

/**
 * How much a pellet coming into view moves a fresh brain's fins: the mean, over
 * every ray and fin, of the change in the fin's output (sigmoid input) on the
 * first tick when that one ray alone sees a pellet at nearness 0.5, against
 * no ray seeing anything.
 */
function pelletSensitivity(weights, options) {
  const world = new ForageWorld(3);
  const creature = world.add(foragerGenome(), { name: 'probe', act() {} });
  const fins = creature.tokens.flatMap((token, i) => (token.type === FIN ? [i] : []));
  const outputs = (pelletRay) => {
    const brain = new BrainController(weights, options);
    const thrust = new Float64Array(creature.tokens.length);
    brain.act({
      tokens: creature.tokens, energy: 500, speed: 0, forwardSpeed: 0, sideSpeed: 0, spin: 0, age: 0,
      rays: creature.rays.map((ray, i) => ({ ...ray, hit: i === pelletRay ? HIT_PELLET : HIT_NOTHING, nearness: i === pelletRay ? 0.5 : 0 })),
    }, thrust);
    return fins.map((i) => Math.log(thrust[i] / (1 - thrust[i])));
  };
  const base = outputs(-1);
  let total = 0;
  for (let r = 0; r < creature.rays.length; r++) outputs(r).forEach((o, f) => { total += Math.abs(o - base[f]); });
  return total / (creature.rays.length * fins.length);
}

test('a fresh layer-norm brain at gain 1 notices a pellet more than an old one at gain 1 (median of 9 random brains)', () => {
  const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
  const seeds = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const old = seeds.map((seed) => pelletSensitivity(randomBrainWeights(new Random(seed)), {}));
  const normed = seeds.map((seed) => pelletSensitivity(randomBrainWeights(new Random(seed), 8, true), { layerNorm: true }));
  assert.ok([...old, ...normed].every((s) => s > 0 && Number.isFinite(s)));
  assert.ok(median(normed) > 1.5 * median(old), `median ${median(normed)} vs ${median(old)}`);
});

test('the forward pass is deterministic: same weights and seed, same run', () => {
  const weights = randomBrainWeights(new Random(7));
  const a = runControllerEpisode(11, foragerGenome(), () => new BrainController(weights), 1500, { immortal: true });
  const b = runControllerEpisode(11, foragerGenome(), () => new BrainController(Float64Array.from(weights)), 1500, { immortal: true });
  assert.deepEqual(a, b);
  const other = runControllerEpisode(11, foragerGenome(), () => new BrainController(randomBrainWeights(new Random(8))), 1500, { immortal: true });
  assert.notDeepEqual(a, other);
});

test('the sense gain scales only what the rays saw: no rays, no difference', () => {
  const weights = randomBrainWeights(new Random(6));
  const run = (gain, genome) => runControllerEpisode(5, genome, () => new BrainController(weights, { senseGain: gain }), 400, { immortal: true });
  assert.notDeepEqual(run(1, foragerGenome()), run(10, foragerGenome()));
  const blind = { ...foragerGenome(), arms: foragerGenome().arms.filter((arm) => arm.parts[0].type !== EYE) };   // No eyes
  assert.deepEqual(run(1, blind), run(10, blind));
});

test('fins get a thrust in 0..1, other parts none, and memory carries over between ticks', () => {
  for (const seed of [1, 2, 3]) {
    const brain = new BrainController(randomBrainWeights(new Random(seed)));
    const seen = new Set();
    let memoryMoved = false, last = null;
    watch(foragerGenome(), brain, 300, (creature) => {
      creature.body.parts.forEach((part, i) => {
        const u = creature.thrust[i];
        if (part.type !== FIN) assert.equal(u, 0);
        else { assert.ok(u >= 0 && u <= 1 && Number.isFinite(u), `thrust ${u}`); seen.add(u.toFixed(3)); }
      });
      assert.ok(brain.memory.every((m) => m > -1 && m < 1));
      if (last && brain.memory.some((m, k) => m !== last[k])) memoryMoved = true;
      last = Float64Array.from(brain.memory);
    });
    assert.ok(seen.size > 4, 'thrusts vary');
    assert.ok(memoryMoved);
  }
});

test('a big head bias fires every fin fully, a big negative one shuts them', () => {
  for (const [bias, check] of [[20, (u) => u > 0.999], [-20, (u) => u < 0.001]]) {
    const weights = randomBrainWeights(new Random(4));
    weights[headBiasIndex()] += bias;
    watch(foragerGenome(), new BrainController(weights), 50, (creature) => {
      creature.body.parts.forEach((part, i) => { if (part.type === FIN) assert.ok(check(creature.thrust[i]), `bias ${bias}: ${creature.thrust[i]}`); });
    });
  }
});

test('thinking every 2 ticks holds the thrusts in between', () => {
  const brain = new BrainController(randomBrainWeights(new Random(9)), { thinkEvery: 2 });
  const history = [];
  watch(foragerGenome(), brain, 40, (creature) => history.push(Array.from(creature.thrust)));
  for (let t = 1; t < history.length; t += 2) assert.deepEqual(history[t], history[t - 1]);
  assert.ok(history.some((row, t) => t > 0 && row.some((u, i) => u !== history[t - 1][i])));
});

test('the CMA-ES forage trainer runs end to end on tiny episodes', async () => {
  const { DEFAULTS, train } = require('../tools/train-forage.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'forage-train-'));
  try {
    const result = await train({ ...DEFAULTS, run: 'smoke', out: dir, ticks: 200, iterations: 3, evalEvery: 2, lambda: 6, workers: 2, heldout: 2, final: 2, quiet: 1 });
    assert.equal(result.es.iteration, 3);
    assert.deepEqual(result.curve.map((row) => row.iteration), [0, 2, 3]);
    assert.deepEqual(Object.keys(result.final.controllers), ['brain', 'scripted', 'none', 'constant', 'random']);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'forage-smoke', 'mean-brain.json'), 'utf8'));
    assert.equal(saved.weights.length, BRAIN_GENES);
    assert.deepEqual(saved.weights, Array.from(result.es.mean));
    for (const file of ['curve.csv', 'curve.json', 'baselines.json', 'final-evaluation.json', 'train.log']) {
      assert.ok(fs.existsSync(path.join(dir, 'forage-smoke', file)), file);
    }
    assert.equal(saved.layerNorm, false);
    const normed = await train({ ...DEFAULTS, run: 'smoke-ln', out: dir, ticks: 200, iterations: 2, evalEvery: 2, lambda: 6, workers: 2, heldout: 2, final: 2, quiet: 1,
      layerNorm: 1, mirror: 1, versus: path.join(dir, 'forage-smoke', 'mean-brain.json') });
    assert.deepEqual(Object.keys(normed.final.controllers), ['brain', 'versus', 'scripted', 'none', 'constant', 'random']);
    const savedNormed = JSON.parse(fs.readFileSync(path.join(dir, 'forage-smoke-ln', 'mean-brain.json'), 'utf8'));
    assert.equal(savedNormed.layerNorm, true);
    assert.equal(savedNormed.weights.length, 905);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
