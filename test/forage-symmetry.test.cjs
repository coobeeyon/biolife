// Left-right symmetry of the forage world, for the turn-bias study
// (training/turn-bias-study.md): the mirror world (settings.mirror) is the
// plain world reflected; the forager's body, its physics and its eyes mirror
// exactly, thrusts swapped left for right; its token rows mirror by negating
// y, dirY and spin; the brain does not depend on token order, and the mirror
// brain (mirrorBrainWeights) in the mirror world runs the mirror of the
// brain's run. So nothing in the set-up prefers one side.
const test = require('node:test');
const assert = require('node:assert/strict');

const out = '../node_modules/.cache/biolife-tests/';
const { Random } = require(out + 'biots/random.js');
const { BrainController, mirrorBrainWeights, randomBrainWeights } = require(out + 'forage/brain.js');
const { ROW, RandomThrust, TOKEN_FEATURES, encodeTokens, tokenRows } = require(out + 'forage/controller.js');
const { foragerGenome } = require(out + 'forage/forager.js');
const { DEFAULT_SETTINGS, RETINA } = require(out + 'forage/rules.js');
const { ForageWorld } = require(out + 'forage/world.js');

const H = DEFAULT_SETTINGS.height;
const close = (actual, expected, tolerance, what) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual} is not within ${tolerance} of ${expected}`);
const angleGap = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

/** For every part, its mirror twin (itself on the midline); for every ray, the twin eye's ray at the mirrored angle. */
function twins(creature) {
  const parts = creature.body.parts;
  const part = parts.map((p) => parts.findIndex((q) => q.arm === p.arm && q.gene === p.gene && (q.copy !== p.copy || Math.abs(p.baseY) + Math.abs(p.tipY) < 1e-9)));
  const n = RETINA.length;
  const ray = creature.rays.map((r, i) => creature.rays.findIndex((q, j) => q.eye === part[r.eye] && j % n === n - 1 - (i % n)));
  return { part, ray };
}

/** Plays back another creature's thrusts of this tick, each on its mirror twin. */
class MirrorReplay {
  constructor(source, twin) { this.name = 'mirror replay'; this.source = source; this.twin = twin; }
  act(input, thrust) { this.twin.forEach((j, i) => { thrust[i] = this.source.thrust[j]; }); }
}

const inputOf = (c) => ({ tokens: c.tokens, rays: c.rays, energy: c.energy, speed: c.speed, forwardSpeed: 0, sideSpeed: 0, spin: c.spin, age: c.age });

test('a mirror world is the plain world reflected top to bottom, creature and all', () => {
  for (const seed of [1, 2, 300001]) {
    const plain = new ForageWorld(seed), mirror = new ForageWorld(seed, { mirror: true });
    const a = plain.add(foragerGenome(), new RandomThrust(plain.controllerRandom(0)));
    const b = mirror.add(foragerGenome(), new RandomThrust(mirror.controllerRandom(0)));
    plain.food.patches.forEach((p, i) => { assert.equal(mirror.food.patches[i].x, p.x); assert.equal(mirror.food.patches[i].y, H - p.y); });
    for (let i = 0; i < plain.food.count; i++) { assert.equal(mirror.food.x[i], plain.food.x[i]); assert.equal(mirror.food.y[i], H - plain.food.y[i]); }
    assert.equal(b.x, a.x); assert.equal(b.y, H - a.y); assert.equal(b.heading, -a.heading);
  }
});

test('mirrored thrusts in the mirror world give the mirrored motion, rays and token rows', () => {
  const plain = new ForageWorld(4, { immortal: true }), mirror = new ForageWorld(4, { immortal: true, mirror: true });
  const a = plain.add(foragerGenome(), new RandomThrust(plain.controllerRandom(0)));
  const twin = twins(a);
  const b = mirror.add(foragerGenome(), new MirrorReplay(a, twin.part));
  const rowsA = new Float64Array(tokenRows(inputOf(a)) * TOKEN_FEATURES), rowsB = new Float64Array(rowsA.length);
  const negated = new Set([ROW.y, ROW.dirY, ROW.spin]);
  const tokenTwin = [...twin.part, ...twin.ray.map((j) => j + twin.part.length), twin.part.length + twin.ray.length];
  let spun = 0, walls = 0;
  for (let t = 0; t < 3000; t++) {
    plain.step();
    mirror.step();
    close(b.x, a.x, 1e-6, `x at ${t}`); close(b.y, H - a.y, 1e-6, `y at ${t}`);
    close(angleGap(b.heading, -a.heading), 0, 1e-9, `heading at ${t}`); close(b.spin, -a.spin, 1e-9, `spin at ${t}`);
    a.rays.forEach((ray, i) => {
      const other = b.rays[twin.ray[i]];
      assert.equal(other.hit, ray.hit, `hit of ray ${i} at ${t}`);
      close(other.nearness, ray.nearness, 1e-6, `nearness of ray ${i} at ${t}`);
    });
    encodeTokens(inputOf(a), rowsA);
    encodeTokens(inputOf(b), rowsB);
    tokenTwin.forEach((j, i) => {
      for (let k = 0; k < TOKEN_FEATURES; k++) close(rowsB[j * TOKEN_FEATURES + k], (negated.has(k) ? -1 : 1) * rowsA[i * TOKEN_FEATURES + k], 1e-6, `row ${i} feature ${k} at ${t}`);
    });
    if (Math.abs(a.spin) > 0.002) spun++;
  }
  walls = a.wallTicks;
  assert.equal(b.energyEaten, a.energyEaten);
  assert.equal(b.wallTicks, walls);
  assert.ok(spun > 1000 && walls > 0, `the run turned (${spun} ticks) and hit walls (${walls} ticks)`);
});

test('the brain does not depend on token order: shuffled tokens, the same thrusts shuffled', () => {
  const world = new ForageWorld(6, { immortal: true });
  const creature = world.add(foragerGenome(), new RandomThrust(world.controllerRandom(0)));
  const weights = randomBrainWeights(new Random(3), 8, true);
  const brain = new BrainController(weights, { layerNorm: true }), shuffled = new BrainController(weights, { layerNorm: true });
  const order = [3, 0, 9, 1, 7, 5, 2, 8, 4, 6];
  const rayOrder = creature.rays.map((_, i) => (i * 7) % creature.rays.length);
  const thrust = new Float64Array(creature.tokens.length), shuffledThrust = new Float64Array(thrust.length);
  for (let t = 0; t < 200; t++) {
    world.step();
    const input = inputOf(creature);
    brain.act(input, thrust.fill(0));
    shuffled.act({ ...input, tokens: order.map((i) => input.tokens[i]), rays: rayOrder.map((i) => input.rays[i]) }, shuffledThrust.fill(0));
    order.forEach((i, k) => close(shuffledThrust[k], thrust[i], 1e-9, `part ${i} at ${t}`));
  }
  assert.ok(thrust.some((u) => u > 0));
});

test('the mirror brain in the mirror world runs the mirror of the brain\'s run', () => {
  // Exact in law; in floating point the two runs differ by rounding, which a
  // brain with chaotic dynamics amplifies (by ~10x every ~25 ticks for some
  // random brains, e.g. the layer-norm brain of seed 5), so the runs are
  // compared tick by tick over 300 ticks, for two calm random brains.
  for (const layerNorm of [false, true]) {
    for (const seed of [6, 7]) {
      const weights = randomBrainWeights(new Random(seed), 8, layerNorm);
      weights[weights.length - (layerNorm ? 49 : 1)] += 2;    // Head bias up, so it swims about
      const options = { layerNorm, senseGain: layerNorm ? 1 : 10 };
      const plain = new ForageWorld(8, { immortal: true }), mirror = new ForageWorld(8, { immortal: true, mirror: true });
      const a = plain.add(foragerGenome(), new BrainController(weights, options));
      const b = mirror.add(foragerGenome(), new BrainController(mirrorBrainWeights(weights, layerNorm), options));
      let turned = 0;
      for (let t = 0; t < 300; t++) {
        plain.step();
        mirror.step();
        close(b.spin, -a.spin, 1e-9, `spin at ${t}`); close(b.x, a.x, 1e-6, `x at ${t}`); close(b.y, H - a.y, 1e-6, `y at ${t}`);
        if (Math.abs(a.spin) > 1e-5) turned++;
      }
      assert.ok(turned > 20, `it turned (${turned} ticks)`);
    }
  }
});
