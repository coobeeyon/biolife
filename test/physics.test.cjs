const test = require('node:test');
const assert = require('node:assert/strict');

const {
  angularVelocity,
  centerOfMass,
  creature,
  link,
  node,
  step,
  world,
} = require('./physics-harness.cjs');

test('passive rotational drag monotonically removes angular velocity', () => {
  const nodes = [
    node(0, 4, -30, 0, 0, -0.1),
    node(1, 4, 30, 0, 0, 0.1),
  ];
  const rod = link(0, 1, 60, 0);
  const subject = creature(nodes, [rod]);
  const environment = world(subject);
  let previousMagnitude = Math.abs(angularVelocity(subject, rod));

  for (let index = 0; index < 40; index++) {
    step(subject, environment, 1);
    const magnitude = Math.abs(angularVelocity(subject, rod));
    assert.ok(
      magnitude < previousMagnitude,
      `angular velocity grew at step ${index + 1}: ${previousMagnitude} -> ${magnitude}`,
    );
    previousMagnitude = magnitude;
  }
});

test('a symmetric resting creature remains at rest without drift or yaw', () => {
  const legLength = 60;
  const halfTail = 30;
  const tailX = Math.sqrt(legLength ** 2 - halfTail ** 2);
  const nodes = [
    node(0, 8, 0, 0),
    node(1, 4, tailX, -halfTail),
    node(2, 4, tailX, halfTail),
  ];
  const subject = creature(nodes, [
    link(0, 1, legLength),
    link(0, 2, legLength),
    link(1, 2, halfTail * 2),
  ]);
  const environment = world(subject);
  const initialCenter = centerOfMass(subject);

  step(subject, environment, 600);

  const finalCenter = centerOfMass(subject);
  assert.ok(Math.abs(finalCenter.x - initialCenter.x) < 1e-12);
  assert.ok(Math.abs(finalCenter.y - initialCenter.y) < 1e-12);
  assert.ok(Math.abs(subject.nodes[1].y + subject.nodes[2].y) < 1e-12);
  assert.ok(Math.abs(subject.nodes[1].x - subject.nodes[2].x) < 1e-12);
});

test('a reciprocal one-degree-of-freedom stroke has negligible net travel', () => {
  const legLength = 60;
  const halfTail = 30;
  const tailX = Math.sqrt(legLength ** 2 - halfTail ** 2);
  const nodes = [
    node(0, 10, 0, 0),
    node(1, 3, tailX, -halfTail),
    node(2, 3, tailX, halfTail),
  ];
  const actuator = link(1, 2, halfTail * 2, 1);
  const subject = creature(nodes, [
    link(0, 1, legLength),
    link(0, 2, legLength),
    actuator,
  ]);
  const environment = world(subject);
  // Slow actuation keeps this damped inertial approximation near its
  // intended low-Reynolds-number regime. Two warm-up cycles remove the
  // initial spring transient before displacement is measured.
  const period = 1_200;
  const driveActuator = (tick) => {
    actuator.restLength = 60 + 20 * Math.sin((2 * Math.PI * tick) / period);
  };

  step(subject, environment, period * 2, { beforeStep: driveActuator });
  const initialCenter = centerOfMass(subject);
  step(subject, environment, period, { beforeStep: driveActuator });

  const finalCenter = centerOfMass(subject);
  const displacement = Math.hypot(
    finalCenter.x - initialCenter.x,
    finalCenter.y - initialCenter.y,
  );
  assert.ok(displacement < 0.1, `reciprocal stroke traveled ${displacement}`);
});

test('zero elapsed time leaves physics and actuation energy unchanged', () => {
  const subject = creature([
    node(0, 4, -30, 0, 0, -0.1),
    node(1, 4, 30, 0, 0, 0.1),
  ], [{ ...link(0, 1, 60), actuationAmp: 0.3, actuationFreq: 2 }]);
  const before = structuredClone(subject);
  step(subject, world(subject), 1, { dt: 0 });
  assert.deepEqual(subject, before);
});

test('permuting links does not change a shared-node force update', () => {
  const { createCanonicalSwimmer, applyCanonicalBreaststroke } = require('../node_modules/.cache/biolife-tests/canonical-swimmer.js');
  const subject = createCanonicalSwimmer(1);
  subject.nodes[0].vx = 0.15;
  subject.nodes[1].vy = 0.2;
  subject.nodes[2].vx = -0.1;
  applyCanonicalBreaststroke(subject, 120);
  const reversed = structuredClone(subject);
  reversed.links.reverse();
  step(subject, world(subject), 1);
  step(reversed, world(reversed), 1);
  for (let i = 0; i < subject.nodes.length; i++) {
    for (const field of ['x', 'y', 'vx', 'vy']) {
      assert.ok(Math.abs(subject.nodes[i][field] - reversed.nodes[i][field]) < 1e-12);
    }
  }
});

test('passive node drag converges to the same analytic solution over equal elapsed time', () => {
  const viscosity = 0.08;
  const size = 4;
  const duration = 10;
  const analyticVelocity = Math.exp(-viscosity * size * 0.1 * duration);
  const errors = [1, 0.5, 0.25].map(dt => {
    const subject = creature([node(0, size, 0, 0, 1, 0)], []);
    step(subject, world(subject, viscosity), duration / dt, { dt });
    return Math.abs(subject.nodes[0].vx - analyticVelocity);
  });
  assert.ok(errors[1] < errors[0]);
  assert.ok(errors[2] < errors[1]);
  assert.ok(errors[2] < 0.001);
});

test('inherited actuation uses elapsed time when timestep sizes change', () => {
  const { updateCreaturePhysics } = require('../node_modules/.cache/biolife-tests/physics.js');
  const original = creature([
    node(0, 4, -30, 0), node(1, 4, 30, 0),
  ], [{ ...link(0, 1, 60), actuationAmp: 0.3, actuationFreq: 2 }]);
  const a = structuredClone(original);
  const b = structuredClone(original);
  const first = world(a, 0);
  const second = world(b, 0);
  first.time = second.time = 1.75;
  first.tick = 7;
  second.tick = 100;
  updateCreaturePhysics(a, first, 0.25);
  updateCreaturePhysics(b, second, 0.25);
  assert.deepEqual(a, b);
  const efficiency = 1;
  assert.ok(Math.abs(original.energy - a.energy - 0.3 * 2 * 0.001 * efficiency * 0.25) < 1e-9);

  const environment = world(structuredClone(original));
  const times = [];
  step(environment.creatures[0], environment, 2, { dt: 0.5, beforeStep: t => times.push(t) });
  step(environment.creatures[0], environment, 3, { dt: 0.25, beforeStep: t => times.push(t) });
  assert.deepEqual(times, [0, 0.5, 1, 1.25, 1.5]);
  assert.equal(environment.time, 1.75);
});
