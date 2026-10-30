const test = require('node:test');
const assert = require('node:assert/strict');

const { DEFAULT_GROWTH, GrowingBody, uniformSun } = require('../node_modules/.cache/biolife-tests/segments/growth.js');
const { HAND_TUNED_SWIMMER, randomGenome } = require('../node_modules/.cache/biolife-tests/segments/plants.js');
const { linearNet } = require('../node_modules/.cache/biolife-tests/segments/brain.js');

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
  return l.seed + l.income - l.upkeep - l.building - l.muscle + l.eaten - l.bitten - l.lost - body.totalEnergy();
}

test('muscle work, attributed joint by joint, adds up to all the energy lost to the water', () => {
  const body = run(HAND_TUNED_SWIMMER, 120);
  assert.ok(body.modules.every(m => m.length === body.gene(m).maxLength), 'fully grown, so only muscles move it');
  for (let i = 0; i < 50; i++) {
    body.step(DT);
    const scale = Math.max(1e-6, body.lastDissipation);
    assert.ok(Math.abs(body.lastJointPower - body.lastDissipation) < 1e-6 * scale + 1e-12,
      `${body.lastJointPower} vs ${body.lastDissipation}`);
    assert.ok(body.lastMusclePower >= body.lastNetMusclePower - 1e-12, 'only positive work is charged');
  }
});

test('the hand-tuned swimmer grows, beats steadily, and swims, spending what it earns', () => {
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
  // Joint springs pull its stroke back and its muscles pay for holding
  // force at 25% efficiency, so its segments often run dry and it covers
  // far less ground than it did against a hard bend limit with free
  // holding (about 2.5 units instead of 8).
  assert.ok(moved > 1.5, `moved ${moved}`);
  // With joint springs it also curves more (about 0.85 rad over 10 minutes,
  // versus under 0.1 with the hard limit); it was tuned for the old joints.
  assert.ok(Math.abs(body.pose.heading - start.heading) < 1.2, `turned ${body.pose.heading - start.heading}`);
  // Its muscles now spend nearly everything it earns, so it no longer banks a surplus.
  assert.ok(body.ledger.muscle > 50, `muscles spent ${body.ledger.muscle}`);
});

test('energy is still conserved with muscles', () => {
  for (const genome of [HAND_TUNED_SWIMMER, ...[1, 2, 3, 4, 5].map(seed => randomGenome(seed, { muscles: true }))]) {
    const body = run(genome, 200);
    const scale = body.ledger.seed + body.ledger.income;
    assert.ok(Math.abs(balance(body)) < 1e-9 * scale, `imbalance ${balance(body)}`);
  }
});

test('a muscled joint left alone springs back toward its genome angle', () => {
  const genome = { seed: 0, symbols: [
    { name: 'base', maxLength: 0.5, width: 0.2, photosynthesis: 0.9, growthRate: 0.5, sproutAt: 1, children: [{ symbol: 1, angle: 0.3 }] },
    { name: 'arm', maxLength: 0.5, width: 0.2, photosynthesis: 0.9, growthRate: 0.5, sproutAt: 1, children: [],
      muscle: { strength: 1, net: linearNet([0, 0, 0, 0, 0], [0, 0, 0, 0, 0]) } },
  ] };
  const body = run(genome, 30);
  body.modules[1].bend = 1;
  const relax = DEFAULT_GROWTH.jointRelaxTime;
  for (let t = 0; t < relax - 1e-9; t += DT) body.step(DT);
  assert.ok(Math.abs(body.modules[1].bend - Math.exp(-1)) < 1e-6, `bend ${body.modules[1].bend}`);
  assert.equal(body.ledger.muscle, 0, 'an idle muscle pays nothing while its spring pulls it back');
});

