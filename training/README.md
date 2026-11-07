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

# Forage brain training runs (CMA-ES)

Results of `npm run train-forage` (tools/train-forage.cjs, worker
tools/forage-worker.cjs): CMA-ES over the 857 weights (905 with layer
norm) of a forage creature's transformer brain (src/forage/brain.ts, width
8), driving the fixed hand-designed forager body (src/forage/forager.ts) in
place of its script.
`npm run evaluate-forage -- --run NAME` re-runs a run's final evaluation.

## Set-up

- Episode: the forager body alone in a fresh forage world (seeded), placed
  where the world puts it, 20,000 ticks or until it starves (starving on).
  Fitness: total energy eaten. Common random numbers: all 40 samples of an
  iteration run the same world seed (300000 + iteration).
- Brain: one token per part, eye ray and the global row (29 tokens for this
  body), thinks every tick, fin thrust = sigmoid(head output). Starting mean:
  the random brain of seed 1. lambda = 40, 20 worker threads.
- Curve: the mean brain every 10 iterations on 20 held-out seeds
  (700001..700020). Final: 40 fresh seeds (710001..710040), with the
  baselines on the same seeds (the script is a yardstick only).
- Cost: the forward pass is ~29 us per tick (sim alone ~1 us), so a full
  20,000-tick episode is ~0.6 s. An iteration took 0.2-0.4 s while every
  sample starved by ~2,000-3,000 ticks and 1.5-2.7 s once most survived, plus
  ~1 s every ~4 iterations for CMA-ES's eigendecomposition (n = 857).

## Runs (November 2026)

- `forage-d8/`: sense gain 1 (the rows as encodeTokens writes them),
  sigma0 0.2. Stopped after 26 min (2,821 iterations): the held-out curve rose
  from ~40 to ~530 by iteration 1,000 and then stayed at 530-630. The brain
  it found is blind: three fins at full thrust and one at 0.1, a fixed
  circling gait whose fin outputs do not change at all when a pellet comes
  into view (saturated sigmoids). Probing the starting brain showed why: a
  pellet seen by one ray moves a fin's output by ~0.007 (sigmoid input),
  because a fin's token hears of it only as 1 of 29 tokens averaged by
  attention. Fitness noise was also large: over perturbations of the mean,
  the rank correlation of eaten energy between two different seeds was 0.22
  (0.41 with 8 seeds each).
