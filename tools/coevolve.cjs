// Evolves forage creatures' bodies and brains together from a random start,
// in a world of food only (src/forage/coevolve.ts has the individual, the
// breeding and the body statistics).
//
//   npm run coevolve -- --run NAME [--minutes 150] [--workers 20] [--population 200] ...
//
// Generation 0 is --population individuals, each a random body genome and a
// fresh random brain (layer norm, width 8, sense gain 1, thinking every
// tick). Every generation each individual is scored alone in a fresh forage
// world for --ticks ticks (or until it starves) on --seeds world seeds, and
// its fitness is the mean energy eaten. All individuals of a generation run
// the same seeds (common random numbers); generation g runs
// TRAINING_SEED + seeds * g + 1 .. + seeds, new every generation and far from
// the held-out and final seeds. The population is ranked by fitness; the
// best --elite go on unchanged (and are scored again on the next seeds), and
// the rest of the next generation are children of two different parents
// drawn uniformly from the best --parents (coevolve.ts: body and brain
// crossover, body mutation, self-adaptive Gaussian brain mutation starting
// at --sigma).
//
// Every generation the log, curve.csv / curve.json and body-stats.csv get
// the best, mean and median fitness, the survivors, the brain step sizes,
// and the population's bodies (mean parts and tokens; share with at least
// one mouth, eye, fin; mean count per part type; symmetry types; the best
// individual's body). Every --heldout-every generations the generation's
// best is scored on --heldout fixed held-out seeds (HELDOUT_SEED + 1 ..),
// and every --checkpoint-every generations it is saved to checkpoints/. At
// the start, two reference points are scored once on the same held-out
// seeds: the hand-designed forager body (forager.ts) driven by the trained
// layer-norm brain (src/forage/trained-brain.json), and driven by its script.
// population.json (the latest scored population, ranked) is rewritten every
// generation.
//
// Stopping: after --minutes, --generations, a stop request (Ctrl-C or
// SIGTERM: the generation in hand is finished first), or a plateau: when the
// population's mean fitness, averaged over 20 generations, has not risen 2%
// above its best such average for --patience generations and
// --patience-minutes minutes (--patience 0: never).
//
// At the end, the best --finalists of the last generation are scored on the
// held-out seeds and re-ranked by that (two training seeds are a noisy
// ranking); the best is the final champion, saved with the next five as
// champion.json and top6.json. Then the champion, the rest of the top 6 and
// the two reference points are scored on --final fresh seeds
// (FINAL_SEED + 1 .., used for nothing else), with paired comparisons of the
// champion against each, in final-evaluation.json. Everything goes to
// training/coevo-<run>/, with coevolve.log; done.json is written last.

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Pool, mean, stderr } = require('./train-brain.cjs');
const { summarise } = require('./train-forage.cjs');

const compiled = path.join(__dirname, '../node_modules/.cache/biolife-tests/');
const { Random } = require(compiled + 'biots/random.js');
const coevolve = require(compiled + 'forage/coevolve.js');
const { foragerGenome } = require(compiled + 'forage/forager.js');
const { PART_NAMES } = require(compiled + 'forage/rules.js');

const DEFAULTS = {
  run: 'a',
  workers: Math.min(20, os.cpus().length - 1),
  population: 200,
  parents: 40,
  elite: 4,
  ticks: 20000,
  seeds: 2,                 // World seeds per individual per generation
  sigma: 0.05,              // Generation 0's brain mutation step
  tau: 0.2,                 // Self-adaptation of the step (coevolve.ts)
  sigmaMin: 0.01,
  sigmaMax: 0.3,
  minutes: 150,
  generations: Infinity,
  patience: 150,            // Generations without a plateau-breaking rise before stopping (0: never)...
  patienceMinutes: 30,      // ...and minutes without one
  heldoutEvery: 10,
  checkpointEvery: 25,
  heldout: 20,
  finalists: 20,
  final: 40,
  seed: 1,                  // Generation 0 and all breeding
  quiet: 0,                 // 1: log to coevolve.log only
  out: path.join(__dirname, '../training'),
};
const TRAINING_SEED = 500000;
const HELDOUT_SEED = 700000;
const FINAL_SEED = 710000;
const PLATEAU_WINDOW = 20;
const PLATEAU_RISE = 0.02;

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
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

