// Trains one biot's brain by CMA-ES, with the biot embedded among the usual
// random biots of a fresh world.
//
//   npm run train-brain -- --body 0 [--workers 20] [--minutes 50] ...
//
// The body is fixed: the k-th random genome (from a fixed stream) whose
// female body has at least --min-lines built lines and at least one eye. Only
// the 787 brain weights are searched. An episode (src/biots/training.ts) is a
// fresh random world with the test biot added at the centre, female and
// clonal, run for --ticks ticks with learning off for everyone; the score is
// the energy gathered by the test biot and all its descendants (who carry
// exactly its brain and body).
//
// Common random numbers: within an iteration every sample runs the same world
// seed, so samples differ only by their brain; each iteration has a new seed.
// Samples are scored in parallel on worker threads (brain-worker.cjs).
//
// Progress is measured on held-out world seeds that training never uses:
// every --eval-every iterations the current mean brain is scored on them,
// and once at the start so are the baselines on the same seeds and body:
// a few fresh random brains, the starting brain with its gate forced always
// on (head gate bias +20, gate row weights 0) and forced never on (-20).
//
// Results go to <out>/body-<k>/: body.json (genome without brain and its
// makeup), baselines.json, curve.csv and curve.json (the learning curve),
// mean-brain.json (the latest mean, flat weights in flattenBrain order). They
// are rewritten at every evaluation, so stopping early (Ctrl-C) loses nothing;
// a stop request finishes the iteration, evaluates and saves.

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Worker } = require('node:worker_threads');
const { CMAES } = require('./cmaes.cjs');

const compiled = path.join(__dirname, '../node_modules/.cache/biolife-tests/biots/');
const { Random } = require(compiled + 'random.js');
const { BRAIN_GENES, randomBrain, randomGenome } = require(compiled + 'genome.js');
const { Body, totalLengthAt } = require(compiled + 'body.js');
const { flattenBrain } = require(compiled + 'brain.js');
const { fixedGate } = require(compiled + 'training.js');
const { EYE, LINE_NAMES, LINE_TYPES } = require(compiled + 'rules.js');

const DEFAULTS = {
  body: 0,                  // Which qualifying random body
  bodySeed: 2026,           // Stream the bodies are drawn from
  minLines: 4,
  workers: Math.min(20, os.cpus().length - 1),
  lambda: 42,
  sigma: 0.15,              // About half the starting weights' typical spread (0.21..0.5 by layer)
  ticks: 20000,
  minutes: 50,              // Wall-time budget
  iterations: Infinity,
  evalEvery: 10,
  heldout: 10,              // Held-out seeds: HELDOUT_SEED + 1 .. + heldout
  randomBaselines: 3,
  seed: 1,                  // Starting mean brain and CMA-ES sampling
  out: path.join(__dirname, '../training'),
};
const TRAINING_SEED = 100000;   // Iteration g trains on world seed TRAINING_SEED + g
const HELDOUT_SEED = 900000;
const RANDOM_BASELINE_SEED = 5000;

function parseArgs(argv) {
  const options = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '').replace(/-(\w)/g, (_, c) => c.toUpperCase());
    if (!(key in DEFAULTS)) throw new Error(`unknown option ${argv[i]}`);
    options[key] = typeof DEFAULTS[key] === 'string' ? argv[i + 1] : Number(argv[i + 1]);
  }
  return options;
}

/** The k-th genome from the body stream whose female body has enough lines and an eye. */
function pickBody(k, seed, minLines) {
  const random = new Random(seed);
  for (let found = 0, drawn = 1; ; drawn++) {
    const genome = randomGenome(random);
    const body = new Body(genome, false);
    const lines = body.builtSlots.map((slot) => body.lines[slot]);
    if (lines.length < minLines || !lines.some((line) => line.type === EYE)) continue;
    if (found++ < k) continue;
    const byType = {};
    for (let type = 0; type < LINE_TYPES; type++) byType[LINE_NAMES[type]] = lines.filter((line) => line.type === type).length;
    const makeup = {
      drawn, arms: genome.armCount, mirrored: genome.mirrored, lines: lines.length, byType,
      pixels: totalLengthAt(genome, genome.adultSizeFemale), adultSize: genome.adultSizeFemale, litter: genome.children,
    };
    return { genome, makeup };
  }
}

/**
 * A fixed pool of episode workers; run() scores a batch of jobs (for
 * brain-worker.cjs, (seed, weights) pairs; other worker scripts may take
 * other fields, all passed on as they are).
 */
class Pool {
  constructor(size, workerData, script = path.join(__dirname, 'brain-worker.cjs')) {
    this.workers = Array.from({ length: size }, () => new Worker(script, { workerData }));
    this.idle = [...this.workers];
    this.queue = [];
    this.waiting = new Map();
    this.nextId = 0;
    for (const worker of this.workers) {
      worker.on('message', (result) => {
        const resolve = this.waiting.get(result.id);
        this.waiting.delete(result.id);
        this.idle.push(worker);
        this.pump();
        resolve(result);
      });
      worker.on('error', (error) => { console.error(error); process.exit(1); });
    }
  }

  run(jobs) {
    return Promise.all(jobs.map((job) => new Promise((resolve) => {
      const id = this.nextId++;
      this.waiting.set(id, resolve);
      this.queue.push({ ...job, id, weights: job.weights && Float64Array.from(job.weights) });
      this.pump();
    })));
  }

  pump() {
    while (this.idle.length > 0 && this.queue.length > 0) this.idle.pop().postMessage(this.queue.shift());
  }