- `forage-d8-gain10/`: the one fix. Same seeds and start, but with sense gain
  10 (each ray's hit-class one-hot and nearness multiplied by 10 at the
  brain's input), which raises that starting sensitivity ~18-fold (0.126).
  60 min, 3,930 iterations, sigma 0.2 -> 0.093. Held-out mean per 500
  iterations: 156, 254, 413, 902, 1192, 1938, 2901, 4177; survivors appeared
  after ~2,700 iterations (0 -> 14/20 by the end). Still rising when its time
  ran out.
- `forage-d8-gain10-cont/`: the same run continued for 24 min (740 iterations)
  from its final mean, sigma0 0.1 (CMA-ES restarted: fresh paths, sampling
  seed 2; the training seeds 300001.. repeat). Held-out mean per 200
  iterations: 5276, 5327, 5861, 5897; sigma 0.1 -> 0.058. This mean was the
  first bundled for the forage page; it was continued twice more, 90 min each
  with 2 world seeds per sample (`forage-d8-gain10-cont2/`, `-cont3/`), and
  the cont3 mean (7,700 +- 86 on the 40 final seeds, 40/40 survive) was
  the bundled brain until the continued layer-norm brain replaced it (see
  below); it is still on the page as a Show option
  (src/forage/trained-brain-gain10.json).

Final evaluation, 40 fresh seeds x 20,000 ticks (final-evaluation.json):

| controller | eaten mean +- se | survivors | ticks lived | wall % of ticks | touches / 10k ticks |
|---|---|---|---|---|---|
| brain, gain 1 (forage-d8) | 500 +- 49 | 0/40 | 3,186 | 1.8 | 5.9 |
| brain, gain 10 (forage-d8-gain10) | 4,761 +- 300 | 29/40 | 17,144 | 0.0 | 0.1 |
| brain, gain 10 continued | 5,681 +- 274 | 34/40 | 18,321 | 0.0 | 0.1 |
| scripted forager (yardstick) | 8,390 +- 96 | 40/40 | 20,000 | 0.0 | 0.0 |
| no thrust | 2 +- 1 | 0/40 | 2,417 | 0.0 | 0.0 |
| constant thrust | 29 +- 7 | 0/40 | 1,614 | 53.2 | 19.7 |
| random thrust | 65 +- 12 | 0/40 | 2,119 | 3.9 | 14.9 |

Paired on the same seeds: the continued brain ate more than every baseline on
40/40 seeds and more than the script on 1/40 (script minus brain 2,708 +-
306); continuing added 920 +- 417 over the 60-minute mean (more on 31/40).

What the trained brain does (the continued mean, probed with starving off):
it always turns left. The right-hand drive fin stays at ~1.0; the left-hand
drive fin sets the turn rate, ~0.76 with nothing in sight or a pellet to the
right (gentle left arc), ~0.55 with a pellet ahead or to the left (tighter),
~0.25 with a wall near ahead (turn hard left, -1.4 degrees per tick). The
forward-pointing fins are almost unused. So it sweeps food patches in
left-hand loops and turns away from walls by sight: over 10 x 20,000 ticks it
touched a wall for 0.02% of ticks (15 touches); it eats ~300 per 1,000 ticks
against the script's ~430. It never learned to turn right.

Caveats: the 20-seed held-out curve was used to decide when to stop and to
continue; the 40 final seeds were used for nothing else. Only one fix was
tried, against one start and one CMA-ES seed per setting.

### Layer norm instead of the sense gain (`forage-d8-ln/`)

The brain got the standard pre-LN transformer block (brain.ts, `layerNorm`):
x = x + mix(attention(norm1(x))), x = x + FFN(norm2(x)), memory =
tanh(norm3(x)), each norm over a token's 8 numbers with its own gain and bias
(48 more weights, 905 in all; ~3% more time per tick, ~32 us). The sense gain
is 1. Old brains (no `layerNorm` in their file) run exactly as before.

Starting sensitivity, probed as above (a pellet at nearness 0.5 on one ray
of a fresh brain, change in a fin's sigmoid input; mean over the 18 rays and
4 fins), median over 40 random brains (10th-90th percentile): old brain at
gain 1 0.004 (0.001-0.008), old brain at gain 10 0.026 (0.005-0.11), layer
norm at gain 1 0.011 (0.002-0.03). So layer norm alone gives a fresh brain
~2.5x the eyesight of the old gain-1 brain, but less than gain 10. Plain
pre-LN was enough; the raw input rows were not normalised.

The run copied forage-d8-gain10's set-up (start seed 1, sigma0 0.2, 1 world
seed per sample, 20 workers) for 110 min, 3,290 iterations (sigma 0.2 ->
0.12). Held-out mean (20 seeds), by iterations and by minutes:

| iterations | gain 10 | layer norm |
|---|---|---|
| 1-500 | 160 | 1,659 |
| 501-1,000 | 254 | 4,953 |
| 1,001-1,500 | 420 | 5,264 |
| 1,501-2,000 | 911 | 5,188 |
| 2,001-2,500 | 1,210 | 5,324 |
| 2,501-3,000 | 1,927 | 5,316 |
| 3,001-3,500 | 2,950 | 5,445 |
| 3,501-3,930 | 4,186 | - |

| minutes | gain 10 | layer norm |
|---|---|---|
| 0-10 | 211 | 1,954 |
| 10-20 | 680 | 4,955 |
| 20-30 | 1,246 | 5,069 |
| 30-40 | 1,931 | 5,253 |
| 40-50 | 3,448 | 5,372 |
| 50-60 | 4,161 | 5,083 |
| 60-110 | (stopped at 5,046) | 5,250-5,720 |

