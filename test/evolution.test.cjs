const test = require('node:test');
const assert = require('node:assert/strict');

const { breed, copyGenome, crossover, mutate, pickWeighted } = require('../node_modules/.cache/biolife-tests/segments/evolution.js');
const { randomGenome, seededRandom } = require('../node_modules/.cache/biolife-tests/segments/plants.js');

const FIELDS = ['maxLength', 'width', 'photosynthesis', 'growthRate', 'sproutAt', 'children', 'muscle'];

function valid(genome) {
  assert.ok(genome.symbols.length >= 1 && genome.symbols.length <= 8);
  for (const gene of genome.symbols) {
    assert.ok(gene.children.every(child => child.symbol >= 0 && child.symbol < genome.symbols.length));
    assert.ok(gene.maxLength > 0 && gene.width > 0 && gene.photosynthesis >= 0 && gene.photosynthesis <= 1);
  }
}

test('crossing a genome with itself gives the same genome', () => {
  const a = randomGenome(11, { muscles: true });
  for (let s = 1; s <= 20; s++) {
    assert.deepEqual(crossover(a, a, seededRandom(s)), copyGenome(a));
  }
});

test('a crossover cut can fall inside a segment type, taking earlier fields from one parent and later fields from the other', () => {
  const a = randomGenome(21, { muscles: true });
  const b = randomGenome(22, { muscles: true });
  let insideCuts = 0;
  for (let s = 1; s <= 300; s++) {
    const child = crossover(a, b, seededRandom(s));
    valid(child);
    assert.equal(child.symbols.length, b.symbols.length);
    // Find, type by type and field by field, where the child switches from
    // parent a to parent b; it must switch exactly once.
    const origin = [];
    child.symbols.forEach((gene, t) => FIELDS.forEach(field => {
      const fromA = t < a.symbols.length && JSON.stringify(gene[field]) === JSON.stringify(a.symbols[t][field]);
      const fromB = JSON.stringify(gene[field]) === JSON.stringify(b.symbols[t][field]);
      origin.push(fromA && !fromB ? 'a' : !fromA && fromB ? 'b' : 'either');
    }));
    const decided = origin.filter(o => o !== 'either');
    const switches = decided.slice(1).filter((o, i) => o !== decided[i]).length;
    assert.ok(switches <= 1 && (decided.length === 0 || decided[decided.length - 1] === 'b' || !decided.includes('b')),
      `seed ${s}: ${origin.join('')}`);
    const firstB = origin.indexOf('b');
    if (firstB > 0 && firstB % FIELDS.length !== 0) insideCuts++;
  }
  assert.ok(insideCuts > 50, `${insideCuts} cuts fell inside a segment type`);
});

test('mutation keeps genomes valid and eventually changes them', () => {
  let genome = randomGenome(5, { muscles: true });
  const start = copyGenome(genome);
  const random = seededRandom(7);
  for (let i = 0; i < 2000; i++) {
    genome = mutate(genome, random);
    valid(genome);
  }
  assert.notDeepEqual(genome, start);
});

test('breeding with no crossover and no mutation copies the first parent exactly', () => {
  const a = randomGenome(31, { muscles: true });
  const b = randomGenome(32, { muscles: true });
  const none = { pointChance: 0, addChild: 0, removeChild: 0, addMuscle: 0, removeMuscle: 0, addMouth: 0, removeMouth: 0, duplicateType: 0 };
  assert.deepEqual(breed(a, b, 0, none, seededRandom(1)), copyGenome(a));
});

test('at the default rate each number has its per-number chance of a nudge', () => {
  const { DEFAULT_MUTATION } = require('../node_modules/.cache/biolife-tests/segments/evolution.js');
  const parent = randomGenome(41, { muscles: true, mouths: true });
  const numbers = genome => genome.symbols.flatMap(g => [g.maxLength, g.width, g.photosynthesis, g.growthRate, g.sproutAt,
    ...g.children.map(c => c.angle), ...(g.muscle ? [g.muscle.strength, ...g.muscle.net.flatMap(l => [...l.weights.flat(), ...l.biases])] : []),
    ...(g.mouth ? [g.mouth.size] : [])]);
  const before = numbers(parent);
  const structureless = { ...DEFAULT_MUTATION, addChild: 0, removeChild: 0, addMuscle: 0, removeMuscle: 0, addMouth: 0, removeMouth: 0, duplicateType: 0 };
  const random = seededRandom(5);
  let changed = 0;
  const trials = 2000;
  for (let i = 0; i < trials; i++) {
    const after = numbers(mutate(parent, random, structureless));
    changed += after.filter((value, k) => value !== before[k]).length;
  }
  const expected = DEFAULT_MUTATION.pointChance * before.length;
  assert.ok(Math.abs(changed / trials - expected) < 0.15 * expected + 0.05, `${(changed / trials).toFixed(2)} vs ${expected.toFixed(2)} (${before.length} numbers)`);
});

