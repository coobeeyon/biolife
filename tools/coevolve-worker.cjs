// Worker thread of the body-and-brain co-evolution (coevolve.cjs): runs one
// single-creature forage episode per message (src/forage/episode.ts,
// compiled by `npm run test:compile`) and posts back what it achieved. Each
// message carries a world seed, an episode length, a body genome, and either
// flat brain weights (run as COEVO_BRAIN unless the message brings its own
// brain options) or kind 'scripted' for the forager's script.

'use strict';

const path = require('node:path');
const { parentPort } = require('node:worker_threads');

const compiled = path.join(__dirname, '../node_modules/.cache/biolife-tests/forage/');
const { runControllerEpisode, runEpisode } = require(compiled + 'episode.js');
const { BrainController } = require(compiled + 'brain.js');
const { COEVO_BRAIN } = require(compiled + 'coevolve.js');

parentPort.on('message', ({ id, seed, ticks, genome, kind, weights, brain }) => {
  const options = brain ?? COEVO_BRAIN;
  const result = kind === 'scripted'
    ? runEpisode(seed, genome, 'scripted', ticks)
    : runControllerEpisode(seed, genome, () => new BrainController(weights, options), ticks);
  parentPort.postMessage({ id, ...result });
});
