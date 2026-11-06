// Co-evolution of forage bodies and brains (src/forage/coevolve.ts and
// tools/coevolve.cjs): random individuals, brain crossover by whole units,
// brain mutation, children that stay valid with a fixed brain size, the
// next generation's elite and parents, body statistics, groups sharing a
// world (tanks) and companions, and tiny generation loops (alone and in
// tanks) that replay exactly from their seeds.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const out = '../node_modules/.cache/biolife-tests/';
const { Random } = require(out + 'biots/random.js');
const { BrainController } = require(out + 'forage/brain.js');
const {
  COEVO_BRAIN, COEVO_BRAIN_GENES, DEFAULT_BREEDING, bodyStats, brainUnits, breed, crossoverBrain, describeBody,
  drawCompanions, groupJobs, groupsOf, mutateBrain, nextGeneration, randomPopulation, tokenCount,
} = require(out + 'forage/coevolve.js');
const { runEpisode, runGroupEpisode, makeController } = require(out + 'forage/episode.js');
const { foragerGenome } = require(out + 'forage/forager.js');
const { genomeProblem } = require(out + 'forage/genome.js');
const { FIN } = require(out + 'forage/rules.js');
const { ForageWorld } = require(out + 'forage/world.js');

test('every individual has a valid random body and a 905-weight layer-norm brain', () => {
  assert.equal(COEVO_BRAIN_GENES, 905);
  const population = randomPopulation(new Random(1), 30);
  assert.deepEqual(population.map((p) => p.id), Array.from({ length: 30 }, (_, i) => i + 1));
  for (const individual of population) {
    assert.equal(genomeProblem(individual.genome), null);
    assert.equal(individual.weights.length, 905);
    assert.equal(individual.sigma, DEFAULT_BREEDING.sigma0);
  }
  assert.ok(new Set(population.map((p) => describeBody(p.genome))).size > 10, 'bodies vary');
  assert.notDeepEqual(Array.from(population[0].weights), Array.from(population[1].weights));
});

test('brain units cover every weight exactly once', () => {
  const covered = new Array(COEVO_BRAIN_GENES).fill(0);
  for (const [start, length] of brainUnits()) for (let i = start; i < start + length; i++) covered[i]++;
  assert.ok(covered.every((n) => n === 1));
});

test('brain crossover copies each unit whole from one parent', () => {
  const [a, b] = randomPopulation(new Random(2), 2).map((p) => p.weights);
  const child = crossoverBrain(a, b, new Random(3));
  assert.equal(child.length, 905);
  const from = brainUnits().map(([start, length]) => {
    const unit = Array.from(child.subarray(start, start + length));
    if (unit.every((w, k) => w === a[start + k])) return 'a';
    if (unit.every((w, k) => w === b[start + k])) return 'b';
    return 'neither';
  });
  assert.ok(!from.includes('neither'));
  assert.ok(from.includes('a') && from.includes('b'));
});

test('brain mutation adds noise of the given size to every weight', () => {
  const [{ weights }] = randomPopulation(new Random(4), 1);
  const child = mutateBrain(weights, 0.05, new Random(5));
  assert.equal(child.length, 905);
  const steps = Array.from(child, (w, i) => w - weights[i]);
  assert.ok(steps.every((s) => s !== 0));
  const sd = Math.sqrt(steps.reduce((sum, s) => sum + s * s, 0) / steps.length);
  assert.ok(sd > 0.045 && sd < 0.055, `spread ${sd}`);
});

test('children stay valid, keep the brain size, and their brains drive their bodies', () => {
  const random = new Random(6);
  let population = randomPopulation(random, 12);
  for (let generation = 1; generation <= 25; generation++) {
    population = population.map((_, i) => breed(population[i], population[(i + 1 + random.below(11)) % 12], random, 100 * generation + i, generation));
    for (const child of population) {
      assert.equal(genomeProblem(child.genome), null);
      assert.equal(child.weights.length, 905);
      assert.ok(child.weights.every(Number.isFinite));
      assert.ok(child.sigma >= DEFAULT_BREEDING.sigmaMin && child.sigma <= DEFAULT_BREEDING.sigmaMax);
      assert.equal(child.born, generation);
    }
  }
  for (const child of population.slice(0, 4)) {
    const world = new ForageWorld(7);
    const creature = world.add(child.genome, new BrainController(child.weights, COEVO_BRAIN));
    for (let t = 0; t < 20; t++) world.step();
    creature.body.parts.forEach((part, i) => {
      const u = creature.thrust[i];
      assert.ok(part.type === FIN ? u >= 0 && u <= 1 : u === 0);
    });
  }
});

