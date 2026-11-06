// Measurements for the turn-bias study (training/turn-bias-study.md): why do
// trained forage brains turn left far more than right?
//
//   npm run test:compile && node tools/turn-bias-study.cjs --part NAME [--workers 2] [--seeds 40]
//
// Parts (each prints a report and writes training/turn-bias/<part>.json):
//
//   world      Does the world generator have a handedness? Over sets of world
//              seeds (1..--world-seeds, and the training, held-out and final
//              seeds the forage runs used), where things are at the start,
//              seen from the creature as placed: the share of pellets on its
//              right (body y > 0), whether the nearest pellet, the nearest
//              patch centre and the nearer side wall are on its right, and
//              the mean patch centre offset from the arena's middle.
//   init       Do fresh random brains already have a side? Every random
//              starting brain of seeds 1..--brains (both kinds: 'g10' = no
//              layer norm at sense gain 10, 'ln' = layer norm at gain 1) on
//              the 20 held-out seeds the trainer uses, with its share of
//              ticks turning right and left (TURN_SPIN, episode.ts). With
//              --mirror 1, on the mirror worlds of those seeds instead.
//   mirror     The saved brains (--brains-files, default: the bundled ones and
//              the earlier means of their runs) and the script on the 40 final
//              seeds (710001..) as they are and as mirror worlds
//              (settings.mirror): eaten, survivors, turning, and the paired
//              difference mirror minus plain. The mirror brain (brain.ts,
//              mirrorBrainWeights) of the bundled gain-10 brain is scored too.
//   sightings  Does it matter which side food first appears on? For the
//              bundled brains and the script, on the final seeds as they are
//              and mirrored: a sighting starts on a tick when some ray sees a
//              pellet after at least QUIET ticks with none seen. Its side is
//              the bearing, from the mouth's tip, of the nearest pellet seen
//              (left or right beyond AHEAD degrees, else ahead). Reported per
//              side: how many, the share followed by a bite within
//              BITE_TICKS ticks, the median ticks to that bite, and the mean
//              spin over the next 30 ticks (+ is toward the right).
//   runs       Summary of the short trainings of tools/turn-bias-runs.cjs
//              (training/turn-bias/forage-*/curve.json): per run, the
//              held-out mean and turning split at its start, at iterations
//              100, 200, ... and at its end, and which side it settled on.
//
// The study's tests of exact mirror symmetry (body, physics, eyes, token rows,
// brain) are in test/forage-symmetry.test.cjs.

'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Worker, isMainThread, parentPort } = require('node:worker_threads');

const compiled = path.join(__dirname, '../node_modules/.cache/biolife-tests/');
const { Random } = require(compiled + 'biots/random.js');
const { BrainController, mirrorBrainWeights, randomBrainWeights } = require(compiled + 'forage/brain.js');
const { runControllerEpisode, makeController } = require(compiled + 'forage/episode.js');
const { foragerGenome } = require(compiled + 'forage/forager.js');
const { HIT_PELLET, MOUTH } = require(compiled + 'forage/rules.js');
const { rayWall } = require(compiled + 'forage/senses.js');
const { ForageWorld } = require(compiled + 'forage/world.js');

const ROOT = path.join(__dirname, '..');
const OUT = path.join(ROOT, 'training/turn-bias');
const HELDOUT_SEED = 700000, FINAL_SEED = 710000, TRAINING_SEED = 300000;   // As in train-forage.cjs
const QUIET = 30;          // Ticks with no pellet in sight before a new sighting
const AHEAD = 10;          // Degrees either side of the mouth's axis that count as ahead
const BITE_TICKS = 200;    // A bite this soon after a sighting counts as following it
const SPIN_TICKS = 30;     // Ticks after a sighting over which its mean spin is taken
const DEGREES = 180 / Math.PI;

const seedsFrom = (base, count) => Array.from({ length: count }, (_, i) => base + 1 + i);
const mean = (xs) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
const stderr = (xs) => { const m = mean(xs); return Math.sqrt(xs.reduce((a, x) => a + (x - m) ** 2, 0) / (xs.length - 1) / xs.length); };
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };
const percent = (x) => (100 * x).toFixed(1);
const loadBrain = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
const brainOptions = (saved) => ({ thinkEvery: saved.thinkEvery ?? 1, senseGain: saved.senseGain ?? 1, layerNorm: Boolean(saved.layerNorm) });

// ---------------------------------------------------------------- work items

