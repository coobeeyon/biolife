# Brain training runs (CMA-ES)

Results of `npm run train-brain` (tools/train-brain.cjs): CMA-ES over the 787
weights of one biot's transformer brain, with the body fixed, the biot set
among the usual ~20 random biots of a fresh world.

## Set-up

- Episode (src/biots/training.ts): a fresh random world (seeded) plus the
  test biot. It is placed before the random biots with its box centred in the
  world, heading 0, its adult base energy, and female. Its descendants are
  clones (same body and brain, female, no mutation, no crossover; a mate's
  genes are ignored). Learning is off for everyone. The episode runs 20,000
  ticks, or stops early once the test lineage has died out.
- Fitness: energy *gathered* by the test biot and all its descendants, i.e.
  leaf income plus area bonus plus energy eaten. Costs are not subtracted, and
  starting energy and mother-to-child energy are not counted.
- Common random numbers: every sample in an iteration runs the same world
  seed (100000 + iteration). Held-out seeds 900001..900010 are never used for
  training.
- CMA-ES (tools/cmaes.cjs): n = 787, lambda = 42, mu = 21 with log weights
  (mueff 11.8), full covariance with the eigendecomposition redone every ~4
  iterations, CSA step size. The starting mean is the random brain of seed 1;
  sigma0 = 0.15, about half the typical starting weight spread (0.21-0.5 by
  layer). At n = 787 the default covariance learning rates are tiny
  (c1 = 3e-6, cmu = 3e-5), so over a few hundred iterations C stays close to
  the identity. In practice this run is a (mu/mu_w, lambda)-ES with CSA.
- Baselines, on the same held-out seeds and body: 3 fresh random brains,
  the starting brain with the gate forced always on (head gate bias +20, gate
  row weights 0), and the same forced never on (-20).
- Bodies: the first three random genomes (stream seed 2026) whose female body
  has at least 4 built lines and at least one eye.

## Files (per body, `body-K/`)

- `body.json`: selection rule, makeup and genome (brain omitted).
- `baselines.json`: per-seed baseline fitness on the 10 held-out seeds.
- `curve.csv` / `curve.json`: the learning curve. It records the held-out
  fitness of the mean every 10 iterations, plus the training-sample
  mean/median/best for the iteration before it, sigma, mean ticks survived and
  lineage size.
- `mean-brain.json`: the final mean brain, flat weights in `flattenBrain` order.
- `final-evaluation.json`: from `node tools/evaluate-brain.cjs --body K`.
  The final mean, the starting brain and the baselines on 40 *fresh* seeds
  (900101..900140), with paired differences.
  These numbers are more reliable than the 10-seed curve.
- `train.log`: the console log.

## Results (November 2026 runs)

The three runs used 7 workers each and ran at the same time. Bodies 1 and 2
were stopped at about 50 min because their curves were flat. Body 0 was
stopped at 90 min, once its mean had stopped improving on fresh seeds
(iteration 460 vs 310: -0.5M +- 1.1M). One iteration is 42 episodes and took
about 7-15 s.

Bodies (female, from genome stream 2026):

- body 0: 4 arms, mirrored, 25 lines (7 leaf, 3 shield, 8 mouth, 5 tooth,
  2 eye), 250 px. A predator. Alone in an empty world it starves at
  ~5,800 ticks (0.55M); among others most of what it gathers is eaten.
- body 1: 1 arm, 5 lines (3 leaf, 1 tooth, 1 eye), 62 px. Alone it lives the
  whole 20,000 ticks (1.3M), but among others it is killed at ~4,000 ticks.
- body 2: 4 arms, not mirrored, 16 lines (4 leaf, 4 shield, 2 tooth, 6 eye),
  176 px. Alone it starves at ~9,700 ticks (1.0M).

Fitness on 40 fresh seeds (final-evaluation.json), mean +- standard error.
"Random" is the average of the three random brains.

| body | final mean | start brain | random | always flap | never flap |
|------|-----------|-------------|--------|-------------|------------|
| 0 | 7.55M +- 0.79 | 5.37M | 4.31M | 5.81M | 4.23M |
| 1 | 0.24M +- 0.03 | 0.24M | 0.28M | 0.22M | 0.32M |
| 2 | 0.60M +- 0.04 | 0.62M | 0.61M | 0.51M | 0.64M |

Paired differences (final minus baseline, same seeds):

- Body 0: +2.18M +- 0.67 vs start, +1.74M +- 0.82 vs always flap, +3.3M vs
  never flap. A real gain of about 40%. The 10-seed curve is too noisy to say
  when it came (5.4M at iteration 0, then 6.6-8.5M averaged per 100
  iterations). The means at iterations 310 and 468 score the same on fresh
  seeds.
- Bodies 1 and 2: null. The final mean is no better than the start brain or
  random brains (-0.01M +- 0.04 and -0.02M +- 0.05), and it is somewhat worse
  than never flapping (-0.08M +- 0.05 and -0.05M +- 0.04). The 10-seed curves
  are flat (slope 0.00M +- 0.01M per 100 iterations). Both learned to flap
  less: mean gate chance fell from 0.64 to 0.22 (body 1) and from 0.72 to 0.31
  (body 2). That did not turn into more energy.

Caveats:

- 10 held-out seeds is too few. On body 2 the 10-seed baselines rank
  always-flap above never-flap (0.68M vs 0.50M), and the 40-seed evaluation
  reverses that (0.51M vs 0.64M). Read the curves as rough.
- Sigma fell from 0.15 to ~0.10-0.12 and then held. The fall is about what
  CSA does at the start anyway (ps starts at zero), so selection showed no
  steady direction.
- Body 0 has attackChildren set, so clones may eat one another. Energy eaten
  from a lineage member counts as gathered.