test('the next generation keeps the elite unchanged and breeds only from the best', () => {
  const ranked = randomPopulation(new Random(8), 20);
  const options = { ...DEFAULT_BREEDING, parents: 5, elite: 2 };
  const next = nextGeneration(ranked, new Random(9), 21, 1, options);
  assert.equal(next.length, 20);
  for (let i = 0; i < 2; i++) {
    assert.notEqual(next[i], ranked[i]);
    assert.deepEqual(next[i].genome, ranked[i].genome);
    assert.deepEqual(Array.from(next[i].weights), Array.from(ranked[i].weights));
    assert.equal(next[i].id, ranked[i].id);
  }
  const best = new Set(ranked.slice(0, 5).map((p) => p.id));
  for (const child of next.slice(2)) {
    assert.equal(child.parents.length, 2);
    assert.notEqual(child.parents[0], child.parents[1]);
    assert.ok(child.parents.every((id) => best.has(id)));
  }
  assert.deepEqual(next.slice(2).map((c) => c.id), Array.from({ length: 18 }, (_, i) => 21 + i));
  assert.deepEqual(nextGeneration(ranked, new Random(9), 21, 1, options), next, 'same seed, same generation');
});

test('body statistics count parts, part types and symmetry', () => {
  const forager = foragerGenome();
  const stats = bodyStats([forager, forager]);
  assert.equal(stats.meanParts, 10);
  assert.deepEqual(stats.meanByType, [4, 2, 1, 3]);
  assert.deepEqual(stats.shareWith, [1, 1, 1, 1]);
  assert.deepEqual(stats.symmetry, { none: 0, bilateral: 1, radial: 0 });
  assert.equal(stats.meanTokens, tokenCount(forager));
  assert.equal(tokenCount(forager), 10 + 2 * 9 + 1);
  assert.equal(describeBody(forager), 'bilateral, 10 parts: 4 fin, 2 eye, 1 mouth, 3 shield');
});

test('groups deal every individual into exactly one group, shuffled, the same for the same seed', () => {
  const groups = groupsOf(200, 4, new Random(10));
  assert.equal(groups.length, 50);
  assert.ok(groups.every((group) => group.length === 4));
  assert.deepEqual(groups.flat().sort((a, b) => a - b), Array.from({ length: 200 }, (_, i) => i));
  assert.notDeepEqual(groups.flat(), Array.from({ length: 200 }, (_, i) => i), 'shuffled');
  assert.deepEqual(groupsOf(200, 4, new Random(10)), groups, 'same seed, same groups');
  assert.notDeepEqual(groupsOf(200, 4, new Random(11)), groups, 'another seed, other groups');
  const ragged = groupsOf(10, 4, new Random(12));
  assert.deepEqual(ragged.map((group) => group.length), [4, 4, 2]);
  assert.deepEqual(ragged.flat().sort((a, b) => a - b), Array.from({ length: 10 }, (_, i) => i));
  // Groups of one: everyone alone, in order, and no draws taken.
  const random = new Random(13);
  assert.deepEqual(groupsOf(5, 1, random), [[0], [1], [2], [3], [4]]);
  assert.equal(random.word32(), new Random(13).word32());
});

test('every individual plays exactly once per seed, the groups the same on every seed', () => {
  const seeds = [501, 502];
  const jobs = groupJobs(200, 4, seeds, new Random(14));
  assert.equal(jobs.length, 100);
  for (const seed of seeds) {
    const played = jobs.filter((job) => job.seed === seed).flatMap((job) => job.members);
    assert.deepEqual([...played].sort((a, b) => a - b), Array.from({ length: 200 }, (_, i) => i), `seed ${seed}`);
  }
  const groupsOn = (seed) => jobs.filter((job) => job.seed === seed).map((job) => job.members.join(' ')).sort();
  assert.deepEqual(groupsOn(501), groupsOn(502));
  assert.deepEqual(groupJobs(200, 4, seeds, new Random(14)), jobs, 'same seed, same jobs');
});

test('companions are drawn without replacement from the candidates, the same for the same seed', () => {
  const candidates = ['a', 'b', 'c', 'd', 'e', 'f'];
  const drawn = drawCompanions(candidates, 3, [1, 2, 3, 4], new Random(15));
  assert.equal(drawn.length, 4);
  for (const list of drawn) {
    assert.equal(list.length, 3);
    assert.equal(new Set(list).size, 3);
    assert.ok(list.every((c) => candidates.includes(c)));
  }
  assert.ok(new Set(drawn.map((list) => list.join())).size > 1, 'different seeds, different companions');
  assert.deepEqual(drawCompanions(candidates, 3, [1, 2, 3, 4], new Random(15)), drawn);
  assert.deepEqual(drawCompanions(['a', 'b'], 3, [1], new Random(16))[0].sort(), ['a', 'b'], 'all of them if there are no more');
});

test('a tank keeps its creatures apart at the start, and a tank of one is the usual episode', () => {
  const population = randomPopulation(new Random(17), 4);
  const world = new ForageWorld(18);
  const alone = new ForageWorld(18).add(population[0].genome, new BrainController(population[0].weights, COEVO_BRAIN));
  const creatures = population.map((p) => world.add(p.genome, new BrainController(p.weights, COEVO_BRAIN), undefined, 250));
  assert.deepEqual([creatures[0].x, creatures[0].y, creatures[0].heading], [alone.x, alone.y, alone.heading], 'the first goes where it would alone');
  for (let i = 0; i < 4; i++) for (let j = 0; j < i; j++) {
    assert.ok(Math.hypot(creatures[i].x - creatures[j].x, creatures[i].y - creatures[j].y) >= 240, `${i} and ${j} apart`);
  }
  const scripted = { genome: foragerGenome(), build: (random, settings) => makeController('scripted', random, settings) };
  assert.deepEqual(runGroupEpisode(19, [scripted], 2000)[0], runEpisode(19, foragerGenome(), 'scripted', 2000));
  const tank = runGroupEpisode(19, [scripted, scripted, scripted, scripted], 2000, 250);
  assert.equal(tank.length, 4);
  assert.ok(tank.every((r) => r.ticks === 2000 && r.energyEaten >= 0));
  assert.deepEqual(runGroupEpisode(19, [scripted, scripted, scripted, scripted], 2000, 250), tank, 'replays exactly');
});

