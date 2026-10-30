const test = require('node:test');
const assert = require('node:assert/strict');

const { DEFAULT_GROWTH, GrowingBody, uniformSun } = require('../node_modules/.cache/biolife-tests/segments/growth.js');
const { HAND_TUNED_SWIMMER, randomGenome } = require('../node_modules/.cache/biolife-tests/segments/plants.js');

const DT = 0.1;

function run(genome, seconds, sun = 1) {
  const body = new GrowingBody(genome, uniformSun(sun));
  for (let t = 0; t < seconds - 1e-9; t += DT) {
    body.step(DT);
  }
  return body;
}

function balance(body) {
  const l = body.ledger;
  return l.seed + l.income - l.upkeep - l.building - l.muscle - l.seeds + l.eaten - l.bitten - l.lost - body.totalEnergy();
}

test('muscle work, attributed joint by joint, adds up to all the energy lost to the water', () => {
  const body = run(HAND_TUNED_SWIMMER, 120);
  assert.ok(body.modules.every(m => m.length === body.gene(m).maxLength), 'fully grown, so only muscles move it');
  for (let i = 0; i < 50; i++) {
    body.step(DT);
    const scale = Math.max(1e-6, body.lastDissipation);
    assert.ok(Math.abs(body.lastNetMusclePower - body.lastDissipation) < 1e-6 * scale + 1e-12,
      `${body.lastNetMusclePower} vs ${body.lastDissipation}`);
    assert.ok(body.lastMusclePower >= body.lastNetMusclePower - 1e-12, 'only positive work is charged');
  }
});

test('the hand-tuned swimmer grows, beats steadily, and swims nearly straight while banking energy', () => {
  const body = new GrowingBody(HAND_TUNED_SWIMMER, uniformSun(1));
  for (let t = 0; t < 60; t += DT) body.step(DT);
  const start = { ...body.pose };
  let crossings = 0;
  let previous = body.modules[1].bend;
  for (let t = 0; t < 600; t += DT) {
    body.step(DT);
    const bend = body.modules[1].bend;
    if (Math.sign(bend) !== Math.sign(previous)) crossings++;
    previous = bend;
  }
  assert.ok(body.alive && body.deaths === 0);
  assert.ok(crossings > 100, `middle joint crossed straight ${crossings} times`);
  const moved = Math.hypot(body.pose.x - start.x, body.pose.y - start.y);
  assert.ok(moved > 5, `moved ${moved}`);
  assert.ok(Math.abs(body.pose.heading - start.heading) < 0.5, `turned ${body.pose.heading - start.heading}`);
  assert.ok(body.ledger.muscle > 0 && body.totalEnergy() > 50);
});

test('energy is still conserved with muscles', () => {
  for (const genome of [HAND_TUNED_SWIMMER, ...[1, 2, 3, 4, 5].map(seed => randomGenome(seed, { muscles: true }))]) {
    const body = run(genome, 200);
    const scale = body.ledger.seed + body.ledger.income;
    assert.ok(Math.abs(balance(body)) < 1e-9 * scale, `imbalance ${balance(body)}`);
  }
});

test('joints never bend past their limit', () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const body = new GrowingBody(randomGenome(seed, { muscles: true }), uniformSun(1));
    for (let t = 0; t < 150; t += DT) {
      body.step(DT);
      for (const m of body.modules) {
        assert.ok(Math.abs(m.bend) <= DEFAULT_GROWTH.maxBend + 1e-9);
      }
    }
  }
});

test('a muscle in energy debt cannot move', () => {
  let sun = 1;
  const body = new GrowingBody(HAND_TUNED_SWIMMER, () => sun);
  for (let t = 0; t < 120; t += DT) body.step(DT);
  sun = 0;
  for (const m of body.modules) m.energy = -0.01;
  const before = body.modules.map(m => m.bend);
  body.step(DT);
  assert.deepEqual(body.modules.map(m => m.bend), before);
  assert.equal(body.lastMusclePower, 0);
});

test('random muscles are reproducible and leave the random body unchanged', () => {
  assert.deepEqual(randomGenome(9, { muscles: true }), randomGenome(9, { muscles: true }));
  const plain = randomGenome(9);
  const muscled = randomGenome(9, { muscles: true });
  muscled.symbols.forEach((gene, i) => {
    const { muscle, ...rest } = gene;
    assert.deepEqual(rest, plain.symbols[i]);
  });
});
