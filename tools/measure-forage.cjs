// Measures the forage world headless: does behaviour pay?
//
//   npm run test:compile && node tools/measure-forage.cjs [--seeds 40] [--ticks 20000] [--bodies 20]
//
// 1. The hand-designed forager body (src/forage/forager.ts) with four
//    controllers - its script, no thrust, constant full thrust and random
//    thrust - on the same seeds (so the same food and starting spot), each a
//    single-creature episode of --ticks ticks that ends early if it starves.
//    Reported: energy eaten (mean, median, min), ticks survived, survivors,
//    and on how many seeds the script ate more than each baseline. Then the
//    same again with starving switched off (settings.immortal), which
//    measures eating alone over the whole episode.
// 2. --bodies random genomes (randomGenome from a fixed seed) with constant
//    thrust, random thrust and the script: how many episodes ate anything,
//    mean energy eaten, mean ticks survived, survivors.
// 3. Simulation speed: microseconds per tick per creature, for the forager
//    alone and for a world of the random bodies together.

'use strict';

const compiled = require('node:path').join(__dirname, '../node_modules/.cache/biolife-tests/');
const { Random } = require(compiled + 'biots/random.js');
const { runEpisode, makeController } = require(compiled + 'forage/episode.js');
const { foragerGenome } = require(compiled + 'forage/forager.js');
const { randomGenome, grownPartCount } = require(compiled + 'forage/genome.js');
const { growBody } = require(compiled + 'forage/body.js');
const { DEFAULT_SETTINGS, PART_NAMES } = require(compiled + 'forage/rules.js');
const { ForageWorld } = require(compiled + 'forage/world.js');

const BODY_SEED = 4242;

const options = { seeds: 40, ticks: 20000, bodies: 20 };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  const key = argv[i].replace(/^--/, '');
  if (!(key in options)) throw new Error(`unknown option ${argv[i]}`);
  options[key] = Number(argv[i + 1]);
}

const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };
const seeds = Array.from({ length: options.seeds }, (_, i) => i + 1);
const pad = (x, n) => String(x).padStart(n);

function forager(settings, label) {
  console.log(`\n== Forager body, ${options.seeds} seeds x ${options.ticks} ticks${label} ==`);
  const genome = foragerGenome();
  const results = {};
  for (const kind of ['scripted', 'none', 'constant', 'random']) results[kind] = seeds.map((seed) => runEpisode(seed, genome, kind, options.ticks, settings));
  console.log('controller   eaten mean  median     min   per 1000 ticks lived   ticks lived   survivors   script ate more');
  for (const [kind, rs] of Object.entries(results)) {
    const eaten = rs.map((r) => r.energyEaten);
    const rate = mean(rs.map((r) => (1000 * r.energyEaten) / Math.max(1, r.ticks)));
    const wins = kind === 'scripted' ? '' : `${rs.filter((r, i) => results.scripted[i].energyEaten > r.energyEaten).length}/${rs.length}`;
    console.log(`${kind.padEnd(10)} ${pad(mean(eaten).toFixed(0), 10)} ${pad(median(eaten).toFixed(0), 7)} ${pad(Math.min(...eaten).toFixed(0), 7)} ${pad(rate.toFixed(1), 22)} ${pad(mean(rs.map((r) => r.ticks)).toFixed(0), 13)} ${pad(`${rs.filter((r) => r.survived).length}/${rs.length}`, 11)} ${pad(wins, 17)}`);
  }
}

function randomBodies(settings, label) {
  const random = new Random(BODY_SEED);
  const genomes = Array.from({ length: options.bodies }, () => randomGenome(random));
  console.log(`\n== ${options.bodies} random bodies, ${options.seeds} seeds each x ${options.ticks} ticks${label} ==`);
  if (!label) {
    genomes.forEach((genome, i) => {
      const body = growBody(genome, DEFAULT_SETTINGS);
      const counts = PART_NAMES.map((name, type) => `${body.countByType[type]} ${name}`).join(', ');
      console.log(`  body ${pad(i, 2)}: ${genome.symmetry.padEnd(9)} ${pad(grownPartCount(genome), 2)} parts (${counts}), mass ${body.mass.toFixed(0)}, upkeep ${body.upkeep.toFixed(3)}/tick`);
    });
  }
  console.log('controller   episodes that ate   bodies that ever ate   eaten mean   ticks lived mean   survivors');
  for (const kind of ['constant', 'random', 'scripted']) {
    const rs = genomes.map((genome) => seeds.map((seed) => runEpisode(seed, genome, kind, options.ticks, settings)));
    const flat = rs.flat();
    console.log(`${kind.padEnd(10)} ${pad(`${flat.filter((r) => r.pelletsEaten > 0).length}/${flat.length}`, 19)} ${pad(`${rs.filter((b) => b.some((r) => r.pelletsEaten > 0)).length}/${rs.length}`, 22)} ${pad(mean(flat.map((r) => r.energyEaten)).toFixed(1), 12)} ${pad(mean(flat.map((r) => r.ticks)).toFixed(0), 18)} ${pad(`${flat.filter((r) => r.survived).length}/${flat.length}`, 11)}`);
  }
}

function speed() {
  console.log('\n== Simulation speed ==');
  const ticks = 20000;
  let world = new ForageWorld(1, { immortal: true });
  world.add(foragerGenome(), makeController('scripted', world.controllerRandom(0), world.settings));
  let start = process.hrtime.bigint();
  for (let t = 0; t < ticks; t++) world.step();
  let us = Number(process.hrtime.bigint() - start) / 1000;
  console.log(`forager alone: ${(us / ticks).toFixed(2)} us per creature-tick (${(us / ticks / 1000).toFixed(5)} ms)`);
  const random = new Random(BODY_SEED);
  world = new ForageWorld(1, { immortal: true });
  for (let i = 0; i < options.bodies; i++) world.add(randomGenome(random), makeController('random', world.controllerRandom(i), world.settings));
  start = process.hrtime.bigint();
  for (let t = 0; t < ticks; t++) world.step();
  us = Number(process.hrtime.bigint() - start) / 1000;
  console.log(`${options.bodies} random bodies together: ${(us / ticks / options.bodies).toFixed(2)} us per creature-tick (${(us / ticks / options.bodies / 1000).toFixed(5)} ms)`);
}

const began = Date.now();
forager({}, '');
forager({ immortal: true }, ', starving switched off');
randomBodies({}, '');
randomBodies({ immortal: true }, ', starving switched off');
speed();
console.log(`\n(${((Date.now() - began) / 1000).toFixed(1)} s)`);
