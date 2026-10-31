const test = require('node:test');
const assert = require('node:assert/strict');

const out = '../node_modules/.cache/biolife-tests/biots/';
const { Random } = require(out + 'random.js');
const { randomGenome, copyGenome, mutate, compatibleSpecies, hasBody } = require(out + 'genome.js');
const { Body } = require(out + 'body.js');
const { Biot } = require(out + 'biot.js');
const { Brain, FLAP_TEMPLATE, MEMORY, NOTHING } = require(out + 'brain.js');
const { interact } = require(out + 'contact.js');
const { reproduce } = require(out + 'reproduction.js');
const { World } = require(out + 'world.js');
const { DEFAULT_SETTINGS, LEAF, MOUTH } = require(out + 'rules.js');

const settings = { ...DEFAULT_SETTINGS };
const noWorld = { reproduce() {} };
const close = (actual, expected, tolerance = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

/** One arm, nothing visible, all leaf, size 5 (scale 1.0), a brain that does nothing. */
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
  genome.brain.commandType.fill(NOTHING);
  return genome;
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
  const genes = 10 + 4 * 10 * 6 + 3 + 8 + 64 * 5 + 256 * 2 + 64 * 9 + 64 * 2;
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

/** One arm with two visible segments; only the first list slot of template 0 runs a command. */
function brainGenome(command) {
  const genome = plainGenome();
  Object.assign(genome.templates[0][0], { visible: true, angle: 20, length: 10 });
  Object.assign(genome.templates[0][1], { visible: true, angle: 120, length: 12 });
  const brain = genome.brain;
  brain.commandType.fill(NOTHING);
  brain.listCommand.fill(1);
  brain.listCommand[0] = 0;
  brain.termMask.fill(0);                      // Every term is true...
  brain.sumPolarity.fill(1);                   // ...so every sum is true
  brain.commandType[0] = command.type;
  brain.commandLimb[0] = command.limb;
  brain.commandSegment[0] = command.segment;
  brain.commandRate[0] = command.rate;
  brain.commandDegrees[0] = command.degrees;
  return genome;
}

test('template flaps keep oscillating and their thrust ignores world position', () => {
  const genome = brainGenome({ type: FLAP_TEMPLATE, limb: 0, segment: 1, rate: 3, degrees: 20 });   // Amplitude 30
  const open = { ...settings, width: 100000, height: 100000 };   // No walls in reach
  const run = (x, y) => {
    const biot = makeBiot(copyGenome(genome), { x, y, world: open });
    let kicks = 0;
    const kick = biot.flapKick.bind(biot);
    biot.flapKick = (...args) => { kicks++; kick(...args); };
    for (let t = 0; t < 400; t++) biot.live(noWorld);
    return { kicks, biot };
  };
  const near = run(20000, 20000);
  const far = run(70000, 50000);
  // One swing of 4 x 30 degrees at 3 degrees per tick takes 40 ticks: two kicks each.
  assert.ok(near.kicks >= 18 && near.kicks <= 21, `kicks ${near.kicks}`);
  close(near.biot.dx, far.biot.dx);
  close(near.biot.dy, far.biot.dy);
  close(near.biot.x - 20000, far.biot.x - 70000, 1e-6);
  assert.ok(Math.hypot(near.biot.dx, near.biot.dy) > 0);
});

test('memory polarity decides whether the first phase sets or clears its bit', () => {
  const run = (limb) => {
    const genome = brainGenome({ type: MEMORY, limb, segment: 0, rate: 2, degrees: 1 });   // Phases of 4 and 8 ticks
    const biot = makeBiot(genome);
    const bits = [];
    for (let t = 0; t < 14; t++) { biot.brain.think(biot); bits.push((biot.brain.memory >> 3) & 1); }
    return bits.join('');
  };
  // Without polarity: cleared after 4 ticks, set after 4 + 8.
  assert.equal(run(3), '00000000000111');
  // With polarity (limb field bit 3): set after 4 ticks, cleared after 4 + 8.
  assert.equal(run(8 | 3), '00011111111000');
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

test('sensor word reports touching, adult and male', () => {
  const genome = brainGenome({ type: NOTHING, limb: 0, segment: 0, rate: 0, degrees: 0 });
  const biot = makeBiot(genome, { male: true });
  biot.touching = true;
  const word = Brain.sensorWord(biot, 5);
  assert.equal(word & 0xff, 5);
  assert.ok(word & (1 << 12));
  assert.ok(word & (1 << 13));
  assert.equal(Boolean(word & (1 << 14)), biot.adult);
  assert.equal(word >>> 16, 0);
});