  close() {
    for (const worker of this.workers) worker.terminate();
  }
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const stderr = (xs) => {
  const m = mean(xs);
  return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1) / xs.length);
};
const median = (xs) => {
  const sorted = [...xs].sort((a, b) => a - b);
  return sorted[Math.floor(sorted.length / 2)];
};

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const started = Date.now();
  const seconds = () => (Date.now() - started) / 1000;
  const dir = path.join(options.out, `body-${options.body}`);
  fs.mkdirSync(dir, { recursive: true });
  const save = (name, data) => fs.writeFileSync(path.join(dir, name), typeof data === 'string' ? data : JSON.stringify(data, null, 1) + '\n');

  const { genome, makeup } = pickBody(options.body, options.bodySeed, options.minLines);
  const { brain: _, ...bodyGenes } = genome;
  save('body.json', { selection: { body: options.body, bodySeed: options.bodySeed, minLines: options.minLines, sex: 'female' }, makeup, genome: bodyGenes });
  console.log(`body ${options.body}:`, JSON.stringify(makeup));

  const pool = new Pool(options.workers, { body: genome, ticks: options.ticks });
  const heldoutSeeds = Array.from({ length: options.heldout }, (_, i) => HELDOUT_SEED + 1 + i);
  const scoreHeldout = async (weights) => {
    const results = await pool.run(heldoutSeeds.map((seed) => ({ seed, weights })));
    const fitness = results.map((r) => r.fitness);
    return { mean: mean(fitness), stderr: stderr(fitness), fitness, ticks: mean(results.map((r) => r.ticks)), lineage: mean(results.map((r) => r.lineage)) };
  };

  const start = flattenBrain(randomBrain(new Random(options.seed)));
  const brains = {
    always: fixedGate(start, 20),
    never: fixedGate(start, -20),
  };
  for (let k = 0; k < options.randomBaselines; k++) brains[`random${k}`] = flattenBrain(randomBrain(new Random(RANDOM_BASELINE_SEED + k)));
  const baselines = {};
  for (const [name, weights] of Object.entries(brains)) baselines[name] = await scoreHeldout(weights);
  const randomMeans = Object.keys(baselines).filter((name) => name.startsWith('random')).map((name) => baselines[name].mean);
  const summary = {
    random: mean(randomMeans), always: baselines.always.mean, never: baselines.never.mean,
  };
  save('baselines.json', { heldoutSeeds, ticks: options.ticks, summary, baselines });
  console.log(`baselines (${seconds().toFixed(0)} s): random ${fmt(summary.random)}  always ${fmt(summary.always)}  never ${fmt(summary.never)}`);

  const es = new CMAES({ mean: start, sigma: options.sigma, lambda: options.lambda, seed: options.seed });
  const curve = [];
  const header = 'iteration,evaluations,seconds,sigma,train_mean,train_median,train_best,train_ticks,train_lineage,heldout_mean,heldout_stderr,heldout_ticks,heldout_lineage';
  let last = { mean: NaN, median: NaN, best: NaN, ticks: NaN, lineage: NaN };
  const checkpoint = async () => {
    const heldout = await scoreHeldout(es.mean);
    const row = {
      iteration: es.iteration, evaluations: es.evaluations, seconds: Math.round(seconds()), sigma: es.sigma,
      train: last, heldout,
    };
    curve.push(row);
    save('curve.json', { baselines: summary, curve });
    save('curve.csv', [header, ...curve.map((r) => [
      r.iteration, r.evaluations, r.seconds, r.sigma.toFixed(5), r.train.mean, r.train.median, r.train.best, r.train.ticks, r.train.lineage,
      r.heldout.mean, r.heldout.stderr.toFixed(0), r.heldout.ticks, r.heldout.lineage,
    ].join(','))].join('\n') + '\n');
    save('mean-brain.json', { iteration: es.iteration, genes: BRAIN_GENES, weights: Array.from(es.mean) });
    console.log(`  held-out @${es.iteration}: ${fmt(heldout.mean)} +- ${fmt(heldout.stderr)}  (random ${fmt(summary.random)}, always ${fmt(summary.always)}, never ${fmt(summary.never)})  ticks ${heldout.ticks.toFixed(0)}  lineage ${heldout.lineage.toFixed(1)}`);
  };
  await checkpoint();

  let stop = false;
  const requestStop = () => { if (!stop) console.log('stopping after this iteration'); stop = true; };
  process.on('SIGINT', requestStop);
  process.on('SIGTERM', requestStop);

  while (!stop && es.iteration < options.iterations && seconds() < options.minutes * 60) {
    const iterationStart = Date.now();
    const seed = TRAINING_SEED + es.iteration + 1;
    const xs = es.ask();
    const results = await pool.run(xs.map((weights) => ({ seed, weights })));
    const fitness = results.map((r) => r.fitness);
    es.tell(xs, fitness.map((f) => -f));
    last = {
      mean: mean(fitness), median: median(fitness), best: Math.max(...fitness),
      ticks: mean(results.map((r) => r.ticks)), lineage: mean(results.map((r) => r.lineage)),
    };
    console.log(`iter ${es.iteration} seed ${seed}: mean ${fmt(last.mean)} median ${fmt(last.median)} best ${fmt(last.best)}  sigma ${es.sigma.toFixed(4)}  ${((Date.now() - iterationStart) / 1000).toFixed(1)} s`);
    if (es.iteration % options.evalEvery === 0) await checkpoint();
  }
  if (curve[curve.length - 1].iteration !== es.iteration) await checkpoint();
  pool.close();
  console.log(`done: ${es.iteration} iterations, ${es.evaluations} episodes, ${(seconds() / 60).toFixed(1)} min`);
}

function fmt(energy) {
  return `${(energy / 1e6).toFixed(2)}M`;
}

module.exports = { DEFAULTS, Pool, pickBody, mean, stderr };

if (require.main === module) main().catch((error) => { console.error(error); process.exit(1); });
