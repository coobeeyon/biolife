// Worker thread of the forage brain trainer (train-forage.cjs): runs one
// single-creature forage episode per message (src/forage/episode.ts,
// compiled by `npm run test:compile`) on the hand-designed forager body and
// posts back what it achieved. Each message carries a world seed, an episode
// length, and either a flat brain (kind 'brain') or a baseline controller
// kind ('scripted', 'none', 'constant', 'random'). How often the brain
// thinks, its sense gain and whether it has layer norms come in workerData,
// unless the message brings its own (brain: { thinkEvery, senseGain, layerNorm }).
// A message may also carry world settings (say { mirror: true }, world.ts).

'use strict';

const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');

const compiled = path.join(__dirname, '../node_modules/.cache/biolife-tests/forage/');
const { runControllerEpisode, runEpisode } = require(compiled + 'episode.js');
const { BrainController } = require(compiled + 'brain.js');
const { foragerGenome } = require(compiled + 'forager.js');

const genome = foragerGenome();
const { thinkEvery = 1, senseGain = 1, layerNorm = false } = workerData ?? {};

parentPort.on('message', ({ id, seed, ticks, kind, weights, brain, settings = {} }) => {
  const options = brain ?? { thinkEvery, senseGain, layerNorm };
  const result = kind === 'brain'
    ? runControllerEpisode(seed, genome, () => new BrainController(weights, options), ticks, settings)
    : runEpisode(seed, genome, kind, ticks, settings);
  parentPort.postMessage({ id, ...result });
});