Layer norm learned to forage far sooner in iterations: survivors appeared by
iteration ~300 (gain 10: ~2,700). Its iterations cost more once its samples
lived (2-3 s against 0.3 s), so by the clock the lead is ~40 min, and by
60 min the two are level at ~5,000. After iteration ~1,000 it rose only
slowly (about +400 over the last 2,300 iterations).

Final evaluation, 40 fresh seeds x 20,000 ticks; "right" and "left" are the
shares of ticks lived spinning faster than 0.002 rad/tick that way:

| controller | eaten mean +- se | survivors | ticks lived | right % | left % |
|---|---|---|---|---|---|
| layer norm, gain 1 (forage-d8-ln, 110 min) | 5,718 +- 358 | 35/40 | 17,734 | 37.5 | 59.6 |
| gain 10, bundled (forage-d8-gain10-cont3) | 7,700 +- 86 | 40/40 | 20,000 | 10.8 | 65.8 |
| scripted forager (yardstick) | 8,390 +- 96 | 40/40 | 20,000 | 43.7 | 43.2 |
| no thrust | 2 +- 1 | 0/40 | 2,417 | 0.0 | 0.0 |
| constant thrust | 29 +- 7 | 0/40 | 1,614 | 5.7 | 4.3 |
| random thrust | 65 +- 12 | 0/40 | 2,119 | 45.3 | 43.3 |

Paired: the layer-norm brain ate more than every baseline on 35/40 seeds,
less than the bundled gain-10 brain by 1,982 +- 353 (more on 3/40), and less
than the script by 2,672 +- 362. It is about where the gain-10 lineage was
after 84 min (forage-d8-gain10-cont, 5,681 +- 274). The bundled brain has
had ~4.4 h of training (the last 3 h with 2 seeds per sample) to its 110 min,
so this is not a like-for-like final comparison, but it is not as good as
the bundled brain, which stayed the page's default.

Turning, over 10 of those seeds (710001..710010): it turns right on 37% of
ticks and left on 60% (the bundled gain-10 brain: 10% and 67%; the 60-min
gain-10 mean: 1% and 85%). It does turn both ways, though it still favours
left; on one of the 10 seeds it circled left all the time and starved.

### Layer norm continued (`forage-d8-ln-cont/`, `-cont2/`)

The forage-d8-ln mean was continued in two sessions like the gain-10 brain's
last two: 2 world seeds per sample, 12 workers, CMA-ES restarted each time
from the previous mean (fresh paths; the training seeds 300001.. repeat).

- `forage-d8-ln-cont/`: sigma0 0.08 (sampling seed 2), 100 min, 819
  iterations, sigma 0.08 -> 0.055. Held-out mean per 100 iterations: 5,820,
  5,783, 5,936, 6,992, 7,213, 7,335, 7,461, 7,583 (the last 19: 7,642), all
  20 surviving from iteration ~600. It was flat for ~40 min and then rose by
  ~1,700 within ~200 iterations. Turning on the held-out seeds went from 38%
  right / 59% left to 38% / 40%.
- `forage-d8-ln-cont2/`: from that mean, sigma0 0.05 (seed 3), 65 min, 524
  iterations, sigma 0.05 -> 0.036. Held-out 7,401 at the start, ~7,750
  after 10 iterations, then flat at 7,730-7,860 per 100 iterations.

In all the layer-norm lineage has had 275 min (~4.6 h) of training, about
what the gain-10 brain had (~4.4 h).

Final evaluation, 40 fresh seeds x 20,000 ticks:

