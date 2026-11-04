// CMA-ES, the covariance matrix adaptation evolution strategy (Hansen), in
// plain JavaScript with no dependencies. It minimises; to maximise, tell it
// the negated scores.
//
//   const es = new CMAES({ mean, sigma });
//   for (;;) { const xs = es.ask(); es.tell(xs, xs.map(f)); }
//
// Defaults follow Hansen's tutorial ("The CMA Evolution Strategy: A
// Tutorial", 2016) and purecma: lambda = 4 + floor(3 ln n), mu = lambda / 2
// with positive log-rank weights, rank-one and rank-mu covariance updates,
// cumulative step-size adaptation (CSA) with the h_sigma stall of the rank-one
// path. The covariance is full (n x n) and is decomposed (C = B D^2 B^T, by
// Householder tridiagonalisation and the implicit QL method) only every few
// iterations, as the tutorial's lazy update suggests, since it changes slowly.
//
// Samples are drawn from the strategy's own seeded generator, so a run is
// reproducible from its seed.

'use strict';

/** Small seeded generator (mulberry32) with Box-Muller normals. */
class Gaussian {
  constructor(seed) {
    this.state = seed >>> 0;
    this.spare = null;
  }

  uniform() {
    let t = (this.state = (this.state + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  normal() {
    if (this.spare !== null) { const s = this.spare; this.spare = null; return s; }
    const radius = Math.sqrt(-2 * Math.log(1 - this.uniform()));
    const angle = 2 * Math.PI * this.uniform();
    this.spare = radius * Math.sin(angle);
    return radius * Math.cos(angle);
  }
}

/**
 * Eigen-decomposition of a symmetric n x n matrix (row-major Float64Array).
 * Returns { values, vectors } with vectors[i * n + k] the i-th component of
 * the k-th eigenvector. Householder reduction to tridiagonal form, then the
 * implicit QL method (after JAMA's tred2 and tql2).
 */
function symmetricEigen(matrix, n) {
  const V = Float64Array.from(matrix);
  const d = new Float64Array(n);
  const e = new Float64Array(n);
  tridiagonalise(V, d, e, n);
  diagonalise(V, d, e, n);
  return { values: d, vectors: V };
}

function tridiagonalise(V, d, e, n) {
  for (let j = 0; j < n; j++) d[j] = V[(n - 1) * n + j];
  for (let i = n - 1; i > 0; i--) {
    let scale = 0, h = 0;
    for (let k = 0; k < i; k++) scale += Math.abs(d[k]);
    if (scale === 0) {
      e[i] = d[i - 1];
      for (let j = 0; j < i; j++) {
        d[j] = V[(i - 1) * n + j];
        V[i * n + j] = 0;
        V[j * n + i] = 0;
      }
    } else {
      for (let k = 0; k < i; k++) { d[k] /= scale; h += d[k] * d[k]; }
      let f = d[i - 1];
      let g = Math.sqrt(h);
      if (f > 0) g = -g;
      e[i] = scale * g;
      h -= f * g;
      d[i - 1] = f - g;
      for (let j = 0; j < i; j++) e[j] = 0;
      for (let j = 0; j < i; j++) {
        f = d[j];
        V[j * n + i] = f;
        g = e[j] + V[j * n + j] * f;
        for (let k = j + 1; k <= i - 1; k++) {
          g += V[k * n + j] * d[k];
          e[k] += V[k * n + j] * f;
        }
        e[j] = g;
      }
      f = 0;
      for (let j = 0; j < i; j++) { e[j] /= h; f += e[j] * d[j]; }
      const hh = f / (h + h);
      for (let j = 0; j < i; j++) e[j] -= hh * d[j];
      for (let j = 0; j < i; j++) {
        f = d[j];
        g = e[j];
        for (let k = j; k <= i - 1; k++) V[k * n + j] -= f * e[k] + g * d[k];
        d[j] = V[(i - 1) * n + j];
        V[i * n + j] = 0;
      }
    }
    d[i] = h;
  }
  for (let i = 0; i < n - 1; i++) {
    V[(n - 1) * n + i] = V[i * n + i];
    V[i * n + i] = 1;
    const h = d[i + 1];
    if (h !== 0) {
      for (let k = 0; k <= i; k++) d[k] = V[k * n + i + 1] / h;
      for (let j = 0; j <= i; j++) {
        let g = 0;
        for (let k = 0; k <= i; k++) g += V[k * n + i + 1] * V[k * n + j];
        for (let k = 0; k <= i; k++) V[k * n + j] -= g * d[k];
      }
    }
    for (let k = 0; k <= i; k++) V[k * n + i + 1] = 0;
  }
  for (let j = 0; j < n; j++) {
    d[j] = V[(n - 1) * n + j];
    V[(n - 1) * n + j] = 0;
  }
  V[(n - 1) * n + n - 1] = 1;
  e[0] = 0;
}

function diagonalise(V, d, e, n) {
  for (let i = 1; i < n; i++) e[i - 1] = e[i];
  e[n - 1] = 0;
  let f = 0, tst1 = 0;
  const eps = Math.pow(2, -52);
  for (let l = 0; l < n; l++) {
    tst1 = Math.max(tst1, Math.abs(d[l]) + Math.abs(e[l]));
    let m = l;
    while (m < n) {
      if (Math.abs(e[m]) <= eps * tst1) break;
      m++;
    }
    if (m > l) {
      do {
        let g = d[l];
        let p = (d[l + 1] - g) / (2 * e[l]);
        let r = Math.hypot(p, 1);
        if (p < 0) r = -r;
        d[l] = e[l] / (p + r);
        d[l + 1] = e[l] * (p + r);
        const dl1 = d[l + 1];
        let h = g - d[l];
        for (let i = l + 2; i < n; i++) d[i] -= h;
        f += h;
        p = d[m];
        let c = 1, c2 = 1, c3 = 1;
        const el1 = e[l + 1];
        let s = 0, s2 = 0;
        for (let i = m - 1; i >= l; i--) {
          c3 = c2;
          c2 = c;
          s2 = s;
          g = c * e[i];
          h = c * p;
          r = Math.hypot(p, e[i]);
          e[i + 1] = s * r;
          s = e[i] / r;
          c = p / r;
          p = c * d[i] - s * g;
          d[i + 1] = h + s * (c * g + s * d[i]);
          for (let k = 0; k < n; k++) {
            const row = k * n;
            h = V[row + i + 1];
            V[row + i + 1] = s * V[row + i] + c * h;
            V[row + i] = c * V[row + i] - s * h;
          }
        }
        p = (-s * s2 * c3 * el1 * e[l]) / dl1;
        e[l] = s * p;
        d[l] = c * p;
      } while (Math.abs(e[l]) > eps * tst1);
    }
    d[l] += f;
    e[l] = 0;
  }
}

class CMAES {
  /**
   * mean: starting mean (array of n numbers); sigma: starting step size;
   * lambda: population size (default 4 + floor(3 ln n)); seed: sampling seed.
   */
  constructor({ mean, sigma, lambda, seed = 1 }) {
    const n = mean.length;
    this.n = n;
    this.mean = Float64Array.from(mean);
    this.sigma = sigma;
    this.lambda = lambda ?? 4 + Math.floor(3 * Math.log(n));
    this.mu = Math.floor(this.lambda / 2);
    const raw = Array.from({ length: this.mu }, (_, i) => Math.log((this.lambda + 1) / 2) - Math.log(i + 1));
    const total = raw.reduce((a, b) => a + b, 0);
    this.weights = Float64Array.from(raw, (w) => w / total);
    this.mueff = 1 / this.weights.reduce((a, w) => a + w * w, 0);

    const mueff = this.mueff;
    this.cc = (4 + mueff / n) / (n + 4 + (2 * mueff) / n);
    this.cs = (mueff + 2) / (n + mueff + 5);
    this.c1 = 2 / ((n + 1.3) ** 2 + mueff);
    this.cmu = Math.min(1 - this.c1, (2 * (mueff - 2 + 1 / mueff)) / ((n + 2) ** 2 + mueff));
    this.damps = 1 + 2 * Math.max(0, Math.sqrt((mueff - 1) / (n + 1)) - 1) + this.cs;
    this.chiN = Math.sqrt(n) * (1 - 1 / (4 * n) + 1 / (21 * n * n));

    this.pc = new Float64Array(n);
    this.ps = new Float64Array(n);
    this.C = new Float64Array(n * n);
    for (let i = 0; i < n; i++) this.C[i * n + i] = 1;
    this.B = new Float64Array(this.C);           // Eigenvectors, as columns
    this.D = new Float64Array(n).fill(1);        // Square roots of the eigenvalues
    this.eigenAt = 0;                            // Evaluations at the last decomposition
    this.evaluations = 0;
    this.iteration = 0;
    this.random = new Gaussian(seed);
    this.pending = null;
  }

  /** Evaluations between decompositions, from the tutorial's lazy-update rule. */
  get eigenGap() {
    return this.lambda / (this.c1 + this.cmu) / this.n / 10;
  }

  /** lambda new candidate solutions, x = mean + sigma * B D z with z standard normal. */
  ask() {
    const { n, B, D } = this;
    const zs = [], ys = [], xs = [];
    const z = new Float64Array(n);
    for (let k = 0; k < this.lambda; k++) {
      for (let i = 0; i < n; i++) z[i] = D[i] * this.random.normal();
      const y = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        let sum = 0;
        const row = i * n;
        for (let j = 0; j < n; j++) sum += B[row + j] * z[j];
        y[i] = sum;
      }
      const x = new Float64Array(n);
      for (let i = 0; i < n; i++) x[i] = this.mean[i] + this.sigma * y[i];
      ys.push(y);
      xs.push(x);
    }
    this.pending = { xs, ys };
    return xs;
  }

  /** Updates the distribution from the costs (lower is better) of the solutions ask() returned, in order. */
  tell(xs, costs) {
    if (!this.pending || this.pending.xs.length !== xs.length || costs.length !== xs.length) throw new Error('tell() needs the costs of the last ask()');
    const { n, mu, weights, cs, cc, c1, cmu } = this;
    const ys = this.pending.ys;
    this.pending = null;
    const order = costs.map((_, k) => k).sort((a, b) => costs[a] - costs[b]);
    this.evaluations += xs.length;
    this.iteration++;

    // Mean, and the weighted step in y-space.
    const yw = new Float64Array(n);
    for (let r = 0; r < mu; r++) {
      const y = ys[order[r]], w = weights[r];
      for (let i = 0; i < n; i++) yw[i] += w * y[i];
    }
    for (let i = 0; i < n; i++) this.mean[i] += this.sigma * yw[i];

    // Step-size path: ps = (1 - cs) ps + sqrt(cs (2 - cs) mueff) C^-1/2 yw, with C^-1/2 = B D^-1 B^T.
    const { B, D } = this;
    const t = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      let sum = 0;
      for (let i = 0; i < n; i++) sum += B[i * n + j] * yw[i];
      t[j] = sum / D[j];
    }
    const csn = Math.sqrt(cs * (2 - cs) * this.mueff);
    for (let i = 0; i < n; i++) {
      let sum = 0;
      const row = i * n;
      for (let j = 0; j < n; j++) sum += B[row + j] * t[j];
      this.ps[i] = (1 - cs) * this.ps[i] + csn * sum;
    }
    let psSquared = 0;
    for (let i = 0; i < n; i++) psSquared += this.ps[i] * this.ps[i];
    const psNorm = Math.sqrt(psSquared);
    const hsig = psNorm / Math.sqrt(1 - (1 - cs) ** (2 * this.iteration)) / this.chiN < 1.4 + 2 / (n + 1) ? 1 : 0;

    // Rank-one path and covariance: rank-one plus rank-mu.
    const ccn = hsig * Math.sqrt(cc * (2 - cc) * this.mueff);
    for (let i = 0; i < n; i++) this.pc[i] = (1 - cc) * this.pc[i] + ccn * yw[i];
    const keep = 1 - c1 - cmu + (1 - hsig) * c1 * cc * (2 - cc);
    const C = this.C, pc = this.pc;
    const best = order.slice(0, mu).map((k) => ys[k]);
    for (let i = 0; i < n; i++) {
      const row = i * n;
      for (let j = 0; j <= i; j++) {
        let rankMu = 0;
        for (let r = 0; r < mu; r++) rankMu += weights[r] * best[r][i] * best[r][j];
        const value = keep * C[row + j] + c1 * pc[i] * pc[j] + cmu * rankMu;
        C[row + j] = value;
        C[j * n + i] = value;
      }
    }

    this.sigma *= Math.exp((cs / this.damps) * (psNorm / this.chiN - 1));

    if (this.evaluations - this.eigenAt > this.eigenGap) this.decompose();
  }

  /** C = B D^2 B^T. */
  decompose() {
    const { n } = this;
    this.eigenAt = this.evaluations;
    const { values, vectors } = symmetricEigen(this.C, n);
    this.B = vectors;
    for (let i = 0; i < n; i++) this.D[i] = Math.sqrt(Math.max(values[i], 1e-20));
  }

  /** Condition number of C (largest over smallest eigenvalue, at the last decomposition). */
  get condition() {
    let low = Infinity, high = 0;
    for (const d of this.D) { low = Math.min(low, d * d); high = Math.max(high, d * d); }
    return high / low;
  }
}

module.exports = { CMAES, Gaussian, symmetricEigen };
