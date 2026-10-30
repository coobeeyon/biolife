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