test('a tiny co-evolution runs end to end and replays exactly from its seed', async () => {
  const { DEFAULTS, evolve } = require('../tools/coevolve.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coevolve-'));
  const tiny = { ...DEFAULTS, out: dir, population: 10, parents: 4, elite: 1, ticks: 300, generations: 3, workers: 2,
    heldout: 2, final: 2, finalists: 6, heldoutEvery: 2, checkpointEvery: 2, quiet: 1 };
  const strip = (result) => ({
    curve: result.curve.map(({ seconds, generationSeconds, ...row }) => row),
    top: result.top.map(({ run, ...individual }) => individual),
    final: result.final,
  });
  try {
    const a = await evolve({ ...tiny, run: 'a' });
    const b = await evolve({ ...tiny, run: 'b' });
    const c = await evolve({ ...tiny, run: 'c', seed: 2 });
    assert.equal(a.curve.length, 3);
    assert.deepEqual(a.curve.map((row) => row.heldout !== null), [true, false, true]);
    assert.deepEqual(strip(a), strip(b));
    assert.notDeepEqual(strip(a).top, strip(c).top);
    assert.equal(a.top.length, 6);
    assert.equal(a.top[0].weights.length, 905);
    assert.equal(genomeProblem(a.top[0].genome), null);
    assert.deepEqual(Object.keys(a.final.controllers),
      ['champion', 'top 2', 'top 3', 'top 4', 'top 5', 'top 6', 'forager + trained brain', 'forager + script']);
    for (const file of ['curve.csv', 'curve.json', 'body-stats.csv', 'references.json', 'population.json', 'champion.json', 'top6.json',
      'final-evaluation.json', 'coevolve.log', 'done.json', 'checkpoints/gen-0000.json', 'checkpoints/gen-0002.json']) {
      assert.ok(fs.existsSync(path.join(dir, 'coevo-a', file)), file);
    }
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'coevo-a', 'champion.json'), 'utf8')), a.top[0]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('a tiny co-evolution in tanks of 4 runs end to end and replays exactly from its seed', async () => {
  const { DEFAULTS, evolve } = require('../tools/coevolve.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coevolve-'));
  const previous = path.join(dir, 'previous.json');
  const tiny = { ...DEFAULTS, out: dir, population: 10, parents: 4, elite: 1, ticks: 300, generations: 3, workers: 2,
    heldout: 2, final: 2, finalists: 6, heldoutEvery: 2, checkpointEvery: 2, quiet: 1, group: 4, companions: 3, previous };
  const strip = (result) => ({
    curve: result.curve.map(({ seconds, generationSeconds, ...row }) => row),
    top: result.top.map(({ run, ...individual }) => individual),
    final: result.final,
  });
  try {
    const [first] = randomPopulation(new Random(20), 1);
    fs.writeFileSync(previous, JSON.stringify({ run: 'old', id: 1, ...COEVO_BRAIN, genome: first.genome, weights: Array.from(first.weights) }));
    const a = await evolve({ ...tiny, run: 'a' });
    const b = await evolve({ ...tiny, run: 'b' });
    const solo = await evolve({ ...tiny, run: 'solo', group: 1, companions: 0, previous: '' });
    assert.deepEqual(strip(a), strip(b));
    assert.notDeepEqual(strip(a).curve.map((row) => row.mean), strip(solo).curve.map((row) => row.mean));
    assert.deepEqual(a.curve.map((row) => row.heldout !== null && row.heldoutAlone !== null), [true, false, true]);
    assert.ok(a.curve[0].heldout.companionsEaten >= 0);
    assert.equal(a.curve[0].heldoutAlone.companionsEaten, undefined);
    assert.deepEqual(Object.keys(a.final.controllers), ['champion', 'forager + trained brain', 'forager + script', 'previous champion']);
    assert.deepEqual(Object.keys(a.final.alone), ['champion', 'forager + trained brain', 'forager + script', 'previous champion']);
    assert.equal(a.final.companions.length, 2);
    for (const ids of a.final.companions) {
      assert.equal(ids.length, 3);
      assert.equal(new Set(ids).size, 3);
      assert.ok(!ids.includes(a.top[0].id), 'the champion is not its own companion');
    }
    assert.equal(a.final.top4Together.length, 4);
    assert.deepEqual(a.final.top4Together.map((r) => r.id), a.top.slice(0, 4).map((r) => r.id));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
