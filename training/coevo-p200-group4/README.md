# coevo-p200-group4: bodies and brains evolved together, four to a tank

`npm run coevolve -- --run p200-group4 --minutes 145 --workers 20 --group 4
--companions 3 --previous training/coevo-p200/champion.json`
(tools/coevolve.cjs, src/forage/coevolve.ts). The same as
[coevo-p200](../coevo-p200/README.md) except that creatures shared their
world while evolving. Read that README first; only the differences are
spelled out here.

## Set-up

Identical to coevo-p200: population 200, 40 parents, 4 elite, 2 world seeds
per generation (500001 + 2g, 500002 + 2g), 20,000 ticks, fitness = the
individual's own energy eaten (mean over the 2 seeds), the same individual
(body genome + 905-weight layer-norm brain + its own sigma), the same
crossover and mutation, sigma0 0.05, breeding seed 1, the same plateau stop
rule, 145-minute cap, 20 workers. Generation 0 is the same 200 individuals as
in coevo-p200 (same seed, same draws).

What changed:

- **Tanks of 4.** Every generation the population is shuffled (Fisher-Yates,
  drawn from the breeding stream just before scoring) and dealt into 50
  groups of 4 (coevolve.ts `groupsOf` / `groupJobs`). Each group shares one
  world per seed, the same 2 seeds for every group; each individual plays
  exactly once per seed. Regrouped every generation. The food supply per
  world is unchanged (5 patches x 24 pellets, same regrowth), so the four
  compete for the same pellets. They do not touch or eat each other; their
  eyes see each other's parts.
