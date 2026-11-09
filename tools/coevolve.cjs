// Evolves forage creatures' bodies and brains together from a random start,
// in a world of food only (src/forage/coevolve.ts has the individual, the
// breeding and the body statistics).
//
//   npm run coevolve -- --run NAME [--minutes 150] [--workers 20] [--population 200] ...
//
// Generation 0 is --population individuals, each a random body genome and a
// fresh random brain (layer norm, width 8, sense gain 1, thinking every
// tick). Every generation each individual is scored in a fresh forage world
// for --ticks ticks (or until it and everyone with it have starved) on
// --seeds world seeds, and its fitness is the mean of its own energy eaten.
// With --group 1 (the default) it is alone in its world. With --group N the
// population is shuffled every generation and dealt into groups of N, and
// each group shares one world per seed (a tank: they compete for the same
// pellets and see each other), placed at the world's random spots at least
// --apart units apart (world.ts; coevolve.ts groupJobs). All individuals of
// a generation run
// the same seeds (common random numbers); generation g runs
// TRAINING_SEED + seeds * g + 1 .. + seeds, new every generation and far from
// the held-out and final seeds. The population is ranked by fitness; the
// best --elite go on unchanged (and are scored again on the next seeds), and
// the rest of the next generation are children of two different parents
// drawn uniformly from the best --parents (coevolve.ts: body and brain
// crossover, body mutation, self-adaptive Gaussian brain mutation starting
// at --sigma).
//
// With --breeding archive the population is a champions list instead
// (coevolve.ts "Breeding from a champions list"): generation 0 is the same
// random --population, and its best --archive start the list. From then on
// every generation is --babies babies bred from the list (two parents drawn
// by rank with chance --crossover, the brains also crossed with chance
// --brain-mix; exactly one body change with chance --body-mutation, a
// structural one --structural of the time, nudges of --length-step units or
// --angle-step degrees; a brain mutation with chance --brain-mutation), all
// scored together with every list member on the generation's seeds (in
// tanks, list members and babies mixed; with --fill 1 a short last tank is
// topped up with fillers whose results there do not count). Members keep a
// running average of all their scores; a baby enters if its score beats the
// worst average, and the worst are dropped. --elite and --parents are not
// used. The generation's "best" for held-out tracking and checkpoints, and
// the order of the finalists, is the list's: members scored at least
// --min-scorings times by running average, then the newer members. The
// final champion is the first of these (not re-ranked); the finalists'
// held-out scores confirm it. The log and curve also record entries and
// exits, how long members stayed, the list's founders (distinct
// generation-0 heads of its members' lines) and body plans, and how much of
// their parents' score (the parents' this-generation scores) babies of each
// kind got. tenure.json lists every member that has left and those still on
// the list.
//
// With --entry h2h (and --breeding archive) a baby enters only by beating
// the weakest member head to head: on this generation's seeds, the baby
// must score more than the member with the lowest running average scored
// this generation; babies try best first, each entry displaces that member
// and the next-weakest becomes the opponent; a baby identical to a member
// (body genome and brain weights) never enters (coevolve.ts
// updateArchiveHeadToHead). The members' averages are then updated. Here
// the run's best is again the members with --min-scorings scorings by
// average, then the rest by most scorings and then average. --entry average
// (the default) is the rule above.
//
// Every generation the log, curve.csv / curve.json and body-stats.csv get
// the best, mean and median fitness, the survivors, the brain step sizes,
// and the population's bodies (mean parts and tokens; share with at least
// one mouth, eye, fin; mean count per part type; symmetry types; the best
// individual's body). Every --heldout-every generations the generation's
// best is scored on --heldout fixed held-out seeds (HELDOUT_SEED + 1 ..),
// and every --checkpoint-every generations it is saved to checkpoints/. At
// the start, two reference points are scored once, alone, on the same
// held-out seeds: the hand-designed forager body (forager.ts) driven by the
// trained layer-norm brain (src/forage/trained-brain.json), and driven by
// its script; with --previous FILE, also an earlier run's champion (a saved
// individual). population.json (the latest scored population, ranked) is
// rewritten every generation.
//
// Companions: with --companions N, held-out and final scores are of a focal
// creature placed first in a world with N companions placed after it
// (--apart apart), drawn per seed at random without replacement from a
// population (coevolve.ts drawCompanions, from a stream of its own so the
// breeding is not disturbed). The score is the focal creature's own energy
// eaten; what the companions ate is recorded beside it. The generation's best
// gets companions from its own generation (not itself), so its held-out
// score is against the population of the day; it is then scored alone on the
// same seeds too (comparable across the run and with solo runs). The
// finalists all face the same companions, drawn from the last generation
// outside the finalists. --companions 0 (the default): alone.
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
// the reference points are scored on --final fresh seeds (FINAL_SEED + 1 ..,
// used for nothing else), with paired comparisons of the champion against
// each, in final-evaluation.json. With companions, the contenders are only
// the champion and the reference points (the --previous champion among
// them), each with the same companions on the same seed, drawn from the last
// generation leaving out the champion; then the same contenders are scored
// alone, and the top 4 together in one world. Everything goes to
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
  group: 1,                 // Individuals per world while evolving (1: alone)
  companions: 0,            // Reference companions with the focal creature in held-out and final scores
  apart: 250,               // Keep creatures sharing a world this far apart at the start (beyond any eye's reach, 220)
  fill: 0,                  // 1: top up a short last group with fillers (coevolve.ts groupJobs)
  breeding: 'generation',   // 'generation' (nextGeneration) or 'archive' (a champions list)
  entry: 'average',         // Champions list entry: 'average' (beat the worst average) or 'h2h' (beat the weakest member's score on the same seeds)
  archive: 50,              // Champions list size
  babies: 200,              // Babies per generation from the list
  crossover: 0.5,
  brainMix: 0.2,
  bodyMutation: 0.5,
  structural: 0.2,
  lengthStep: 0.6,
  angleStep: 5,
  brainMutation: 0.5,
  minScorings: 10,          // Scorings a list member needs to be the run's best (held-out tracking, finalists, champion)
  previous: '',             // A saved individual (an earlier champion) to score as a reference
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
// Streams for drawing companions (not world seeds): generation g's held-out companions, the finalists', the final evaluation's.
const COMPANION_STREAM = 900000;
const FINALIST_COMPANION_STREAM = 1900000;
const FINAL_COMPANION_STREAM = 2900000;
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

