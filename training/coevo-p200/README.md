# coevo-p200: bodies and brains evolved together from a random start

`npm run coevolve -- --run p200 --minutes 145 --workers 20` (tools/coevolve.cjs,
src/forage/coevolve.ts). Food-only forage world, one creature per episode.

## Set-up

- Individual: a forage body genome (genome.ts) plus its own brain (brain.ts,
  width 8, layer norm, sense gain 1, thinks every tick; 905 weights whatever
  the body) plus its own brain mutation step sigma.
- Generation 0: 200 random body genomes (randomGenome, nothing filtered) each
  with a fresh random brain (randomBrainWeights), sigma 0.05. Breeding seed 1.
- Scoring: each individual alone in a fresh world for 20,000 ticks (or until
  it starves); fitness = energy eaten, mean over 2 world seeds. Every
  individual of a generation runs the same 2 seeds; generation g runs
  500001 + 2g and 500002 + 2g (disjoint from the held-out 700001..700020 and
  the final 710001..710040).
- Selection: the best 40 are parents; the best 4 go on unchanged and are
  scored again on the next seeds. The other 196 are children of two different
  parents drawn uniformly from the 40. Body: genome.ts crossover (whole arms)
  then mutate (DEFAULT_MUTATION). Brain: each weight-matrix row, bias vector
  and layer-norm gain / bias vector from either parent 50/50, then Gaussian
  noise on every weight with the child's sigma. Sigma is self-adaptive: the
  geometric mean of the parents' sigmas times exp(0.2 N(0,1)), kept in
  0.01..0.3.
- Every 10 generations the generation's best was scored on the 20 held-out
  seeds; every 25 it was saved to checkpoints/. Stopping: 145 min, or a
  plateau (the 20-generation mean of the population's mean fitness not 2%
  above its best for 150 generations and 30 minutes).
- End: the best 20 of the last generation were scored on the 20 held-out
  seeds and re-ranked by that; the best is the final champion (champion.json),
  the best six are in top6.json (bundled for the forage page as
  src/forage/evolved-top6.json). The champion, the rest of the top 6 and the
  two reference points (the hand-designed forager body with the trained
  layer-norm brain, src/forage/trained-brain.json, and with its script) were
  then scored on the 40 final seeds.

## Files

- `curve.csv` / `curve.json`: every generation: best / mean / median fitness,
  mean of the 40 parents, survivors (individuals that lived through both
  seeds), mean ticks lived, sigma mean / median, the best individual's body,
  seconds; every 10th also the held-out score of that best (mean, se,
  survivors, turning split). curve.json has the full body statistics too.
- `body-stats.csv`: per generation, the population's mean part count, tokens,
  total length and upkeep; share of bodies with at least one fin / eye /
  mouth / shield; mean count of each part type; share of each symmetry.
- `references.json`: the two reference points on the 20 held-out seeds.
- `checkpoints/gen-NNNN.json`: the generation's best every 25 generations
  (genome, brain weights, brain options, sigma, fitness, held-out score).
- `population.json`: the last generation, ranked, with fitness (3.8 MB).
- `champion.json`, `top6.json`, `final-evaluation.json`, `coevolve.log`,
  `done.json` (written last).

## Results

Stopped by the plateau rule after 788 generations (generations 0..787) and
104 min of wall time (the population mean had not risen 2% since generation
632). Time per generation, 20 workers on 24 cores: 1.8 s while everything
starved within a few thousand ticks (generations 0-49), 4-5 s by generation
200, 10-12 s from generation 500 on (more survivors, longer episodes); 7.9 s
on average.

Fitness, averaged over 50-generation windows (held-out: the generation's
best on the 20 held-out seeds, every 10 generations):

