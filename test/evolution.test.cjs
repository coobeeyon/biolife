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

test('breeding with zero chances copies the first parent exactly', () => {
  const a = randomGenome(31, { muscles: true });
  const b = randomGenome(32, { muscles: true });
  assert.deepEqual(breed(a, b, 0, 0, seededRandom(1)), copyGenome(a));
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
  const result = feedMouths([eater, plain], food, TANK, 1);
  const rate = 2 * Math.PI * 0.2 * 0.2;
  assert.ok(Math.abs(result.eaten - rate) < 1e-9 && Math.abs(food[0].energy - (5 - rate)) < 1e-9);
  assert.equal(food[1].energy, 5);
  assert.ok(Math.abs(eater.ledger.eaten - 0.8 * rate) < 1e-9);
  assert.equal(plain.ledger.eaten, 0);
});

test('a mouth drains stored energy from another creature it touches, never from its own body', () => {
  const eater = grown(oneSegment({ mouth: { size: 0.2 }, children: [] }), { x: 10, y: 10, heading: 0 });
  const tip = eater.worldSegments()[0].segment.b;
  const prey = grown(oneSegment({}), { x: tip.x, y: tip.y - 0.4, heading: Math.PI / 2 });
  const before = prey.modules[0].energy;
  const result = feedMouths([eater, prey], [], TANK, 0.1);
  assert.ok(result.drained > 0);
  assert.ok(Math.abs(prey.ledger.bitten - result.drained) < 1e-12 && Math.abs(prey.modules[0].energy - (before - result.drained)) < 1e-12);
  assert.ok(Math.abs(eater.ledger.eaten - 0.8 * result.drained) < 1e-12);
  assert.equal(eater.ledger.bitten, 0, 'its own segment touches its mouth but is never drained');
  // A prey with nothing stored has nothing to give.
  prey.modules[0].energy = 0;
  const empty = feedMouths([eater, prey], [], TANK, 0.1);
  assert.equal(empty.drained, 0);
});
