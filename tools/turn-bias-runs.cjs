// Short from-scratch forage trainings for the turn-bias study
// (training/turn-bias-study.md): does training pick a turning side early, and
// does the side depend on the random starting brain?
//
//   npm run test:compile && node tools/turn-bias-runs.cjs [--set scratch|worlds] [--seeds 1-8]
//                            [--minutes 16] [--workers 4] [--parallel 2]
//
// Set 'scratch': for every seed, two runs of tools/train-forage.cjs from the
// random brain of that seed (which also seeds CMA-ES's sampling): 'g10' (no
// layer norm, sense gain 10, as forage-d8-gain10) and 'ln' (layer norm, sense
// gain 1, as forage-d8-ln). Seed 1 repeats the start of those two runs.
// Set 'worlds': 'lnw', as 'ln' but trained on the mirror worlds of the same
// training seeds (--mirror 2): does the sequence of training worlds pick the side?
//
// Every run: lambda 40, sigma0 0.2, 1 world seed per sample, the held-out
// mean (20 seeds, with its turning split) every 20 iterations, a 4-seed
// final evaluation (not used), --minutes of training on --workers threads,
// --parallel runs at a time. Results go to training/turn-bias/forage-<name>-s<seed>/
// (curve.json carries the turning split of every held-out check);
// tools/turn-bias-study.cjs --part runs summarises them. A run whose
// final-evaluation.json exists is skipped, so the script can be re-run to
// finish a set.

'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const options = { set: 'scratch', seeds: '1-8', minutes: 16, workers: 4, parallel: 2 };
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i += 2) {
  const key = argv[i].replace(/^--/, '');
  if (!(key in options)) throw new Error(`unknown option ${argv[i]}`);
  options[key] = typeof options[key] === 'number' ? Number(argv[i + 1]) : argv[i + 1];
}
const [first, last] = options.seeds.split('-').map(Number);
const seeds = Array.from({ length: (last ?? first) - first + 1 }, (_, i) => first + i);

const out = path.join(__dirname, '../training/turn-bias');
const VARIANTS = {
  g10: ['--sense-gain', '10'],
  ln: ['--layer-norm', '1'],
  lnw: ['--layer-norm', '1', '--mirror', '2'],
};
const names = { scratch: ['ln', 'g10'], worlds: ['lnw'] }[options.set];
const runs = seeds.flatMap((seed) => names.map((name) => ({ name, seed, run: `${name}-s${seed}` })));

function train({ name, seed, run }) {
  const dir = path.join(out, `forage-${run}`);
  if (fs.existsSync(path.join(dir, 'final-evaluation.json'))) return Promise.resolve();
  fs.rmSync(dir, { recursive: true, force: true });
  const args = [path.join(__dirname, 'train-forage.cjs'), '--run', run, '--out', out, '--seed', String(seed),
    ...VARIANTS[name], '--minutes', String(options.minutes), '--workers', String(options.workers),
    '--eval-every', '20', '--final', '4', '--quiet', '1'];
  console.log(`${new Date().toISOString()} start ${run}`);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { stdio: 'inherit' });
    child.on('exit', (code) => {
      console.log(`${new Date().toISOString()} end ${run} (exit ${code})`);
      if (code === 0) resolve(); else reject(new Error(`${run} exited with ${code}`));
    });
  });
}

async function main() {
  fs.mkdirSync(out, { recursive: true });
  const queue = [...runs];
  const lane = async () => { while (queue.length > 0) await train(queue.shift()); };
  await Promise.all(Array.from({ length: options.parallel }, lane));
  console.log(`${new Date().toISOString()} all ${runs.length} runs done`);
}

main().catch((error) => { console.error(error); process.exit(1); });
