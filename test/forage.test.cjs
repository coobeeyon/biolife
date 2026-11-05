const test = require('node:test');
const assert = require('node:assert/strict');

const out = '../node_modules/.cache/biolife-tests/';
const { Random } = require(out + 'biots/random.js');
const {
  MAX_PARTS, copyGenome, crossover, genomeProblem, grownPartCount, mutate, randomGenome,
} = require(out + 'forage/genome.js');
const { growBody } = require(out + 'forage/body.js');
const { finPush, move } = require(out + 'forage/physics.js');
const { ConstantThrust, NoThrust, RandomThrust, TOKEN_FEATURES, encodeTokens } = require(out + 'forage/controller.js');
const { foragerGenome } = require(out + 'forage/forager.js');
const { runEpisode } = require(out + 'forage/episode.js');
const { ForageWorld } = require(out + 'forage/world.js');
const { DEFAULT_SETTINGS, DENSITY, EYE, FIN, HUB_MASS, MOUTH, SHIELD, UPKEEP_FACTOR } = require(out + 'forage/rules.js');

const settings = { ...DEFAULT_SETTINGS };
const close = (actual, expected, tolerance = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);

/** A genome with one arm of the given parts, no symmetry. */
function oneArm(parts, angle = 0) {
  return { symmetry: 'none', copies: 2, arms: [{ angle, midline: false, parts }] };
}
const part = (type, length, angle = 0, parent = -1) => ({ type, length, angle, parent });

/** A creature of this genome alone in a world whose only pellet sits at a known spot. */
function soloWorld(genome, controller = new NoThrust(), extra = {}) {
  const world = new ForageWorld(1, { patches: 1, pelletsPerPatch: 1, patchSpread: 0, ...extra });
  const creature = world.add(genome, controller, { x: 600, y: 400, heading: 0 });
  return { world, creature, pellet: { x: world.food.x[0], y: world.food.y[0] } };
}

const typesOf = (genome) => growBody(genome, settings).parts.map((p) => p.type).join(',');

// Body growth --------------------------------------------------------------

test('the forager grows ten parts, mirrored either side of its axis', () => {
  const body = growBody(foragerGenome(), settings);
  assert.equal(body.parts.length, 10);
  assert.deepEqual(body.countByType, [4, 2, 1, 3]);   // fin, eye, mouth, shield
  close(body.hubY, 0, 1e-12);
  for (const p of body.parts.filter((q) => q.copy === 1)) {
    const twin = body.parts.find((q) => q.arm === p.arm && q.gene === p.gene && q.copy === 0);
    close(p.tipX, twin.tipX); close(p.tipY, -twin.tipY);
    close(p.baseX, twin.baseX); close(p.baseY, -twin.baseY);
  }
  // Midline arms grow once: the mouth points straight ahead and is the nose.
  const mouth = body.parts.find((p) => p.type === MOUTH);
  close(mouth.dirX, 1); close(mouth.dirY, 0);
  assert.ok(body.parts.every((p) => p.tipX <= mouth.tipX + 1e-9));
});

test('radial symmetry spreads copies of an arm evenly around the hub', () => {
  const genome = { symmetry: 'radial', copies: 3, arms: [{ angle: 10, midline: false, parts: [part(SHIELD, 10)] }] };
  const body = growBody(genome, settings);
  assert.equal(body.parts.length, 3);
  // Symmetric, so the centre of mass is the hub.
  close(body.hubX, 0, 1e-9); close(body.hubY, 0, 1e-9);
  const angles = body.parts.map((p) => Math.atan2(p.dirY, p.dirX) * 180 / Math.PI).map((a) => (a + 360) % 360).sort((a, b) => a - b);
  angles.forEach((a, k) => close(a, 10 + 120 * k, 1e-9));
  for (const p of body.parts) close(Math.hypot(p.tipX, p.tipY), 10, 1e-9);
});

test('no symmetry grows each arm once; chained parts start at their parent\'s tip', () => {
  const genome = oneArm([part(SHIELD, 10), part(FIN, 6, 90, 0)]);
  const body = growBody(genome, settings);
  assert.equal(body.parts.length, 2);
  const [a, b] = body.parts;
  close(b.baseX, a.tipX); close(b.baseY, a.tipY);
  close(b.dirX, 0, 1e-12); close(b.dirY, 1);          // 90 degrees: toward the body's right
});

