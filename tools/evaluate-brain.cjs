// Scores trained brains on fresh held-out world seeds, after train-brain.cjs.
//
//   node tools/evaluate-brain.cjs --body 0 [--seeds 40] [--workers 20]
//
// For one body it runs the final mean brain (<out>/body-<k>/mean-brain.json),
// the starting brain, the always-flap and never-flap versions of it, and the
// trainer's random baseline brains. They all run on the same --seeds seeds
// (EVALUATION_SEED + 1 ..), which neither training nor the trainer's held-out
// curve uses. It reports each brain's mean fitness and the paired difference
// "final minus this brain" over the same seeds. Results are written to
// <out>/body-<k>/final-evaluation.json.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DEFAULTS, Pool, pickBody, mean, stderr } = require('./train-brain.cjs');

const compiled = path.join(__dirname, '../node_modules/.cache/biolife-tests/biots/');
const { Random } = require(compiled + 'random.js');
const { randomBrain } = require(compiled + 'genome.js');
const { flattenBrain } = require(compiled + 'brain.js');
const { fixedGate } = require(compiled + 'training.js');

const EVALUATION_SEED = 900100;
const RANDOM_BASELINE_SEED = 5000;   // As in train-brain.cjs

async function main() {
  const options = { ...DEFAULTS, seeds: 40 };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '').replace(/-(\w)/g, (_, c) => c.toUpperCase());
    if (!(key in options)) throw new Error(`unknown option ${argv[i]}`);
    options[key] = typeof options[key] === 'string' ? argv[i + 1] : Number(argv[i + 1]);
  }
  const dir = path.join(options.out, `body-${options.body}`);
  const { genome } = pickBody(options.body, options.bodySeed, options.minLines);
  const start = flattenBrain(randomBrain(new Random(options.seed)));
  const brains = {
    final: Float64Array.from(JSON.parse(fs.readFileSync(path.join(dir, 'mean-brain.json'), 'utf8')).weights),
    start, always: fixedGate(start, 20), never: fixedGate(start, -20),
  };
  for (let k = 0; k < options.randomBaselines; k++) brains[`random${k}`] = flattenBrain(randomBrain(new Random(RANDOM_BASELINE_SEED + k)));

  const seeds = Array.from({ length: options.seeds }, (_, i) => EVALUATION_SEED + 1 + i);
  const pool = new Pool(options.workers, { body: genome, ticks: options.ticks });
  const names = Object.keys(brains);
  const results = await pool.run(names.flatMap((name) => seeds.map((seed) => ({ seed, weights: brains[name] }))));
  pool.close();

  const report = {};
  names.forEach((name, b) => {
    const runs = results.slice(b * seeds.length, (b + 1) * seeds.length);
    const fitness = runs.map((r) => r.fitness);
    report[name] = {
      mean: mean(fitness), stderr: stderr(fitness), fitness,
      ticks: mean(runs.map((r) => r.ticks)), lineage: mean(runs.map((r) => r.lineage)),
    };
  });
  for (const name of names.slice(1)) {
    const difference = report.final.fitness.map((f, i) => f - report[name].fitness[i]);
    report[name].finalMinusThis = { mean: mean(difference), stderr: stderr(difference), finalBetter: difference.filter((d) => d > 0).length };
  }
  fs.writeFileSync(path.join(dir, 'final-evaluation.json'), JSON.stringify({ body: options.body, seeds, ticks: options.ticks, brains: report }, null, 1) + '\n');

  const m = (x) => `${(x / 1e6).toFixed(2)}M`;
  console.log(`body ${options.body}, ${seeds.length} fresh seeds:`);
  for (const [name, r] of Object.entries(report)) {
    const versus = r.finalMinusThis ? `   final - this ${m(r.finalMinusThis.mean)} +- ${m(r.finalMinusThis.stderr)} (final better on ${r.finalMinusThis.finalBetter}/${seeds.length})` : '';
    console.log(`  ${name.padEnd(8)} ${m(r.mean)} +- ${m(r.stderr)}  ticks ${r.ticks.toFixed(0)}  lineage ${r.lineage.toFixed(1)}${versus}`);
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