/** A creature for a world as the worker takes it: a body and brain weights (with options), or the forager's script. */
const brainSpec = (genome, weights, brain) => ({ genome, weights, ...(brain ? { brain } : {}) });
const individualSpec = (individual) => brainSpec(individual.genome, individual.weights);

/** A saved individual (champion.json and the like) as a creature for a world. */
function savedSpec(file) {
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  return { spec: brainSpec(saved.genome, saved.weights, { width: saved.width, layerNorm: saved.layerNorm, senseGain: saved.senseGain, thinkEvery: saved.thinkEvery }),
    about: { file: path.relative(path.join(__dirname, '..'), path.resolve(file)), run: saved.run, id: saved.id, body: saved.body } };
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
  const archiveMode = options.breeding === 'archive';
  if (!archiveMode && options.breeding !== 'generation') throw new Error(`unknown breeding ${options.breeding}`);
  if (options.entry !== 'average' && options.entry !== 'h2h') throw new Error(`unknown entry ${options.entry}`);
  const archiveOptions = {
    size: options.archive, babies: options.babies, crossover: options.crossover, brainMix: options.brainMix,
    bodyMutation: options.bodyMutation, brainMutation: options.brainMutation,
    mutation: { structural: options.structural, lengthStep: options.lengthStep, angleStep: options.angleStep },
    tau: options.tau, sigmaMin: options.sigmaMin, sigmaMax: options.sigmaMax,
  };

  /** Runs episodes ({ seed, members }) on the pool, the biggest bodies first: per episode, one result per member. */
  const runEpisodes = async (episodes, ticks = options.ticks) => {
    const sizes = episodes.map((episode) => episode.members.reduce((sum, member) => sum + coevolve.tokenCount(member.genome), 0));
    const order = episodes.map((_, k) => k).sort((a, b) => sizes[b] - sizes[a] || a - b);
    const results = await pool.run(order.map((k) => ({ seed: episodes[k].seed, ticks, members: episodes[k].members, apart: options.apart })));
    const out = new Array(episodes.length);
    order.forEach((k, n) => { out[k] = results[n].results; });
    return out;
  };
  /** Scores a generation (alone or in shuffled groups, drawn from `random`): per individual, its results in seed order. */
  const scoreGeneration = async (individuals, seeds, random) => {
    const jobs = coevolve.groupJobs(individuals.length, options.group, seeds, random, Boolean(options.fill));
    const results = await runEpisodes(jobs.map((job) => ({ seed: job.seed, members: [...job.members, ...job.fillers].map((i) => individualSpec(individuals[i])) })));
    const per = individuals.map(() => []);
    jobs.forEach((job, k) => job.members.forEach((i, m) => per[i].push({ seed: job.seed, ...results[k][m] })));
    return per.map((list) => list.sort((a, b) => a.seed - b.seed));
  };
  /**
   * Scores creatures each as the focal one, on every seed with that seed's
   * companions (companions[s], creatures as the worker takes them; none:
   * alone): per creature, its results in seed order, with what the
   * companions ate.
   */
  const scoreFocal = async (specs, seeds, companions = seeds.map(() => [])) => {
    const episodes = specs.flatMap((spec) => seeds.map((seed, s) => ({ seed, members: [spec, ...companions[s]] })));
    const results = await runEpisodes(episodes);
    return specs.map((_, i) => seeds.map((seed, s) => {
      const [focal, ...others] = results[i * seeds.length + s];
      return { seed, ...focal, ...(others.length > 0 ? { companionsEaten: mean(others.map((r) => r.energyEaten)) } : {}) };
    }));
  };
  /** Companions (individuals) for every seed, drawn from the candidates with the given stream. */
  const companionsFrom = (candidates, seeds, stream) => coevolve.drawCompanions(candidates, options.companions, seeds, new Random(stream));
  const asSpecs = (companions) => companions && companions.map((list) => list.map(individualSpec));
  /** summarise (train-forage.cjs), plus the companions' mean energy eaten when there were any. */
  const summariseFocal = (results) => ({
    ...summarise(results), ...(results[0] && 'companionsEaten' in results[0] ? { companionsEaten: mean(results.map((r) => r.companionsEaten)) } : {}),
  });
  const heldoutSeeds = seedsFrom(HELDOUT_SEED, options.heldout);
  /** The best of a ranked generation on the held-out seeds: with companions from its generation (and then alone too), or alone. */
  const heldoutScores = async (ranked, generation) => {
    const best = individualSpec(ranked[0].individual);
    if (options.companions === 0) return { heldout: summariseFocal((await scoreFocal([best], heldoutSeeds))[0]) };
    const companions = companionsFrom(ranked.slice(1).map((r) => r.individual), heldoutSeeds, COMPANION_STREAM + generation);
    return {
      heldout: summariseFocal((await scoreFocal([best], heldoutSeeds, asSpecs(companions)))[0]),
      heldoutAlone: summariseFocal((await scoreFocal([best], heldoutSeeds))[0]),
    };
  };
  const trained = trainedBrain();
  const references = {
    'forager + trained brain': brainSpec(foragerGenome(), trained.weights, trained.brain),
    'forager + script': { genome: foragerGenome(), kind: 'scripted' },
  };
  const previous = options.previous ? savedSpec(options.previous) : null;
  if (previous) references['previous champion'] = previous.spec;
  const companionsText = options.companions > 0 ? ` with ${options.companions} companions from the population` : '';

  try {
    const breedingText = archiveMode
      ? `champions list ${options.archive}, ${options.babies} babies (crossover ${options.crossover}, brain mix ${options.brainMix}, body change ${options.bodyMutation} `
        + `(structural ${options.structural}, length step ${options.lengthStep}, angle step ${options.angleStep}), brain mutation ${options.brainMutation}), `
        + `entry ${options.entry === 'h2h' ? 'head to head' : 'by average'}, min scorings ${options.minScorings}`
      : `parents ${options.parents}, elite ${options.elite}`;
    log(`co-evolution ${options.run}: population ${options.population}, ${breedingText}, ${options.seeds} seeds x ${options.ticks} ticks, `
      + `brain ${coevolve.COEVO_BRAIN_GENES} weights (width ${coevolve.COEVO_BRAIN.width}, layer norm), sigma0 ${options.sigma} tau ${options.tau} [${options.sigmaMin}, ${options.sigmaMax}], `
      + `${options.workers} workers, ${options.minutes} min, patience ${options.patience} generations and ${options.patienceMinutes} min, seed ${options.seed}`
      + (options.group > 1 ? `; groups of ${options.group} per world${options.fill ? ' (short ones filled)' : ''}` : '; alone') + companionsText + (options.group > 1 || options.companions > 0 ? `, ${options.apart} apart` : ''));
    const referenceScores = {};
    const referenceList = await scoreFocal(Object.values(references), heldoutSeeds);
    Object.keys(references).forEach((name, i) => { referenceScores[name] = summariseFocal(referenceList[i]); });
    save('references.json', { heldoutSeeds, ticks: options.ticks, alone: true,
      trainedBrain: { run: trained.run, iteration: trained.iteration }, previous: previous && previous.about, references: referenceScores });
    log(`references alone on ${heldoutSeeds.length} held-out seeds (${seconds().toFixed(0)} s): `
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
    let archive = [];
    const tenures = [];

    for (let generation = 0; ; generation++) {
      const generationStart = Date.now();
      const seeds = seedsFrom(TRAINING_SEED + options.seeds * generation, options.seeds);
      const results = await scoreGeneration(population, seeds, random);
      const fitness = results.map((list) => mean(list.map((r) => r.energyEaten)));
      const order = population.map((_, i) => i).sort((a, b) => fitness[b] - fitness[a] || a - b);
      ranked = order.map((i) => ({ individual: population[i], fitness: fitness[i], results: results[i] }));
      let archiveRow = null;
      if (archiveMode) {
        ({ ranked, archive, archiveRow } = updateList(archive, population, fitness, results, generation, options, archiveOptions, tenures));
      }
      const best = ranked[0];
      const stats = coevolve.bodyStats((archiveMode && generation > 0 ? population.slice(-options.babies) : population).map((p) => p.genome));
      const sigmas = population.map((p) => p.sigma);
      const row = {
        generation, seconds: Math.round(seconds()), generationSeconds: (Date.now() - generationStart) / 1000, seeds,
        best: archiveMode ? Math.max(...fitness) : best.fitness, mean: mean(fitness), median: median(fitness),
        top20: archiveMode ? archiveRow.meanAverage : mean(ranked.slice(0, options.parents).map((r) => r.fitness)),
        survivors: results.filter((list) => list.every((r) => r.survived)).length,
        survivedEpisodes: results.flat().filter((r) => r.survived).length / options.seeds,
        meanTicks: mean(results.flat().map((r) => r.ticks)),
        sigmaMean: mean(sigmas), sigmaMedian: median(sigmas),
        champion: { id: best.individual.id, born: best.individual.born, sigma: best.individual.sigma, body: coevolve.describeBody(best.individual.genome), tokens: coevolve.tokenCount(best.individual.genome) },
        bodies: stats,
        heldout: null,
        heldoutAlone: null,
        ...(archiveRow ? { archive: archiveRow } : {}),
      };
      if (generation % options.heldoutEvery === 0) Object.assign(row, await heldoutScores(ranked, generation));
      if (generation % options.checkpointEvery === 0) {
        save(`checkpoints/gen-${String(generation).padStart(4, '0')}.json`, saveable(best.individual, { run: options.run, generation, fitness: best.fitness, heldout: row.heldout && row.heldout.mean,
          ...(row.heldoutAlone ? { heldoutAlone: row.heldoutAlone.mean } : {}) }));
      }
      curve.push(row);
      writeCurve(save, options, curve, referenceScores);
      if (archiveMode) {
        save('population.json', { generation, seeds, list: archive.map((m) => saveable(m.individual, { average: m.average, scorings: m.scores.length, entered: m.entered, fitness: m.scores[m.scores.length - 1] })),
          babies: population.map((p, i) => saveable(p, { fitness: fitness[i] })).slice(generation > 0 ? population.length - options.babies : 0) }, 0);
        save('tenure.json', tenureReport(archive, tenures, generation), 0);
      } else {
        save('population.json', { generation, seeds, ranked: ranked.map((r) => saveable(r.individual, { fitness: r.fitness })) }, 0);
      }
      const share = (x) => `${(100 * x).toFixed(0)}%`;
      log(`gen ${generation}: best ${best.fitness.toFixed(0)} mean ${row.mean.toFixed(0)} median ${row.median.toFixed(0)}, ${row.survivors}/${options.population} live, `
        + `sigma ${row.sigmaMean.toFixed(3)}; parts ${stats.meanParts.toFixed(1)} tokens ${stats.meanTokens.toFixed(0)} `
        + `mouth ${share(stats.shareWith[2])} eye ${share(stats.shareWith[1])} fin ${share(stats.shareWith[0])}, ${stats.plans} plans (top ${share(stats.topPlanShare)}); `
        + `best #${best.individual.id} (gen ${best.individual.born}) ${row.champion.body}; ${row.generationSeconds.toFixed(1)} s`
        + (row.heldout ? `\n  held-out: best eats ${row.heldout.mean.toFixed(0)} +- ${row.heldout.stderr.toFixed(0)}, ${row.heldout.survivors}/${heldoutSeeds.length} live, right ${row.heldout.rightPercent.toFixed(0)}% left ${row.heldout.leftPercent.toFixed(0)}%`
          + (row.heldout.companionsEaten !== undefined ? `, companions eat ${row.heldout.companionsEaten.toFixed(0)}` : '')
          + (row.heldoutAlone ? `; alone ${row.heldoutAlone.mean.toFixed(0)} +- ${row.heldoutAlone.stderr.toFixed(0)}, ${row.heldoutAlone.survivors}/${heldoutSeeds.length} live` : '') : '')
        + (archiveRow ? `\n  list: averages ${archiveRow.bestAverage.toFixed(0)} .. ${archiveRow.worstAverage.toFixed(0)} (mean ${archiveRow.meanAverage.toFixed(0)}), `
          + `${archiveRow.entered} entered, ${archiveRow.left} left${archiveRow.duplicates ? ` (${archiveRow.duplicates} duplicates turned away)` : ''}, `
          + `${archiveRow.distinct} distinct, scorings median ${archiveRow.medianScorings} max ${archiveRow.maxScorings}, ${archiveRow.founders} founders, ${archiveRow.plans} plans; `
          + `babies mean ${archiveRow.babiesMean.toFixed(0)}, ${archiveRow.heritability.all === null ? '' : `${(100 * archiveRow.heritability.all).toFixed(0)}% of their parents`}` : ''));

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
      if (archiveMode) {
        const babies = coevolve.babiesFrom(archive.map((m) => m.individual), random, nextId, generation + 1, archiveOptions);
        nextId += babies.length;
        population = [...archive.map((m) => m.individual), ...babies];
        continue;
      }
      population = coevolve.nextGeneration(ranked.map((r) => r.individual), random, nextId, generation + 1, breeding);
      nextId += population.length - Math.min(options.elite, population.length);
    }
    const last = curve[curve.length - 1];
    log(`evolution done (${stopReason}): ${curve.length} generations, ${(seconds() / 60).toFixed(1)} min, ${mean(curve.map((r) => r.generationSeconds)).toFixed(1)} s per generation`);
    if (!last.heldout) {
      Object.assign(last, await heldoutScores(ranked, last.generation));
      writeCurve(save, options, curve, referenceScores);
    }

    // Final champion and top 6: the best finalists of the last generation, re-ranked on the held-out seeds.
    const finalists = ranked.slice(0, Math.min(options.finalists, archiveMode ? archive.length : ranked.length));
    const finalistCompanions = options.companions > 0 ? companionsFrom(ranked.slice(finalists.length).map((r) => r.individual), heldoutSeeds, FINALIST_COMPANION_STREAM) : undefined;
    const heldout = (await scoreFocal(finalists.map((r) => individualSpec(r.individual)), heldoutSeeds, asSpecs(finalistCompanions))).map(summariseFocal);
    const heldoutRank = finalists.map((_, i) => i).sort((a, b) => heldout[b].mean - heldout[a].mean || a - b);
    const reranked = finalists.map((r, i) => ({ ...r, heldout: heldout[i], lastRank: i + 1, heldoutRank: heldoutRank.indexOf(i) + 1 }));
    // Generation breeding: re-ranked by the held-out seeds. Champions list: kept in the list's order, the held-out scores confirming it.
    if (!archiveMode) reranked.sort((a, b) => b.heldout.mean - a.heldout.mean || a.lastRank - b.lastRank);
    const top = reranked.slice(0, 6).map((r, i) => saveable(r.individual, {
      run: options.run, generation: last.generation, rank: i + 1, lastRank: r.lastRank, fitness: r.fitness, heldout: r.heldout.mean, heldoutSurvivors: r.heldout.survivors,
      ...(archiveMode ? { heldoutRank: r.heldoutRank, average: r.fitness, scorings: r.scorings, entered: r.entered } : {}),
    }));
    save('champion.json', top[0]);
    save('top6.json', { run: options.run, generation: last.generation, top });
    log(`finalists on held-out seeds: ${reranked.map((r) => `#${r.individual.id} ${r.heldout.mean.toFixed(0)}`
      + (archiveMode ? ` (average ${r.fitness.toFixed(0)} over ${r.scorings}, held-out rank ${r.heldoutRank})` : '')).join(', ')}`);
    log(`final champion #${top[0].id} (born gen ${top[0].born}, rank ${top[0].lastRank} in the last generation): ${top[0].body}`);

    const champion = reranked[0].individual;
    const finalCompanions = options.companions > 0
      ? companionsFrom(ranked.map((r) => r.individual).filter((individual) => individual !== champion), seedsFrom(FINAL_SEED, options.final), FINAL_COMPANION_STREAM)
      : undefined;
    const final = await finalEvaluation({ scoreFocal, summariseFocal, runEpisodes }, references, reranked.slice(0, 6).map((r) => r.individual), finalCompanions, options, log);
    save('final-evaluation.json', { generation: last.generation, ...final });
    const done = { generations: curve.length, minutes: seconds() / 60, stopReason, champion: top[0].id };
    save('done.json', done);
    return { curve, top, final, references: referenceScores, done };
  } finally {
    pool.close();
  }
}

