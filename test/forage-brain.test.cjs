// The forage creatures' transformer brain (src/forage/brain.ts) and its
// CMA-ES trainer (tools/train-forage.cjs): a fixed weight count for every
// body, a deterministic forward pass, thrusts in range, a head bias that
// drives every fin, and a tiny end-to-end training run.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const out = '../node_modules/.cache/biolife-tests/';
const { Random } = require(out + 'biots/random.js');
const { BRAIN_GENES, BrainController, brainShape, headBiasIndex, randomBrainWeights, widthForGenes } = require(out + 'forage/brain.js');
const { TOKEN_FEATURES } = require(out + 'forage/controller.js');
const { runControllerEpisode } = require(out + 'forage/episode.js');
const { foragerGenome } = require(out + 'forage/forager.js');
const { randomGenome } = require(out + 'forage/genome.js');
const { EYE, FIN } = require(out + 'forage/rules.js');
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
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