| generations | best | mean | median | survivors / 200 | held-out best | held-out live / 20 | sigma |
|---|---|---|---|---|---|---|---|
| 0 (alone) | 165 | 6 | 0 | 0 | 119 | 0 | 0.050 |
| 0-49 | 1,059 | 201 | 159 | 0 | 365 | 0 | 0.055 |
| 50-99 | 2,751 | 480 | 394 | 0 | 1,011 | 0 | 0.068 |
| 100-149 | 5,132 | 766 | 500 | 0 | 2,121 | 3.0 | 0.056 |
| 150-199 | 7,692 | 1,375 | 811 | 4 | 2,927 | 3.8 | 0.038 |
| 200-249 | 7,378 | 1,584 | 1,001 | 5 | 3,788 | 7.6 | 0.031 |
| 250-299 | 8,452 | 2,572 | 2,141 | 20 | 4,683 | 10.0 | 0.024 |
| 300-349 | 9,721 | 3,740 | 3,746 | 38 | 5,734 | 12.8 | 0.017 |
| 350-399 | 10,183 | 4,331 | 4,463 | 47 | 7,257 | 14.6 | 0.016 |
| 400-449 | 10,774 | 5,048 | 5,332 | 55 | 7,715 | 14.4 | 0.017 |
| 450-499 | 12,400 | 6,005 | 6,441 | 60 | 9,609 | 16.0 | 0.016 |
| 500-549 | 14,629 | 6,960 | 7,412 | 47 | 11,078 | 13.8 | 0.015 |
| 550-599 | 14,678 | 7,095 | 7,526 | 42 | 9,858 | 11.2 | 0.015 |
| 600-649 | 14,827 | 7,691 | 8,117 | 54 | 11,737 | 15.2 | 0.016 |
| 650-699 | 14,874 | 8,206 | 8,921 | 67 | 11,432 | 15.2 | 0.020 |
| 700-749 | 15,207 | 7,751 | 8,180 | 54 | 11,836 | 14.6 | 0.022 |
| 750-787 | 15,066 | 7,437 | 8,132 | 49 | 11,763 | 14.2 | 0.021 |

References on the same 20 held-out seeds: forager body + trained brain 7,872
+- 80 (20/20 live), forager body + script 8,750 +- 162 (20/20). The
generation's best first beat the trained brain on the held-out seeds at
generation 340 (7,985) and the script at 430 (8,909), and has scored
~11,000-12,000 there since ~500. One generation's fitness
depends a lot on its two seeds (the mean jumps between ~4,000 and ~10,000
from one generation to the next late in the run), so read single rows as
noisy.

Sigma rose a little at first (0.05 -> ~0.07 by generation 60), then fell to
~0.015 by generation 350 and stayed at 0.015-0.022; it never reached its
floor of 0.01.

### How the bodies changed

| generation | parts | tokens | with fin | with eye | with mouth | with shield | fins | eyes | mouths | shields | none / bilateral / radial |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 0 | 7.5 | 24.3 | 78% | 65% | 44% | 74% | 2.4 | 1.8 | 1.0 | 2.3 | 27 / 49 / 25% |
| 50 | 8.7 | 21.7 | 100% | 100% | 100% | 2% | 3.2 | 1.3 | 4.1 | 0.0 | 99 / 0.5 / 0.5% |
| 200 | 9.0 | 20.1 | 100% | 100% | 100% | 2% | 3.0 | 1.1 | 4.9 | 0.0 | 100 / 0 / 0% |
| 450 | 9.4 | 19.5 | 100% | 100% | 100% | 7% | 3.0 | 1.0 | 5.3 | 0.1 | 100 / 0 / 0% |
| 550 | 13.0 | 23.1 | 100% | 100% | 100% | 1% | 6.0 | 1.0 | 6.0 | 0.0 | 100 / 0 / 0% |
| 787 | 13.0 | 23.1 | 100% | 100% | 100% | 6% | 5.0 | 1.0 | 6.9 | 0.1 | 100 / 0 / 0% |

Within ~50 generations one asymmetric ('none') lineage had taken over:
every body had fins, a mouth and an eye, shields were gone, and bilateral and
radial bodies were extinct. From then on the plan stayed one eye, three fins
and four to five mouths until generation ~480, when it grew to five or six
fins and six or seven mouths (total part length 100 -> 175, upkeep 0.21 ->
0.34 per tick), which is when the held-out score jumped from ~8,000 to
~11,000.