/** How a champions-list baby was made, in a word: crossover, or which of body and brain were mutated. */
function babyKind(origin) {
  if (origin.crossover) return 'crossover';
  if (origin.body && origin.brain) return 'body+brain';
  return origin.body ? 'body' : origin.brain ? 'brain' : 'clone';
}
const BABY_KINDS = ['clone', 'body', 'brain', 'body+brain', 'crossover'];

/**
 * A generation of champions-list breeding after scoring: the updated list
 * (coevolve.ts startArchive / updateArchive, or updateArchiveHeadToHead with
 * --entry h2h), the generation ranked for tracking and the finalists
 * (members with --min-scorings scorings by average, then the other members:
 * by average, or with --entry h2h by most scorings and then average; then
 * the babies left out by score), and the generation's list statistics for
 * the curve. Members that left are added to `tenures`.
 */
function updateList(archive, population, fitness, results, generation, options, archiveOptions, tenures) {
  const before = generation === 0 ? 0 : archive.length;
  const babies = population.slice(before);
  const h2h = options.entry === 'h2h';
  const update = generation === 0
    ? (() => { const list = coevolve.startArchive(population, fitness, options.archive, 0); return { list, entered: list, left: [] }; })()
    : h2h ? coevolve.updateArchiveHeadToHead(archive, fitness.slice(0, before), babies, fitness.slice(before), generation)
      : coevolve.updateArchive(archive, fitness.slice(0, before), babies, fitness.slice(before), options.archive, generation);
  const { list, entered, left } = update;
  for (const m of left) {
    tenures.push({ id: m.individual.id, born: m.individual.born, entered: m.entered, left: generation, scorings: m.scores.length, average: m.average });
  }
  const index = new Map(population.map((p, i) => [p.id, i]));
  const established = (m) => m.scores.length >= options.minScorings;
  const newer = list.filter((m) => !established(m));
  if (h2h) newer.sort((a, b) => b.scores.length - a.scores.length || b.average - a.average);
  const listOrder = [...list.filter(established), ...newer];
  const inList = new Set(list.map((m) => m.individual.id));
  const rest = population.map((_, i) => i).filter((i) => !inList.has(population[i].id)).sort((a, b) => fitness[b] - fitness[a] || a - b);
  const ranked = [
    ...listOrder.map((m) => ({ individual: m.individual, fitness: m.average, results: results[index.get(m.individual.id)], scorings: m.scores.length, entered: m.entered })),
    ...rest.map((i) => ({ individual: population[i], fitness: fitness[i], results: results[i], scorings: 1, entered: null })),
  ];

  // How much of their parents' score (this generation's, same worlds) babies of each kind got.
  const babyFitness = fitness.slice(before);
  const heritability = { all: null }, babiesByKind = {}, enteredByKind = {};
  if (generation > 0) {
    const sums = {};
    babies.forEach((baby, k) => {
      const parentScore = mean(baby.parents.map((id) => fitness[index.get(id)]));
      for (const kind of ['all', babyKind(baby.origin)]) {
        sums[kind] = sums[kind] || { baby: 0, parents: 0, n: 0 };
        sums[kind].baby += babyFitness[k]; sums[kind].parents += parentScore; sums[kind].n++;
      }
    });
    for (const kind of ['all', ...BABY_KINDS]) {
      heritability[kind] = sums[kind] && sums[kind].parents > 0 ? sums[kind].baby / sums[kind].parents : null;
      babiesByKind[kind] = sums[kind] ? sums[kind].n : 0;
      enteredByKind[kind] = 0;
    }
    for (const m of entered) enteredByKind[babyKind(m.individual.origin)]++;
  }
  const averages = list.map((m) => m.average);
  const scorings = list.map((m) => m.scores.length);
  const founders = new Map();
  for (const m of list) founders.set(m.individual.founder, (founders.get(m.individual.founder) || 0) + 1);
  const listBodies = coevolve.bodyStats(list.map((m) => m.individual.genome));
  const distinctBy = (key) => new Set(list.map((m) => key(m.individual))).size;

  const babyResults = results.slice(before);
  const archiveRow = {
    size: list.length, bestAverage: Math.max(...averages), worstAverage: Math.min(...averages), meanAverage: mean(averages),
    listScoreMean: before > 0 ? mean(fitness.slice(0, before)) : null,
    priorMeanAverage: before > 0 ? mean(archive.map((m) => m.average)) : null,
    babiesBest: Math.max(...babyFitness), babiesMean: mean(babyFitness), babiesMedian: median(babyFitness),
    babiesSurvivors: babyResults.filter((episodes) => episodes.every((r) => r.survived)).length,
    entered: generation === 0 ? 0 : entered.length, enteredByKind, babiesByKind, left: left.length, leftScorings: left.map((m) => m.scores.length),
    medianScorings: median(scorings), maxScorings: Math.max(...scorings), meanAge: mean(list.map((m) => generation - m.individual.born)),
    founders: founders.size, topFounder: Math.max(...founders.values()) / list.length,
    plans: listBodies.plans, topPlanShare: listBodies.topPlanShare, heritability, listBodies,
    duplicates: update.duplicates ?? 0, bouts: update.bouts ? update.bouts.length : null,
    distinct: distinctBy(coevolve.individualKey), distinctBodies: distinctBy((individual) => coevolve.genomeKey(individual.genome)), distinctBrains: distinctBy((individual) => individual.weights.join(',')),
  };
  return { ranked, archive: list, archiveRow };
}

