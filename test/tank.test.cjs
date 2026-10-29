const test = require('node:test');
const assert = require('node:assert/strict');

const { DEFAULT_GROWTH, GrowingBody, uniformSun } = require('../node_modules/.cache/biolife-tests/segments/growth.js');
const { DEFAULT_MUTATION, mutate } = require('../node_modules/.cache/biolife-tests/segments/mutation.js');
const { ROSETTE, randomGenome, seededRandom } = require('../node_modules/.cache/biolife-tests/segments/plants.js');
const { DEFAULT_TANK, Tank } = require('../node_modules/.cache/biolife-tests/segments/tank.js');

const DT = 0.1;

function balance(body) {
  const l = body.ledger;
  return l.seed + l.income - l.upkeep - l.building - l.muscle - l.seeds - l.lost - body.totalEnergy();
}

test('only full-grown tips bud, each seed costs the genome seed energy, and energy is conserved', () => {
  const genome = { ...ROSETTE, seedEnergy: 2 };
  const body = new GrowingBody(genome, uniformSun(1));
  body.canBud = true;
  const budded = [];
  for (let t = 0; t < 400; t += DT) {
    body.step(DT);
    budded.push(...body.seeds);
    body.seeds = [];
  }
  assert.ok(budded.length > 3, `${budded.length} seeds`);
  assert.ok(budded.every(seed => seed.energy === 2));
  assert.ok(Math.abs(body.ledger.seeds - 2 * budded.length) < 1e-9);
  assert.ok(Math.abs(balance(body)) < 1e-9 * (body.ledger.seed + body.ledger.income));
  // Leaves are the rosette's only tips; every seed comes off a leaf's outer end.
  const leafTips = body.worldSegments()
    .filter(({ index }) => body.modules[index].symbol === 2)
    .map(({ segment }) => segment.b);
  for (const seed of budded) {
    const nearest = Math.min(...leafTips.map(tip => Math.hypot(tip.x - seed.position.x, tip.y - seed.position.y)));
    assert.ok(nearest < 0.05, `seed ${nearest} from the nearest leaf tip`);
  }
});

test('a body outside a tank does not bud', () => {
  const body = new GrowingBody({ ...ROSETTE, seedEnergy: 2 }, uniformSun(1));
  for (let t = 0; t < 400; t += DT) body.step(DT);
  assert.equal(body.ledger.seeds, 0);
});

test('mutation is reproducible, keeps genomes valid, and does nothing at zero rates', () => {
  const parent = { ...randomGenome(5, { muscles: true }), seedEnergy: 1 };
  assert.deepEqual(mutate(parent, seededRandom(3)), mutate(parent, seededRandom(3)));

  const none = { pointChance: 0, addChild: 0, removeChild: 0, addMuscle: 0, removeMuscle: 0, duplicateType: 0 };
  assert.deepEqual(mutate(parent, seededRandom(3), none), parent);

  let genome = parent;
  const random = seededRandom(11);
  for (let i = 0; i < 2000; i++) {
    genome = mutate(genome, random, { ...DEFAULT_MUTATION, pointChance: 0.3 });
    assert.ok(genome.symbols.length >= 1 && genome.symbols.length <= 8);
    for (const gene of genome.symbols) {
      assert.ok(gene.children.length <= 4);
      assert.ok(gene.children.every(child => child.symbol >= 0 && child.symbol < genome.symbols.length));
      assert.ok(gene.photosynthesis >= 0 && gene.photosynthesis <= 1 && gene.width >= 0.02 && gene.maxLength >= 0.1);
    }
    assert.ok(genome.seedEnergy >= 0.2 && genome.seedEnergy <= 20);
  }
  assert.notDeepEqual(genome, parent);
});

test('a tank grows a population of mutated descendants without exceeding its limit', () => {
  const founders = Array.from({ length: 20 }, (_, k) => randomGenome(101 + k, { muscles: true }));
  const tank = new Tank(founders, uniformSun(1), DEFAULT_TANK, 1);
  for (let t = 0; t < 200; t += DT) {
    tank.step(DT);
    assert.ok(tank.living().length <= DEFAULT_TANK.maxCreatures);
  }
  assert.ok(tank.births > 0);
  const children = tank.creatures.filter(c => c.parent >= 0);
  assert.ok(children.length > 0);
  for (const child of children) {
    const parent = tank.creatures.find(c => c.id === child.parent);
    if (parent) {
      assert.equal(child.generation, parent.generation + 1);
      assert.equal(child.body.ledger.seed, parent.genome.seedEnergy);
    }
  }
});

test('the tank is deterministic', () => {
  const run = () => {
    const tank = new Tank(Array.from({ length: 10 }, (_, k) => randomGenome(k + 1, { muscles: true })), uniformSun(1), DEFAULT_TANK, 4);
    for (let t = 0; t < 100; t += DT) tank.step(DT);
    return tank.creatures.map(c => [c.id, c.parent, c.body.pose.x, c.body.totalEnergy()]);
  };
  assert.deepEqual(run(), run());
});