The final champion (#154432, born in the last generation; rank 7 there on
its 2 seeds, 1st of the 20 finalists on the held-out seeds at 13,026): no
symmetry, 13 parts: 5 fins, 1 eye, 7 mouths, no shields; total length 175,
mass 184, upkeep 0.344 per tick (the forager body: 0.208). It swims
sideways relative to its genome's "forward": on the 40 final seeds its mean
velocity in its own frame points at -105 degrees (its left), at ~2 units per
tick (the speed limit is 3), turning left. All five fins point to its right
(55 to 123 degrees) and so push it left. A long arm of fins on its right
side trails behind; the eye (18 units) is on a stalk out of its front-left
corner, looking about 60 degrees to the left of where it is going (into its
turn), and a little cluster of mouths sits on the eye's tip and around the
hub at the leading edge, with two more out on the trailing fin arm. Two fins
are held at full thrust all the time; the other three switch between off and
full (mean ~0.6, standard deviation ~0.47).

All six of the top 6 are the same plan (13-14 parts: 5-6 fins, 1 eye,
7 mouths), from the last two generations.

### Final evaluation (40 fresh seeds x 20,000 ticks)

| controller | eaten mean +- se | median | survivors | ticks lived | right % | left % | champion minus this (champion more) |
|---|---|---|---|---|---|---|---|
| evolved champion | 11,249 +- 889 | 13,980 | 30/40 | 16,036 | 4.8 | 83.8 | |
| top 2 | 10,874 +- 811 | 12,780 | 30/40 | 16,609 | 10.2 | 80.2 | 376 +- 677 (24/40) |
| top 3 | 11,144 +- 829 | 13,140 | 32/40 | 16,597 | 4.4 | 87.0 | 106 +- 817 (22/40) |
| top 4 | 10,058 +- 947 | 13,530 | 25/40 | 14,576 | 7.9 | 83.1 | 1,192 +- 811 (19/40) |
| top 5 | 10,253 +- 782 | 12,420 | 29/40 | 16,318 | 5.3 | 72.0 | 997 +- 586 (26/40) |
| top 6 | 9,878 +- 1,001 | 13,620 | 23/40 | 13,829 | 6.8 | 85.8 | 1,372 +- 732 (19/40) |
| forager body + trained brain | 7,885 +- 93 | 7,860 | 40/40 | 20,000 | 38.2 | 41.6 | 3,365 +- 897 (30/40) |
| forager body + script | 8,390 +- 96 | 8,400 | 40/40 | 20,000 | 43.7 | 43.2 | 2,860 +- 886 (30/40) |

The champion eats ~40% more than either reference on average and more on
30/40 seeds, but it starves on 10 of the 40 (the references on none). It is
a high-throughput, high-cost forager: per 1,000 ticks lived it eats 702
(trained brain 394, script 419) and spends 592 (278, 262), so its net gain
per tick lived is the same or lower (110 against 116 and 157). It swims
twice as far (34,700 units against ~16,000). Four of its ten deaths come at
~850 ticks having eaten nothing (no food found before its 500 starting
energy ran out); the other six come after it has eaten 1,290-6,480 and then
had a long dry spell. When it survives it eats 14,346 on average.

It is a left-circler: 84% of ticks turning left, 5% right (the references
turn both ways about equally).

### Caveats and surprises

- Fitness is energy eaten, not energy kept, and survival only matters
  through it, so evolution bought intake with cost: more fins and mouths and
  more thrust, at the price of starving on a quarter of worlds. A fitness
  that rewarded survival or final energy would very likely give a different
  body.
- Diversity collapsed early: one asymmetric lineage owned the population by
  generation ~50, so this is one run of one lineage. Symmetric bodies did not
  get a fair long-run trial. One run, one breeding seed.
- The held-out seeds were used to pick the final champion from the last
  generation (so its held-out score, 13,026, is optimistic); the 40 final
  seeds were used for nothing else.
- Several of the 20 finalists differ by less than a standard error; the top
  6 are within ~1,400 of each other on the final seeds.
- On the forage page the six together in one world mostly starve within a
  few thousand ticks (they compete for the same pellets and each burns
  ~0.6 energy per tick); the champion alone on the page's default seed 1 also
  starves (at ~3,400 ticks); seed 2 shows it doing well.
