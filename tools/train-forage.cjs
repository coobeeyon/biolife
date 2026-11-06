// Trains a forage creature's transformer brain (src/forage/brain.ts) by
// CMA-ES, on the hand-designed forager body (src/forage/forager.ts) driven by
// the brain instead of its script.
//
//   npm run train-forage -- --run d8 [--width 8] [--minutes 120] [--workers 20] ...
//   npm run evaluate-forage -- --run d8          (the final evaluation only)
//
// Episode: the forager body alone in a fresh forage world of a given seed,
// placed where the world puts it, for --ticks ticks (or until it starves:
// starving stays on, and a dead creature eats no more). Fitness is the total
// energy eaten. Only the brain's weights are searched; the body is fixed.
// With --warm-ticks T --warm-iterations K the first K iterations use
// episodes of T ticks instead (held-out scoring always uses --ticks).
//
// Common random numbers: within an iteration every sample runs the same world
// seed, so samples differ only by their brain; each iteration has a new seed
// (TRAINING_SEED + iteration). With --seeds-per-sample K > 1 every sample runs
// the same K world seeds (TRAINING_SEED + K * (iteration - 1) + 1 .. + K) and
// its fitness is the mean eaten over them. With --mirror 1 (an experiment on
// handedness, training/turn-bias-study.md) every one of those seeds is also
// run as its mirror world (settings.mirror, world.ts: left and right swapped)
// and the fitness is the mean over both; with --mirror 2 the samples are
// scored on the mirror worlds only. Held-out and final scoring stay on the
// plain worlds. Samples are scored in parallel on worker
// threads (forage-worker.cjs). The starting mean is a random brain (seed
// --seed), or a saved mean-brain.json given by --start; sigma0 is --sigma.
// --sense-gain multiplies what the rays saw in the brain's input (brain.ts);
// --layer-norm 1 gives the brain its pre-LN layer norms (brain.ts; a random
// start then has the same layers as without, plus norms at gain 1, bias 0).
// Both are saved with the weights and the brain must run with them.
//
// Progress: every --eval-every iterations (and at the start) the current mean
// brain is scored on --heldout fixed seeds that training never uses; the
// baselines (the script, no thrust, constant thrust, random thrust) are
// scored once on the same seeds. At the end the final mean is scored with the
// baselines on --final fresh seeds (FINAL_SEED + 1 ..), with paired
// comparisons; --versus another-run/mean-brain.json adds that saved brain
// (run with its own options) to them. Every row also reports the share of
// ticks spent turning right and left (TURN_SPIN, episode.ts). The scripted
// forager is only a yardstick: it shows what this body can do when steered
// well.
//
// Results go to training/forage-<run>/: curve.csv and curve.json (the
// learning curve), baselines.json, mean-brain.json (the latest mean: width,
// iteration, thinkEvery, senseGain, layerNorm and flat weights in brain.ts order), final-evaluation.json and
// train.log. They are rewritten at every evaluation, so stopping early
// (Ctrl-C) loses nothing: a stop request finishes the iteration, evaluates,
// saves and runs the final evaluation.

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { CMAES } = require('./cmaes.cjs');
const { Pool, mean, stderr } = require('./train-brain.cjs');

const compiled = path.join(__dirname, '../node_modules/.cache/biolife-tests/');
const { Random } = require(compiled + 'biots/random.js');
const { randomBrainWeights, brainShape } = require(compiled + 'forage/brain.js');

const DEFAULTS = {
  run: 'd8',
  width: 8,
  workers: Math.min(20, os.cpus().length - 1),
  lambda: 40,
  sigma: 0.2,               // About the starting weights' spread (0.17..0.5 by layer)
  ticks: 20000,
  warmTicks: 0,             // Shorter training episodes for the first warmIterations (0: off)
  warmIterations: 0,
  thinkEvery: 1,
  senseGain: 1,             // Multiplies what rays saw in the brain's input rows (brain.ts)
  layerNorm: 0,             // 1: pre-LN brain with a final norm (brain.ts)
  seedsPerSample: 1,        // World seeds each sample is scored on per iteration (all samples share them)
  mirror: 0,                // 1: also score each sample on the mirror world of each of its seeds; 2: only on those
  minutes: 120,             // Wall-time budget for training
  iterations: Infinity,
  evalEvery: 10,
  heldout: 20,
  final: 40,
  seed: 1,                  // Starting mean brain and CMA-ES sampling
  start: '',                // Optional mean-brain.json to start from instead of a random brain
  versus: '',               // Optional mean-brain.json of another run to add to the final evaluation
  evaluate: 0,              // 1: only run the final evaluation of the saved mean brain
  quiet: 0,                 // 1: log to train.log only
  out: path.join(__dirname, '../training'),
};
const TRAINING_SEED = 300000;   // Iteration g trains on world seed TRAINING_SEED + g
const HELDOUT_SEED = 700000;
const FINAL_SEED = 710000;
const BASELINES = ['scripted', 'none', 'constant', 'random'];