/** Makes the controller of a job: { kind: 'scripted' } or { kind: 'brain', weights, brain }. */
const builder = (job) => (job.kind === 'brain'
  ? () => new BrainController(Float64Array.from(job.weights), job.brain)
  : (random, settings) => makeController(job.kind, random, settings));

/** One episode, with the sightings it had if job.sightings (see the header). */
function runJob(job) {
  const settings = job.mirror ? { mirror: true } : {};
  if (!job.sightings) return runControllerEpisode(job.seed, foragerGenome(), builder(job), job.ticks, settings);
  const world = new ForageWorld(job.seed, settings);
  const creature = world.add(foragerGenome(), builder(job)(world.controllerRandom(0), world.settings));
  const mouth = creature.body.parts.find((part) => part.type === MOUTH);
  const open = [];           // Sightings still being followed: { tick, side, bearing, eatenBefore, bite, spin }
  const done = [];
  let lastSeen = -Infinity;
  while (world.tick < job.ticks && !creature.dead) {
    world.step();
    const t = world.tick;
    let nearest = null;
    for (const ray of creature.rays) if (ray.hit === HIT_PELLET && (!nearest || ray.nearness > nearest.nearness)) nearest = ray;
    for (let k = open.length - 1; k >= 0; k--) {
      const s = open[k];
      if (t - s.tick <= SPIN_TICKS) s.spin += creature.spin;
      if (s.bite === null && creature.pelletsEaten > s.eatenBefore) s.bite = t - s.tick;
      if ((s.bite !== null || t - s.tick >= BITE_TICKS) && t - s.tick >= SPIN_TICKS) {
        done.push({ side: s.side, bearing: s.bearing, bite: s.bite, spin: s.spin / SPIN_TICKS });
        open.splice(k, 1);
      }
    }
    if (nearest) {
      if (t - lastSeen > QUIET) {
        const distance = (1 - nearest.nearness) * nearest.range;
        const bx = nearest.x + distance * nearest.dirX - mouth.tipX, by = nearest.y + distance * nearest.dirY - mouth.tipY;
        const bearing = Math.atan2(by, bx) * DEGREES;
        open.push({ tick: t, side: bearing > AHEAD ? 'right' : bearing < -AHEAD ? 'left' : 'ahead', bearing, eatenBefore: creature.pelletsEaten, bite: null, spin: 0 });
      }
      lastSeen = t;
    }
  }
  return { energyEaten: creature.energyEaten, ticks: creature.age, sightings: done };
}

if (!isMainThread) {
  parentPort.on('message', (job) => parentPort.postMessage({ id: job.id, ...runJob(job) }));
  return;
}

class Pool {
  constructor(size) {
    this.workers = Array.from({ length: size }, () => new Worker(__filename));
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
      this.queue.push({ ...job, id });
      this.pump();
    })));
  }
  pump() { while (this.idle.length > 0 && this.queue.length > 0) this.idle.pop().postMessage(this.queue.shift()); }
  close() { for (const worker of this.workers) worker.terminate(); }
}

/** Eating, survival and turning over a set of episodes. */
function summarise(results) {
  const lived = results.reduce((sum, r) => sum + r.ticks, 0);
  return {
    mean: mean(results.map((r) => r.energyEaten)), stderr: stderr(results.map((r) => r.energyEaten)),
    survivors: results.filter((r) => r.survived).length,
    rightPercent: (100 * results.reduce((sum, r) => sum + r.rightTicks, 0)) / lived,
    leftPercent: (100 * results.reduce((sum, r) => sum + r.leftTicks, 0)) / lived,
    eaten: results.map((r) => r.energyEaten),
  };
}

// ---------------------------------------------------------------- parts