test('parents are picked in proportion to stored energy', () => {
  const random = seededRandom(9);
  const counts = [0, 0, 0];
  for (let i = 0; i < 30000; i++) counts[pickWeighted([1, 2, 7], random)]++;
  assert.ok(Math.abs(counts[0] / 30000 - 0.1) < 0.01 && Math.abs(counts[2] / 30000 - 0.7) < 0.01, counts.join(','));
  assert.ok([0, 1, 2].includes(pickWeighted([0, 0, 0], random)), 'all empty: any is fine');
  assert.equal(pickWeighted([0, -3, 5], random), 2, 'only positive stores count');
});

const { feedMouths } = require('../node_modules/.cache/biolife-tests/segments/feeding.js');
const { GrowingBody, uniformSun } = require('../node_modules/.cache/biolife-tests/segments/growth.js');

function oneSegment(extra) {
  return { seed: 0, symbols: [{ name: 'blob', maxLength: 0.8, width: 0.2, photosynthesis: 0.9, growthRate: 0.5, sproutAt: 1, children: [], ...extra }] };
}

function grown(genome, pose) {
  const body = new GrowingBody(genome, uniformSun(1), undefined, pose);
  for (let t = 0; t < 30; t += 0.1) body.step(0.1);
  return body;
}

const TANK = { width: 48, height: 28 };

test('a mouth eats food at its tip and keeps 80% of it; a body without one does not', () => {
  const eater = grown(oneSegment({ mouth: { size: 0.2 } }), { x: 10, y: 10, heading: 0 });
  const plain = grown(oneSegment({}), { x: 20, y: 10, heading: 0 });
  const tipOf = body => body.worldSegments()[0].segment.b;
  const food = [{ position: { ...tipOf(eater) }, energy: 5 }, { position: { ...tipOf(plain) }, energy: 5 }];
  const result = feedMouths([eater, plain], food, TANK, 0.1);
  const rate = 20 * Math.PI * 0.2 * 0.2 * 0.1;
  assert.ok(Math.abs(result.eaten - rate) < 1e-9 && Math.abs(food[0].energy - (5 - rate)) < 1e-9);
  assert.equal(food[1].energy, 5);
  assert.ok(Math.abs(eater.ledger.eaten - 0.8 * rate) < 1e-9);
  assert.equal(plain.ledger.eaten, 0);
});

function preyNextTo(eater) {
  const tip = eater.worldSegments()[0].segment.b;
  return grown(oneSegment({}), { x: tip.x, y: tip.y - 0.4, heading: Math.PI / 2 });
}

test('a mouth eats another creature: its store first, then its tissue, which shrinks', () => {
  const eater = grown(oneSegment({ mouth: { size: 0.2 } }), { x: 10, y: 10, heading: 0 });
  const prey = preyNextTo(eater);
  prey.modules[0].energy = 0.01;
  const length = prey.modules[0].length;
  // A short bite, so it takes less than the whole prey segment is worth.
  const result = feedMouths([eater, prey], [], TANK, 0.05);
  const rate = 20 * Math.PI * 0.2 * 0.2 * 0.05;
  assert.ok(Math.abs(result.drained - rate) < 1e-9, `${result.drained} vs ${rate}`);
  assert.ok(Math.abs(prey.ledger.bitten - 0.01) < 1e-12, 'store goes first');
  assert.equal(prey.modules[0].energy, 0);
  const shrink = (rate - 0.01) / (1.5 * 0.2);
  assert.ok(Math.abs(prey.modules[0].length - (length - shrink)) < 1e-9, 'then tissue, worth its building cost');
  assert.ok(Math.abs(prey.ledger.tissueEaten - (rate - 0.01)) < 1e-12);
  assert.ok(Math.abs(eater.ledger.eaten - 0.8 * rate) < 1e-12);
  assert.equal(eater.ledger.bitten + eater.ledger.tissueEaten, 0, 'its own segment touches its mouth but is never eaten');
});

