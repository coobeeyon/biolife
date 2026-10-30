const test = require('node:test');
const assert = require('node:assert/strict');

const { canopyLight } = require('../node_modules/.cache/biolife-tests/segments/canopy.js');
const { GrowingBody, uniformSun } = require('../node_modules/.cache/biolife-tests/segments/growth.js');

const TANK = { width: 48, height: 28 };

function leaf(pose, width = 0.25) {
  const genome = { seed: 0, symbols: [{ name: 'leaf', maxLength: 1, width, photosynthesis: 1, growthRate: 1, sproutAt: 1, children: [] }] };
  const body = new GrowingBody(genome, uniformSun(1), undefined, pose);
  for (let t = 0; t < 5; t += 0.1) body.step(0.1);
  return body;
}

test('a leaf alone in open water gets full sun on its whole area', () => {
  const body = leaf({ x: 10.1, y: 10.1, heading: 0 });
  const [light] = canopyLight([body], TANK, uniformSun(2));
  assert.ok(Math.abs(light.get(0) - 2 * body.area(body.modules[0])) < 1e-9, `${light.get(0)}`);
});

test('creatures crowded into the same patches share its light, never getting more than falls there', () => {
  const bodies = Array.from({ length: 6 }, () => leaf({ x: 10.1, y: 10.1, heading: 0 }, 0.4));
  const lights = canopyLight(bodies, TANK, uniformSun(1));
  const total = lights.reduce((sum, light) => sum + light.get(0), 0);
  const area = bodies[0].area(bodies[0].modules[0]);
  assert.ok(total < 6 * area - 1e-9, 'crowding costs light');
  // A 1-unit leaf touches at most three half-unit patches.
  assert.ok(total <= 3 * 0.25 + 1e-9, `total ${total}`);
  lights.forEach(light => assert.ok(Math.abs(light.get(0) - lights[0].get(0)) < 1e-12, 'identical leaves share equally'));
});

test('a creature shades another one that grows over it', () => {
  const under = leaf({ x: 20.1, y: 5.1, heading: 0 }, 0.4);
  const alone = canopyLight([under], TANK, uniformSun(1))[0].get(0);
  const over = Array.from({ length: 3 }, () => leaf({ x: 20.1, y: 5.1, heading: 0 }, 0.4));
  const shaded = canopyLight([under, ...over], TANK, uniformSun(1))[0].get(0);
  assert.ok(shaded < alone * 0.7, `${shaded} vs ${alone}`);
});

test('patches wrap around the tank edges', () => {
  const a = leaf({ x: 47.9, y: 10.1, heading: 0 }, 0.4);
  const b = leaf({ x: -0.1, y: 10.1, heading: 0 }, 0.4);
  const lights = canopyLight([a, b], TANK, uniformSun(1));
  assert.ok(Math.abs(lights[0].get(0) - lights[1].get(0)) < 1e-12);
});