function parseArgs(argv) {
  const options = { ...DEFAULTS };
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '').replace(/-(\w)/g, (_, c) => c.toUpperCase());
    if (!(key in DEFAULTS)) throw new Error(`unknown option ${argv[i]}`);
    options[key] = typeof DEFAULTS[key] === 'string' ? argv[i + 1] : Number(argv[i + 1]);
  }
  return options;
}

const seedsFrom = (base, count) => Array.from({ length: count }, (_, i) => base + 1 + i);

/** What a set of episodes achieved: eating, survival and walls. */
function summarise(results) {
  const eaten = results.map((r) => r.energyEaten);
  const lived = results.reduce((sum, r) => sum + r.ticks, 0);
  return {
    mean: mean(eaten),
    stderr: eaten.length > 1 ? stderr(eaten) : 0,
    median: [...eaten].sort((a, b) => a - b)[Math.floor(eaten.length / 2)],
    survivors: results.filter((r) => r.survived).length,
    ticks: mean(results.map((r) => r.ticks)),
    rightPercent: (100 * results.reduce((sum, r) => sum + r.rightTicks, 0)) / Math.max(1, lived),
    leftPercent: (100 * results.reduce((sum, r) => sum + r.leftTicks, 0)) / Math.max(1, lived),
    wallPercent: (100 * results.reduce((sum, r) => sum + r.wallTicks, 0)) / Math.max(1, lived),
    touchesPer10k: (10000 * results.reduce((sum, r) => sum + r.wallTouches, 0)) / Math.max(1, lived),
    distance: mean(results.map((r) => r.distance)),
    eaten,
  };
}

/** Scores controllers ('brain' with weights and optional brain options, or a baseline kind) on seeds. */
async function score(pool, kind, seeds, ticks, weights, brain) {
  return summarise(await pool.run(seeds.map((seed) => ({ seed, ticks, kind, weights, brain }))));
}

/** The options a saved mean-brain.json must run with. */
const brainOptions = (saved) => ({ thinkEvery: saved.thinkEvery ?? 1, senseGain: saved.senseGain ?? 1, layerNorm: Boolean(saved.layerNorm) });

/** The final mean and the baselines on fresh seeds, with paired comparisons. */
async function finalEvaluation(pool, options, weights, log) {
  const seeds = seedsFrom(FINAL_SEED, options.final);
  const report = { brain: await score(pool, 'brain', seeds, options.ticks, weights) };
  if (options.versus) {
    const other = JSON.parse(fs.readFileSync(options.versus, 'utf8'));
    report.versus = await score(pool, 'brain', seeds, options.ticks, Float64Array.from(other.weights), brainOptions(other));
    report.versus.brain = { file: options.versus, iteration: other.iteration, ...brainOptions(other) };
  }
  for (const kind of BASELINES) report[kind] = await score(pool, kind, seeds, options.ticks);
  for (const kind of Object.keys(report).slice(1)) {
    const difference = report.brain.eaten.map((e, i) => e - report[kind].eaten[i]);
    report[kind].brainMinusThis = {
      mean: mean(difference), stderr: difference.length > 1 ? stderr(difference) : 0,
      brainMore: difference.filter((d) => d > 0).length, same: difference.filter((d) => d === 0).length,
    };
  }
  log(`final evaluation, ${seeds.length} fresh seeds x ${options.ticks} ticks:`);
  if (report.versus) log(`versus: ${options.versus} (iteration ${report.versus.brain.iteration})`);
  log('controller   eaten mean +- se   median   survivors   ticks lived   wall %   touches/10k   right %   left %   brain - this (brain more)');
  for (const [name, r] of Object.entries(report)) {
    const versus = r.brainMinusThis ? `${r.brainMinusThis.mean.toFixed(0)} +- ${r.brainMinusThis.stderr.toFixed(0)} (${r.brainMinusThis.brainMore}/${seeds.length})` : '';
    log(`${name.padEnd(10)} ${r.mean.toFixed(0).padStart(8)} +- ${r.stderr.toFixed(0).padEnd(5)} ${String(r.median).padStart(7)}   ${`${r.survivors}/${seeds.length}`.padStart(9)}   ${r.ticks.toFixed(0).padStart(11)}   ${r.wallPercent.toFixed(1).padStart(6)}   ${r.touchesPer10k.toFixed(1).padStart(11)}   ${r.rightPercent.toFixed(1).padStart(7)}   ${r.leftPercent.toFixed(1).padStart(6)}   ${versus}`);
  }
  return { seeds, ticks: options.ticks, controllers: report };
}