/** Every member that has left the champions list, those still on it, and a summary of how long they stayed (in scorings, one per generation). */
function tenureReport(archive, tenures, generation) {
  const stays = tenures.map((t) => t.scorings);
  const current = archive.map((m) => ({ id: m.individual.id, born: m.individual.born, entered: m.entered, scorings: m.scores.length, average: m.average }));
  return {
    generation,
    summary: {
      left: stays.length, leftMeanScorings: stays.length ? mean(stays) : null, leftMedianScorings: stays.length ? median(stays) : null,
      leftAfterOne: stays.filter((n) => n === 1).length, leftAfterTwoToNine: stays.filter((n) => n >= 2 && n < 10).length, leftAfterTenPlus: stays.filter((n) => n >= 10).length,
      longestStay: Math.max(0, ...stays, ...current.map((m) => m.scorings)),
      currentMedianScorings: median(current.map((m) => m.scorings)),
    },
    current, left: tenures,
  };
}

/** Paired differences of the champion's eaten against another's, seed by seed. */
function versus(champion, other) {
  const difference = champion.map((e, i) => e - other[i]);
  return {
    mean: mean(difference), stderr: difference.length > 1 ? stderr(difference) : 0,
    championMore: difference.filter((d) => d > 0).length, same: difference.filter((d) => d === 0).length,
  };
}

