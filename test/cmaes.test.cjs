// The brain trainer's CMA-ES (tools/cmaes.cjs): its eigen-decomposition, and
// that it minimises standard test functions in low dimension.
const test = require('node:test');
const assert = require('node:assert/strict');

const { CMAES, Gaussian, symmetricEigen } = require('../tools/cmaes.cjs');

function minimise(f, n, { start = 1, sigma = 0.5, budget = 20000, seed = 1 } = {}) {
  const es = new CMAES({ mean: new Array(n).fill(start), sigma, seed });
  let best = Infinity;
  while (es.evaluations < budget && best > 1e-10) {
    const xs = es.ask();
    const costs = xs.map(f);
    best = Math.min(best, ...costs);
    es.tell(xs, costs);
  }
  return { es, best };
}

test('the symmetric eigen-decomposition rebuilds the matrix from orthonormal eigenvectors', () => {
  const n = 12;
  const random = new Gaussian(3);
  const a = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) a[i * n + j] = a[j * n + i] = random.normal();
  const { values, vectors } = symmetricEigen(a, n);
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      let rebuilt = 0, dot = 0;
      for (let k = 0; k < n; k++) {
        rebuilt += vectors[i * n + k] * values[k] * vectors[j * n + k];
        dot += vectors[k * n + i] * vectors[k * n + j];
      }
      assert.ok(Math.abs(rebuilt - a[i * n + j]) < 1e-10, `entry ${i},${j}`);
      assert.ok(Math.abs(dot - (i === j ? 1 : 0)) < 1e-10, `columns ${i},${j}`);
    }
  }
});

test('CMA-ES minimises an ill-conditioned quadratic (ellipsoid, condition 1e6) in 10 dimensions', () => {
  const n = 10;
  const ellipsoid = (x) => x.reduce((sum, xi, i) => sum + 10 ** (6 * i / (n - 1)) * xi * xi, 0);
  const { es, best } = minimise(ellipsoid, n);
  assert.ok(best < 1e-10, `best ${best}`);
  assert.ok(es.condition > 1e4, `covariance adapted to the ellipsoid (condition ${es.condition})`);
});

test('CMA-ES minimises the Rosenbrock function in 5 dimensions', () => {
  const rosenbrock = (x) => {
    let sum = 0;
    for (let i = 0; i < x.length - 1; i++) sum += 100 * (x[i + 1] - x[i] * x[i]) ** 2 + (1 - x[i]) ** 2;
    return sum;
  };
  const { es, best } = minimise(rosenbrock, 5, { start: 0 });
  assert.ok(best < 1e-10, `best ${best}`);
  for (const xi of es.mean) assert.ok(Math.abs(xi - 1) < 1e-3, `mean ${Array.from(es.mean)}`);
});

test('CMA-ES runs are reproducible from the seed', () => {
  const sphere = (x) => x.reduce((sum, xi) => sum + xi * xi, 0);
  const a = minimise(sphere, 4, { budget: 400, seed: 9 });
  const b = minimise(sphere, 4, { budget: 400, seed: 9 });
  assert.deepEqual(Array.from(a.es.mean), Array.from(b.es.mean));
});
