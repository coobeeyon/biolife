// Worker thread of the body-and-brain co-evolution (coevolve.cjs): runs one
// forage episode per message (src/forage/episode.ts, compiled by
// `npm run test:compile`) and posts back what it achieved. A message carries
// a world seed and an episode length, and either one creature (a body genome
// plus either flat brain weights, run as COEVO_BRAIN unless the message
// brings its own brain options, or kind 'scripted' for the forager's
// script) or `members`, a list of such creatures to share one world (spread
// at least `apart` units apart); then it posts back `results`, one per
// member in order.

'use strict';

const path = require('node:path');
const { parentPort } = require('node:worker_threads');

const compiled = path.join(__dirname, '../node_modules/.cache/biolife-tests/forage/');
const { makeController, runGroupEpisode } = require(compiled + 'episode.js');
const { BrainController } = require(compiled + 'brain.js');
const { COEVO_BRAIN } = require(compiled + 'coevolve.js');

const member = ({ genome, kind, weights, brain }) => ({
  genome,
  build: kind === 'scripted'
    ? (random, settings) => makeController('scripted', random, settings)
    : () => new BrainController(Float64Array.from(weights), brain ?? COEVO_BRAIN),
});

parentPort.on('message', ({ id, seed, ticks, members, apart, ...one }) => {
  if (members) parentPort.postMessage({ id, results: runGroupEpisode(seed, members.map(member), ticks, apart ?? 0) });
  else parentPort.postMessage({ id, ...runGroupEpisode(seed, [member(one)], ticks)[0] });
});