async function train(options) {
  const started = Date.now();
  const seconds = () => (Date.now() - started) / 1000;
  const dir = path.join(options.out, `forage-${options.run}`);
  fs.mkdirSync(dir, { recursive: true });
  const save = (name, data) => fs.writeFileSync(path.join(dir, name), typeof data === 'string' ? data : JSON.stringify(data, null, 1) + '\n');
  const logFile = path.join(dir, 'train.log');
  const log = (line) => { if (!options.quiet) console.log(line); fs.appendFileSync(logFile, line + '\n'); };
  const saved = options.evaluate ? JSON.parse(fs.readFileSync(path.join(dir, 'mean-brain.json'), 'utf8')) : null;
  if (saved) options = { ...options, ...brainOptions(saved), layerNorm: saved.layerNorm ? 1 : 0 };
  const layerNorm = Boolean(options.layerNorm);
  const pool = new Pool(options.workers, { thinkEvery: options.thinkEvery, senseGain: options.senseGain, layerNorm }, path.join(__dirname, 'forage-worker.cjs'));

  try {
    if (saved) {
      const final = await finalEvaluation(pool, options, Float64Array.from(saved.weights), log);
      save('final-evaluation.json', { iteration: saved.iteration, ...final });
      return { final };
    }

    const shape = brainShape(options.width, layerNorm);
    log(`forage brain, width ${options.width}${layerNorm ? ', layer norm' : ''}: ${shape.genes} weights; lambda ${options.lambda}, sigma0 ${options.sigma}, ${options.ticks} ticks`
      + (options.warmIterations > 0 ? ` (${options.warmTicks} for the first ${options.warmIterations} iterations)` : '')
      + `, sense gain ${options.senseGain}, ${options.seedsPerSample} seed(s) per sample${['', ' (each also mirrored)', ' (mirror worlds)'][options.mirror]}, ${options.workers} workers`);
    const heldoutSeeds = seedsFrom(HELDOUT_SEED, options.heldout);
    const baselines = {};
    for (const kind of BASELINES) baselines[kind] = await score(pool, kind, heldoutSeeds, options.ticks);
    save('baselines.json', { heldoutSeeds, ticks: options.ticks, baselines });
    log(`baselines on ${heldoutSeeds.length} held-out seeds (${seconds().toFixed(0)} s): `
      + BASELINES.map((kind) => `${kind} ${baselines[kind].mean.toFixed(0)} (${baselines[kind].survivors} live)`).join(', '));

    const start = options.start
      ? Float64Array.from(JSON.parse(fs.readFileSync(options.start, 'utf8')).weights)
      : randomBrainWeights(new Random(options.seed), options.width, layerNorm);
    if (start.length !== shape.genes) throw new Error(`starting brain has ${start.length} weights, not ${shape.genes}`);
    const es = new CMAES({ mean: start, sigma: options.sigma, lambda: options.lambda, seed: options.seed });
    const curve = [];
    const header = 'iteration,evaluations,seconds,sigma,train_ticks,train_mean,train_median,train_best,train_survivors,heldout_mean,heldout_stderr,heldout_median,heldout_survivors,heldout_ticks,heldout_wall_percent,heldout_touches_per_10k,heldout_right_percent,heldout_left_percent';
    let last = { ticks: NaN, mean: NaN, median: NaN, best: NaN, survivors: NaN };
    const checkpoint = async () => {
      const heldout = await score(pool, 'brain', heldoutSeeds, options.ticks, es.mean);
      const row = { iteration: es.iteration, evaluations: es.evaluations, seconds: Math.round(seconds()), sigma: es.sigma, train: last, heldout };
      curve.push(row);
      const baselineMeans = Object.fromEntries(BASELINES.map((kind) => [kind, baselines[kind].mean]));
      save('curve.json', { options: { ...options, out: undefined }, genes: shape.genes, baselines: baselineMeans, curve });
      save('curve.csv', [header, ...curve.map((r) => [
        r.iteration, r.evaluations, r.seconds, r.sigma.toFixed(5), r.train.ticks, r.train.mean, r.train.median, r.train.best, r.train.survivors,
        r.heldout.mean.toFixed(1), r.heldout.stderr.toFixed(1), r.heldout.median, r.heldout.survivors, r.heldout.ticks.toFixed(0),
        r.heldout.wallPercent.toFixed(2), r.heldout.touchesPer10k.toFixed(2), r.heldout.rightPercent.toFixed(2), r.heldout.leftPercent.toFixed(2),
      ].join(','))].join('\n') + '\n');
      save('mean-brain.json', { width: options.width, genes: shape.genes, iteration: es.iteration, thinkEvery: options.thinkEvery, senseGain: options.senseGain, layerNorm, weights: Array.from(es.mean) });
      log(`  held-out @${es.iteration}: eaten ${heldout.mean.toFixed(0)} +- ${heldout.stderr.toFixed(0)}, ${heldout.survivors}/${heldoutSeeds.length} live, `
        + `ticks ${heldout.ticks.toFixed(0)}, wall ${heldout.wallPercent.toFixed(1)}%, turning right ${heldout.rightPercent.toFixed(0)}% left ${heldout.leftPercent.toFixed(0)}%  (script ${baselines.scripted.mean.toFixed(0)}, random ${baselines.random.mean.toFixed(0)})`);
    };
    await checkpoint();

    let stop = false;
    const requestStop = () => { if (!stop) log('stopping after this iteration'); stop = true; };
    process.on('SIGINT', requestStop);
    process.on('SIGTERM', requestStop);

    while (!stop && es.iteration < options.iterations && seconds() < options.minutes * 60) {
      const iterationStart = Date.now();
      const k = options.seedsPerSample;
      const seed = TRAINING_SEED + k * es.iteration + 1;
      const ticks = es.iteration < options.warmIterations ? options.warmTicks : options.ticks;
      const xs = es.ask();
      const worlds = [[false], [false, true], [true]][options.mirror];
      const per = k * worlds.length;
      const results = await pool.run(xs.flatMap((weights) => worlds.flatMap((mirror) => Array.from({ length: k }, (_, j) => (
        { seed: seed + j, ticks, kind: 'brain', weights, settings: mirror ? { mirror } : {} })))));
      const eaten = xs.map((_, i) => mean(results.slice(i * per, (i + 1) * per).map((r) => r.energyEaten)));
      es.tell(xs, eaten.map((e) => -e));
      const sorted = [...eaten].sort((a, b) => a - b);
      last = { ticks, mean: mean(eaten), median: sorted[Math.floor(sorted.length / 2)], best: sorted[sorted.length - 1], survivors: results.filter((r) => r.survived).length / per };
      log(`iter ${es.iteration} seed ${seed}${k > 1 ? `..${seed + k - 1}` : ''}: eaten mean ${last.mean.toFixed(0)} median ${last.median} best ${last.best}, ${last.survivors}/${xs.length} live  sigma ${es.sigma.toFixed(4)}  ${((Date.now() - iterationStart) / 1000).toFixed(1)} s`);
      if (es.iteration % options.evalEvery === 0) await checkpoint();
    }
    if (curve[curve.length - 1].iteration !== es.iteration) await checkpoint();
    log(`training done: ${es.iteration} iterations, ${es.evaluations} episodes, ${(seconds() / 60).toFixed(1)} min`);

    const final = await finalEvaluation(pool, options, es.mean, log);
    save('final-evaluation.json', { iteration: es.iteration, ...final });
    return { es, curve, baselines, final };
  } finally {
    pool.close();
  }
}

module.exports = { DEFAULTS, train, parseArgs, summarise };

if (require.main === module) {
  train(parseArgs(process.argv.slice(2))).catch((error) => { console.error(error); process.exit(1); });
}