test('a muscle that keeps pushing settles where its push balances the spring, with no hard limit', () => {
  const genome = (strength) => ({ seed: 0, symbols: [
    { name: 'base', maxLength: 0.5, width: 0.2, photosynthesis: 0.9, growthRate: 0.5, sproutAt: 1, children: [{ symbol: 1, angle: 0 }] },
    { name: 'arm', maxLength: 0.5, width: 0.2, photosynthesis: 0.9, growthRate: 0.5, sproutAt: 1, children: [],
      muscle: { strength, net: linearNet([0, 0, 0, 0, 0], [0, 0, 0, 0, 20]) } },
  ] });
  for (const strength of [0.3, 0.9]) {
    const body = run(genome(strength), 60);
    const relax = Math.exp(-DT / DEFAULT_GROWTH.jointRelaxTime);
    const expected = (strength * DT * Math.tanh(20) * relax) / (1 - relax);
    assert.ok(Math.abs(body.modules[1].bend - expected) < 1e-3, `strength ${strength}: bend ${body.modules[1].bend} vs ${expected}`);
  }
});

test('a muscle with nothing stored cannot move', () => {
  let sun = 1;
  const body = new GrowingBody(HAND_TUNED_SWIMMER, () => sun);
  for (let t = 0; t < 120; t += DT) body.step(DT);
  sun = 0;
  for (const m of body.modules) m.energy = -0.01;
  const before = body.modules.map(m => m.bend);
  body.step(DT);
  // No push: each muscled joint only relaxes under its spring.
  const relax = Math.exp(-DT / DEFAULT_GROWTH.jointRelaxTime);
  body.modules.forEach((m, i) => {
    const expected = body.hasMuscle(i) ? before[i] * relax : before[i];
    assert.ok(Math.abs(m.bend - expected) < 1e-12, `joint ${i}: ${m.bend} vs ${expected}`);
  });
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

test('a muscle holding a bend pays for the force it holds, even though nothing moves', () => {
  const genome = { seed: 0, symbols: [
    { name: 'base', maxLength: 0.5, width: 0.4, photosynthesis: 1, growthRate: 0.5, sproutAt: 1, children: [{ symbol: 1, angle: 0 }] },
    { name: 'arm', maxLength: 0.5, width: 0.4, photosynthesis: 1, growthRate: 0.5, sproutAt: 1, children: [],
      muscle: { strength: 0.2, net: linearNet([0, 0, 0, 0, 0], [0, 0, 0, 0, 20]) } },
  ] };
  const body = run(genome, 120);
  const arm = body.modules[1];
  const before = { bend: arm.bend, paid: body.ledger.muscle };
  body.step(DT);
  assert.ok(Math.abs(arm.bend - before.bend) < 1e-9, 'settled: nothing moves');
  const p = DEFAULT_GROWTH;
  const holding = p.muscleHoldingCost * p.jointStiffness * body.area(arm) * Math.abs(arm.bend) * DT;
  assert.ok(Math.abs(body.ledger.muscle - before.paid - holding) < 1e-9, `${body.ledger.muscle - before.paid} vs ${holding}`);
});

test('a muscle never spends more than its segment has stored', () => {
  let sun = 1;
  const body = new GrowingBody(HAND_TUNED_SWIMMER, () => sun);
  for (let t = 0; t < 600; t += DT) {
    const before = body.modules.map(m => m.energy);
    const paid = body.ledger.muscle;
    body.step(DT);
    assert.ok(body.ledger.muscle - paid >= 0);
    body.modules.forEach((m, i) => {
      if (m.alive) assert.ok(m.energy >= -1e-12, `segment ${i} at ${m.energy}`);
    });
  }
  assert.equal(body.deaths, 0, 'its muscles no longer starve it to death');
});
test('a muscle reports whether it pushed, was broke, or was idle', () => {
  let sun = 1;
  const body = new GrowingBody(HAND_TUNED_SWIMMER, () => sun);
  for (let t = 0; t < 60; t += DT) body.step(DT);
  const states = new Set();
  for (let t = 0; t < 60; t += DT) {
    body.step(DT);
    states.add(body.modules[1].muscleState);
  }
  assert.ok(states.has('active'), 'it pushes when it can');
  sun = 0;
  for (const m of body.modules) m.energy = 0;
  body.step(DT);
  assert.equal(body.modules[1].muscleState, 'broke');
});