/** The trained brain bundled with the forage page, and the options it runs with. */
function trainedBrain() {
  const saved = JSON.parse(fs.readFileSync(path.join(__dirname, '../src/forage/trained-brain.json'), 'utf8'));
  return { run: saved.run, iteration: saved.iteration, weights: saved.weights,
    brain: { thinkEvery: saved.thinkEvery ?? 1, senseGain: saved.senseGain ?? 1, layerNorm: Boolean(saved.layerNorm) } };
}

/** An individual as JSON (weights as a plain array), with anything extra. */
const saveable = (individual, extra = {}) => ({
  ...extra, id: individual.id, born: individual.born, parents: individual.parents, sigma: individual.sigma,
  body: coevolve.describeBody(individual.genome), ...coevolve.COEVO_BRAIN, genome: individual.genome, weights: Array.from(individual.weights),
});

async function evolve(options) {
  const started = Date.now();
  const seconds = () => (Date.now() - started) / 1000;
  const dir = path.join(options.out, `coevo-${options.run}`);
  fs.mkdirSync(path.join(dir, 'checkpoints'), { recursive: true });
  for (const name of ['coevolve.log', 'done.json']) fs.rmSync(path.join(dir, name), { force: true });
  const save = (name, data, indent = 1) => fs.writeFileSync(path.join(dir, name), typeof data === 'string' ? data : JSON.stringify(data, null, indent) + '\n');
  const log = (line) => { if (!options.quiet) console.log(line); fs.appendFileSync(path.join(dir, 'coevolve.log'), line + '\n'); };
  const pool = new Pool(options.workers, {}, path.join(__dirname, 'coevolve-worker.cjs'));
  const breeding = { parents: options.parents, elite: options.elite, sigma0: options.sigma, tau: options.tau, sigmaMin: options.sigmaMin, sigmaMax: options.sigmaMax };

  /** Scores individuals on seeds: per individual, its episode results in seed order. Longest bodies go first. */
  const scoreAll = async (individuals, seeds, ticks = options.ticks) => {
    const jobs = [];
    individuals.forEach((individual, i) => {
      const tokens = coevolve.tokenCount(individual.genome);
      for (const seed of seeds) jobs.push({ i, tokens, job: { seed, ticks, genome: individual.genome, weights: individual.weights } });
    });
    const order = jobs.map((_, k) => k).sort((a, b) => jobs[b].tokens - jobs[a].tokens || a - b);
    const results = await pool.run(order.map((k) => jobs[k].job));
    const per = individuals.map(() => []);
    order.forEach((k, n) => per[jobs[k].i].push({ seed: jobs[k].job.seed, ...results[n] }));
    return per.map((list) => list.sort((a, b) => a.seed - b.seed));
  };
  const references = {
    'forager + trained brain': (seeds) => {
      const brain = trainedBrain();
      return pool.run(seeds.map((seed) => ({ seed, ticks: options.ticks, genome: foragerGenome(), weights: brain.weights, brain: brain.brain })));
    },
    'forager + script': (seeds) => pool.run(seeds.map((seed) => ({ seed, ticks: options.ticks, genome: foragerGenome(), kind: 'scripted' }))),
  };

  try {
    const heldoutSeeds = seedsFrom(HELDOUT_SEED, options.heldout);
    log(`co-evolution ${options.run}: population ${options.population}, parents ${options.parents}, elite ${options.elite}, ${options.seeds} seeds x ${options.ticks} ticks, `
      + `brain ${coevolve.COEVO_BRAIN_GENES} weights (width ${coevolve.COEVO_BRAIN.width}, layer norm), sigma0 ${options.sigma} tau ${options.tau} [${options.sigmaMin}, ${options.sigmaMax}], `
      + `${options.workers} workers, ${options.minutes} min, patience ${options.patience} generations and ${options.patienceMinutes} min, seed ${options.seed}`);
    const referenceScores = {};
    for (const [name, run] of Object.entries(references)) referenceScores[name] = summarise(await run(heldoutSeeds));
    save('references.json', { heldoutSeeds, ticks: options.ticks, trainedBrain: { run: trainedBrain().run, iteration: trainedBrain().iteration }, references: referenceScores });
    log(`references on ${heldoutSeeds.length} held-out seeds (${seconds().toFixed(0)} s): `
      + Object.entries(referenceScores).map(([name, r]) => `${name} ${r.mean.toFixed(0)} +- ${r.stderr.toFixed(0)} (${r.survivors} live)`).join(', '));

    const random = new Random(options.seed);
    let population = coevolve.randomPopulation(random, options.population, options.sigma);
    let nextId = options.population + 1;
    const curve = [];
    let ranked = [];
    let stop = false, stopReason = '';
    const requestStop = () => { if (!stop) log('stopping after this generation'); stop = true; stopReason = 'stop requested'; };
    process.on('SIGINT', requestStop);
    process.on('SIGTERM', requestStop);
    let bestAverage = -Infinity, bestAverageAt = 0, bestAverageSeconds = 0;

    for (let generation = 0; ; generation++) {
      const generationStart = Date.now();
      const seeds = seedsFrom(TRAINING_SEED + options.seeds * generation, options.seeds);
      const results = await scoreAll(population, seeds);
      const fitness = results.map((list) => mean(list.map((r) => r.energyEaten)));
      const order = population.map((_, i) => i).sort((a, b) => fitness[b] - fitness[a] || a - b);
      ranked = order.map((i) => ({ individual: population[i], fitness: fitness[i], results: results[i] }));
      const best = ranked[0];
      const stats = coevolve.bodyStats(population.map((p) => p.genome));
      const sigmas = population.map((p) => p.sigma);
      const row = {
        generation, seconds: Math.round(seconds()), generationSeconds: (Date.now() - generationStart) / 1000, seeds,
        best: best.fitness, mean: mean(fitness), median: median(fitness), top20: mean(ranked.slice(0, options.parents).map((r) => r.fitness)),
        survivors: results.filter((list) => list.every((r) => r.survived)).length,
        survivedEpisodes: results.flat().filter((r) => r.survived).length / options.seeds,
        meanTicks: mean(results.flat().map((r) => r.ticks)),
        sigmaMean: mean(sigmas), sigmaMedian: median(sigmas),
        champion: { id: best.individual.id, born: best.individual.born, sigma: best.individual.sigma, body: coevolve.describeBody(best.individual.genome), tokens: coevolve.tokenCount(best.individual.genome) },
        bodies: stats,
        heldout: null,
      };
      if (generation % options.heldoutEvery === 0) row.heldout = summarise((await scoreAll([best.individual], heldoutSeeds))[0]);
      if (generation % options.checkpointEvery === 0) {
        save(`checkpoints/gen-${String(generation).padStart(4, '0')}.json`, saveable(best.individual, { run: options.run, generation, fitness: best.fitness, heldout: row.heldout && row.heldout.mean }));
      }
      curve.push(row);
      writeCurve(save, options, curve, referenceScores);
      save('population.json', { generation, seeds, ranked: ranked.map((r) => saveable(r.individual, { fitness: r.fitness })) }, 0);
      const share = (x) => `${(100 * x).toFixed(0)}%`;
      log(`gen ${generation}: best ${best.fitness.toFixed(0)} mean ${row.mean.toFixed(0)} median ${row.median.toFixed(0)}, ${row.survivors}/${options.population} live, `
        + `sigma ${row.sigmaMean.toFixed(3)}; parts ${stats.meanParts.toFixed(1)} tokens ${stats.meanTokens.toFixed(0)} `
        + `mouth ${share(stats.shareWith[2])} eye ${share(stats.shareWith[1])} fin ${share(stats.shareWith[0])}; `
        + `best #${best.individual.id} (gen ${best.individual.born}) ${row.champion.body}; ${row.generationSeconds.toFixed(1)} s`
        + (row.heldout ? `\n  held-out: best eats ${row.heldout.mean.toFixed(0)} +- ${row.heldout.stderr.toFixed(0)}, ${row.heldout.survivors}/${heldoutSeeds.length} live, right ${row.heldout.rightPercent.toFixed(0)}% left ${row.heldout.leftPercent.toFixed(0)}%` : ''));

      // Stopping.
      if (curve.length >= PLATEAU_WINDOW) {
        const average = mean(curve.slice(-PLATEAU_WINDOW).map((r) => r.mean));
        if (average > bestAverage * (1 + PLATEAU_RISE) || bestAverage === -Infinity) { bestAverage = average; bestAverageAt = generation; bestAverageSeconds = seconds(); }
        const stale = generation - bestAverageAt >= options.patience && seconds() - bestAverageSeconds >= 60 * options.patienceMinutes;
        if (options.patience > 0 && stale && !stop) { stop = true; stopReason = `plateau: no ${100 * PLATEAU_RISE}% rise in the ${PLATEAU_WINDOW}-generation mean since generation ${bestAverageAt}`; }
      }
      if (!stop && generation + 1 >= options.generations) { stop = true; stopReason = `${options.generations} generations`; }
      if (!stop && seconds() >= options.minutes * 60) { stop = true; stopReason = `${options.minutes} minutes`; }
      if (stop) break;
      population = coevolve.nextGeneration(ranked.map((r) => r.individual), random, nextId, generation + 1, breeding);
      nextId += population.length - Math.min(options.elite, population.length);
    }
    const last = curve[curve.length - 1];
    log(`evolution done (${stopReason}): ${curve.length} generations, ${(seconds() / 60).toFixed(1)} min, ${mean(curve.map((r) => r.generationSeconds)).toFixed(1)} s per generation`);
    if (!last.heldout) {
      last.heldout = summarise((await scoreAll([ranked[0].individual], heldoutSeeds))[0]);
      writeCurve(save, options, curve, referenceScores);
    }

    // Final champion and top 6: the best finalists of the last generation, re-ranked on the held-out seeds.
    const finalists = ranked.slice(0, Math.min(options.finalists, ranked.length));
    const heldout = (await scoreAll(finalists.map((r) => r.individual), heldoutSeeds)).map(summarise);
    const reranked = finalists.map((r, i) => ({ ...r, heldout: heldout[i], lastRank: i + 1 }))
      .sort((a, b) => b.heldout.mean - a.heldout.mean || a.lastRank - b.lastRank);
    const top = reranked.slice(0, 6).map((r, i) => saveable(r.individual, {
      run: options.run, generation: last.generation, rank: i + 1, lastRank: r.lastRank, fitness: r.fitness, heldout: r.heldout.mean, heldoutSurvivors: r.heldout.survivors,
    }));
    save('champion.json', top[0]);
    save('top6.json', { run: options.run, generation: last.generation, top });
    log(`finalists on held-out seeds: ${reranked.map((r) => `#${r.individual.id} ${r.heldout.mean.toFixed(0)}`).join(', ')}`);
    log(`final champion #${top[0].id} (born gen ${top[0].born}, rank ${top[0].lastRank} in the last generation): ${top[0].body}`);

    const final = await finalEvaluation(scoreAll, references, reranked.slice(0, 6).map((r) => r.individual), options, log);
    save('final-evaluation.json', { generation: last.generation, ...final });
    const done = { generations: curve.length, minutes: seconds() / 60, stopReason, champion: top[0].id };
    save('done.json', done);
    return { curve, top, final, references: referenceScores, done };
  } finally {
    pool.close();
  }
}

/** The champion, the rest of the top 6 and the references on fresh seeds, with paired comparisons. */
async function finalEvaluation(scoreAll, references, top, options, log) {
  const seeds = seedsFrom(FINAL_SEED, options.final);
  const report = {};
  const scored = await scoreAll(top, seeds);
  top.forEach((individual, i) => { report[i === 0 ? 'champion' : `top ${i + 1}`] = { id: individual.id, ...summarise(scored[i]) }; });
  for (const [name, run] of Object.entries(references)) report[name] = summarise(await run(seeds));
  const champion = report.champion.eaten;
  for (const name of Object.keys(report).slice(1)) {
    const difference = champion.map((e, i) => e - report[name].eaten[i]);
    report[name].championMinusThis = {
      mean: mean(difference), stderr: difference.length > 1 ? stderr(difference) : 0,
      championMore: difference.filter((d) => d > 0).length, same: difference.filter((d) => d === 0).length,
    };
  }
  log(`final evaluation, ${seeds.length} fresh seeds x ${options.ticks} ticks:`);
  log('controller                 eaten mean +- se   median   survivors   ticks lived   right %   left %   champion - this (champion more)');
  for (const [name, r] of Object.entries(report)) {
    const versus = r.championMinusThis ? `${r.championMinusThis.mean.toFixed(0)} +- ${r.championMinusThis.stderr.toFixed(0)} (${r.championMinusThis.championMore}/${seeds.length})` : '';
    log(`${name.padEnd(24)} ${r.mean.toFixed(0).padStart(8)} +- ${r.stderr.toFixed(0).padEnd(5)} ${String(r.median).padStart(7)}   ${`${r.survivors}/${seeds.length}`.padStart(9)}   ${r.ticks.toFixed(0).padStart(11)}   ${r.rightPercent.toFixed(1).padStart(7)}   ${r.leftPercent.toFixed(1).padStart(6)}   ${versus}`);
  }
  return { seeds, ticks: options.ticks, controllers: report };
}

function writeCurve(save, options, curve, references) {
  save('curve.json', { options: { ...options, out: undefined }, references: Object.fromEntries(Object.entries(references).map(([k, r]) => [k, r.mean])), curve });
  const header = 'generation,seconds,generation_seconds,best,mean,median,top_parents_mean,survivors,survived_episodes,mean_ticks,sigma_mean,sigma_median,'
    + 'champion_id,champion_born,champion_tokens,champion_body,heldout_mean,heldout_stderr,heldout_survivors,heldout_right_percent,heldout_left_percent';
  save('curve.csv', [header, ...curve.map((r) => [
    r.generation, r.seconds, r.generationSeconds.toFixed(2), r.best.toFixed(1), r.mean.toFixed(1), r.median.toFixed(1), r.top20.toFixed(1), r.survivors,
    r.survivedEpisodes, r.meanTicks.toFixed(0), r.sigmaMean.toFixed(4), r.sigmaMedian.toFixed(4),
    r.champion.id, r.champion.born, r.champion.tokens, `"${r.champion.body}"`,
    r.heldout ? r.heldout.mean.toFixed(1) : '', r.heldout ? r.heldout.stderr.toFixed(1) : '', r.heldout ? r.heldout.survivors : '',
    r.heldout ? r.heldout.rightPercent.toFixed(1) : '', r.heldout ? r.heldout.leftPercent.toFixed(1) : '',
  ].join(','))].join('\n') + '\n');
  const bodyHeader = ['generation', 'mean_parts', 'mean_tokens', 'mean_length', 'mean_upkeep',
    ...PART_NAMES.map((name) => `share_with_${name}`), ...PART_NAMES.map((name) => `mean_${name}s`), 'share_none', 'share_bilateral', 'share_radial'].join(',');
  save('body-stats.csv', [bodyHeader, ...curve.map(({ generation, bodies: b }) => [
    generation, b.meanParts.toFixed(2), b.meanTokens.toFixed(1), b.meanLength.toFixed(1), b.meanUpkeep.toFixed(4),
    ...b.shareWith.map((x) => x.toFixed(3)), ...b.meanByType.map((x) => x.toFixed(2)), b.symmetry.none.toFixed(3), b.symmetry.bilateral.toFixed(3), b.symmetry.radial.toFixed(3),
  ].join(','))].join('\n') + '\n');
}

module.exports = { DEFAULTS, evolve, parseArgs };

if (require.main === module) {
  evolve(parseArgs(process.argv.slice(2))).catch((error) => { console.error(error); process.exit(1); });
}
