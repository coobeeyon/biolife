// Co-evolution of forage bodies and brains (src/forage/coevolve.ts and
// tools/coevolve.cjs): random individuals, brain crossover by whole units,
// brain mutation, children that stay valid with a fixed brain size, the
// next generation's elite and parents, body statistics, groups sharing a
// world (tanks) and companions, and tiny generation loops (alone and in
// tanks) that replay exactly from their seeds. Then the champions-list
// breeding: rank-weighted picking, the list's running averages, entries and
// exits, how often babies are crossed over and mutated, exactly one body
// change per mutated body, filled tanks, and tiny champions-list runs; and
// head-to-head entry (babies against the weakest members on the same
// scores, ties, the order of opponents, duplicates turned away).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const out = '../node_modules/.cache/biolife-tests/';
const { Random } = require(out + 'biots/random.js');
const { BrainController } = require(out + 'forage/brain.js');
const {
  COEVO_BRAIN, COEVO_BRAIN_GENES, DEFAULT_ARCHIVE, DEFAULT_BREEDING, babiesFrom, bodyStats, brainUnits, breed, crossoverBrain, describeBody,
  drawCompanions, groupJobs, groupsOf, makeBaby, mutateBrain, nextGeneration, pickByRank, randomPopulation, startArchive, tokenCount, updateArchive,
  genomeKey, individualKey, updateArchiveHeadToHead,
} = require(out + 'forage/coevolve.js');
const { runEpisode, runGroupEpisode, makeController } = require(out + 'forage/episode.js');
const { foragerGenome } = require(out + 'forage/forager.js');
const { DEFAULT_SINGLE_MUTATION, copiesOf, crossover, crossoverTraced, genomeProblem, mutateOnce } = require(out + 'forage/genome.js');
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

// Champions list ---------------------------------------------------------------

test('picking by rank weighs the best count down to the worst 1, and never draws the excluded one', () => {
  const random = new Random(30);
  const n = 5, draws = 150000;
  const counts = new Array(n).fill(0);
  for (let k = 0; k < draws; k++) counts[pickByRank(n, random)]++;
  counts.forEach((c, i) => {
    const expected = (draws * (n - i)) / 15;
    assert.ok(Math.abs(c - expected) < 4 * Math.sqrt(expected), `rank ${i}: ${c} against ${expected}`);
  });
  const without = new Array(n).fill(0);
  for (let k = 0; k < draws; k++) without[pickByRank(n, random, 0)]++;
  assert.equal(without[0], 0);
  without.slice(1).forEach((c, k) => {
    const expected = (draws * (n - 1 - k)) / 10;
    assert.ok(Math.abs(c - expected) < 4 * Math.sqrt(expected), `rank ${k + 1} without the best: ${c} against ${expected}`);
  });
  assert.equal(pickByRank(2, random, 1), 0);
  assert.throws(() => pickByRank(1, random, 0));
});

test('the champions list keeps running averages, lets in babies that beat its worst, and stays at its size', () => {
  const people = randomPopulation(new Random(31), 9);
  // Generation 0: the best 3 of 6 start the list, one scoring each.
  let list = startArchive(people.slice(0, 6), [5, 9, 1, 7, 3, 7], 3, 0);
  assert.deepEqual(list.map((m) => m.individual.id), [2, 4, 6]);
  assert.deepEqual(list.map((m) => m.scores), [[9], [7], [7]]);
  // Generation 1: re-scored, averages over both scorings; baby 7 (8) beats the worst average (5) and enters, baby 8 (5) ties it and does not.
  const step = updateArchive(list, [3, 9, 3], people.slice(6, 8), [8, 5], 3, 1);
  assert.deepEqual(step.list.map((m) => m.individual.id), [4, 7, 2]);
  assert.deepEqual(step.list.map((m) => m.average), [8, 8, 6]);
  assert.deepEqual(step.list.map((m) => m.scores.length), [2, 1, 2]);
  assert.deepEqual(step.entered.map((m) => m.individual.id), [7]);
  assert.deepEqual(step.left.map((m) => m.individual.id), [6]);
  assert.equal(step.left[0].average, 5);
  assert.equal(step.list[1].entered, 1);
  assert.deepEqual(list.map((m) => m.scores), [[9], [7], [7]], 'the old list is not changed');
  // Generation 2: a lucky score washes out; nobody enters; the list never grows.
  list = step.list;
  const next = updateArchive(list, [8, 0, 6], people.slice(8, 9), [1], 3, 2);
  assert.deepEqual(next.list.map((m) => [m.individual.id, m.average]), [[4, 8], [2, 6], [7, 4]]);
  assert.deepEqual(next.entered, []);
  assert.deepEqual(next.left, []);
  assert.equal(next.list.length, 3);
  assert.throws(() => updateArchive(list, [1], [], [], 3, 2));
});

