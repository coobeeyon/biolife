// Worker thread of the brain trainer (train-brain.cjs): runs one training
// episode per message (src/biots/training.ts, compiled by `npm run
// test:compile`) and posts back its score. The body and episode length come
// in workerData; each message carries a world seed and a flat brain.

'use strict';

const path = require('node:path');
const { parentPort, workerData } = require('node:worker_threads');
const { runEpisode } = require(path.join(__dirname, '../node_modules/.cache/biolife-tests/biots/training.js'));

const { body, ticks } = workerData;

parentPort.on('message', ({ id, seed, weights }) => {
  const result = runEpisode({ seed, body, weights, ticks });
  parentPort.postMessage({ id, ...result });
});
