// Learning during life: the brain's gradient, that REINFORCE learns, the
// learning genes, and that learning worlds still replay exactly.
const test = require('node:test');
const assert = require('node:assert/strict');

const out = '../node_modules/.cache/biolife-tests/biots/';
const { Random } = require(out + 'random.js');
const {
  BRAIN_GENES, BRAIN_LAYERS, MAX_LEARNING_RATE, MAX_TRACE_DECAY, MIN_LEARNING_RATE,
  copyGenome, crossover, mutate, randomGenome,
} = require(out + 'genome.js');
const { flattenBrain } = require(out + 'brain.js');
const { Biot } = require(out + 'biot.js');
const { reproduce } = require(out + 'reproduction.js');
const { World } = require(out + 'world.js');
const { DEFAULT_SETTINGS } = require(out + 'rules.js');

const settings = { ...DEFAULT_SETTINGS };

function makeBiot(genome, { id = 1, world = settings } = {}) {
  const biot = new Biot({ id, motherId: 0, generation: 0, genome, male: false, newborn: false, settings: world });
  biot.x = 500;
  biot.y = 400;
  return biot;
}

/** A random genome whose body has between `fewest` and `most` lines. */
function genomeWithLines(seed, fewest, most) {
  const random = new Random(seed);
  for (;;) {
    const genome = randomGenome(random);
    const lines = makeBiot(genome).brain.lineCount;
    if (lines >= fewest && lines <= most) return genome;
  }
}

/** Where each layer starts in the flat weights: its weights, then its biases. */
function layerStarts() {
  const starts = [];
  let at = 0;
  for (const { name, rows, cols } of BRAIN_LAYERS) { starts.push({ name, rows, cols, at }); at += rows * (cols + 1); }
  return starts;
}

test('the gradient of the log chance of the gates matches finite differences in every layer', () => {
  const random = new Random(31);
  for (const seed of [1, 2, 3]) {
    const biot = makeBiot(genomeWithLines(seed, 4, 12));
    const brain = biot.brain;
    for (let t = 0; t < 9; t++) brain.think(biot);               // Some memory to start from
    for (let i = 0; i < brain.sight.length; i++) brain.sight[i] = random.real();
    biot.touching = true;
    const gates = Array.from({ length: brain.lineCount }, () => (random.coin() ? 1 : 0));
    const memory = Array.from(brain.memory);

    const gradient = new Float64Array(BRAIN_GENES);
    brain.logChanceGradient(biot, gates, gradient);
    assert.deepEqual(Array.from(brain.memory), memory, 'the gradient leaves memory alone');

    const h = 1e-6;
    for (const { name, rows, cols, at } of layerStarts()) {
      // Every bias and a spread of weights, including each row's first and last.
      const picks = new Set();
      for (let row = 0; row < rows; row++) { picks.add(at + row * cols); picks.add(at + row * cols + cols - 1); picks.add(at + rows * cols + row); }
      for (let n = 0; n < 6; n++) picks.add(at + random.below(rows * cols));
      let nonzero = 0;
      for (const i of picks) {
        const saved = brain.weights[i];
        brain.weights[i] = saved + h;
        const up = brain.logChance(biot, gates);
        brain.weights[i] = saved - h;
        const down = brain.logChance(biot, gates);
        brain.weights[i] = saved;
        const numeric = (up - down) / (2 * h);
        const tolerance = 1e-7 + 1e-5 * Math.max(Math.abs(numeric), Math.abs(gradient[i]));
        assert.ok(Math.abs(numeric - gradient[i]) <= tolerance, `seed ${seed} ${name}[${i - at}]: analytic ${gradient[i]}, numeric ${numeric}`);
        if (Math.abs(gradient[i]) > 1e-9) nonzero++;
      }
      // The head's amplitude and rate rows do not touch the gate, so they alone may be zero.
      if (name !== 'head') assert.ok(nonzero > 0, `seed ${seed}: ${name} gets some gradient`);
    }
  }
});

test('severed and hidden lines do not count towards the gradient', () => {
  const biot = makeBiot(genomeWithLines(4, 3, 8));
  const brain = biot.brain;
  const gates = new Array(brain.lineCount).fill(1);
  const all = brain.logChance(biot, gates);
  biot.revealed = 0;                                   // Nothing revealed: no line is live
  assert.equal(brain.logChance(biot, gates), 0);
  const gradient = new Float64Array(BRAIN_GENES);
  brain.logChanceGradient(biot, gates, gradient);
  assert.ok(gradient.every((x) => x === 0));
  assert.ok(all < 0);
});

/**
 * A fixed body learning by injected reward: 1 whenever its first line's gate
 * was on at the last brain step, else 0. Returns that line's gate chance at
 * the first step and on average over the last 100.
 */
