const test = require('node:test');
const assert = require('node:assert/strict');

const {
  DEFAULT_GROWTH,
  GrowingBody,
  absorbedLight,
  uniformSun,
} = require('../node_modules/.cache/biolife-tests/segments/growth.js');
const { BUSH, FERN, PALE_BUSH, ROSETTE } = require('../node_modules/.cache/biolife-tests/segments/plants.js');

const DT = 0.1;

function grow(genome, seconds, sun = uniformSun(1), params = DEFAULT_GROWTH) {
  const body = new GrowingBody(genome, sun, params);
  for (let t = 0; t < seconds; t += DT) {
    body.step(DT);
  }
  return body;
}

function balance(body) {
  const l = body.ledger;
  return l.seed + l.income - l.upkeep - l.building - l.muscle + l.eaten - l.bitten - l.lost - body.totalEnergy();
}

test('energy is conserved: stores equal seed plus sunlight minus upkeep, building, and losses', () => {
  for (const genome of [FERN, BUSH, ROSETTE, PALE_BUSH]) {
    const body = grow(genome, 300);
    const scale = body.ledger.seed + body.ledger.income;
    assert.ok(Math.abs(balance(body)) < 1e-9 * scale, `imbalance ${balance(body)} of ${scale}`);
  }
});

test('a leaf alone absorbs the sunlight on its area; stacked leaves share it; separate leaves do not', () => {
  const widths = [0.4, 0.4];
  const leaf = (y) => ({ a: { x: 0.05, y }, b: { x: 1.05, y } });
  const alone = absorbedLight([{ index: 0, segment: leaf(0.3) }], widths, uniformSun(2), 0.2);
  assert.ok(Math.abs(alone.get(0) - 2 * 0.4) < 1e-9, `alone ${alone.get(0)}`);

  const stacked = absorbedLight([{ index: 0, segment: leaf(0.3) }, { index: 1, segment: leaf(0.3) }], widths, uniformSun(2), 0.2);
  assert.ok(Math.abs(stacked.get(0) - 0.4) < 1e-9 && Math.abs(stacked.get(1) - 0.4) < 1e-9);

  const apart = absorbedLight([{ index: 0, segment: leaf(0.3) }, { index: 1, segment: leaf(3.3) }], widths, uniformSun(2), 0.2);
  assert.ok(Math.abs(apart.get(0) - 0.8) < 1e-9 && Math.abs(apart.get(1) - 0.8) < 1e-9);
});

test('the rosette grows its stalk, six leaf stalks, and six leaves to full size, then stops and banks energy', () => {
  const body = grow(ROSETTE, 300);
  assert.equal(body.livingCount(), 13);
  assert.equal(body.deaths, 0);
  for (const m of body.modules) {
    assert.ok(Math.abs(m.length - body.gene(m).maxLength) < 1e-9);
  }
  const before = body.totalEnergy();
  for (let i = 0; i < 100; i++) {
    body.step(DT);
  }
  assert.equal(body.livingCount(), 13);
  assert.ok(body.totalEnergy() > before + 10, 'surplus accumulates once growth stops');
});

test('a symmetric genome grows a mirror-symmetric body that does not turn', () => {
  const body = grow(ROSETTE, 300);
  assert.ok(Math.abs(body.pose.y) < 1e-9 && Math.abs(body.pose.heading) < 1e-9, `${body.pose.y}, ${body.pose.heading}`);
  // Modules 1-6 are the leaf stalks in angle order; each leaf is matched
  // by the stalk it grew from, since leaves sprout in whatever order their
  // stalks can afford them.
  const m = body.modules;
  const leafOf = (stalk) => m.findIndex(x => x.parent === stalk);
  const pairs = [[1, 6], [2, 5], [3, 4]];
  for (const [left, right] of [...pairs, ...pairs.map(([l, r]) => [leafOf(l), leafOf(r)])]) {
    const [a, b] = [m[left], m[right]];
    assert.ok(a.alive && b.alive);
    assert.ok(Math.abs(a.energy - b.energy) < 1e-6 * Math.max(1, a.energy), `${left}: ${a.energy} vs ${right}: ${b.energy}`);
  }
});

test('a seed in darkness spends its reserve on one round of growth, then starves', () => {
  const body = grow(BUSH, 60, uniformSun(0));
  assert.equal(body.alive, false);
  assert.ok(body.modules.length <= 3, `${body.modules.length} segments`);
  assert.equal(body.ledger.income, 0);
});

test('barely photosynthetic tissue cannot pay its upkeep, but the same bush in green survives', () => {
  assert.equal(grow(PALE_BUSH, 120).alive, false);
  const bush = grow(BUSH, 120);
  assert.equal(bush.alive, true);
  assert.ok(bush.livingCount() > 30);
});

test('a forking bush shades itself and sheds starved branches while it keeps growing', () => {
  const body = grow(BUSH, 150);
  assert.ok(body.alive);
  assert.ok(body.deaths > 0, 'some shaded branches die');
  assert.ok(body.livingCount() > 100);
});

test('the fern keeps extending its stem and adding leaves', () => {
  const early = grow(FERN, 100).livingCount();
  const later = grow(FERN, 300).livingCount();
  assert.ok(later > early + 10, `${early} then ${later}`);
});

test('growth is deterministic', () => {
  const first = grow(BUSH, 100);
  const second = grow(BUSH, 100);
  assert.deepEqual(first.modules, second.modules);
  assert.deepEqual(first.pose, second.pose);
});

