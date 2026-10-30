const test = require('node:test');
const assert = require('node:assert/strict');

const { DEFAULT_GROWTH, GrowingBody, uniformSun } = require('../node_modules/.cache/biolife-tests/segments/growth.js');
const { DEFAULT_MUTATION, mutate } = require('../node_modules/.cache/biolife-tests/segments/mutation.js');
const { ROSETTE, randomGenome, seededRandom } = require('../node_modules/.cache/biolife-tests/segments/plants.js');
const { DEFAULT_TANK, Tank } = require('../node_modules/.cache/biolife-tests/segments/tank.js');

const DT = 0.1;

function balance(body) {
  const l = body.ledger;
  return l.seed + l.income - l.upkeep - l.building - l.muscle - l.seeds + l.eaten - l.bitten - l.lost - body.totalEnergy();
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

const { traitShares } = require('../node_modules/.cache/biolife-tests/segments/growth.js');

function oneSegment(traits, extra = {}) {
  return { seed: 0, seedEnergy: 1, symbols: [{ name: 'blob', maxLength: 0.6, width: 0.3, photosynthesis: 0, growthRate: 0.1, sproutAt: 1, children: [], traits, ...extra }] };
}

test('trait shares always add up to one, and old genomes are green and plain', () => {
  const shares = traitShares({ photosynthesis: 0, traits: [2, -1, 0.5, 3] });
  assert.ok(Math.abs(shares.green + shares.mouth + shares.nose + shares.plain - 1) < 1e-12);
  assert.ok(shares.plain > shares.green && shares.green > shares.nose && shares.nose > shares.mouth);
  assert.deepEqual(traitShares({ photosynthesis: 0.7 }), { green: 0.7, mouth: 0, nose: 0, plain: 1 - 0.7 });
});

test('a mouth eats food it touches; the same segment without a mouth does not', () => {
  const quiet = { ...DEFAULT_TANK, initialFood: 0, foodSpawnRate: 0, maxCreatures: 1 };
  for (const [traits, shouldEat] of [[[-9, 3, -9, -9], true], [[-9, -9, -9, 3], false]]) {
    const tank = new Tank([oneSegment(traits)], uniformSun(1), quiet, 1);
    const body = tank.creatures[0].body;
    for (let t = 0; t < 10; t += DT) tank.step(DT);
    const [segment] = body.worldSegments().map(s => s.segment);
    tank.food.push({ x: (segment.a.x + segment.b.x) / 2, y: (segment.a.y + segment.b.y) / 2, energy: 5 });
    const before = body.ledger.eaten;
    for (let t = 0; t < 2; t += DT) tank.step(DT);
    if (shouldEat) {
      assert.ok(body.ledger.eaten - before > 0.1, `ate ${body.ledger.eaten - before}`);
      assert.ok(Math.abs(body.ledger.eaten - tank.foodEaten * DEFAULT_TANK.digestion) < 1e-9);
    } else {
      assert.equal(body.ledger.eaten, before);
    }
    assert.ok(Math.abs(balance(body)) < 1e-9 * (body.ledger.seed + body.ledger.income + body.ledger.eaten + 1));
  }
});

test('smell is stronger nearer food and fades with distance', () => {
  const tank = new Tank([], uniformSun(1), { ...DEFAULT_TANK, initialFood: 0, foodSpawnRate: 0 }, 1);
  tank.food.push({ x: 10, y: 10, energy: 4 });
  assert.ok(Math.abs(tank.smellAt(10, 10) - 4) < 1e-12);
  assert.ok(tank.smellAt(11, 10) > tank.smellAt(13, 10));
  assert.ok(tank.smellAt(30, 10) < 1e-6);
  // The tank wraps: food near one edge smells near the opposite edge.
  tank.food = [{ x: 0.5, y: 10, energy: 4 }];
  assert.ok(Math.abs(tank.smellAt(DEFAULT_TANK.width - 0.5, 10) - tank.smellAt(1.5, 10)) < 1e-12);
});

test('a muscle that only listens to smell moves when its nose smells food and not otherwise', () => {
  const genome = { seed: 0, seedEnergy: 1, symbols: [
    { name: 'nose', maxLength: 0.5, width: 0.3, photosynthesis: 0, growthRate: 0.2, sproutAt: 1, traits: [0, -9, 3, -9], children: [{ symbol: 1, angle: 0 }] },
    { name: 'tail', maxLength: 0.5, width: 0.3, photosynthesis: 0, growthRate: 0.2, sproutAt: 1, traits: [0, -9, -9, 0], children: [],
      muscle: { strength: 1, memoryWeights: [0, 0, 0, 0, 0, 0], stepWeights: [0, 0, 0, 0, 0, 5] } },
  ] };
  for (const withFood of [false, true]) {
    const tank = new Tank([genome], uniformSun(1), { ...DEFAULT_TANK, initialFood: 0, foodSpawnRate: 0, maxCreatures: 1 }, 1);
    const body = tank.creatures[0].body;
    if (withFood) tank.food.push({ x: body.pose.x + 1, y: body.pose.y, energy: 20 });
    for (let t = 0; t < 15; t += DT) tank.step(DT);
    const bend = body.modules[1] ? Math.abs(body.modules[1].bend) : 0;
    if (withFood) assert.ok(bend > 0.3, `bend ${bend}`); else assert.equal(bend, 0);
  }
});

test('dead segments leave food where they died', () => {
  let sun = 1;
  const tank = new Tank([ROSETTE], () => sun, { ...DEFAULT_TANK, initialFood: 0, foodSpawnRate: 0 }, 1);
  for (let t = 0; t < 120; t += DT) tank.step(DT);
  const segments = tank.creatures[0].body.livingCount();
  sun = 0;
  for (let t = 0; t < 400 && tank.living().length; t += DT) tank.step(DT);
  assert.ok(tank.food.length >= segments, `${tank.food.length} food from ${segments} segments`);
  assert.ok(tank.food.every(food => food.energy > 0));
});

test('food does not rot, and new food keeps appearing up to the limit', () => {
  const options = { ...DEFAULT_TANK, initialFood: 0, foodSpawnRate: 2, maxFood: 50 };
  const tank = new Tank([], uniformSun(1), options, 1);
  tank.food.push({ x: 5, y: 5, energy: 3 });
  for (let t = 0; t < 10; t += DT) tank.step(DT);
  assert.equal(tank.food[0].energy, 3);
  assert.ok(Math.abs(tank.food.length - 21) <= 1, `${tank.food.length} food after 10 s`);
  for (let t = 0; t < 60; t += DT) tank.step(DT);
  assert.equal(tank.food.length, 50);
});

test('a segment with children can fruit instead, becoming a tip that buds seeds', () => {
  const genome = (budChance) => ({ seed: 0, seedEnergy: 0.5, symbols: [
    { name: 'stem', maxLength: 0.5, width: 0.3, photosynthesis: 0.9, growthRate: 0.2, sproutAt: 1, budChance, children: [{ symbol: 1, angle: 0.5 }] },
    { name: 'leaf', maxLength: 0.5, width: 0.3, photosynthesis: 0.9, growthRate: 0.2, sproutAt: 1, budChance, children: [] },
  ] });
  const options = { ...DEFAULT_TANK, initialFood: 0, foodSpawnRate: 0, maxCreatures: 1 };
  const fruiting = new Tank([genome(1)], uniformSun(1), { ...options, maxCreatures: 5 }, 1);
  for (let t = 0; t < 60; t += DT) fruiting.step(DT);
  const founder = fruiting.creatures.find(c => c.parent < 0);
  assert.equal(founder.body.modules.length, 1, 'never grew its child');
  assert.equal(founder.body.modules[0].fruiting, true);
  assert.ok(fruiting.births > 0);

  const growing = new Tank([genome(0)], uniformSun(1), options, 1);
  for (let t = 0; t < 60; t += DT) growing.step(DT);
  assert.equal(growing.creatures[0].body.modules.length, 2);
  assert.equal(growing.creatures[0].body.modules[0].fruiting, false);
});

test('a mouth drains living segments of other creatures it touches, but never its own body', () => {
  const options = { ...DEFAULT_TANK, initialFood: 0, foodSpawnRate: 0, maxCreatures: 2 };
  const mouthy = { seed: 0, seedEnergy: 1, symbols: [
    { name: 'mouth', maxLength: 0.6, width: 0.3, photosynthesis: 0, growthRate: 0.2, sproutAt: 1, budChance: 0, traits: [0, 3, -9, -9], children: [{ symbol: 1, angle: 0.3 }] },
    { name: 'leaf', maxLength: 0.6, width: 0.3, photosynthesis: 0, growthRate: 0.2, sproutAt: 1, budChance: 0, traits: [3, -9, -9, -9], children: [] },
  ] };
  const leafy = { seed: 0, seedEnergy: 3, symbols: [
    { name: 'leaf', maxLength: 0.6, width: 0.3, photosynthesis: 1, growthRate: 0.2, sproutAt: 1, budChance: 0, children: [] },
  ] };
  const tank = new Tank([mouthy, leafy], uniformSun(1), options, 1);
  const [predator, prey] = tank.creatures.map(c => c.body);
  prey.pose = { ...predator.pose };
  for (let t = 0; t < 20; t += DT) tank.step(DT);
  assert.ok(prey.ledger.bitten > 0.1, `prey lost ${prey.ledger.bitten}`);
  assert.ok(Math.abs(predator.ledger.eaten - prey.ledger.bitten * DEFAULT_TANK.digestion) < 1e-9);
  assert.equal(predator.ledger.bitten, 0, 'its own leaf touches its mouth but is never bitten');
  for (const body of [predator, prey]) {
    const l = body.ledger;
    assert.ok(Math.abs(balance(body)) < 1e-9 * (l.seed + l.income + l.eaten + 1));
  }
});