/** Start-of-episode handedness of the world generator over a set of seeds. */
function worldStats(seeds) {
  const genome = foragerGenome();
  const pelletShares = [];
  let nearestPelletRight = 0, nearestPatchRight = 0, wallRight = 0, patchDx = 0, patchDy = 0, patches = 0;
  for (const seed of seeds) {
    const world = new ForageWorld(seed);
    const c = world.add(genome, makeController('none', world.controllerRandom(0), world.settings));
    const cos = Math.cos(c.heading), sin = Math.sin(c.heading);
    const side = (x, y) => -(x - c.x) * sin + (y - c.y) * cos;     // Body-frame y: + is its right
    let best = Infinity, bestSide = 0, right = 0;
    for (let i = 0; i < world.food.count; i++) {
      const s = side(world.food.x[i], world.food.y[i]);
      if (s > 0) right++;
      const d = Math.hypot(world.food.x[i] - c.x, world.food.y[i] - c.y);
      if (d < best) { best = d; bestSide = s; }
    }
    pelletShares.push(right / world.food.count);
    if (bestSide > 0) nearestPelletRight++;
    best = Infinity; bestSide = 0;
    for (const p of world.food.patches) {
      patchDx += p.x - world.settings.width / 2; patchDy += p.y - world.settings.height / 2; patches++;
      const d = Math.hypot(p.x - c.x, p.y - c.y);
      if (d < best) { best = d; bestSide = side(p.x, p.y); }
    }
    if (bestSide > 0) nearestPatchRight++;
    const toRight = rayWall(c.x, c.y, -sin, cos, world.settings.width, world.settings.height);
    const toLeft = rayWall(c.x, c.y, sin, -cos, world.settings.width, world.settings.height);
    if (toRight < toLeft) wallRight++;
  }
  const n = seeds.length;
  const share = (k, total = n) => ({ share: k / total, se: Math.sqrt((k / total) * (1 - k / total) / total) });
  return {
    seeds: n,
    pelletsOnRight: { share: mean(pelletShares), se: stderr(pelletShares) },      // Per seed, then averaged
    nearestPelletOnRight: share(nearestPelletRight),
    nearestPatchOnRight: share(nearestPatchRight),
    nearerSideWallOnRight: share(wallRight),
    meanPatchOffset: { x: patchDx / patches, y: patchDy / patches },
  };
}

function partWorld(options) {
  const sets = {
    [`1..${options.worldSeeds}`]: seedsFrom(0, options.worldSeeds),
    'training 300001..303930 (gain-10 run, 1 seed per iteration)': seedsFrom(TRAINING_SEED, 3930),
    'training 300001..300100 (the first 100 iterations)': seedsFrom(TRAINING_SEED, 100),
    'training 300001..300300 (the first 300 iterations)': seedsFrom(TRAINING_SEED, 300),
    'training 300301..301000': seedsFrom(TRAINING_SEED + 300, 700),
    'held-out 700001..700020': seedsFrom(HELDOUT_SEED, 20),
    'final 710001..710040': seedsFrom(FINAL_SEED, 40),
  };
  const report = {};
  console.log('world generator, seen from the creature as placed (share on its right, +- standard error):');
  for (const [name, seeds] of Object.entries(sets)) {
    const r = report[name] = worldStats(seeds);
    const f = (s) => `${percent(s.share)}% +- ${percent(s.se)}`;
    console.log(`  ${name}: pellets ${f(r.pelletsOnRight)} (mean of per-seed shares), nearest pellet ${f(r.nearestPelletOnRight)}, `
      + `nearest patch ${f(r.nearestPatchOnRight)}, nearer side wall ${f(r.nearerSideWallOnRight)}, mean patch offset (${r.meanPatchOffset.x.toFixed(1)}, ${r.meanPatchOffset.y.toFixed(1)})`);
  }
  return report;
}

async function partInit(pool, options) {
  const seeds = seedsFrom(HELDOUT_SEED, 20);
  const kinds = { g10: { layerNorm: false, senseGain: 10 }, ln: { layerNorm: true, senseGain: 1 } };
  const report = {};
  for (const [kind, brain] of Object.entries(kinds)) {
    report[kind] = [];
    for (let seed = 1; seed <= options.brains; seed++) {
      const weights = Array.from(randomBrainWeights(new Random(seed), 8, brain.layerNorm));
      const s = summarise(await pool.run(seeds.map((world) => ({ seed: world, ticks: 20000, kind: 'brain', weights, brain, mirror: Boolean(options.mirror) }))));
      report[kind].push({ seed, eaten: s.mean, rightPercent: s.rightPercent, leftPercent: s.leftPercent });
    }
    const rows = report[kind];
    const right = rows.filter((r) => r.rightPercent > r.leftPercent + 5).length, left = rows.filter((r) => r.leftPercent > r.rightPercent + 5).length;
    console.log(`random starting brains '${kind}', seeds 1..${options.brains} on 20 held-out seeds${options.mirror ? ' (mirror worlds)' : ''}: `
      + `right-handed (right % > left % + 5) ${right}, left-handed ${left}, neither ${rows.length - right - left}; `
      + `mean right ${mean(rows.map((r) => r.rightPercent)).toFixed(1)}%, left ${mean(rows.map((r) => r.leftPercent)).toFixed(1)}%`);
    console.log('  ' + rows.map((r) => `s${r.seed} ${r.rightPercent.toFixed(0)}/${r.leftPercent.toFixed(0)}`).join('  '));
  }
  return report;
}