function rewardFirstLine(learningRate, learn = true, steps = 600) {
  const genome = genomeWithLines(5, 4, 8);
  genome.learningRate = learningRate;
  genome.traceDecay = 0.5;
  genome.brain.head.biases[0] -= 1;                    // Start the gates mostly off
  const biot = makeBiot(genome);
  const brain = biot.brain;
  const random = new Random(77);
  const chances = [];
  for (let n = 0; n < steps; n++) {
    if (n > 0) brain.reinforce(brain.gate[0], learn);
    brain.decide(biot, random, learn);
    chances.push(brain.gateChance[0]);
  }
  const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  return { first: chances[0], last: mean(chances.slice(-100)), change: brain.learnedChange() };
}

test('rewarding a line\'s gate makes it more likely; a tiny learning rate barely moves it', () => {
  const learner = rewardFirstLine(0.1);
  const tiny = rewardFirstLine(1e-4);
  const off = rewardFirstLine(0.1, false);
  assert.ok(learner.first < 0.4, `starts at ${learner.first}`);
  assert.equal(off.first, learner.first);
  assert.ok(learner.last > 0.9, `${learner.first} -> ${learner.last}`);
  assert.ok(off.last < 0.4, `unrewarded: ${off.last}`);
  // Reward here is 1 per step, about a thousand times what a brain step earns
  // in the world, so even the smallest learning rate moves a little.
  assert.ok(Math.abs(tiny.last - off.last) < 0.1, `tiny ${tiny.last} vs off ${off.last}`);
  assert.ok(tiny.change < 0.1 * learner.change, `tiny moved ${tiny.change}, learner ${learner.change}`);
  assert.equal(off.change, 0);
});

test('learning genes: ranges at creation, mutation stays in range, crossover takes either parent', () => {
  const random = new Random(41);
  const genomes = Array.from({ length: 3000 }, () => randomGenome(random));
  const rates = genomes.map((g) => g.learningRate), decays = genomes.map((g) => g.traceDecay);
  assert.ok(rates.every((x) => x >= MIN_LEARNING_RATE && x <= MAX_LEARNING_RATE));
  assert.ok(decays.every((x) => x >= 0 && x <= MAX_TRACE_DECAY));
  const logs = rates.map((x) => Math.log10(x));
  const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;
  assert.ok(Math.abs(mean(logs) + 2.5) < 0.05, `mean log10 rate ${mean(logs)}`);   // Log-uniform over 1e-4..1e-1
  for (const decade of [-4, -3, -2]) {
    const share = logs.filter((x) => x >= decade && x < decade + 1).length / logs.length;
    assert.ok(Math.abs(share - 1 / 3) < 0.04, `decade ${decade}: ${share}`);
  }
  assert.ok(Math.abs(mean(decays) - MAX_TRACE_DECAY / 2) < 0.02);

  // Every gene mutates (chance 1024 of 1024): steps of the right size, always in range.
  const base = copyGenome(genomes[0]);
  base.learningRate = 0.003;
  base.traceDecay = 0.5;
  const rateSteps = [], decaySteps = [];
  for (let n = 0; n < 2000; n++) {
    const child = copyGenome(base);
    mutate(child, random, 1024);
    rateSteps.push(Math.log(child.learningRate / base.learningRate));
    decaySteps.push(child.traceDecay - base.traceDecay);
  }
  const spread = (list) => Math.sqrt(mean(list.map((x) => x * x)));
  assert.ok(Math.abs(spread(rateSteps) - 0.5) < 0.03, `rate step ${spread(rateSteps)}`);
  assert.ok(Math.abs(spread(decaySteps) - 0.1) < 0.008, `decay step ${spread(decaySteps)}`);
  let drifting = copyGenome(base);
  for (let n = 0; n < 3000; n++) {
    mutate(drifting, random, 1024);
    assert.ok(drifting.learningRate >= MIN_LEARNING_RATE && drifting.learningRate <= MAX_LEARNING_RATE);
    assert.ok(drifting.traceDecay >= 0 && drifting.traceDecay <= MAX_TRACE_DECAY);
    if (n % 100 === 99) drifting = copyGenome(drifting);
  }

  let fromFather = 0;
  for (let n = 0; n < 1000; n++) {
    const mother = copyGenome(genomes[2 * n]), father = genomes[2 * n + 1];
    const { learningRate, traceDecay } = mother;
    crossover(mother, father, random);
    assert.ok(mother.learningRate === learningRate || mother.learningRate === father.learningRate);
    assert.ok(mother.traceDecay === traceDecay || mother.traceDecay === father.traceDecay);
    if (mother.learningRate === father.learningRate) fromFather++;
    if (mother.traceDecay === father.traceDecay) fromFather++;
  }
  assert.ok(Math.abs(fromFather / 2000 - 0.5) < 0.04, `${fromFather} of 2000 from the father`);
});