test('mass and moment of inertia of a one-part body', () => {
  const body = growBody(oneArm([part(SHIELD, 10)]), settings);
  const m = 10 * DENSITY[SHIELD];
  assert.equal(body.mass, HUB_MASS + m);
  const cx = (m * 5) / (HUB_MASS + m);                   // Along the part, from the hub
  close(body.hubX, -cx);
  const inertia = HUB_MASS * cx * cx + (m * 100) / 12 + m * (5 - cx) ** 2;
  close(body.inertia, inertia, 1e-9);
});

test('random genomes are valid, varied and never grow more than the part cap', () => {
  const random = new Random(5);
  const symmetries = new Set(), counts = new Set();
  for (let i = 0; i < 2000; i++) {
    const genome = randomGenome(random);
    assert.equal(genomeProblem(genome), null);
    const body = growBody(genome, settings);
    assert.equal(body.parts.length, grownPartCount(genome));
    assert.ok(body.parts.length >= 1 && body.parts.length <= MAX_PARTS);
    symmetries.add(genome.symmetry);
    counts.add(body.parts.length);
  }
  assert.equal(symmetries.size, 3);
  assert.ok(counts.size >= 8, `only ${counts.size} different part counts`);
});

// Mutation and crossover ---------------------------------------------------

test('mutation is mostly small: most children keep their parent\'s parts', () => {
  const random = new Random(11);
  const parents = [foragerGenome(), ...Array.from({ length: 19 }, () => randomGenome(random))];
  let same = 0, total = 0, changedShape = 0;
  for (const parent of parents) {
    const before = JSON.stringify(parent);
    for (let k = 0; k < 100; k++) {
      const child = mutate(parent, random);
      assert.equal(genomeProblem(child), null);
      total++;
      if (typesOf(child) === typesOf(parent)) same++;
      if (JSON.stringify(child) !== JSON.stringify(parent)) changedShape++;
    }
    assert.equal(JSON.stringify(parent), before, 'mutation changed the parent');
  }
  assert.ok(same / total >= 0.8, `only ${same} of ${total} children kept the same parts`);
  assert.ok(same / total < 1, 'no structural change ever happened');
  assert.ok(changedShape / total > 0.9, 'most children should be nudged somewhere');
});

test('nudges are small: same-part children have nearly the same lengths', () => {
  const random = new Random(12);
  const parent = foragerGenome();
  const lengths = (g) => growBody(g, settings).parts.map((p) => p.length);
  for (let k = 0; k < 200; k++) {
    const child = mutate(parent, random);
    if (typesOf(child) !== typesOf(parent)) continue;
    const a = lengths(parent), b = lengths(child);
    a.forEach((length, i) => assert.ok(Math.abs(length - b[i]) < 6, `length jumped from ${length} to ${b[i]}`));
  }
});

test('many generations of mutation stay valid and within the part cap', () => {
  const random = new Random(13);
  let genome = randomGenome(random);
  for (let generation = 0; generation < 3000; generation++) {
    genome = mutate(genome, random);
    assert.equal(genomeProblem(genome), null);
  }
});

test('crossover takes whole arms from either parent and stays valid', () => {
  const random = new Random(14);
  let fromBoth = 0;
  for (let i = 0; i < 500; i++) {
    const a = randomGenome(random), b = randomGenome(random);
    const child = crossover(a, b, random);
    assert.equal(genomeProblem(child), null);
    const armsOf = (g) => g.arms.map((arm) => JSON.stringify(arm));
    const pool = new Set([...armsOf(a), ...armsOf(b)]);
    for (const arm of armsOf(child)) assert.ok(pool.has(arm), 'a child arm is not a parent arm');
    const lead = child.symmetry === a.symmetry && child.copies === a.copies ? a : b;
    assert.ok(child.symmetry === lead.symmetry);
    const other = lead === a ? b : a;
    if (armsOf(child).some((arm) => armsOf(other).includes(arm)) && armsOf(child).some((arm) => armsOf(lead).includes(arm))) fromBoth++;
  }
  assert.ok(fromBoth > 50, `only ${fromBoth} children mixed arms from both parents`);
  // A genome crossed with itself is itself.
  const g = foragerGenome();
  assert.deepEqual(crossover(g, copyGenome(g), random), g);
});

// Physics -----------------------------------------------------------------