const DEFAULT_BRAINS = [
  'training/forage-d8/mean-brain.json',
  'training/forage-d8-gain10/mean-brain.json',
  'training/forage-d8-gain10-cont/mean-brain.json',
  'training/forage-d8-gain10-cont2/mean-brain.json',
  'training/forage-d8-gain10-cont3/mean-brain.json',
  'training/forage-d8-ln/mean-brain.json',
];

async function partMirror(pool, options) {
  const seeds = seedsFrom(FINAL_SEED, options.seeds);
  const files = options.brainsFiles ? options.brainsFiles.split(',') : DEFAULT_BRAINS;
  const controllers = files.map((file) => { const saved = loadBrain(file); return { name: file, job: { kind: 'brain', weights: saved.weights, brain: brainOptions(saved) } }; });
  const bundled = loadBrain('training/forage-d8-gain10-cont3/mean-brain.json');
  controllers.push({ name: 'mirror brain of forage-d8-gain10-cont3', job: { kind: 'brain', weights: Array.from(mirrorBrainWeights(Float64Array.from(bundled.weights), false)), brain: brainOptions(bundled) } });
  controllers.push({ name: 'scripted forager', job: { kind: 'scripted' } });
  const report = {};
  console.log(`plain vs mirror worlds, ${seeds.length} final seeds x 20000 ticks:`);
  console.log('controller                                         plain eaten   mirror eaten   mirror - plain (paired)   plain R/L %   mirror R/L %   survivors');
  for (const { name, job } of controllers) {
    const plain = summarise(await pool.run(seeds.map((seed) => ({ ...job, seed, ticks: 20000 }))));
    const mirror = summarise(await pool.run(seeds.map((seed) => ({ ...job, seed, ticks: 20000, mirror: true }))));
    const difference = mirror.eaten.map((e, i) => e - plain.eaten[i]);
    report[name] = { plain, mirror, mirrorMinusPlain: { mean: mean(difference), stderr: stderr(difference), mirrorMore: difference.filter((d) => d > 0).length } };
    console.log(`${name.padEnd(50)} ${plain.mean.toFixed(0).padStart(6)} +- ${plain.stderr.toFixed(0).padEnd(4)} ${mirror.mean.toFixed(0).padStart(6)} +- ${mirror.stderr.toFixed(0).padEnd(4)}`
      + `   ${mean(difference).toFixed(0).padStart(6)} +- ${stderr(difference).toFixed(0).padEnd(4)} (${difference.filter((d) => d > 0).length}/${seeds.length})`
      + `   ${plain.rightPercent.toFixed(1)}/${plain.leftPercent.toFixed(1)}`.padEnd(14) + `   ${mirror.rightPercent.toFixed(1)}/${mirror.leftPercent.toFixed(1)}`.padEnd(15)
      + `   ${plain.survivors}/${mirror.survivors}`);
  }
  return report;
}

async function partSightings(pool, options) {
  const seeds = seedsFrom(FINAL_SEED, options.seeds);
  const files = options.brainsFiles ? options.brainsFiles.split(',') : ['training/forage-d8-gain10-cont3/mean-brain.json', 'training/forage-d8-ln/mean-brain.json'];
  const controllers = files.map((file) => { const saved = loadBrain(file); return { name: file, job: { kind: 'brain', weights: saved.weights, brain: brainOptions(saved) } }; });
  controllers.push({ name: 'scripted forager', job: { kind: 'scripted' } });
  const report = {};
  console.log(`sightings (a pellet in sight after >= ${QUIET} ticks with none), ${seeds.length} final seeds plain + mirrored, 20000 ticks; `
    + `side of the nearest pellet seen from the mouth (ahead within ${AHEAD} degrees):`);
  for (const { name, job } of controllers) {
    const results = await pool.run(seeds.flatMap((seed) => [false, true].map((mirror) => ({ ...job, seed, ticks: 20000, mirror, sightings: true }))));
    const all = results.flatMap((r) => r.sightings);
    report[name] = {};
    console.log(`  ${name}: ${all.length} sightings in ${(results.reduce((s, r) => s + r.ticks, 0) / 1000).toFixed(0)}k ticks lived`);
    for (const side of ['left', 'ahead', 'right']) {
      const these = all.filter((s) => s.side === side);
      const bites = these.filter((s) => s.bite !== null);
      const share = bites.length / these.length;
      report[name][side] = { count: these.length, biteShare: share, biteShareSe: Math.sqrt(share * (1 - share) / these.length),
        medianTicksToBite: median(bites.map((s) => s.bite)), meanSpin: mean(these.map((s) => s.spin)), meanBearing: mean(these.map((s) => s.bearing)) };
      const r = report[name][side];
      console.log(`    ${side.padEnd(5)} ${String(r.count).padStart(5)} (${percent(r.count / all.length)}%), bite within ${BITE_TICKS} ticks ${percent(r.biteShare)}% +- ${percent(r.biteShareSe)}, `
        + `median ticks to bite ${r.medianTicksToBite}, mean spin next ${SPIN_TICKS} ticks ${(r.meanSpin * 1000).toFixed(2)} mrad/tick, mean bearing ${r.meanBearing.toFixed(0)} deg`);
    }
  }
  return report;
}

