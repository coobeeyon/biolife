# coevo-archive-group4: bodies and brains bred from a champions list, four to a tank

`npm run coevolve -- --run archive-group4 --breeding archive --group 4 --fill 1
--companions 3 --minutes 110 --workers 10 --previous training/coevo-p200/champion.json`
(tools/coevolve.cjs, src/forage/coevolve.ts). The tank-of-4 version of
[coevo-archive-solo](../coevo-archive-solo/README.md) (read that first: the
breeding and the heritability check are described there), and the
champions-list version of [coevo-p200-group4](../coevo-p200-group4/README.md)
(tanks, placement 250 apart, held-out tracking with companions from the
generation and then alone, finalists facing common companions, final
evaluation with companions from the last generation and then alone, the top
4 together: all as there).

## Set-up

The same as [coevo-p200](../coevo-p200/README.md) except for how the next
generation is bred: the same individual (body genome + 905-weight
layer-norm brain + its own sigma), the same generation 0 (200 random
individuals, breeding seed 1, the same draws), fitness = the individual's
own energy eaten, mean over 2 world seeds per generation (generation g runs
500001 + 2g and 500002 + 2g), 20,000-tick episodes, held-out tracking every
10 generations on the 20 held-out seeds (700001..), checkpoints every 25,
the same plateau stop rule, the final 40 seeds (710001..). Time cap 110
minutes (both runs side by side, 10 workers each on 24 cores).

What changed (coevolve.ts "Breeding from a champions list", genome.ts
mutateOnce; tools/coevolve.cjs `--breeding archive`):

- **Champions list.** The best 50 individuals ever seen. Generation 0's
  best 50 start it. Every generation all 50 are scored again, on that
  generation's 2 seeds, beside the 200 new babies (250 scored per
  generation), and each keeps a running average of all its scorings. A
  baby enters if its one score beats the worst average on the list
  (strictly; on a tie the member stays); the worst are dropped so the list
  stays at 50.
- **Parents** are drawn from the list by rank: weight 50 for the best
  average down to 1 for the worst (so the best is picked 50/1275 = 3.9% of
  draws, the median ~2%, the worst 0.08%).
- **Crossover** with chance 0.5: two different parents; the body takes
  whole arms from either (genome.ts crossover, unchanged); the brain comes
  whole, with its sigma, from **the parent that gave more of the body's
  grown parts** (the parent chosen for symmetry on a tie), except with
  chance 0.2 the brains are crossed over too (the old unit-by-unit brain
  crossover; sigma the geometric mean). Otherwise one parent, copied.
