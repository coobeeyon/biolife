// The brain trainer's episodes (src/biots/training.ts): clonal mothers breed
// true, energy gathered counts inflows only, and an episode replays from its
// seed with the test biot always at the centre.
const test = require('node:test');
const assert = require('node:assert/strict');

const out = '../node_modules/.cache/biolife-tests/biots/';
const { Random } = require(out + 'random.js');
const { randomGenome, randomBrain } = require(out + 'genome.js');
const { flattenBrain } = require(out + 'brain.js');
const { Biot } = require(out + 'biot.js');
const { reproduce } = require(out + 'reproduction.js');
const { World } = require(out + 'world.js');
const { DEFAULT_SETTINGS } = require(out + 'rules.js');
const { episodeWorld, fixedGate, runEpisode } = require(out + 'training.js');

test('a clonal mother has exact female clonal children, even when fertilised', () => {
  const settings = { ...DEFAULT_SETTINGS, mutationChance: 1024 };   // Every gene would mutate
  const world = new World(4, { ...settings, initialPopulation: 0 });
  const genome = randomGenome(new Random(8));
  genome.chanceMale = 255;
  const mother = new Biot({ id: world.nextId(), motherId: 0, generation: 0, genome, male: false, newborn: false, settings: world.settings, clonal: true });
  mother.x = 300; mother.y = 300;
  world.biots.push(mother);
  mother.mate = randomGenome(new Random(9));
  mother.energy = 2 * mother.adultBase;
  assert.ok(reproduce(world, mother) > 0);
  const children = world.biots.filter((biot) => biot.motherId === mother.id);
  for (const child of children) {
    assert.equal(child.clonal, true);
    assert.equal(child.male, false);
    assert.deepEqual(flattenBrain(child.genome.brain), flattenBrain(genome.brain));
    assert.deepEqual(child.genome.templates, genome.templates);
    assert.equal(child.genome.armCount, genome.armCount);
  }
});

test('energy gathered is leaf income and bonus, never reduced by upkeep', () => {
  const genome = randomGenome(new Random(12));
  const biot = new Biot({ id: 1, motherId: 0, generation: 0, genome, male: false, newborn: false, settings: { ...DEFAULT_SETTINGS } });
  biot.x = 400; biot.y = 300;
  biot.live({ reproduce() {} });
  const leaf = 2 * biot.body.liveLeaf;
  assert.equal(biot.gathered, leaf + Math.trunc((biot.body.area / DEFAULT_SETTINGS.areaBonusDivisor) * leaf));
});

test('an episode replays from its seed, and only the test brain differs between same-seed episodes', () => {
  const body = randomGenome(new Random(2026));
  const brain = flattenBrain(randomBrain(new Random(3)));
  const options = { seed: 77, body, weights: brain, ticks: 600 };
  assert.deepEqual(runEpisode(options), runEpisode(options));

  const a = episodeWorld(options);
  const b = episodeWorld({ ...options, weights: fixedGate(brain, 20) });
  assert.equal(a.biots[0].clonal, true);
  assert.equal(a.biots[0].male, false);
  assert.equal(a.biots.length, 1 + DEFAULT_SETTINGS.initialPopulation);
  assert.ok(Math.abs(a.biots[0].left + a.biots[0].right - DEFAULT_SETTINGS.width) <= 2, 'box centred');
  assert.deepEqual(a.biots.map((biot) => [biot.x, biot.y, biot.genome.species]), b.biots.map((biot) => [biot.x, biot.y, biot.genome.species]));
  assert.equal(a.settings.learning, false);
});