function partRuns() {
  const dirs = fs.existsSync(OUT) ? fs.readdirSync(OUT).filter((d) => d.startsWith('forage-')).sort() : [];
  const report = {};
  const at = (curve, iteration) => curve.reduce((best, row) => (Math.abs(row.iteration - iteration) < Math.abs(best.iteration - iteration) ? row : best));
  const show = (row) => `${row.heldout.mean.toFixed(0)} ${row.heldout.rightPercent.toFixed(0)}/${row.heldout.leftPercent.toFixed(0)}`;
  console.log('short from-scratch runs: held-out mean and right/left % of ticks turning, at iterations:');
  for (const dir of dirs) {
    const file = path.join(OUT, dir, 'curve.json');
    if (!fs.existsSync(file)) continue;
    const { curve } = JSON.parse(fs.readFileSync(file, 'utf8'));
    const last = curve[curve.length - 1];
    // Settled side: the mean right and left shares over the last quarter of the checks.
    const tail = curve.slice(Math.floor(curve.length * 0.75));
    const right = mean(tail.map((r) => r.heldout.rightPercent)), left = mean(tail.map((r) => r.heldout.leftPercent));
    const side = right > left + 10 ? 'right' : left > right + 10 ? 'left' : 'both';
    report[dir] = { iterations: last.iteration, minutes: last.seconds / 60, last: { mean: last.heldout.mean, right: last.heldout.rightPercent, left: last.heldout.leftPercent },
      tail: { right, left }, side, curve: curve.map((r) => ({ iteration: r.iteration, mean: r.heldout.mean, right: r.heldout.rightPercent, left: r.heldout.leftPercent })) };
    const marks = [0, 100, 200, 300, 500, 1000].filter((i) => i < last.iteration);
    console.log(`  ${dir.padEnd(18)} ${marks.map((i) => `@${i} ${show(at(curve, i))}`).join('  ')}  @${last.iteration} ${show(last)}  -> last quarter ${right.toFixed(0)}/${left.toFixed(0)}: ${side}`);
  }
  return report;
}

async function main() {
  const options = { part: '', workers: 2, seeds: 40, brains: 40, worldSeeds: 20000, brainsFiles: '', mirror: 0 };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i += 2) {
    const key = argv[i].replace(/^--/, '').replace(/-(\w)/g, (_, c) => c.toUpperCase());
    if (!(key in options)) throw new Error(`unknown option ${argv[i]}`);
    options[key] = typeof options[key] === 'number' ? Number(argv[i + 1]) : argv[i + 1];
  }
  fs.mkdirSync(OUT, { recursive: true });
  const parts = { world: partWorld, init: partInit, mirror: partMirror, sightings: partSightings, runs: partRuns };
  if (!(options.part in parts)) throw new Error(`--part must be one of ${Object.keys(parts).join(', ')}`);
  const pool = ['init', 'mirror', 'sightings'].includes(options.part) ? new Pool(Math.min(options.workers, os.cpus().length)) : null;
  try {
    const report = pool ? await parts[options.part](pool, options) : parts[options.part](options);
    fs.writeFileSync(path.join(OUT, `${options.part}${options.mirror ? '-mirror' : ''}.json`), JSON.stringify({ options, report }, null, 1) + '\n');
  } finally {
    if (pool) pool.close();
  }
}

main().catch((error) => { console.error(error); process.exit(1); });