/**
 * On fresh seeds, alone: the champion, the rest of the top 6 and the
 * references, with paired comparisons. With companions (one list of
 * individuals per seed): the champion and the references, each with the
 * same companions on the same seed; then the same alone; then the top 4
 * together in one world.
 */
async function finalEvaluation({ scoreFocal, summariseFocal, runEpisodes }, references, top, companions, options, log) {
  const seeds = seedsFrom(FINAL_SEED, options.final);
  const contenders = companions ? top.slice(0, 1) : top;
  const score = async (withCompanions) => {
    const report = {};
    const scored = await scoreFocal([...contenders.map(individualSpec), ...Object.values(references)], seeds, withCompanions);
    contenders.forEach((individual, i) => { report[i === 0 ? 'champion' : `top ${i + 1}`] = { id: individual.id, ...summariseFocal(scored[i]) }; });
    Object.keys(references).forEach((name, i) => { report[name] = summariseFocal(scored[contenders.length + i]); });
    for (const name of Object.keys(report).slice(1)) report[name].championMinusThis = versus(report.champion.eaten, report[name].eaten);
    return report;
  };
  const line = (name, r) => {
    const against = r.championMinusThis ? `${r.championMinusThis.mean.toFixed(0)} +- ${r.championMinusThis.stderr.toFixed(0)} (${r.championMinusThis.championMore}/${seeds.length})` : '';
    log(`${name.padEnd(24)} ${r.mean.toFixed(0).padStart(8)} +- ${r.stderr.toFixed(0).padEnd(5)} ${String(r.median).padStart(7)}   ${`${r.survivors}/${seeds.length}`.padStart(9)}   ${r.ticks.toFixed(0).padStart(11)}   ${r.rightPercent.toFixed(1).padStart(7)}   ${r.leftPercent.toFixed(1).padStart(6)}   `
      + `${r.companionsEaten !== undefined ? r.companionsEaten.toFixed(0).padStart(10) : ''.padStart(10)}   ${against}`);
  };
  const header = 'controller                 eaten mean +- se   median   survivors   ticks lived   right %   left %   companions   champion - this (champion more)';
  const show = (title, report) => { log(title); log(header); for (const [name, r] of Object.entries(report)) line(name, r); };

  if (!companions) {
    const controllers = await score(undefined);
    show(`final evaluation, ${seeds.length} fresh seeds x ${options.ticks} ticks:`, controllers);
    return { seeds, ticks: options.ticks, controllers };
  }
  const controllers = await score(companions.map((list) => list.map(individualSpec)));
  show(`final evaluation, ${seeds.length} fresh seeds x ${options.ticks} ticks, each with the same ${options.companions} companions per seed drawn from the last generation:`, controllers);
  const alone = await score(undefined);
  show(`alone, the same ${seeds.length} seeds:`, alone);

  // The top 4 together in one world, in rank order.
  const four = top.slice(0, 4);
  const together = await runEpisodes(seeds.map((seed) => ({ seed, members: four.map(individualSpec) })));
  const top4Together = four.map((individual, m) => ({ rank: m + 1, id: individual.id, ...summarise(together.map((episode) => episode[m])) }));
  const totals = together.map((episode) => episode.reduce((sum, r) => sum + r.energyEaten, 0));
  const top4TogetherTotal = { mean: mean(totals), stderr: stderr(totals), allDead: together.filter((episode) => episode.every((r) => !r.survived)).length };
  log(`top ${four.length} together in one world, the same ${seeds.length} seeds: `
    + top4Together.map((r) => `#${r.id} ${r.mean.toFixed(0)} +- ${r.stderr.toFixed(0)} (${r.survivors} live)`).join(', ')
    + `; total ${top4TogetherTotal.mean.toFixed(0)} +- ${top4TogetherTotal.stderr.toFixed(0)}, all starved on ${top4TogetherTotal.allDead}/${seeds.length}`);
  return {
    seeds, ticks: options.ticks, companions: companions.map((list) => list.map((individual) => individual.id)),
    controllers, alone, top4Together, top4TogetherTotal,
  };
}

