const test = require('node:test');
const assert = require('node:assert/strict');

const {
  SwimSimulation,
  bodyVelocity,
  residualWrench,
  runCycle,
} = require('../node_modules/.cache/biolife-tests/segments/swim-physics.js');
const {
  createFlapper,
  createFrog,
  createPurcell,
} = require('../node_modules/.cache/biolife-tests/segments/swimmers.js');

const STEPS_PER_CYCLE = 400;

function cycles(swimmer, count, steps = STEPS_PER_CYCLE) {
  const simulation = new SwimSimulation(swimmer);
  return Array.from({ length: count }, () => runCycle(simulation, steps));
}

function sampleTimes(swimmer, count = 37) {
  return Array.from({ length: count }, (_, i) => (swimmer.period * i) / count);
}

function slowedDown(swimmer, factor) {
  return {
    ...swimmer,
    period: swimmer.period * factor,
    shapeAt: (time) => swimmer.shapeAt(time / factor),
  };
}

test('every swimmer is force-free and torque-free at every instant', () => {
  for (const swimmer of [createFlapper(), createPurcell(), createFrog()]) {
    for (const time of sampleTimes(swimmer)) {
      const residual = residualWrench(swimmer, time);
      for (const value of residual) {
        assert.ok(Math.abs(value) < 1e-9, `${swimmer.name} residual ${value} at t=${time}`);
      }
    }
  }
});

test('stroking always dissipates energy into the fluid', () => {
  for (const swimmer of [createFlapper(), createPurcell(), createFrog()]) {
    for (const time of sampleTimes(swimmer)) {
      assert.ok(bodyVelocity(swimmer, time).power >= -1e-12, `${swimmer.name} at t=${time}`);
    }
  }
});

test('a body that does not change shape does not move', () => {
  const still = { name: 'still', period: 1, bodyLength: 3, shapeAt: () => createPurcell().shapeAt(0.3) };
  const velocity = bodyVelocity(still, 0.5);
  assert.ok(Math.abs(velocity.vx) < 1e-12 && Math.abs(velocity.vy) < 1e-12 && Math.abs(velocity.omega) < 1e-12);
});

test('a single hinge rocks back and forth but goes nowhere, however lopsided its timing', () => {
  for (const flickFraction of [0.5, 0.2, 0.05]) {
    const swimmer = createFlapper({ flickFraction });
    const simulation = new SwimSimulation(swimmer);
    const dt = swimmer.period / STEPS_PER_CYCLE;
    let excursion = 0;
    for (let i = 0; i < STEPS_PER_CYCLE; i++) {
      simulation.step(dt);
      excursion = Math.max(excursion, Math.hypot(simulation.pose.x, simulation.pose.y));
    }
    const net = Math.hypot(simulation.pose.x, simulation.pose.y);

    assert.ok(excursion > 0.01 * swimmer.bodyLength, `flick ${flickFraction}: excursion ${excursion}`);
    assert.ok(net < 1e-6 * swimmer.bodyLength, `flick ${flickFraction}: net ${net}`);
    assert.ok(Math.abs(simulation.pose.heading) < 1e-6, `flick ${flickFraction}: yaw ${simulation.pose.heading}`);
  }
});

for (const [label, create] of [['three-segment swimmer', createPurcell], ['frog', createFrog]]) {
  test(`${label} travels forward by a steady amount every cycle without turning`, () => {
    const swimmer = create();
    const results = cycles(swimmer, 4);
    for (const result of results) {
      assert.ok(result.forward > 0.03 * swimmer.bodyLength, `forward ${result.forward}`);
      assert.ok(Math.abs(result.yaw) < 1e-6, `yaw ${result.yaw}`);
      assert.ok(Math.abs(result.forward - results[0].forward) < 1e-9, 'repeatable');
    }
  });

  test(`${label} swims backward when its stroke runs in reverse`, () => {
    const forward = cycles(create(), 2)[1];
    const backward = cycles(create({ reverse: true }), 2)[1];
    assert.ok(backward.forward < 0);
    assert.ok(Math.abs(forward.forward + backward.forward) < 1e-6, `${forward.forward} vs ${backward.forward}`);
  });

  test(`${label} converges as the timestep shrinks`, () => {
    const coarse = cycles(create(), 1, 50)[0].forward;
    const fine = cycles(create(), 1, 800)[0].forward;
    assert.ok(Math.abs(coarse - fine) < 1e-4 * Math.abs(fine), `${coarse} vs ${fine}`);
  });

  test(`${label} covers the same distance per stroke whether it strokes fast or slow`, () => {
    const normal = cycles(create(), 1)[0];
    const slow = cycles(slowedDown(create(), 3), 1)[0];
    assert.ok(Math.abs(normal.forward - slow.forward) < 1e-6, `${normal.forward} vs ${slow.forward}`);
    assert.ok(Math.abs(normal.dissipated - 3 * slow.dissipated) < 1e-6, 'slow stroke spends a third of the energy');
  });
}

test('the frog stays exactly on its centerline', () => {
  for (const result of cycles(createFrog(), 3)) {
    assert.ok(Math.abs(result.lateral) < 1e-12, `lateral ${result.lateral}`);
    assert.ok(Math.abs(result.yaw) < 1e-12, `yaw ${result.yaw}`);
  }
});