test('individualKey tells apart any change of body or brain, and nothing else', () => {
  const [a, b] = randomPopulation(new Random(40), 2);
  const copy = { ...a, id: 99, sigma: 0.2, parents: [a.id], genome: JSON.parse(JSON.stringify(a.genome)), weights: Float64Array.from(a.weights) };
  assert.equal(individualKey(copy), individualKey(a));
  assert.notEqual(individualKey(b), individualKey(a));
  const nudged = Float64Array.from(a.weights); nudged[904] += 1e-12;
  assert.notEqual(individualKey({ ...a, weights: nudged }), individualKey(a));
  const genome = JSON.parse(JSON.stringify(a.genome)); genome.arms[0].angle += 1e-9;
  assert.notEqual(genomeKey(genome), genomeKey(a.genome));
  assert.notEqual(individualKey({ ...a, genome }), individualKey(a));
});

test('head-to-head entry: a baby must outscore the weakest member on the same seeds; ties keep the member; the first loss ends it', () => {
  const people = randomPopulation(new Random(41), 9);
  const member = (individual, scores) => ({ individual, scores, average: scores.reduce((s, x) => s + x, 0) / scores.length, entered: 0 });
  // Averages 10, 6, 4, 4: the weakest is #4 (tied with #3 but placed lower), then #3, #2, #1.
  const list = [member(people[0], [10, 10]), member(people[1], [6]), member(people[2], [4, 4]), member(people[3], [4])];
  const clone = { ...people[0], id: 50, genome: JSON.parse(JSON.stringify(people[0].genome)), weights: Float64Array.from(people[0].weights) };
  const babies = [people[4], people[5], people[6], clone, people[7]];
  // This generation: #1 scored 1, #2 5, #3 7, #4 3. Babies 9, 3, 7, 20 (a copy of #1), 2.
  const step = updateArchiveHeadToHead(list, [1, 5, 7, 3], babies, [9, 3, 7, 20, 2], 1);
  assert.equal(step.duplicates, 1, 'the copy of #1 is turned away though it scored best');
  assert.deepEqual(step.bouts, [
    { baby: 5, member: 4, babyScore: 9, memberScore: 3, won: true },
    { baby: 7, member: 3, babyScore: 7, memberScore: 7, won: false },   // a tie: the member stays, and no baby after it can do better
  ]);
  assert.deepEqual(step.entered.map((m) => [m.individual.id, m.scores, m.entered]), [[5, [9], 1]]);
  assert.deepEqual(step.left.map((m) => [m.individual.id, m.scores]), [[4, [4, 3]]]);
  // #1 scored only 1 this time, below baby 7's 7, but #1 was not the opponent: it stays, its average falls.
  assert.deepEqual(step.list.map((m) => [m.individual.id, m.average]), [[5, 9], [1, 7], [2, 5.5], [3, 5]]);
  assert.deepEqual(list.map((m) => m.scores), [[10, 10], [6], [4, 4], [4]], 'the old list is not changed');

  // Nobody beats the weakest: nobody enters, everyone's average still moves.
  const none = updateArchiveHeadToHead(list, [1, 5, 7, 3], babies.slice(1, 2), [3], 2);
  assert.deepEqual([none.entered, none.left, none.bouts.map((b) => b.won)], [[], [], [false]]);
  assert.deepEqual(none.list.map((m) => [m.individual.id, m.average]), [[1, 7], [2, 5.5], [3, 5], [4, 3.5]]);
  assert.throws(() => updateArchiveHeadToHead(list, [1], [], [], 2));
});