test('a fin pointing backward pushes forward along its line', () => {
  const body = growBody(oneArm([part(FIN, 10)], 180), settings);
  const push = finPush(body, [1], settings, { fx: 0, fy: 0, torque: 0 });
  close(push.fx, settings.finForce * 10);
  close(push.fy, 0, 1e-12);
  close(push.torque, 0, 1e-9);                         // Its line passes through the centre of mass
  const half = finPush(body, [0.5], settings, { fx: 0, fy: 0, torque: 0 });
  close(half.fx, settings.finForce * 5);
});

test('a fin off to one side pushes and turns: the left fin turns the body right', () => {
  const body = growBody(foragerGenome(), settings);
  const left = body.parts.findIndex((p) => p.type === FIN && p.dirX < -0.5 && p.midY < 0);
  const thrust = body.parts.map((_, i) => (i === left ? 1 : 0));
  const push = finPush(body, thrust, settings, { fx: 0, fy: 0, torque: 0 });
  const p = body.parts[left];
  const size = settings.finForce * p.length;
  close(push.fx, size); close(push.fy, 0, 1e-12);
  close(push.torque, p.midX * 0 - p.midY * size);
  assert.ok(push.torque > 0, 'positive torque turns clockwise as drawn: to the right');

  // In motion: heading rises (turns right) and it moves forward.
  const motion = { x: 600, y: 400, heading: 0, vx: 0, vy: 0, spin: 0 };
  for (let t = 0; t < 40; t++) move(motion, body, thrust, settings);
  assert.ok(motion.heading > 0.3, `heading ${motion.heading}`);
  assert.ok(motion.x > 600);
});

test('one tick of thrust: velocity gains force over mass, then damping', () => {
  const body = growBody(oneArm([part(FIN, 10)], 180), settings);
  const motion = { x: 600, y: 400, heading: Math.PI / 2, vx: 0, vy: 0, spin: 0 };
  move(motion, body, [1], settings);
  // Heading 90 degrees: the body's forward is the world's +y (down the screen).
  const expected = (settings.finForce * 10 / body.mass) * (1 - settings.linearDamping);
  close(motion.vx, 0, 1e-12);
  close(motion.vy, expected);
  close(motion.y, 400 + expected);
});

test('damping brings a coasting, spinning body to rest; speed and spin are capped', () => {
  const body = growBody(foragerGenome(), settings);
  const zero = new Array(body.parts.length).fill(0);
  const motion = { x: 600, y: 400, heading: 0, vx: 2, vy: -1, spin: 0.1 };
  for (let t = 0; t < 400; t++) move(motion, body, zero, settings);
  assert.ok(Math.hypot(motion.vx, motion.vy) < 1e-6);
  assert.ok(Math.abs(motion.spin) < 1e-6);
  const fast = { x: 600, y: 400, heading: 0, vx: 50, vy: 0, spin: 5 };
  move(fast, body, zero, settings);
  assert.ok(Math.hypot(fast.vx, fast.vy) <= settings.maxSpeed + 1e-9);
  assert.ok(fast.spin <= settings.maxSpin + 1e-9);
});

test('walls keep a body inside and bounce it back', () => {
  const body = growBody(foragerGenome(), settings);
  const all = new Array(body.parts.length).fill(1);
  const motion = { x: 60, y: 400, heading: Math.PI, vx: -3, vy: 0, spin: 0 };
  for (let t = 0; t < 200; t++) {
    move(motion, body, all, settings);
    const cos = Math.cos(motion.heading), sin = Math.sin(motion.heading);
    for (const p of body.parts) {
      const x = motion.x + p.tipX * cos - p.tipY * sin, y = motion.y + p.tipX * sin + p.tipY * cos;
      assert.ok(x >= -1e-9 && x <= settings.width + 1e-9 && y >= -1e-9 && y <= settings.height + 1e-9);
    }
  }
  const coasting = { x: 40, y: 400, heading: 0, vx: -3, vy: 0, spin: 0 };
  const zero = new Array(body.parts.length).fill(0);
  for (let t = 0; t < 30; t++) move(coasting, body, zero, settings);
  assert.ok(coasting.vx > 0, 'it should be moving away from the wall');
});

// Eyes and mouths -----------------------------------------------------------