test('growing pushes on the water, so the body drifts a little but stays put overall', () => {
  const body = grow(FERN, 200);
  const moved = Math.hypot(body.pose.x, body.pose.y);
  assert.ok(moved > 0.01 && moved < 2, `moved ${moved}`);
});

test('random genomes are reproducible from their seed and stay within bounds', () => {
  const { randomGenome } = require('../node_modules/.cache/biolife-tests/segments/plants.js');
  assert.deepEqual(randomGenome(7), randomGenome(7));
  assert.notDeepEqual(randomGenome(7), randomGenome(8));
  for (let seed = 1; seed <= 200; seed++) {
    const genome = randomGenome(seed);
    assert.ok(genome.symbols.length >= 1 && genome.symbols.length <= 4);
    for (const gene of genome.symbols) {
      assert.ok(gene.maxLength >= 0.2 && gene.maxLength <= 1.2 && gene.width >= 0.05 && gene.width <= 0.4);
      assert.ok(gene.photosynthesis >= 0 && gene.photosynthesis <= 1 && gene.children.length <= 3);
      for (const child of gene.children) {
        assert.ok(child.symbol >= 0 && child.symbol < genome.symbols.length);
      }
    }
  }
});

test('sprouting is funded: the parent pays for every bud, and waits until it can', () => {
  const params = { ...DEFAULT_GROWTH, seedEnergy: 0.3 };
  const genome = { seed: 0, symbols: [
    { name: 'stalk', maxLength: 0.1, width: 0.1, photosynthesis: 0, growthRate: 1, sproutAt: 1, children: [{ symbol: 1, angle: 0.5 }, { symbol: 1, angle: -0.5 }] },
    { name: 'leaf', maxLength: 1, width: 0.4, photosynthesis: 1, growthRate: 0.05, sproutAt: 1, children: [] },
  ] };
  const budCost = 2 * DEFAULT_GROWTH.buildCost * 0.4 * DEFAULT_GROWTH.budLength;

  // In the dark, a seed left with less than the bud cost never sprouts.
  const poor = new GrowingBody(genome, uniformSun(0), { ...params, seedEnergy: 0.02 });
  for (let i = 0; i < 50; i++) poor.step(DT);
  assert.equal(poor.modules.length, 1);

  // With enough, it sprouts both buds at bud length, paid from its own store.
  const rich = new GrowingBody(genome, uniformSun(0), params);
  let before = 0;
  for (let i = 0; i < 50 && rich.modules.length === 1; i++) {
    before = rich.modules[0].energy;
    rich.step(DT);
  }
  assert.equal(rich.modules.length, 3);
  assert.ok(rich.modules.slice(1).every(m => m.length === DEFAULT_GROWTH.budLength));
  assert.ok(before >= budCost, `had ${before}, buds cost ${budCost}`);
  assert.ok(Math.abs(balance(rich)) < 1e-12);
});

test('every segment that dies leaves food where it was, worth its full building cost plus any energy it held', () => {
  let sun = 1;
  const body = new GrowingBody(ROSETTE, () => sun);
  for (let t = 0; t < 200; t += DT) body.step(DT);
  const placed = body.worldSegments().map(({ index, segment }) => ({
    index,
    middle: { x: (segment.a.x + segment.b.x) / 2, y: (segment.a.y + segment.b.y) / 2 },
    area: body.area(body.modules[index]),
  }));
  sun = 0;
  for (let t = 0; t < 600 && body.alive; t += DT) body.step(DT);
  assert.equal(body.alive, false);
  assert.equal(body.remains.length, body.deaths);
  assert.equal(body.remains.length, placed.length);
  for (const remains of body.remains) {
    const match = placed.find(p => Math.hypot(p.middle.x - remains.position.x, p.middle.y - remains.position.y) < 1e-6);
    assert.ok(match, 'food lies at the middle of a segment that died');
    assert.ok(remains.energy >= DEFAULT_GROWTH.remainsFraction * DEFAULT_GROWTH.buildCost * match.area - 1e-12);
  }
});

test('a segment held back by the segment limit sprouts its remaining buds once there is room', () => {
  const { DEFAULT_GROWTH: P } = require('../node_modules/.cache/biolife-tests/segments/growth.js');
  const genome = { seed: 0, symbols: [
    { name: 'stem', maxLength: 0.5, width: 0.2, photosynthesis: 0.9, growthRate: 0.5, sproutAt: 1, children: [{ symbol: 1, angle: -0.5 }, { symbol: 1, angle: 0 }, { symbol: 1, angle: 0.5 }] },
    { name: 'leaf', maxLength: 0.5, width: 0.2, photosynthesis: 0.9, growthRate: 0.5, sproutAt: 1, children: [] },
  ] };
  const body = new GrowingBody(genome, uniformSun(1), { ...P, maxSegments: 3 });
  for (let t = 0; t < 30; t += 0.1) body.step(0.1);
  assert.equal(body.livingCount(), 3);
  assert.equal(body.modules[0].sprouted, false, 'one bud is still waiting for room');
  body.modules[1].energy = -1;
  body.step(0.1);
  assert.equal(body.modules[1].alive, false);
  for (let t = 0; t < 1; t += 0.1) body.step(0.1);
  assert.equal(body.livingCount(), 3, 'the waiting bud sprouted');
  assert.equal(body.modules[0].sprouted, true);
  assert.equal(body.modules[3].angle, 0.5, 'it is the third child');
});