test('head-to-head entry: each entry makes the next-weakest member the opponent; copies of entrants are turned away, copies of the displaced are not', () => {
  const people = randomPopulation(new Random(42), 8);
  const member = (individual, average) => ({ individual, scores: [average], average, entered: 0 });
  const copy = (individual, id) => ({ ...individual, id, genome: JSON.parse(JSON.stringify(individual.genome)), weights: Float64Array.from(individual.weights) });
  const list = [member(people[0], 10), member(people[1], 8), member(people[2], 5)];
  // This generation the members scored 2, 2 and 6. Babies: x 7, a copy of x 7, z 5, a copy of member #3 6, v 5 (tied with z, after it), u 1.
  const [x, z, v, u] = people.slice(3, 7);
  const babies = [x, copy(x, 60), z, copy(people[2], 61), v, u];
  const step = updateArchiveHeadToHead(list, [2, 2, 6], babies, [7, 7, 5, 6, 5, 1], 1);
  assert.deepEqual(step.bouts.map((b) => [b.baby, b.member, b.won]), [[x.id, 3, true], [61, 2, true], [z.id, 1, true]],
    'opponents weakest first (#3, #2, #1); the copy of #3 enters once #3 is gone');
  assert.equal(step.duplicates, 1, 'the second copy of x');
  assert.deepEqual(step.left.map((m) => m.individual.id), [1, 2, 3]);
  assert.deepEqual(step.list.map((m) => [m.individual.id, m.average]), [[x.id, 7], [61, 6], [z.id, 5]], 'v (5, after z) found nobody left to beat');
  assert.equal(new Set(step.list.map((m) => individualKey(m.individual))).size, 3);
});

test('a crossover reports which parent gave how many of the grown parts, with the same draws as before', () => {
  const people = randomPopulation(new Random(32), 40);
  for (let k = 0; k + 1 < people.length; k += 2) {
    const [a, b] = [people[k].genome, people[k + 1].genome];
    const traced = crossoverTraced(a, b, new Random(k));
    assert.deepEqual(traced.genome, crossover(a, b, new Random(k)));
    assert.equal(traced.fromA + traced.fromB, bodyStats([traced.genome]).meanParts);
  }
});

test('mutateOnce makes exactly one change: one small nudge, or now and then one structural change', () => {
  const random = new Random(33);
  const people = randomPopulation(random, 60);
  const numbers = (genome) => genome.arms.flatMap((arm) => [arm.angle, ...arm.parts.flatMap((p) => [p.length, p.angle])]);
  const shape = (genome) => JSON.stringify({ ...genome, arms: genome.arms.map((arm) => ({ midline: arm.midline, parts: arm.parts.map((p) => [p.type, p.parent]) })) });
  let nudges = 0, structural = 0;
  for (let k = 0; k < 3000; k++) {
    const parent = people[k % people.length].genome;
    const before = JSON.stringify(parent);
    const { genome, change } = mutateOnce(parent, random);
    assert.equal(JSON.stringify(parent), before, 'the parent is not changed');
    assert.equal(genomeProblem(genome), null);
    assert.notEqual(JSON.stringify(genome), before, 'something changed');
    if (['length', 'angle', 'arm angle'].includes(change)) {
      nudges++;
      assert.equal(shape(genome), shape(parent));
      const [x, y] = [numbers(parent), numbers(genome)];
      const changed = x.map((_, i) => i).filter((i) => x[i] !== y[i]);
      assert.equal(changed.length, 1, `one number changed (${change})`);
      const i = changed[0];
      const step = Math.abs(((y[i] - x[i] + 540) % 360) - 180);
      const delta = change === 'length' ? Math.abs(y[i] - x[i]) : step;
      assert.ok(delta < (change === 'length' ? 6 * DEFAULT_SINGLE_MUTATION.lengthStep : 6 * DEFAULT_SINGLE_MUTATION.angleStep), `${change} step ${delta}`);
    } else {
      structural++;
    }
  }
  const share = structural / 3000;
  assert.ok(Math.abs(share - DEFAULT_SINGLE_MUTATION.structural) < 0.03, `structural share ${share}`);
  assert.ok(nudges > 0);
});