const ARCHIVE_COLUMNS = ['list_best_average', 'list_worst_average', 'list_mean_average', 'list_score_mean', 'babies_best', 'babies_mean', 'babies_median', 'babies_survivors',
  'entered', ...BABY_KINDS.map((k) => `entered_${k}`), 'left', 'list_median_scorings', 'list_max_scorings', 'list_mean_age', 'list_founders', 'list_top_founder_share',
  'list_plans', 'list_top_plan_share', 'list_share_none', 'list_share_bilateral', 'list_share_radial', 'heritability_all', ...BABY_KINDS.map((k) => `heritability_${k}`),
  'list_prior_mean_average', 'duplicates_turned_away', 'bouts', 'list_distinct', 'list_distinct_bodies', 'list_distinct_brains'];

/** The champions-list columns of a curve.csv row. */
function archiveColumns(a) {
  const fixed = (x, digits) => (x === null || x === undefined ? '' : x.toFixed(digits));
  return [
    fixed(a.bestAverage, 1), fixed(a.worstAverage, 1), fixed(a.meanAverage, 1), fixed(a.listScoreMean, 1), fixed(a.babiesBest, 1), fixed(a.babiesMean, 1), fixed(a.babiesMedian, 1), a.babiesSurvivors,
    a.entered, ...BABY_KINDS.map((k) => a.enteredByKind[k] ?? ''), a.left, a.medianScorings, a.maxScorings, fixed(a.meanAge, 1), a.founders, fixed(a.topFounder, 3),
    a.plans, fixed(a.topPlanShare, 3), fixed(a.listBodies.symmetry.none, 3), fixed(a.listBodies.symmetry.bilateral, 3), fixed(a.listBodies.symmetry.radial, 3),
    fixed(a.heritability.all, 3), ...BABY_KINDS.map((k) => fixed(a.heritability[k], 3)),
    fixed(a.priorMeanAverage, 1), a.duplicates, a.bouts ?? '', a.distinct, a.distinctBodies, a.distinctBrains,
  ];
}