- **Placement.** The first creature of a world goes where it would alone
  (the world's first random draw); each of the others is drawn from the
  world's stream the usual way, redrawn (up to 200 times) until it is at
  least 250 units from every creature already placed (the longest eye
  reaches 220, so nobody starts in sight of anyone). world.ts `add(...,
  apart)`; with apart 0 nothing changes for existing worlds.
- **Held-out tracking (every 10 generations).** The generation's best, as
  the focal creature (placed first), on the 20 held-out seeds (700001..)
  with 3 companions per seed drawn at random, without replacement, from the
  rest of its own generation (a stream of its own, so breeding is not
  disturbed). So this score is against the population of the day and not
  comparable over the run. The same best is then scored **alone** on the
  same seeds, which is comparable over the run and with coevo-p200's
  held-out column.
  (The first plan was 3 fixed companions, the forager body with the trained
  brain; the owner judged that wrong before the run started, so companions
  were drawn from the evolved population instead, both here and in the final
  evaluation.)
- **Finalists.** The best 20 of the last generation were re-ranked on the
  held-out seeds, all facing the same 3 companions per seed, drawn from the
  last generation outside the 20.
- **Final evaluation (40 fresh seeds, 710001..).** For every seed, 3 distinct
  companions drawn at random (seeded, without replacement) from the last
  generation, leaving out the champion. Every contender (new champion,
  previous solo-evolved champion, forager + trained brain, forager + script)
  is the focal creature with the same 3 companions on the same seed. Then
  the same four contenders alone on the same seeds, and the top 4 together
  in one tank.
- **References.** At the start, the two references and the previous
  champion were scored alone on the held-out seeds (they reproduce
  coevo-p200's numbers exactly: 7,872, 8,750 and 13,026).
- **New columns.** curve.csv: `heldout_companions_eaten`,
  `heldout_alone_mean / stderr / survivors`. body-stats.csv: `plans` (number
  of distinct body plans: symmetry plus count of each part type) and
  `top_plan_share` (the commonest plan's share).

## Files

As in coevo-p200 (curve.csv / curve.json, body-stats.csv, references.json,
checkpoints/ every 25 generations, champion.json, top6.json,
final-evaluation.json, coevolve.log, done.json). population.json (the last
generation, 3.7 MB) is left out of git (gitignored). curve.json is 3.9 MB
here because the run went to 3,538 generations. The top 4 are bundled for
the forage page as src/forage/evolved-group4-top4.json ("Evolved champion
(tank of 4)", alone; "Evolved top 4, same tank", placed 250 apart as in
training).

## Results

**A null result: evolution in tanks got stuck at a far lower level than
alone and never found a creature that could live.** Not one creature, in any
of the ~1.4 million training episodes, lived through 20,000 ticks.

Stopped by the plateau rule after 3,538 generations (0..3537) and 65.5 min
(the 20-generation mean of the population mean had not risen 2% since
generation 1744). 1.0 s per generation on average (0.6-1.7 s): everyone
starved within ~700-1,400 ticks, so episodes were short. coevo-p200 needed
7.9 s per generation.

Fitness, averaged over windows (held-out: the generation's best on the 20
held-out seeds, every 10 generations; "tank" with 3 companions from its
generation, "alone" by itself; nobody survived any held-out episode either):

| generations | best | mean | median | survivors / 200 | held-out tank | companions ate | held-out alone | sigma | mean ticks lived |
|---|---|---|---|---|---|---|---|---|---|
| 0 | 135 | 4 | 0 | 0 | 95 | 19 | 95 | 0.050 | |
| 0-49 | 546 | 146 | 128 | 0 | 208 | 119 | 205 | 0.055 | 1,407 |
| 50-99 | 667 | 230 | 207 | 0 | 217 | 232 | 236 | 0.034 | 836 |
| 100-199 | 1,159 | 265 | 221 | 0 | 290 | 262 | 370 | 0.028 | 1,062 |
| 200-499 | 1,290 | 303 | 252 | 0 | 350 | 268 | 465 | 0.020 | 990 |
| 500-999 | 1,157 | 320 | 269 | 0 | 356 | 294 | 469 | 0.041 | 909 |
| 1000-1499 | 1,255 | 330 | 279 | 0 | 380 | 298 | 486 | 0.123 | 931 |
| 1500-1999 | 1,120 | 343 | 290 | 0 | 375 | 323 | 502 | 0.108 | 799 |
| 2000-2499 | 1,150 | 337 | 294 | 0 | 371 | 320 | 479 | 0.154 | 834 |
| 2500-2999 | 1,047 | 324 | 289 | 0 | 332 | 321 | 416 | 0.082 | 785 |
| 3000-3537 | 812 | 322 | 299 | 0 | 312 | 342 | 372 | 0.022 | 788 |

For comparison, coevo-p200 (alone) at generations 50-99 had best 2,751, mean
480 and held-out 1,011; by 300-349 the mean was 3,740 with 38 survivors;
its held-out best reached ~11,000-12,000. Here the population mean rose from
~150 to ~330 in the first ~300 generations and then stayed at 300-370 for
3,000 more. The single best held-out scores were 549 in the tank (generation
2660) and 753 alone (generation 2010). Sigma wandered up to ~0.19 between
generations ~1,200 and ~2,300 and came back to ~0.02 (in coevo-p200 it
settled at 0.015-0.022).

Effect of the tank on the scores, separately from evolution: in generation
519, the 200 individuals scored alone on that generation's two seeds ate 371
on average against 171 in their tanks; tank fitness and solo score
correlated only weakly (r = 0.27), though the 40 parents were better alone
than the rest (443 against 352). So sharing a tank roughly halved what these
short-lived creatures ate and made the ranking much noisier.

### How the bodies changed

| generation | parts | tokens | with fin | with eye | with mouth | with shield | fins | eyes | mouths | shields | none / bilateral / radial | plans | top plan |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 0 | 7.5 | 24.3 | 78% | 64% | 44% | 74% | 2.4 | 1.8 | 1.0 | 2.3 | 26 / 48 / 25% | 175 | 2% |
| 10 | 12.4 | 18.8 | 99% | 28% | 100% | 90% | 3.0 | 0.6 | 6.1 | 2.7 | 0 / 100 / 0% | 43 | 16% |
| 20 | 12.1 | 13.6 | 98% | 4% | 100% | 80% | 2.9 | 0.1 | 6.9 | 2.2 | 0 / 99 / 0% | 33 | 36% |
| 50 | 17.8 | 20.1 | 100% | 8% | 100% | 83% | 5.0 | 0.1 | 11.1 | 1.6 | 0 / 100 / 0% | 35 | 20% |
| 100 | 19.1 | 21.9 | 100% | 14% | 100% | 100% | 5.1 | 0.2 | 10.7 | 3.1 | 0 / 100 / 0% | 41 | 20% |
| 300 | 16.9 | 18.0 | 100% | 1% | 100% | 91% | 3.0 | 0.0 | 12.9 | 1.1 | 1 / 99 / 0% | 22 | 68% |
| 500 | 22.4 | 34.9 | 100% | 94% | 100% | 100% | 4.9 | 1.3 | 14.2 | 2.0 | 2 / 98 / 0% | 34 | 35% |
| 800 | 23.3 | 36.5 | 100% | 100% | 100% | 96% | 6.2 | 1.4 | 14.8 | 1.0 | 0 / 100 / 0% | 22 | 56% |
| 3537 | 23.6 | 26.6 | 100% | 19% | 100% | 7% | 5.8 | 0.2 | 17.6 | 0.1 | 0 / 100 / 0% | 23 | 63% |

Diversity collapsed even faster than in coevo-p200: by generation 7 every
body was bilateral (in coevo-p200 one asymmetric lineage took over by ~50).
From then on the plan was big, bilateral and mouth-heavy: total part length
94 -> 291 by generation 50 and ~400 at the end, upkeep 0.19 -> 0.60 -> 0.83
per tick (coevo-p200's bodies: 100-175 long, 0.21-0.34). Eyes were lost
almost at once (64% of bodies at generation 0, 4% at 20) and mostly stayed
lost: eyed bodies took over again from ~generation 396 to ~1214 and briefly
later (2323-2584 and a few flickers), but neither eyed nor blind spells
changed the scores. The population held 15-55 distinct plans throughout,
the commonest one usually 20-80% of it.

**The final champion** (#693374, born in the last generation, rank 1 there
and 1st of the 20 finalists on the held-out seeds at 329): bilateral,
24 parts: 6 fins, 18 mouths, no eye, no shield. Total length 425, mass 429,
upkeep 0.882 per tick (coevo-p200's champion 0.344, the forager 0.208). Two
long chains of six mouths fan out forward-left and forward-right from the
hub, tips ~175 units apart, with short mouth stubs and two fins on each side
near the hub. All six fins are at full thrust all the time (a blind brain
with nothing to react to), so it costs ~1.26 per tick, and it creeps
backward (mean velocity at 161 degrees in its own frame, 0.9 units per tick)
in a nearly straight line (turning on under 8% of ticks), dragging the two
mouth chains behind it like a trawl net, until its 500
starting energy plus what it ate runs out at ~700 ticks. It is a sweeper
that lives fast and dies, the opposite of a forager. The top 6 are all the
same plan (24 parts: 6 fins, 18 mouths), from the last generation, within 8
of each other on the held-out seeds.

How it differs from coevo-p200's champion (asymmetric, 13 parts: 5 fins,
1 eye, 7 mouths, a left-circling swimmer at ~2 units per tick that lives
through 30 of 40 final worlds): bilateral instead of asymmetric, no eye,
nearly twice the parts, 2.5 times the mouths, 2.6 times the upkeep, slow,
straight and short-lived.

### Final evaluation (40 fresh seeds x 20,000 ticks)

In a tank: each contender is the focal creature with the same 3 companions
per seed (drawn from the last generation, never the champion; 90 different
individuals over the 40 seeds, mostly the same kind of short-lived sweeper):

| contender | eaten mean +- se | median | survivors | ticks lived | right % | left % | companions ate | champion minus this (champion more) |
|---|---|---|---|---|---|---|---|---|
| new champion (tank-evolved) | 385 +- 49 | 390 | 0/40 | 705 | 1.5 | 6.6 | 362 | |
| previous champion (solo-evolved) | 9,752 +- 1,013 | 13,380 | 25/40 | 14,159 | 4.8 | 83.4 | 358 | -9,367 +- 1,003 (4/40) |
| forager body + trained brain | 7,253 +- 280 | 7,650 | 38/40 | 19,105 | 36.5 | 43.4 | 380 | -6,868 +- 295 (2/40) |
| forager body + script | 8,029 +- 236 | 8,340 | 39/40 | 19,550 | 42.7 | 44.0 | 376 | -7,644 +- 244 (1/40) |

Alone, the same 40 seeds:

| contender | eaten mean +- se | median | survivors | ticks lived | champion minus this (champion more) |
|---|---|---|---|---|---|
| new champion | 406 +- 51 | 390 | 0/40 | 722 | |
| previous champion | 11,249 +- 889 | 13,980 | 30/40 | 16,036 | -10,844 +- 876 (2/40) |
| forager body + trained brain | 7,885 +- 93 | 7,860 | 40/40 | 20,000 | -7,479 +- 103 (0/40) |
| forager body + script | 8,390 +- 96 | 8,400 | 40/40 | 20,000 | -7,984 +- 105 (0/40) |

(The alone rows for the previous champion and the references are exactly
coevo-p200's final-evaluation numbers: same seeds, same creatures.)

The top 4 together in one tank: 375, 407, 456 and 301 each (+- 43-60), total
1,538 +- 94; all four starved on all 40 seeds.

What the tank costs: the companions here are sweepers that eat ~360 each and
live ~700-1,000 ticks (the last generation's mean), so after that the focal
creature is effectively alone; this is a mild test of competition. Even
so, the previous champion ate 13% less in the tank than alone (9,752 against
11,249) and starved on 15 seeds instead of 10; the trained brain 8% less
(two starved), the script 4% less (one starved). The new champion ate about
the same either way (385 against 406).

### Caveats and surprises

- The surprise is the size of the failure: the solo-evolved champion, put
  into this run's own tanks with this run's own creatures, out-eats the
  tank-evolved champion 25-fold. So the tank does not favour sweepers over
  foragers; evolution just never found a forager. It lost eyes within ~20
  generations and settled on blind sweepers, and 3,500 generations did not
  get it out. Why is not established. Two things measured here fit: sharing
  a tank halved what early, short-lived creatures ate, and it made the
  ranking much noisier (tank fitness against solo score r = 0.27 in
  generation 519); a weaker, noisier signal for things like eyes that only
  pay with a brain that uses them, against mouths that pay at once, may be
  enough. That is a guess.
- One run, one breeding seed. coevo-p200 might also have fallen into a
  blind-sweeper trap with another seed; the two runs share generation 0, and
  coevo-p200 had kept eyes (100% of bodies by generation 50).
- Fitness is energy eaten, not energy kept, as before; that is what made a
  fast-burning sweeper worth being.
- With such short episodes the run was cheap (65 min) and the plateau rule
  stopped it, not the time cap.
- On the page, "Evolved champion (tank of 4)" and "Evolved top 4, same tank"
  show the sweepers; expect them to starve within ~1,000 ticks on any seed.
