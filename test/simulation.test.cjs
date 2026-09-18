const test = require('node:test');
const assert = require('node:assert/strict');
const { createWorld, step, CollisionSystem } = require('../node_modules/.cache/biolife-tests/simulation-runtime.cjs');

test('the actual simulation keeps elapsed physics time across timestep changes', () => {
  const world = createWorld({ foodSpawnRate: 0 });
  const collisions = new CollisionSystem();
  step(world, collisions, 0.5);
  step(world, collisions, 0.5);
  step(world, collisions, 0.25);
  assert.equal(world.time, 1.25);
  assert.equal(world.tick, 3);
  const before = structuredClone(world);
  step(world, collisions, 0);
  assert.deepEqual(world, before);
  for (const dt of [-1, NaN, Infinity]) {
    assert.throws(() => step(world, collisions, dt), /finite and nonnegative/);
    assert.deepEqual(world, before);
  }
});