test('an eye sees a pellet straight ahead, to one side, and not outside its cone or range', () => {
  const genome = oneArm([part(EYE, 10)]);
  const { world, creature, pellet } = soloWorld(genome);
  const tip = creature.body.parts[0];
  const range = Math.min(settings.eyeMaxRange, settings.eyeRangePerLength * 10);
  const half = settings.eyeHalfAngle * Math.PI / 180;
  const look = (distance, degrees) => {
    // Put the eye's tip `distance` from the pellet with the pellet `degrees` to its right.
    const a = degrees * Math.PI / 180;
    creature.heading = 0;
    creature.x = pellet.x - distance * Math.cos(a) - tip.tipX;
    creature.y = pellet.y - distance * Math.sin(a) - tip.tipY;
    world.step();
    return creature.tokens[0];
  };
  let seen = look(60, 0);
  close(seen.foodNearness, 1 - 60 / range, 1e-6);
  close(seen.foodBearing, 0, 1e-6);
  seen = look(60, 20);
  close(seen.foodBearing, (20 * Math.PI / 180) / half, 1e-6);
  seen = look(60, -20);
  close(seen.foodBearing, -(20 * Math.PI / 180) / half, 1e-6);
  assert.equal(look(60, 50).foodNearness, 0);      // Outside the cone
  assert.equal(look(range + 5, 0).foodNearness, 0); // Out of range
  assert.equal(look(60, 180).foodNearness, 0);      // Behind
  assert.equal(seen.creatureNearness, 0);
});

test('an eye sees another creature, and never itself', () => {
  const world = new ForageWorld(1, { patches: 1, pelletsPerPatch: 1, patchSpread: 0 });
  const viewer = world.add(oneArm([part(EYE, 10), part(SHIELD, 5, 180, 0)]), new NoThrust(), { x: 300, y: 400, heading: 0 });
  world.step();
  assert.equal(viewer.tokens[0].creatureNearness, 0);
  world.add(oneArm([part(SHIELD, 6)]), new NoThrust(), { x: 360, y: 400, heading: Math.PI / 2 });
  world.step();
  assert.ok(viewer.tokens[0].creatureNearness > 0);
  assert.ok(Math.abs(viewer.tokens[0].creatureBearing) < 0.2);
});

test('a mouth eats a pellet near its tip; the pellet regrows later in its patch', () => {
  const genome = oneArm([part(MOUTH, 8)]);
  const { world, creature, pellet } = soloWorld(genome);
  const tip = creature.body.parts[0];
  creature.x = pellet.x - tip.tipX - (settings.mouthRadius - 1);
  creature.y = pellet.y - tip.tipY;
  const before = creature.energy;
  world.step();
  assert.equal(creature.pelletsEaten, 1);
  assert.equal(world.food.lying, 0);
  close(creature.energy, before + settings.pelletEnergy - creature.body.upkeep, 1e-9);
  for (let t = 0; t <= settings.regrowMax; t++) {
    creature.x = 100; creature.y = 100;   // Out of the way, so it cannot eat again
    world.step();
  }
  assert.equal(world.food.lying, 1);
  close(world.food.x[0], pellet.x); close(world.food.y[0], pellet.y);   // Spread 0: back at the centre
});

test('a mouth does not eat a pellet beyond its reach', () => {
  const { world, creature, pellet } = soloWorld(oneArm([part(MOUTH, 8)]));
  const tip = creature.body.parts[0];
  creature.x = pellet.x - tip.tipX - (settings.mouthRadius + 1);
  creature.y = pellet.y - tip.tipY;
  world.step();
  assert.equal(creature.pelletsEaten, 0);
});

// Energy --------------------------------------------------------------------

test('upkeep is per length by type, and thrust costs thrust times fin length', () => {
  const genome = foragerGenome();
  const body = growBody(genome, settings);
  let upkeep = settings.baseUpkeep;
  for (const p of body.parts) upkeep += settings.upkeepPerLength * UPKEEP_FACTOR[p.type] * p.length;
  close(body.upkeep, upkeep, 1e-12);
  assert.ok(UPKEEP_FACTOR[EYE] > UPKEEP_FACTOR[FIN] && UPKEEP_FACTOR[MOUTH] > UPKEEP_FACTOR[SHIELD]);

  const finLength = body.parts.filter((p) => p.type === FIN).reduce((sum, p) => sum + p.length, 0);
  for (const [controller, thrustCost] of [[new NoThrust(), 0], [new ConstantThrust(1), finLength * settings.thrustCostPerLength], [new ConstantThrust(0.5), 0.5 * finLength * settings.thrustCostPerLength]]) {
    const world = new ForageWorld(1);
    const creature = world.add(genome, controller, { x: 600, y: 30, heading: Math.PI / 2 });
    world.step();
    if (creature.pelletsEaten === 0) close(creature.energy, settings.startEnergy - upkeep - thrustCost, 1e-9);
    close(creature.thrustPaid, thrustCost, 1e-12);
  }
});