test('babies are crossed over, brain-mixed and mutated at the set rates, a quarter of them exact copies', () => {
  const ranked = randomPopulation(new Random(34), 50);
  const byId = new Map(ranked.map((p) => [p.id, p]));
  const n = 4000;
  const babies = babiesFrom(ranked, new Random(35), 1001, 1, { ...DEFAULT_ARCHIVE, babies: n });
  assert.deepEqual(babies.map((b) => b.id), Array.from({ length: n }, (_, i) => 1001 + i));
  const near = (count, total, p, what) => {
    const sd = Math.sqrt(total * p * (1 - p));
    assert.ok(Math.abs(count - total * p) < 4 * sd, `${what}: ${count} of ${total}, expected ${total * p}`);
  };
  const crossed = babies.filter((b) => b.origin.crossover);
  near(crossed.length, n, 0.5, 'crossover');
  near(crossed.filter((b) => b.origin.brainMix).length, crossed.length, 0.2, 'brains mixed');
  assert.ok(babies.filter((b) => !b.origin.crossover).every((b) => !b.origin.brainMix));
  near(babies.filter((b) => b.origin.body).length, n, 0.5, 'body changed');
  near(babies.filter((b) => b.origin.brain).length, n, 0.5, 'brain mutated');
  // Neither mutated: a quarter; of those, the ones without crossover are exact copies of their parent (an eighth).
  near(babies.filter((b) => !b.origin.body && !b.origin.brain).length, n, 0.25, 'not mutated');
  const copies = babies.filter((b) => !b.origin.crossover && !b.origin.body && !b.origin.brain);
  near(copies.length, n, 0.125, 'exact copies');
  for (const baby of babies) {
    assert.equal(genomeProblem(baby.genome), null);
    assert.equal(baby.weights.length, 905);
    assert.equal(baby.born, 1);
    assert.equal(baby.parents.length, baby.origin.crossover ? 2 : 1);
    if (baby.origin.crossover) assert.notEqual(baby.parents[0], baby.parents[1]);
    const first = byId.get(baby.parents[0]);
    assert.equal(baby.founder, first.founder);
    if (!baby.origin.brain && !baby.origin.brainMix) {
      assert.deepEqual(Array.from(baby.weights), Array.from(first.weights), 'the brain comes whole from the first parent');
      assert.equal(baby.sigma, first.sigma);
    }
    if (!baby.origin.crossover && !baby.origin.body) assert.deepEqual(baby.genome, first.genome);
  }
  for (const copy of copies) {
    const parent = byId.get(copy.parents[0]);
    assert.deepEqual(copy.genome, parent.genome);
    assert.deepEqual(Array.from(copy.weights), Array.from(parent.weights));
  }
  // The brain's parent (the first) gave at least as many of the body's grown parts as the other.
  const same = (x, y) => JSON.stringify(x) === JSON.stringify(y);
  for (const baby of crossed.filter((b) => !b.origin.body)) {
    const [major, minor] = baby.parents.map((id) => byId.get(id));
    let fromMajor = 0, fromMinor = 0;
    baby.genome.arms.forEach((arm, i) => {
      const parts = copiesOf(baby.genome, arm) * arm.parts.length;
      if (same(arm, major.genome.arms[i])) fromMajor += parts;
      else if (same(arm, minor.genome.arms[i])) fromMinor += parts;
      else assert.fail('every arm comes whole from a parent');
    });
    assert.ok(fromMajor >= fromMinor, `${fromMajor} parts from the brain's parent, ${fromMinor} from the other`);
  }
  // Rank-weighted parents: the best 10 of 50 are first parents far more often than the worst 10.
  const best = babies.filter((b) => b.parents[0] <= 10).length, worst = babies.filter((b) => b.parents[0] > 40).length;
  assert.ok(best > 3 * worst, `best ${best}, worst ${worst}`);
  assert.deepEqual(babiesFrom(ranked, new Random(35), 1001, 1, { ...DEFAULT_ARCHIVE, babies: 20 }), babies.slice(0, 20), 'same seed, same babies');
  assert.equal(makeBaby(ranked.slice(0, 1), new Random(36), 1, 1).parents.length, 1, 'a list of one has no crossover');
});

test('a short last tank is filled with others who play there once more, uncounted', () => {
  const seeds = [1, 2];
  const jobs = groupJobs(10, 4, seeds, new Random(37), true);
  assert.equal(jobs.length, 6);
  for (const seed of seeds) {
    const onSeed = jobs.filter((job) => job.seed === seed);
    assert.deepEqual(onSeed.flatMap((job) => job.members).sort((a, b) => a - b), Array.from({ length: 10 }, (_, i) => i));
    assert.ok(onSeed.every((job) => job.members.length + job.fillers.length === 4));
    const last = onSeed[2];
    assert.equal(last.members.length, 2);
    assert.equal(new Set(last.fillers).size, 2);
    assert.ok(last.fillers.every((f) => !last.members.includes(f)));
  }
  assert.ok(groupJobs(10, 4, seeds, new Random(37)).every((job) => job.fillers.length === 0), 'no fillers unless asked');
  assert.deepEqual(groupJobs(200, 4, seeds, new Random(14), true), groupJobs(200, 4, seeds, new Random(14)), 'nothing changes when the groups are full');
});