| controller | eaten mean +- se | survivors | wall % | touches / 10k ticks | right % | left % |
|---|---|---|---|---|---|---|
| layer norm, 110 min (forage-d8-ln) | 5,718 +- 358 | 35/40 | 0.0 | 0.3 | 37.5 | 59.6 |
| layer norm, +100 min (forage-d8-ln-cont) | 7,451 +- 101 | 40/40 | 0.5 | 5.0 | 37.5 | 36.0 |
| layer norm, +165 min (forage-d8-ln-cont2) | 7,885 +- 93 | 40/40 | 0.1 | 1.6 | 38.2 | 41.6 |
| gain 10 (forage-d8-gain10-cont3) | 7,700 +- 86 | 40/40 | 0.0 | 0.1 | 10.8 | 65.8 |
| scripted forager (yardstick) | 8,390 +- 96 | 40/40 | 0.0 | 0.0 | 43.7 | 43.2 |

Paired on the same seeds, the cont2 mean ate 185 +- 107 more than the
gain-10 brain (more on 22/40 seeds) and 505 +- 124 less than the script
(more on 8/40); the cont mean ate 249 +- 99 less than the gain-10 brain. So
after about the same training time the layer-norm brain is at least as good
as the gain-10 one (the gap is 1.7 standard errors, not decisive), and it is
now the page's default trained brain (src/forage/trained-brain.json); the
gain-10 brain stays a Show option.

It turns right about as often as left (38% / 42% of ticks), but its search
is still left-handed: 82% of the times food comes into view after none, it
is on its left, and it reaches food first seen on its right more slowly
(78% bitten within 200 ticks, median 158 ticks, against 88% and 81 ticks on
its left). Why trained forage brains lean left at all is the subject of
training/turn-bias-study.md.

# Bodies and brains evolved together (`coevo-*`)

`npm run coevolve -- --run NAME [--minutes 150] [--workers 20] ...`
(tools/coevolve.cjs, worker tools/coevolve-worker.cjs, individuals and
breeding in src/forage/coevolve.ts). No fixed body and no shared brain: each
individual is a random forage body genome with its own random layer-norm
brain (905 weights for any body), evolved by a generational GA in a
food-only world: 200 individuals, each scored alone for 20,000 ticks on the
generation's 2 world seeds (energy eaten), the best 40 are parents, the best
4 kept unchanged, children by body crossover + mutation (genome.ts) and brain
crossover by whole rows / bias vectors + self-adaptive Gaussian noise. See
`coevo-p200/README.md` for the full set-up, files and results.

`coevo-p200/` (November 2026, 788 generations, 104 min, stopped on a
plateau): one asymmetric lineage took over within ~50 generations; the final
champion is a 13-part body (5 fins, 1 eye, 7 mouths, no shields) that swims
sideways in left-hand loops at ~2 units per tick. On the 40 final seeds
(710001..710040) it ate 11,249 +- 889 against 7,885 +- 93 for the forager
body with the trained brain and 8,390 +- 96 with the script (champion more
on 30/40 seeds against each), but it survived on only 30/40 (the references
40/40): it eats ~1.8x as much per tick as they do and spends ~2.2x as much.
It and the rest of the top 6 are on the forage page ("Evolved champion",
"Evolved top 6").

`coevo-archive-solo/` and `coevo-archive-group4/` (November 2026): the same
start bred from a champions list instead (`--breeding archive`: the best 50
ever seen, re-scored every generation with running averages; babies from
parents picked by rank, crossover half the time, exactly one body change
half the time, brain noise half the time). Before the runs, from
coevo-p200's last population, babies kept 76% of their parents' score on the
parents' own seeds (old breeding 60%) and 94% on fresh seeds (old 84%).
Both runs fell short: the list was replaced mostly according to how easy
each generation's seeds were, so members stayed a median of 2-3 scorings.
Alone: plateau after 925 generations, champion 771 +- 264 eaten on the 40
final seeds (2/40 survived; coevo-p200's champion 11,249). Tanks of 4: cap
after 425 generations, still rising, champion 2,363 +- 403 in a tank (12/40)
and 3,269 +- 438 alone (19/40), against coevo-p200-group4's 385 and 406. See
their READMEs.
