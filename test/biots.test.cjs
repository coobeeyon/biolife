const test = require('node:test');
const assert = require('node:assert/strict');

const out = '../node_modules/.cache/biolife-tests/biots/';
const { Random } = require(out + 'random.js');
const {
  BRAIN_GENES, BRAIN_LAYERS, randomGenome, copyGenome, crossover, mutate, compatibleSpecies, hasBody,
} = require(out + 'genome.js');
const { Body } = require(out + 'body.js');
const { Biot } = require(out + 'biot.js');
const { interact } = require(out + 'contact.js');
const { reproduce } = require(out + 'reproduction.js');
const { World } = require(out + 'world.js');
const { BoxGrid } = require(out + 'box-grid.js');
const { SEE_LEAF, SEE_MATE, SEE_THREAT, distanceInCone, see } = require(out + 'vision.js');
const { DEFAULT_SETTINGS, EYE, LEAF, MOUTH, SHIELD, TOOTH } = require(out + 'rules.js');

const settings = { ...DEFAULT_SETTINGS };
const noWorld = { reproduce() {} };
const close = (actual, expected, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

/** Sets the brain's output head to constants: gate, amplitude and rate logits (a gate of +-20 is certain in practice). */
function fixedHead(genome, gate, amplitude = 0, rate = 0) {
  genome.brain.head.weights.fill(0);
  genome.brain.head.biases.set([gate, amplitude, rate]);
  return genome;
}

/** One arm, nothing visible, all leaf, size 5 (scale 1.0), a brain that never flaps. */
function plainGenome(seed = 1) {
  const genome = randomGenome(new Random(seed));
  genome.armCount = 1;
  genome.mirrored = false;
  genome.offset = 0;
  genome.armTemplate = [0, 1, 1, 1, 1, 1, 1, 1];
  for (const template of genome.templates) {
    for (const segment of template) Object.assign(segment, { visible: false, length: 5, angle: 0, growsFrom: 0, femaleType: LEAF, maleType: LEAF });
  }
  genome.adultSizeFemale = genome.adultSizeMale = 5;
  genome.disperse = false;
  return fixedHead(genome, -20);
}

function makeBiot(genome, { id = 1, motherId = 0, male = false, energy, x = 800, y = 500, world = settings } = {}) {
  const biot = new Biot({ id, motherId, generation: 0, genome, male, energy, newborn: false, settings: world });
  biot.x = x;
  biot.y = y;
  return biot;
}

test('radial body: limbs spread evenly around the offset', () => {
  const genome = plainGenome();
  genome.armCount = 4;
  genome.armTemplate = [0, 0, 0, 0, 1, 1, 1, 1];
  Object.assign(genome.templates[0][0], { visible: true, angle: 10, length: 5 });
  const body = new Body(genome, false);
  body.ratio = 5;
  body.layout(true);
  assert.deepEqual(body.builtSlots, [0, 1, 2, 3]);
  [10, 100, 190, 280].forEach((degrees, limb) => {
    const line = body.lines[limb];
    close(line.sx, 0);
    close(line.ex, 5 * Math.cos((degrees * Math.PI) / 180));
    close(line.ey, 5 * Math.sin((degrees * Math.PI) / 180));
    assert.equal(line.length, 5);
  });
});

test('mirrored body: angles flip and turn per limb, branches start at their parent', () => {
  const genome = plainGenome();
  genome.armCount = 4;
  genome.mirrored = true;
  genome.armTemplate = [0, 0, 0, 0, 1, 1, 1, 1];
  const template = genome.templates[0];
  Object.assign(template[0], { visible: true, angle: 30, length: 10 });
  Object.assign(template[1], { visible: true, angle: 90, length: 5 });
  Object.assign(template[2], { visible: true, angle: 0, length: 5, growsFrom: 0 });
  const body = new Body(genome, false);
  body.ratio = 5;
  body.layout(true);
  // Limb angles: +30, -30+180, -30, +30+180.
  [30, 150, -30, 210].forEach((degrees, limb) => {
    const line = body.lines[limb];
    close(Math.atan2(line.ey, line.ex), Math.atan2(Math.sin((degrees * Math.PI) / 180), Math.cos((degrees * Math.PI) / 180)));
  });
  // Segment 2 grows from segment 0 rather than from segment 1.
  const first = body.lines[0], third = body.lines[16];
  close(third.sx, first.ex);
  close(third.sy, first.ey);
  assert.equal(body.lines[8].sx, first.ex);
});

test('mass centre is the mass-weighted average of segment midpoints', () => {
  const genome = plainGenome();
  Object.assign(genome.templates[0][0], { visible: true, angle: 0, length: 10 });
  Object.assign(genome.templates[0][1], { visible: true, angle: 90, length: 10, femaleType: MOUTH });
  const body = new Body(genome, false);
  body.ratio = 5;
  body.layout(true);
  // Leaf (mass 4/px) midpoint (5, 0); mouth (1/px) midpoint (10, 5).
  close(body.mass, 50);
  close(body.centreX, (40 * 5 + 10 * 10) / 50);
  close(body.centreY, (40 * 0 + 10 * 5) / 50);
});

test('a pure-leaf biot earns 2 per leaf pixel, pays 1 per pixel, plus the area bonus', () => {
  const genome = plainGenome();
  genome.armCount = 3;
  genome.armTemplate = [0, 0, 0, 1, 1, 1, 1, 1];
  for (let s = 0; s < 4; s++) Object.assign(genome.templates[0][s], { visible: true, angle: s * 40, length: 12 });
  const biot = makeBiot(genome);
  biot.age = 1;
  const before = biot.energy;
  biot.live(noWorld);
  const length = biot.body.liveLength;
  const expected = 2 * length - length + Math.trunc((biot.body.area / 40000) * 2 * length);
  assert.equal(biot.energy - before, expected);
  assert.ok(expected > length);
});

test('damaged leaves earn only for their remaining length, even after re-layout', () => {
  const genome = plainGenome();
  for (let s = 0; s < 3; s++) Object.assign(genome.templates[0][s], { visible: true, angle: s * 60, length: 12 });
  const biot = makeBiot(genome);
  const whole = biot.body.liveLeaf;
  biot.body.cut(8, 3);                         // Segment 1 loses 3 px
  assert.equal(biot.body.liveLeaf, whole - 3);
  biot.body.lines[0].flex += 2;                // A bend forces a re-layout
  biot.body.flexDirty = true;
  biot.age = 1;
  const before = biot.energy;
  biot.live(noWorld);
  assert.equal(biot.body.liveLeaf, whole - 3);
  const live = biot.body.liveLength;
  assert.equal(biot.energy - before, 2 * live - live + Math.trunc((biot.body.area / 40000) * 2 * live));
});

test('a mouth eating a leaf follows the eat and eaten formulas', () => {
  const eaterGenome = plainGenome(2);
  Object.assign(eaterGenome.templates[0][0], { visible: true, angle: 0, length: 6, femaleType: MOUTH });
  const preyGenome = plainGenome(3);
  Object.assign(preyGenome.templates[0][0], { visible: true, angle: 90, length: 16 });
  Object.assign(preyGenome.templates[0][1], { visible: true, angle: 0, length: 8 });
  const eater = makeBiot(eaterGenome, { id: 1 });
  const prey = makeBiot(preyGenome, { id: 2 });

  const m = eater.body.lines[0].state, e = prey.body.lines[0].state;
  const cut = Math.min(e, Math.floor(2 * m + 0.5));
  const preyLoss = prey.body.lossIfCut(0, cut);
  const gain = Math.min(prey.energy, Math.floor(0.75 * 2 * preyLoss * (Math.floor(prey.energy / prey.body.liveLength) + 1)));
  assert.equal(interact(eater, prey, 0, 0, 0), cut < e);
  assert.deepEqual(eater.hits.map((h) => [h.lost, h.energy]), [[0, gain]]);

  const reach = Math.min(e, Math.floor(m / 0.5 + 0.5));
  const lost = prey.body.lossIfCut(0, reach);
  const loss = Math.max(-prey.energy, -2 * lost * (Math.floor(prey.energy / prey.body.liveLength) + 1));
  interact(prey, eater, 0, 0, 0);
  assert.deepEqual(prey.hits.map((h) => [h.lost, h.energy]), [[lost, loss]]);
  assert.ok(gain > 0 && loss < 0 && -loss > gain);
});

test('cutting a line through severs every higher segment of its limb', () => {
  const genome = plainGenome();
  for (let s = 0; s < 4; s++) Object.assign(genome.templates[0][s], { visible: true, angle: s * 30, length: 10 });
  const body = makeBiot(genome).body;
  const segmentLength = body.lines[8].length;
  assert.equal(body.lossIfCut(8, 100), 3 * segmentLength);
  body.cut(8, 100);
  assert.deepEqual([0, 8, 16, 24].map((s) => body.lines[s].state), [segmentLength, -segmentLength, -segmentLength, -segmentLength]);
  assert.equal(body.liveLength, segmentLength);
});

test('females give birth at twice their adult base and split one adult base among the litter', () => {
  const world = new World(5, { mutationChance: 0, initialPopulation: 0 });
  const genome = plainGenome();
  Object.assign(genome.templates[0][0], { visible: true, length: 10 });
  genome.children = 3;
  const mother = makeBiot(genome, { id: 99 });
  world.biots = [mother];

  mother.energy = 2 * mother.adultBase - 1;
  assert.equal(reproduce(world, mother), 0);
  assert.equal(world.biots.length, 1);

  mother.energy = 2 * mother.adultBase + 12345;
  assert.equal(reproduce(world, mother), 3);
  assert.equal(mother.energy, mother.adultBase);
  const children = world.biots.slice(1);
  assert.equal(children.length, 3);
  for (const child of children) {
    assert.equal(child.energy, Math.trunc(mother.adultBase / 3));
    assert.equal(child.motherId, 99);
    assert.equal(child.revealed, 8);
    assert.ok(child.body.ratio > child.adultRatio);
  }

  const male = makeBiot(copyGenome(genome), { id: 100, male: true, energy: 0 });
  male.energy = 10 * male.adultBase;
  assert.equal(reproduce(world, male), 0);
});

test('mutation changes about c/1024 of all genes, species steps without wrapping', () => {
  const random = new Random(11);
  const base = plainGenome();
  let total = 0;
  const trials = 2000;
  for (let i = 0; i < trials; i++) total += mutate(copyGenome(base), random, 12);
  const genes = 10 + 4 * 10 * 6 + 3 + 8 + BRAIN_GENES;
  close(total / trials, (genes * 12) / 1024, 0.5);
  assert.equal(mutate(copyGenome(base), random, 0), 0);

  const edge = copyGenome(base);
  edge.species = 0;
  for (let i = 0; i < 500; i++) mutate(edge, random, 1024);
  assert.ok(edge.species >= 0 && edge.species <= 255);
  assert.ok(compatibleSpecies(4, 5) && compatibleSpecies(7, 7));
  assert.ok(!compatibleSpecies(0, 2) && !compatibleSpecies(0, 255) && !compatibleSpecies(10, 40));
});

test('random genomes always have a body', () => {
  const random = new Random(3);
  for (let i = 0; i < 300; i++) assert.ok(hasBody(randomGenome(random)));
});

test('walls bounce: the biot stays inside and its velocity turns back', () => {
  const genome = plainGenome();
  for (let s = 0; s < 3; s++) Object.assign(genome.templates[0][s], { visible: true, angle: 180 + s * 20, length: 10 });
  const biot = makeBiot(genome, { x: 40, y: 500 });
  biot.dx = -3;
  biot.dy = 2;
  let bounced = false;
  for (let t = 0; t < 60; t++) {
    biot.live(noWorld);
    assert.ok(biot.left >= 0 && biot.right <= settings.width, `left ${biot.left}`);
    if (biot.dx > 0) bounced = true;
  }
  assert.ok(bounced);
  assert.equal(biot.dy, 2);

  const world = new World(4);
  for (let t = 0; t < 3000; t++) {
    world.step();
    for (const b of world.biots) {
      assert.ok(b.left >= -1e-9 && b.top >= -1e-9 && b.right <= settings.width + 1e-9 && b.bottom <= settings.height + 1e-9);
    }
  }
});

/** One arm with two visible segments and a fixed brain decision. */
function flapGenome(gate, amplitude = 0, rate = 0) {
  const genome = plainGenome();
  Object.assign(genome.templates[0][0], { visible: true, angle: 20, length: 10 });
  Object.assign(genome.templates[0][1], { visible: true, angle: 120, length: 12 });
  return fixedHead(genome, gate, amplitude, rate);
}

/** Runs a lone biot in open water, counting flap kicks per line slot. */
function swim(genome, { ticks = 400, x = 20000, y = 20000, prepare = () => {} } = {}) {
  const open = { ...settings, width: 100000, height: 100000 };   // No walls in reach
  const biot = makeBiot(copyGenome(genome), { x, y, world: open });
  prepare(biot);
  const kicks = new Map();
  const kick = biot.flapKick.bind(biot);
  biot.flapKick = (slot, ...args) => { kicks.set(slot, (kicks.get(slot) ?? 0) + 1); kick(slot, ...args); };
  for (let t = 0; t < ticks; t++) biot.live(noWorld);
  return { kicks, biot };
}

test('every body shape carries the same brain genes', () => {
  assert.equal(BRAIN_GENES, 787);
  const random = new Random(21);
  const sizes = new Set();
  const lineCounts = new Set();
  for (let i = 0; i < 200; i++) {
    const genome = randomGenome(random);
    sizes.add(BRAIN_LAYERS.map(({ name }) => genome.brain[name].weights.length + genome.brain[name].biases.length).join(','));
    lineCounts.add(new Body(genome, false).builtSlots.length);
  }
  assert.equal(sizes.size, 1);
  assert.equal([...sizes][0].split(',').map(Number).reduce((a, b) => a + b), BRAIN_GENES);
  assert.ok(lineCounts.size > 10, `${lineCounts.size} different line counts`);
});

test('random brains use fan-in scaled weights and small nonzero biases', () => {
  const random = new Random(22);
  const brains = Array.from({ length: 300 }, () => randomGenome(random).brain);
  for (const { name, cols, std } of BRAIN_LAYERS) {
    const w = brains.flatMap((b) => Array.from(b[name].weights));
    const spread = Math.sqrt(w.reduce((a, x) => a + x * x, 0) / w.length);
    assert.ok(Math.abs(spread - std) < 0.06 * std, `${name}: ${spread} vs ${std}`);
    const biases = brains.flatMap((b) => Array.from(b[name].biases));
    assert.ok(biases.every((x) => Math.abs(x) <= 1 / Math.sqrt(cols) + 1e-6));
    assert.ok(biases.every((x) => x !== 0));
  }
  close(BRAIN_LAYERS.find((l) => l.name === 'expand').std, Math.sqrt(2 / 8));
});

test('the forward pass is deterministic and its outputs are in range', () => {
  const random = new Random(23);
  let gatesOn = 0, lines = 0;
  for (let i = 0; i < 100; i++) {
    const genome = randomGenome(random);
    const a = makeBiot(copyGenome(genome));
    const b = makeBiot(copyGenome(genome));
    assert.ok(a.brain.memory.every((x) => x === 0));
    for (let t = 0; t < 5; t++) { a.brain.think(a); b.brain.think(b); }
    assert.deepEqual(Array.from(a.brain.memory), Array.from(b.brain.memory));
    assert.deepEqual(Array.from(a.brain.gate), Array.from(b.brain.gate));
    assert.deepEqual(Array.from(a.brain.amplitude), Array.from(b.brain.amplitude));
    assert.ok(a.brain.memory.every((x) => x > -1 && x < 1 && Number.isFinite(x)));
    assert.ok(a.brain.amplitude.every((x) => x >= 10 && x <= 90));
    assert.ok(a.brain.rate.every((x) => x >= 1 && x <= 3));
    assert.equal(a.brain.memory.length, 8 * (a.body.builtSlots.length + 1));
    gatesOn += a.brain.gate.reduce((n, g) => n + g, 0);
    lines += a.brain.lineCount;
  }
  // Random brains neither all flap nor all sit still.
  assert.ok(gatesOn > 0.1 * lines && gatesOn < 0.9 * lines, `${gatesOn} of ${lines}`);
});

test('the brain hears the global token: touching changes what every line remembers', () => {
  const genome = randomGenome(new Random(24));
  const calm = makeBiot(copyGenome(genome));
  const touched = makeBiot(copyGenome(genome));
  touched.touching = true;
  calm.brain.think(calm);
  touched.brain.think(touched);
  for (let i = 0; i < calm.brain.lineCount; i++) {
    const row = (brain) => Array.from(brain.memory.subarray(8 * i, 8 * i + 8));
    assert.notDeepEqual(row(calm.brain), row(touched.brain));
  }
});

test('a line with its gate on swings, kicks at neutral, and its thrust ignores world position', () => {
  // Amplitude 10 + 80 sigmoid(0) = 50 degrees at 1 + round(2 sigmoid(10)) = 3 degrees per tick:
  // the first kick after 34 ticks, then one every 100 / 3 ticks.
  const genome = flapGenome(20, 0, 10);
  const near = swim(genome);
  const far = swim(genome, { x: 70000, y: 50000 });
  assert.equal(near.biot.brain.amplitude[0], 50);
  assert.equal(near.biot.brain.rate[0], 3);
  assert.equal(near.biot.brain.flapping, 2);
  for (const slot of [0, 8]) {
    const kicks = near.kicks.get(slot);
    assert.ok(kicks >= 11 && kicks <= 12, `slot ${slot}: ${kicks} kicks`);
  }
  for (const line of near.biot.body.lines.filter((l) => l.built)) assert.ok(Math.abs(line.flex) <= 50 + 1e-9);
  close(near.biot.dx, far.biot.dx);
  close(near.biot.dy, far.biot.dy);
  close(near.biot.x - 20000, far.biot.x - 70000, 1e-6);
  assert.ok(Math.hypot(near.biot.dx, near.biot.dy) > 0);
});

test('lines with the gate off, and severed lines, do not flap', () => {
  const still = swim(flapGenome(-20, 0, 10));
  assert.equal(still.kicks.size, 0);
  assert.equal(still.biot.brain.flapping, 0);
  assert.equal(still.biot.dx, 0);
  assert.equal(still.biot.spin, 0);

  const sever = (biot) => {
    biot.body.ratio = biot.adultRatio;           // Adults do not grow, so nothing heals the cut
    biot.body.layout(true);
    biot.regenerate = () => {};
    biot.body.cut(8, 100);
  };
  const cut = swim(flapGenome(20, 0, 10), { prepare: sever });
  assert.ok(cut.biot.body.lines[8].state <= 0);
  assert.equal(cut.kicks.get(8), undefined);
  assert.ok(cut.kicks.get(0) >= 11);
  assert.equal(cut.biot.brain.flapping, 1);
});

test('the brain can think every few ticks; lines keep swinging in between', () => {
  const genome = flapGenome(20, 0, 10);
  const open = { ...settings, width: 100000, height: 100000, brainInterval: 7 };
  const biot = makeBiot(copyGenome(genome), { x: 20000, y: 20000, world: open });
  let kicks = 0;
  const kick = biot.flapKick.bind(biot);
  biot.flapKick = (...args) => { kicks++; kick(...args); };
  for (let t = 0; t < 400; t++) biot.live(noWorld);
  assert.ok(kicks >= 22 && kicks <= 24, `${kicks} kicks`);
});

test('crossover takes whole weight rows and bias vectors from one parent or the other', () => {
  const random = new Random(25);
  let fromFather = 0, units = 0;
  for (let n = 0; n < 50; n++) {
    const mother = randomGenome(random), father = randomGenome(random);
    const child = copyGenome(mother);
    crossover(child, father, random);
    for (const { name, rows, cols } of BRAIN_LAYERS) {
      const layer = child.brain[name];
      assert.equal(layer.weights.length, rows * cols);
      assert.equal(layer.biases.length, rows);
      for (let row = 0; row < rows; row++) {
        const slice = (g) => Array.from(g.brain[name].weights.subarray(row * cols, (row + 1) * cols));
        const isFather = JSON.stringify(slice(child)) === JSON.stringify(slice(father));
        assert.ok(isFather || JSON.stringify(slice(child)) === JSON.stringify(slice(mother)));
        if (isFather) fromFather++;
        units++;
      }
      const biases = Array.from(layer.biases);
      const fatherBiases = Array.from(father.brain[name].biases);
      assert.ok(JSON.stringify(biases) === JSON.stringify(fatherBiases) || JSON.stringify(biases) === JSON.stringify(Array.from(mother.brain[name].biases)));
    }
  }
  close(fromFather / units, 0.5, 0.05);
});

test('brain mutations nudge about c/1024 of the numbers by half the layer spread', () => {
  const random = new Random(26);
  const base = randomGenome(random);
  const chance = 64;
  let changed = 0, total = 0;
  const steps = new Map(BRAIN_LAYERS.map((l) => [l.name, []]));
  for (let n = 0; n < 200; n++) {
    const child = copyGenome(base);
    mutate(child, random, chance);
    for (const { name } of BRAIN_LAYERS) {
      const a = child.brain[name], b = base.brain[name];
      assert.equal(a.weights.length, b.weights.length);
      assert.equal(a.biases.length, b.biases.length);
      for (const [x, y] of [[a.weights, b.weights], [a.biases, b.biases]]) {
        for (let i = 0; i < x.length; i++) {
          total++;
          if (x[i] !== y[i]) { changed++; steps.get(name).push(x[i] - y[i]); }
        }
      }
    }
  }
  close(changed / total, chance / 1024, 0.005);
  for (const { name, std } of BRAIN_LAYERS) {
    const d = steps.get(name);
    const spread = Math.sqrt(d.reduce((a, x) => a + x * x, 0) / d.length);
    assert.ok(Math.abs(spread - std / 2) < 0.15 * std / 2, `${name}: ${spread} vs ${std / 2} over ${d.length}`);
  }
});

test('the same seed gives the same world; another seed does not', () => {
  const snapshot = (seed) => {
    const world = new World(seed);
    for (let t = 0; t < 2000; t++) world.step();
    return JSON.stringify([world.births, world.deaths, world.biots.map((b) => [b.id, b.energy, b.x.toFixed(6), b.y.toFixed(6), b.rotation.toFixed(6)])]);
  };
  assert.equal(snapshot(7), snapshot(7));
  assert.notEqual(snapshot(7), snapshot(8));
});

/**
 * A biot of one chain of segments on limb 0, at full adult size (scale 1.0,
 * so a gene length is a pixel length), with a brain that never flaps.
 */
function chainBiot(segments, { id, x, y, male = false, species = 5 }) {
  const genome = plainGenome(id);
  segments.forEach(({ angle, length, type }, s) =>
    Object.assign(genome.templates[0][s], { visible: true, angle, length, growsFrom: Math.max(0, s - 1), femaleType: type, maleType: type }));
  genome.species = species;
  const biot = makeBiot(genome, { id, x, y, male });
  biot.body.ratio = biot.adultRatio;
  biot.body.layout(true);
  return biot;
}

/** An eye of length 5 pointing along +x from (400, 400): tip at (405, 400), range 50. */
const eyeBiot = (options = {}) => chainBiot([{ angle: 0, length: 5, type: EYE }], { id: 1, x: 400, y: 400, ...options });

/** A vertical line of the given type from (x, top) down to (x, top + length). */
const postBiot = (type, x, top, length = 10, options = {}) => chainBiot([{ angle: 90, length, type }], { id: 2, x, y: top, ...options });

/** What the viewer's first line (its eye) sees among these biots: [leaf, threat, mate]. */
function sightOf(viewer, ...others) {
  const biots = [viewer, ...others];
  const grid = new BoxGrid(settings.width, settings.height);
  grid.forEachOverlap(biots, () => {});
  see(viewer, biots, grid);
  return Array.from(viewer.brain.sight.subarray(0, 3));
}

test('an eye sees another biot\'s leaf in its cone, as 1 - distance / range', () => {
  const eye = eyeBiot();
  assert.equal(eye.brain.eyeTokens.length, 1);
  const [leaf, threat] = sightOf(eye, postBiot(LEAF, 425, 395));      // Nearest point (425, 400): 20 from the tip
  close(leaf, 1 - 20 / 50);
  assert.equal(threat, 0);
  // A line whose ends are both outside the cone but which crosses it is seen where it crosses.
  close(sightOf(eye, postBiot(LEAF, 425, 370, 60))[SEE_LEAF], 1 - 20 / 50);
});

test('segments are clipped to the cone exactly', () => {
  // Along y = 20 the cone (30 degrees either side of +x) starts at x = 20 / tan 30.
  close(distanceInCone(0, 0, 1, 0, 0, 20, 100, 20), Math.hypot(20 / Math.tan(Math.PI / 6), 20));
  close(distanceInCone(0, 0, 1, 0, 30, -40, 30, 40), 30);
  assert.equal(distanceInCone(0, 0, 1, 0, -30, -5, -30, 5), Infinity);              // Behind
  assert.equal(distanceInCone(0, 0, 1, 0, 0, 20, 30, 20), Infinity);                // Beside, never inside
  close(distanceInCone(0, 0, 0, 1, -5, 30, 5, 30), 30);                             // Turned to look along +y
});

test('an eye sees nothing outside its cone or beyond its range', () => {
  const eye = eyeBiot();
  assert.deepEqual(sightOf(eye, postBiot(LEAF, 425, 430)), [0, 0, 0]);      // 56+ degrees off the axis
  assert.deepEqual(sightOf(eye, postBiot(LEAF, 395, 395)), [0, 0, 0]);      // Behind the tip
  assert.deepEqual(sightOf(eye, postBiot(LEAF, 456, 395)), [0, 0, 0]);      // 51 away, range 50
  assert.ok(sightOf(eye, postBiot(LEAF, 454, 395))[SEE_LEAF] > 0);          // 49 away
});

test('a biot never sees its own lines', () => {
  // Eye, then a leaf, a mouth and a tooth growing straight out of its tip.
  const viewer = chainBiot([
    { angle: 0, length: 5, type: EYE }, { angle: 0, length: 10, type: LEAF },
    { angle: 10, length: 10, type: MOUTH }, { angle: -10, length: 10, type: TOOTH },
  ], { id: 1, x: 400, y: 400 });
  assert.deepEqual(sightOf(viewer), [0, 0, 0]);
  close(sightOf(viewer, postBiot(LEAF, 430, 395))[SEE_LEAF], 1 - 25 / 50);
});

test('threats are mouths and teeth; mates are the opposite sex of a compatible species', () => {
  const female = eyeBiot({ species: 5 });
  close(sightOf(female, postBiot(MOUTH, 425, 395))[SEE_THREAT], 0.6);
  close(sightOf(female, postBiot(TOOTH, 425, 395))[SEE_THREAT], 0.6);
  assert.deepEqual(sightOf(female, postBiot(SHIELD, 425, 395)), [0, 0, 0]);
  assert.deepEqual(sightOf(female, postBiot(MOUTH, 425, 395))[SEE_LEAF], 0);

  // Any line of a mate counts, a shield included.
  close(sightOf(female, postBiot(SHIELD, 425, 395, 10, { male: true, species: 6 }))[SEE_MATE], 0.6);
  close(sightOf(female, postBiot(SHIELD, 425, 395, 10, { male: true, species: 4 }))[SEE_MATE], 0.6);
  assert.equal(sightOf(female, postBiot(SHIELD, 425, 395, 10, { male: true, species: 7 }))[SEE_MATE], 0);
  assert.equal(sightOf(female, postBiot(SHIELD, 425, 395, 10, { male: false, species: 5 }))[SEE_MATE], 0);
  const male = eyeBiot({ male: true, species: 5 });
  const [leaf, threat, mate] = sightOf(male, postBiot(LEAF, 425, 395, 10, { species: 5 }));
  close(leaf, 0.6);
  assert.equal(threat, 0);
  close(mate, 0.6);

  // The nearest of each kind is reported separately.
  const near = postBiot(LEAF, 415, 395);
  const far = chainBiot([{ angle: 90, length: 10, type: MOUTH }], { id: 3, x: 435, y: 395 });
  const nearest = sightOf(female, near, far);
  close(nearest[SEE_LEAF], 1 - 10 / 50);
  close(nearest[SEE_THREAT], 1 - 30 / 50);
});

test('a damaged eye sees less far; a severed eye sees nothing', () => {
  const eye = eyeBiot();
  eye.body.cut(0, 2);                                      // Live length 3: range 30
  close(sightOf(eye, postBiot(LEAF, 425, 395))[SEE_LEAF], 1 - 20 / 30);
  eye.body.cut(0, 100);
  assert.ok(eye.body.lines[0].state <= 0);
  assert.deepEqual(sightOf(eye, postBiot(LEAF, 425, 395)), [0, 0, 0]);
});

test('the world fills sight on brain steps, and the brain feels it', () => {
  const world = new World(1);
  const viewer = eyeBiot();
  world.biots = [viewer, postBiot(LEAF, 425, 395)];
  world.step();                                            // The first live step is a brain step
  close(viewer.brain.sight[SEE_LEAF], 0.6);

  const empty = new World(1);
  const blind = eyeBiot();
  empty.biots = [blind];
  empty.step();                                            // Nothing to look at
  assert.deepEqual(Array.from(blind.brain.sight), [0, 0, 0]);
  const row = (brain, token) => Array.from(brain.memory.subarray(8 * token, 8 * token + 8));
  assert.notDeepEqual(row(viewer.brain, 0), row(blind.brain, 0));
});

test('with eyes, the same seed still gives the same world and its biots see things', () => {
  const run = (seed) => {
    const world = new World(seed);
    let seen = 0;
    for (let t = 0; t < 3000; t++) {
      world.step();
      for (const biot of world.biots) for (const x of biot.brain.sight) seen += x;
    }
    return { seen, state: JSON.stringify(world.biots.map((b) => [b.id, b.energy, b.x.toFixed(6), Array.from(b.brain.sight)])) };
  };
  const a = run(3), b = run(3);
  assert.equal(a.state, b.state);
  assert.equal(a.seen, b.seen);
  assert.ok(a.seen > 0, 'some eye saw something');
});