- **Mutation**, decided separately. Body, chance 0.5: **exactly one
  change**. 4 in 5 of these are a nudge to one length or angle picked
  uniformly from the whole body (an arm's angle, a part's length or a
  part's angle) with **length step 0.6 units and angle step 5 degrees**
  (standard deviations; before: every number nudged with chance 0.25 at
  1.2 units / 8 degrees). 1 in 5 is one structural change instead, picked
  with the old structural rates as relative weights (add part 0.03,
  remove part 0.03, change type 0.03, duplicate arm 0.015, switch symmetry
  0.01, radial copy count 0.01 (radial bodies only), midline flag 0.01
  (bilateral bodies only)); one that would break the part cap or change
  nothing is redrawn. Brain, chance 0.5: sigma times exp(0.2 N(0,1)) within
  0.01..0.3, then N(0, sigma^2) noise on every weight (as before). So a
  quarter of the babies are not mutated at all; half of those were crossed
  over, so an eighth (not a quarter) are exact copies of a parent.
- **The run's best** (held-out tracking, checkpoints, finalists, champion)
  comes from the list: members scored at least 10 times, by running
  average, then newer members. (Without the minimum, a baby that just
  entered on one lucky score could be "best".) The final champion is the
  first of these, **not re-ranked on the held-out seeds**; the best 20 were
  scored on the held-out seeds to confirm it.
- **Plateau rule**: as before, on the mean of all 250 scored per generation
  (20-generation mean not 2% above its best for 150 generations and 30
  minutes).
- **Lineage**: every individual carries its founder, the generation-0
  individual at the head of its line through first parents (for a crossed
  baby, the parent that gave the brain). "Founders" below is how many
  distinct founders the 50 list members have.

Tank-specific:

- Every generation the 250 scored (50 list members and 200 babies; 200 in
  generation 0, so generation 0 is exactly coevo-p200-group4's) are shuffled
  together and dealt into tanks of 4. 250 is not divisible by 4: 62 full
  tanks and one of 2, which is **filled** with 2 others drawn at random from
  the other tanks (coevolve.ts groupJobs with `fill`). They play there once
  more, placed last, and their results there do not count, so everyone
  faces exactly 3 others and is counted exactly once per seed.
- Companions for held-out tracking: from the generation's 250, not the
  list's best itself. Finalists: the list's top 20, facing companions drawn
  from the other 230. Final evaluation: 3 companions per seed drawn from the
  last generation's 250 leaving out the champion (98 different individuals
  over the 40 seeds).

## Results

**Better than coevo-p200-group4 by a wide margin, still well short of the
references; and the champions list misbehaved the same way as in the solo
run.** Stopped by the 110-minute cap after 425 generations (0..424), still
improving; 15.1 s per generation (coevo-p200-group4: 1.0 s, because its
creatures all starved within ~1,000 ticks).

Windows of 50 generations (held-out: the list's best on the 20 held-out
seeds every 10 generations, "tank" with 3 companions from its generation,
"alone" by itself):

| generations | best single score | mean (all scored) | babies mean | list mean average | list best average | survivors / 250 | held-out tank | held-out live / 20 | held-out alone | sigma | entered / generation | list founders | list plans |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 0 | 135 | 4 | 4 | 17 | 135 | 0 | 95 | 0 | 95 | 0.050 | | 50 | 48 |
| 0-49 | 1,505 | 193 | 185 | 639 | 1,514 | 0 | 319 | 0 | 416 | 0.042 | 24.0 | 3.3 | 7.0 |
| 50-99 | 2,198 | 298 | 287 | 1,026 | 2,135 | 0 | 465 | 0 | 591 | 0.034 | 21.3 | 1.0 | 1.5 |
| 100-149 | 4,475 | 677 | 614 | 2,444 | 4,345 | 1 | 1,026 | 1.2 | 1,454 | 0.026 | 23.3 | 1.0 | 1.5 |
| 150-199 | 4,747 | 800 | 721 | 2,953 | 4,813 | 2 | 1,558 | 2.8 | 1,942 | 0.033 | 24.1 | 1.0 | 1.3 |
| 200-249 | 5,263 | 856 | 781 | 3,037 | 5,127 | 2 | 1,604 | 3.6 | 2,226 | 0.030 | 23.7 | 1.0 | 2.3 |
| 250-299 | 5,057 | 983 | 932 | 3,044 | 5,085 | 2 | 2,072 | 5.0 | 2,565 | 0.020 | 28.5 | 1.0 | 2.2 |
| 300-349 | 5,705 | 1,400 | 1,328 | 3,765 | 5,712 | 7 | 2,343 | 6.2 | 3,115 | 0.012 | 28.2 | 1.0 | 1.4 |
| 350-399 | 5,700 | 1,492 | 1,412 | 3,909 | 5,757 | 8 | 2,286 | 5.0 | 3,287 | 0.012 | 27.8 | 1.0 | 1.2 |
| 400-424 | 6,411 | 1,695 | 1,643 | 4,214 | 6,369 | 10 | 3,076 | 8.0 | 3,971 | 0.012 | 28.2 | 1.0 | 1.7 |

coevo-p200-group4 for comparison: its population mean stayed at 300-370 for
3,000 generations, nobody ever lived 20,000 ticks, and its best held-out
scores were 549 in the tank and 753 alone. Here the held-out best alone
passed 1,000 at generation ~100 and reached 4,479 (13/20 live) at
generation 410; the first held-out survivor came at generation 100. It also
beat coevo-archive-solo (held-out best 2,048) in fewer generations.

### The champions list

The same failure as in the solo run, a little milder (in tanks the seed
difficulty varies less: coefficient of variation of the generation mean
0.62 against 1.13): entries correlate 0.73 with how well the list members
did that generation against their averages; 25.4 entered per generation on
average (median 26, never zero, 40+ in 12 generations). 10,752 members left
during the run after a median of 2 scorings (mean 3.0; 6,169 after 2, 2,217
after 3, 135 reached 10+); the longest stay was 21. At the end the median
member had 2 scorings and the top 20 had 1-5, so the 10-scoring rule again
had nobody to pick. Entry rates by kind of baby: exact copy 19.6%, one body
change 15.0%, crossover 12.3%, brain noise 10.0%, both 7.7% (in a tank a
copy does not replay its parent's episode exactly, but it shares its seeds).
Babies against their parents in the run (median over generations): exact
copy 0.98, one body change 0.81, crossover 0.75, brain noise 0.68, both
0.58; all 0.76. The final list held 48 distinct body+brain combinations (41
distinct bodies).

### Diversity

| generation | list founders | list plans (top share) | none / bilateral / radial | parts | fins | eyes | mouths | shields | upkeep | best on the list |
|---|---|---|---|---|---|---|---|---|---|---|
| 0 | 50 | 48 (4%) | 36 / 46 / 18% | 7.2 | 2.3 | 1.3 | 1.3 | 2.3 | 0.184 | bilateral, 9 parts: 1 fin, 1 eye, 4 mouth, 3 shield |
| 10 | 2 | 8 (72%) | 94 / 6 / 0% | 8.8 | 2.3 | 3.5 | 3.1 | 0.0 | 0.222 | bilateral, 6 parts: 4 fin, 2 mouth |
| 20 | 1 | 4 (68%) | 100 / 0 / 0% | 8.7 | 2.0 | 3.0 | 3.7 | 0.0 | 0.219 | none, 8 parts: 2 fin, 3 eye, 3 mouth |
| 50 | 1 | 2 (98%) | 100 / 0 / 0% | 8.0 | 2.0 | 3.0 | 3.0 | 0.0 | 0.202 | none, 8 parts: 2 fin, 3 eye, 3 mouth |
| 100 | 1 | 1 (100%) | 100 / 0 / 0% | 8.0 | 2.0 | 3.0 | 3.0 | 0.0 | 0.197 | none, 8 parts: 2 fin, 3 eye, 3 mouth |
| 200 | 1 | 2 (88%) | 100 / 0 / 0% | 8.1 | 2.1 | 3.0 | 3.0 | 0.0 | 0.199 | none, 8 parts: 2 fin, 3 eye, 3 mouth |
| 400 | 1 | 2 (98%) | 100 / 0 / 0% | 8.0 | 2.0 | 2.0 | 3.0 | 1.0 | 0.182 | none, 8 parts: 2 fin, 2 eye, 3 mouth, 1 shield |
| 424 | 1 | 1 (100%) | 100 / 0 / 0% | 8.0 | 2.0 | 2.0 | 3.0 | 1.0 | 0.181 | none, 8 parts: 2 fin, 2 eye, 3 mouth, 1 shield |

One founder from generation 17, all asymmetric from 17, one plan (8 parts:
2 fins, 3 eyes, 3 mouths) from ~50 until an eye became a shield around
generation ~400. Unlike coevo-p200-group4 (bilateral blind sweepers of
~24 parts by generation 50, upkeep 0.6-0.9) the list kept eyes and a small,
cheap body (upkeep ~0.2, the forager's 0.208). The babies held 11-13 plans.

**The final champion** (#84830, born in generation 424, one scoring of
5,460; 13th of the 20 finalists on the held-out seeds at 2,624 with
companions, the best finalist #84869 at 3,552, so again not confirmed): no
symmetry, 8 parts: 2 fins, 2 eyes, 3 mouths, 1 shield; total length 85,
mass 94, upkeep 0.181 per tick. Three short arms: an eye with a mouth at
its base and one at its tip pointing forward-left, an eye-mouth-fin chain
to the back-right, and a shield with a long fin trailing straight back. It
swims roughly forward (mean velocity at -18 degrees in its own frame, 1.22
units per tick), one fin at full thrust nearly all the time and the other
varied (mean 0.59, sd 0.21), and it circles right (94% of ticks turning
right, 2% left). The top 6 are all this plan, born in generations 420-424.

### Final evaluation (40 fresh seeds x 20,000 ticks)

In a tank, each contender the focal creature with the same 3 companions per
seed (from the last generation, never the champion; 98 different
individuals; they ate ~1,000-1,500 each):

| contender | eaten mean +- se | median | survivors | ticks lived | right % | left % | companions ate | champion minus this (champion more) |
|---|---|---|---|---|---|---|---|---|
| new champion (tank-evolved, champions list) | 2,363 +- 403 | 1,170 | 12/40 | 9,729 | 93.7 | 2.0 | 1,499 | |
| coevo-p200 champion (solo-evolved) | 8,750 +- 1,007 | 12,570 | 22/40 | 12,884 | 4.7 | 83.5 | 1,038 | -6,387 +- 1,010 (9/40) |
| forager body + trained brain | 7,229 +- 118 | 7,260 | 40/40 | 20,000 | 38.6 | 42.4 | 1,168 | -4,865 +- 419 (0/40) |
| forager body + script | 7,644 +- 127 | 7,710 | 40/40 | 20,000 | 43.2 | 43.5 | 1,215 | -5,281 +- 400 (1/40) |

Alone, the same 40 seeds:

| contender | eaten mean +- se | median | survivors | ticks lived | champion minus this (champion more) |
|---|---|---|---|---|---|
| new champion | 3,269 +- 438 | 3,780 | 19/40 | 12,253 | |
| coevo-p200 champion | 11,249 +- 889 | 13,980 | 30/40 | 16,036 | -7,981 +- 955 (4/40) |
| forager body + trained brain | 7,885 +- 93 | 7,860 | 40/40 | 20,000 | -4,616 +- 439 (0/40) |
| forager body + script | 8,390 +- 96 | 8,400 | 40/40 | 20,000 | -5,121 +- 454 (0/40) |

coevo-p200-group4's champion, for comparison: 385 +- 49 in its tanks (0/40
survived), 406 +- 51 alone (0/40). The new champion eats ~6x (tank) and ~8x
(alone) as much and survives some worlds, but eats less than half of
either reference and ate nothing on 6 of the 40 seeds. The companions here
are stronger than coevo-p200-group4's (they ate ~1,000-1,500 against ~360),
so the tank costs more: the coevo-p200 champion ate 22% less here than
alone (8,750 against 11,249; 13% less in coevo-p200-group4's tanks), the
trained brain 8%, the script 9%.

The top 4 together in one tank: 2,209, 1,418, 2,591 and 1,822 each
(+- 325-386; 8, 6, 15 and 8 survived), total 8,040 +- 405; all four starved
on 8/40 seeds.

### Caveats and surprises

- Surprise: with the same champions-list breeding, the tank run did better
  than the solo run (held-out alone 3,971 at the end against ~1,350), the
  reverse of the earlier pair. One run each, so this may be luck of the
  lineage; the milder seed-to-seed swing in tanks (which makes the list
  less of a lottery) is one possible reason, not established.
- Still rising at the cap (held-out alone 2,226 -> 3,287 -> 3,971 over the
  last 200 generations), so 110 minutes is not its ceiling.
- The champions list did not average out luck (members left after a median
  of 2 scorings), and the final champion was not confirmed by the held-out
  seeds (13th of 20). The log's "best" is the list's best running average.

## Files

As in coevo-archive-solo. Not in git (gitignored): population.json
(4.8 MB), curve.json (1.2 MB), tenure.json (0.8 MB). The top 4 are bundled
for the forage page as src/forage/evolved-archive-group4-top4.json
("Champions-list champion (tank of 4)", alone; "Champions-list top 4, same
tank", placed 250 apart as in training).