function writeCurve(save, options, curve, references) {
  save('curve.json', { options: { ...options, out: undefined }, references: Object.fromEntries(Object.entries(references).map(([k, r]) => [k, r.mean])), curve });
  const archive = options.breeding === 'archive';
  const header = 'generation,seconds,generation_seconds,best,mean,median,top_parents_mean,survivors,survived_episodes,mean_ticks,sigma_mean,sigma_median,'
    + 'champion_id,champion_born,champion_tokens,champion_body,heldout_mean,heldout_stderr,heldout_survivors,heldout_right_percent,heldout_left_percent,heldout_companions_eaten,heldout_alone_mean,heldout_alone_stderr,heldout_alone_survivors'
    + (archive ? ',' + ARCHIVE_COLUMNS.join(',') : '');
  save('curve.csv', [header, ...curve.map((r) => [
    r.generation, r.seconds, r.generationSeconds.toFixed(2), r.best.toFixed(1), r.mean.toFixed(1), r.median.toFixed(1), r.top20.toFixed(1), r.survivors,
    r.survivedEpisodes, r.meanTicks.toFixed(0), r.sigmaMean.toFixed(4), r.sigmaMedian.toFixed(4),
    r.champion.id, r.champion.born, r.champion.tokens, `"${r.champion.body}"`,
    r.heldout ? r.heldout.mean.toFixed(1) : '', r.heldout ? r.heldout.stderr.toFixed(1) : '', r.heldout ? r.heldout.survivors : '',
    r.heldout ? r.heldout.rightPercent.toFixed(1) : '', r.heldout ? r.heldout.leftPercent.toFixed(1) : '',
    r.heldout && r.heldout.companionsEaten !== undefined ? r.heldout.companionsEaten.toFixed(1) : '',
    r.heldoutAlone ? r.heldoutAlone.mean.toFixed(1) : '', r.heldoutAlone ? r.heldoutAlone.stderr.toFixed(1) : '', r.heldoutAlone ? r.heldoutAlone.survivors : '',
    ...(archive ? archiveColumns(r.archive) : []),
  ].join(','))].join('\n') + '\n');
  const bodyHeader = ['generation', 'mean_parts', 'mean_tokens', 'mean_length', 'mean_upkeep',
    ...PART_NAMES.map((name) => `share_with_${name}`), ...PART_NAMES.map((name) => `mean_${name}s`), 'share_none', 'share_bilateral', 'share_radial', 'plans', 'top_plan_share'].join(',');
  save('body-stats.csv', [bodyHeader, ...curve.map(({ generation, bodies: b }) => [
    generation, b.meanParts.toFixed(2), b.meanTokens.toFixed(1), b.meanLength.toFixed(1), b.meanUpkeep.toFixed(4),
    ...b.shareWith.map((x) => x.toFixed(3)), ...b.meanByType.map((x) => x.toFixed(2)), b.symmetry.none.toFixed(3), b.symmetry.bilateral.toFixed(3), b.symmetry.radial.toFixed(3), b.plans, b.topPlanShare.toFixed(3),
  ].join(','))].join('\n') + '\n');
}

module.exports = { DEFAULTS, evolve, parseArgs };

if (require.main === module) {
  evolve(parseArgs(process.argv.slice(2))).catch((error) => { console.error(error); process.exit(1); });
}