test('the learning genes are not brain weights: every body still carries 787 of those', () => {
  const random = new Random(42);
  for (let n = 0; n < 50; n++) {
    const genome = randomGenome(random);
    assert.equal(flattenBrain(genome.brain).length, 787);
    const biot = makeBiot(genome);
    assert.equal(biot.brain.weights.length, 787);
    assert.equal(biot.brain.trace.length, 787);
  }
});

test('learning changes the working weights, never the genome; without inheritance children start from the genome', () => {
  const world = new World(6, { mutationChance: 0, initialPopulation: 0, inheritLearning: false });
  const genome = genomeWithLines(7, 3, 8);
  genome.learningRate = 0.1;
  genome.traceDecay = 0.9;
  const saved = flattenBrain(genome.brain);
  const mother = makeBiot(genome, { id: 50 });
  mother.x = 200; mother.y = 200;
  world.biots = [mother];
  for (let t = 0; t < 400; t++) {
    mother.brain.think(mother, world);
    mother.energy += t % 8 < 4 ? 50 : -50;                  // Something to learn from
  }
  assert.ok(mother.brain.learnedChange() > 0);
  assert.deepEqual(Array.from(flattenBrain(genome.brain)), Array.from(saved));

  // Giving birth is not counted as a loss of energy.
  mother.energy = 2.5 * mother.adultBase;
  const before = mother.energy + mother.givenToYoung;
  assert.ok(reproduce(world, mother) > 0);
  assert.equal(mother.energy + mother.givenToYoung, before);
  const child = world.biots[1];
  assert.deepEqual(Array.from(child.brain.weights), Array.from(saved));
  assert.equal(child.brain.learnedChange(), 0);

  // A child could be started from its mother's learned weights instead.
  const taught = new Biot({ id: 60, motherId: 50, generation: 1, genome: copyGenome(genome), male: false, newborn: true, settings: world.settings, brainWeights: mother.brain.weights });
  assert.deepEqual(Array.from(taught.brain.weights), Array.from(mother.brain.weights));
});

test('with learning, the same seed gives the same world, weights included', () => {
  const snapshot = (seed, options = {}) => {
    const world = new World(seed, options);
    for (let t = 0; t < 3000; t++) world.step();
    let learned = 0;
    for (const biot of world.biots) learned = Math.max(learned, biot.brain.learnedChange());
    const state = JSON.stringify([world.births, world.deaths, world.biots.map((b) =>
      [b.id, b.energy, b.x.toFixed(6), b.y.toFixed(6), Array.from(b.brain.gate), b.brain.weights.reduce((a, w, i) => a + w * (i + 1), 0)])]);
    return { state, learned };
  };
  const a = snapshot(9), b = snapshot(9);
  assert.equal(a.state, b.state);
  assert.ok(a.learned > 0, 'some biot learned something');
  const off = snapshot(9, { learning: false });
  assert.equal(off.learned, 0);
  assert.notEqual(off.state, a.state);
});

test('with learning inherited, children start from their mother\'s learned weights, and a father passes on his', () => {
  const world = new World(6, { mutationChance: 0, initialPopulation: 0 });
  assert.equal(world.settings.inheritLearning, true, 'inheritance is the default');
  const genome = genomeWithLines(7, 3, 8);
  genome.learningRate = 0.1;
  genome.traceDecay = 0.9;
  const mother = makeBiot(genome, { id: 50, world: world.settings });
  mother.x = 200; mother.y = 200;
  world.biots = [mother];
  for (let t = 0; t < 400; t++) {
    mother.brain.think(mother, world);
    mother.energy += t % 8 < 4 ? 50 : -50;
  }
  assert.ok(mother.brain.learnedChange() > 0);
  const learned = Float32Array.from(mother.brain.weights);   // Genes are stored as float32
  mother.energy = 2.5 * mother.adultBase;
  assert.ok(reproduce(world, mother) > 0);
  const child = world.biots[1];
  assert.deepEqual(Array.from(child.brain.weights), Array.from(learned).map(Number));
  assert.deepEqual(Array.from(flattenBrain(child.genome.brain)), Array.from(learned).map(Number), 'the learning is in the child\'s genes');

  // A father's learned weights are what he leaves with the mother.
  const father = makeBiot(genomeWithLines(8, 3, 8), { id: 60, world: world.settings });
  father.brain.weights[0] += 0.5;
  mother.fertilise(father, world.tick);
  assert.equal(mother.mate.brain.embed.weights[0], Math.fround(father.brain.weights[0]));
  assert.notEqual(mother.mate.brain.embed.weights[0], father.genome.brain.embed.weights[0]);
});