test('tiny champions-list runs (alone, and in filled tanks of 4) run end to end and replay exactly', async () => {
  const { DEFAULTS, evolve } = require('../tools/coevolve.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coevolve-'));
  const tiny = { ...DEFAULTS, out: dir, population: 12, breeding: 'archive', archive: 4, babies: 7, ticks: 300, generations: 4, workers: 2,
    heldout: 2, final: 2, finalists: 6, heldoutEvery: 2, checkpointEvery: 2, quiet: 1, minScorings: 2 };
  const strip = (result) => ({
    curve: result.curve.map(({ seconds, generationSeconds, ...row }) => row),
    top: result.top.map(({ run, ...individual }) => individual),
    final: result.final,
  });
  try {
    const a = await evolve({ ...tiny, run: 'a' });
    const b = await evolve({ ...tiny, run: 'b' });
    assert.deepEqual(strip(a), strip(b));
    assert.equal(a.curve.length, 4);
    assert.equal(a.curve[0].archive.size, 4);
    for (const row of a.curve.slice(1)) {
      assert.equal(row.archive.size, 4);
      assert.equal(row.archive.entered, row.archive.left);
      assert.equal(row.archive.babiesByKind.all, 7);
    }
    assert.equal(a.top.length, 4);
    assert.ok(a.top[0].scorings >= 1 && a.top[0].heldoutRank >= 1);
    const population = JSON.parse(fs.readFileSync(path.join(dir, 'coevo-a', 'population.json'), 'utf8'));
    assert.equal(population.list.length, 4);
    assert.equal(population.babies.length, 7);
    const tenure = JSON.parse(fs.readFileSync(path.join(dir, 'coevo-a', 'tenure.json'), 'utf8'));
    assert.equal(tenure.current.length, 4);
    assert.equal(tenure.left.length, a.curve.reduce((sum, row) => sum + row.archive.left, 0));
    // 4 + 7 = 11 scored per generation: tanks of 4, 4 and 3 + 1 filler.
    const tanks = { ...tiny, group: 4, fill: 1, companions: 3 };
    const c = await evolve({ ...tanks, run: 'c' });
    const d = await evolve({ ...tanks, run: 'd' });
    assert.deepEqual(strip(c), strip(d));
    assert.notDeepEqual(strip(c).curve.map((row) => row.mean), strip(a).curve.map((row) => row.mean));
    assert.ok(c.final.alone && c.final.top4Together.length === 4);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('tiny champions-list runs with head-to-head entry (alone and in tanks) replay exactly and keep the list distinct', async () => {
  const { DEFAULTS, evolve } = require('../tools/coevolve.cjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coevolve-'));
  const tiny = { ...DEFAULTS, out: dir, population: 12, breeding: 'archive', entry: 'h2h', archive: 4, babies: 7, ticks: 300, generations: 4, workers: 2,
    heldout: 2, final: 2, finalists: 6, heldoutEvery: 2, checkpointEvery: 2, quiet: 1, minScorings: 3 };
  const strip = (result) => ({
    curve: result.curve.map(({ seconds, generationSeconds, ...row }) => row),
    top: result.top.map(({ run, ...individual }) => individual),
    final: result.final,
  });
  try {
    for (const extra of [{}, { group: 4, fill: 1, companions: 3 }]) {
      const a = await evolve({ ...tiny, ...extra, run: 'a' });
      const b = await evolve({ ...tiny, ...extra, run: 'b' });
      assert.deepEqual(strip(a), strip(b));
      for (const row of a.curve.slice(1)) {
        assert.equal(row.archive.size, 4);
        assert.equal(row.archive.entered, row.archive.left);
        assert.equal(row.archive.distinct, 4);
        assert.ok(row.archive.bouts >= row.archive.entered);
      }
      // The champion: scored 3+ times if anyone was, else among those scored most.
      const population = JSON.parse(fs.readFileSync(path.join(dir, 'coevo-a', 'population.json'), 'utf8'));
      const most = Math.max(...population.list.map((m) => m.scorings));
      const pool = population.list.filter((m) => (most >= 3 ? m.scorings >= 3 : m.scorings === most));
      assert.equal(a.top[0].id, pool.sort((p, q) => q.average - p.average)[0].id);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