test('a creature dies when its energy runs out (unless immortal for measuring)', () => {
  for (const immortal of [false, true]) {
    const world = new ForageWorld(1, { startEnergy: 1, immortal });
    const creature = world.add(foragerGenome(), new ConstantThrust(1), { x: 600, y: 30, heading: -Math.PI / 2 });
    for (let t = 0; t < 50; t++) world.step();
    assert.equal(creature.dead, !immortal);
    if (!immortal) assert.ok(creature.age < 10);
  }
});

// Controllers ----------------------------------------------------------------

test('random thrust holds each fin\'s level for a while, within 0..1', () => {
  const { world, creature } = soloWorld(foragerGenome(), new RandomThrust(new Random(3)));
  const fins = creature.body.parts.map((p, i) => (p.type === FIN ? i : -1)).filter((i) => i >= 0);
  const levels = [];
  for (let t = 0; t < 200; t++) { world.step(); levels.push(fins.map((i) => creature.thrust[i])); }
  assert.ok(levels.flat().every((u) => u >= 0 && u <= 1));
  const changes = levels.slice(1).filter((row, t) => row[0] !== levels[t][0]).length;
  assert.ok(changes >= 1 && changes <= 10, `${changes} changes in 200 ticks`);
  for (const p of creature.body.parts.map((q, i) => [q, i])) if (p[0].type !== FIN) assert.equal(creature.thrust[p[1]], 0);
});

test('tokens encode to one row per part plus a global row', () => {
  const { world, creature } = soloWorld(foragerGenome());
  world.step();
  const rows = new Float64Array((creature.tokens.length + 1) * TOKEN_FEATURES);
  const count = encodeTokens({ tokens: creature.tokens, energy: 500, speed: 1, forwardSpeed: 1, sideSpeed: 0, spin: 0.01, age: 1 }, rows);
  assert.equal(count, creature.tokens.length + 1);
  for (let i = 0; i < creature.tokens.length; i++) {
    const row = rows.subarray(i * TOKEN_FEATURES, (i + 1) * TOKEN_FEATURES);
    assert.equal(row[creature.tokens[i].type], 1);
    assert.equal(row[TOKEN_FEATURES - 1], 0);
  }
  const global = rows.subarray(creature.tokens.length * TOKEN_FEATURES);
  assert.equal(global[TOKEN_FEATURES - 1], 1);
  close(global[TOKEN_FEATURES - 4], 0.5);
});

// Whole episodes -------------------------------------------------------------

test('worlds are deterministic by seed', () => {
  const a = runEpisode(7, foragerGenome(), 'scripted', 3000);
  const b = runEpisode(7, foragerGenome(), 'scripted', 3000);
  assert.deepEqual(a, b);
  const c = runEpisode(8, foragerGenome(), 'scripted', 3000);
  assert.notDeepEqual(a, c);
  const r1 = runEpisode(7, foragerGenome(), 'random', 3000);
  const r2 = runEpisode(7, foragerGenome(), 'random', 3000);
  assert.deepEqual(r1, r2);
  // The food and the starting spot do not depend on the controller.
  const w1 = new ForageWorld(9), w2 = new ForageWorld(9);
  const c1 = w1.add(foragerGenome(), new NoThrust()), c2 = w2.add(foragerGenome(), new ConstantThrust());
  assert.deepEqual(Array.from(w1.food.x), Array.from(w2.food.x));
  assert.deepEqual([c1.x, c1.y, c1.heading], [c2.x, c2.y, c2.heading]);
});

test('the scripted forager eats far more than the same body without its script', () => {
  for (const seed of [1, 2, 3]) {
    const scripted = runEpisode(seed, foragerGenome(), 'scripted', 6000);
    assert.ok(scripted.survived, `seed ${seed}: the forager starved`);
    for (const kind of ['none', 'constant', 'random']) {
      const baseline = runEpisode(seed, foragerGenome(), kind, 6000);
      assert.ok(scripted.energyEaten > 5 * baseline.energyEaten + 300, `seed ${seed}: script ${scripted.energyEaten} vs ${kind} ${baseline.energyEaten}`);
    }
  }
});