test('a creature eaten down to nothing dies; one that shrinks out of reach regrows', () => {
  // Bitten at its tip, a segment shrinks back out of reach and grows again,
  // like a grazed plant.
  const grazer = grown(oneSegment({ mouth: { size: 0.2 } }), { x: 10, y: 10, heading: 0 });
  const grazed = preyNextTo(grazer);
  for (let t = 0; t < 30; t += 0.1) {
    feedMouths([grazer, grazed], [], TANK, 0.1);
    grazed.step(0.1);
  }
  assert.ok(grazed.alive && grazed.ledger.tissueEaten > 0);
  // Bitten at its base, it cannot shrink away and is eaten to nothing.
  const eater = grown(oneSegment({ mouth: { size: 0.2 } }), { x: 10, y: 10, heading: 0 });
  const tip = eater.worldSegments()[0].segment.b;
  const prey = grown(oneSegment({}), { x: tip.x, y: tip.y, heading: Math.PI / 2 });
  for (let t = 0; t < 60 && prey.alive; t += 0.1) {
    feedMouths([eater, prey], [], TANK, 0.1);
    prey.step(0.1);
  }
  assert.equal(prey.alive, false);
});

test('a mouth costs upkeep for its size, eating or not', () => {
  const genome = (mouth) => ({ seed: 0, symbols: [{ name: 'blob', maxLength: 0.8, width: 0.2, photosynthesis: 0.9, growthRate: 0.5, sproutAt: 1, children: [], ...(mouth ? { mouth } : {}) }] });
  const plain = grown(genome(null), { x: 0, y: 0, heading: 0 });
  const mouthed = grown(genome({ size: 0.2 }), { x: 0, y: 0, heading: 0 });
  const extra = mouthed.ledger.upkeep - plain.ledger.upkeep;
  const ticks = Math.round(30 / 0.1);
  assert.ok(Math.abs(extra - 0.5 * Math.PI * 0.2 * 0.2 * 0.1 * ticks) < 0.05 * extra, `extra upkeep ${extra}`);
});

test('a mouth only exists while its segment is a tip with no living children', () => {
  const genome = { seed: 0, symbols: [
    { name: 'stem', maxLength: 0.5, width: 0.2, photosynthesis: 0.9, growthRate: 0.5, sproutAt: 1, mouth: { size: 0.2 }, children: [{ symbol: 1, angle: 0.4 }] },
    { name: 'leaf', maxLength: 0.5, width: 0.2, photosynthesis: 0.9, growthRate: 0.5, sproutAt: 1, children: [] },
  ] };
  const body = new GrowingBody(genome, uniformSun(1));
  body.step(0.1);
  assert.ok(body.activeMouth(0), 'a young stem with no children yet is a tip, so its mouth works');
  for (let t = 0; t < 30; t += 0.1) body.step(0.1);
  assert.equal(body.modules.length, 2);
  assert.equal(body.activeMouth(0), undefined, 'once its child grows, the stem tip is a joint');
  const upkeepWithChild = body.ledger.upkeep;
  body.modules[1].energy = -1;
  body.step(0.1);
  assert.equal(body.modules[1].alive, false, 'the starved child died');
  assert.ok(body.activeMouth(0), 'when the child dies, the mouth comes back');
  assert.ok(upkeepWithChild > 0);
});

test('a mouth grows with its segment, so a new bud has a tiny mouth', () => {
  const body = new GrowingBody(oneSegment({ mouth: { size: 0.2 } }), uniformSun(1));
  const sizeAt = () => body.activeMouth(0).size;
  const start = sizeAt();
  assert.ok(Math.abs(start - 0.2 * body.modules[0].length / 0.8) < 1e-12, `starts at ${start}`);
  for (let t = 0; t < 30; t += 0.1) body.step(0.1);
  assert.ok(Math.abs(sizeAt() - 0.2) < 1e-12, 'full size once full grown');
  assert.ok(body.alive);
});
