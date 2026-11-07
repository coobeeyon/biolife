# coevo-archive-solo: bodies and brains bred from a champions list, alone

`npm run coevolve -- --run archive-solo --breeding archive --minutes 110
--workers 10 --previous training/coevo-p200/champion.json` (tools/coevolve.cjs,
src/forage/coevolve.ts, src/forage/genome.ts mutateOnce). The same as
[coevo-p200](../coevo-p200/README.md) except for the breeding. Read that
README first. The tank-of-4 run with the same breeding is
[coevo-archive-group4](../coevo-archive-group4/README.md).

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

Run side by side with coevo-archive-group4, 10 workers each, on 24 cores.
`--previous` only adds the coevo-p200 champion to the final table.

## Heritability check before the run

From coevo-p200's last population (200), scored alone on seeds 500001/2;
its best 50 there stood in for the list (best 40 for the old breeding).
600 babies each way, scored on the same 2 seeds, and then parents and babies
again on 2 fresh seeds (650001/2). "Their parents" is the mean of each
baby's own parents' scores on the same seeds. Script: /tmp/herit3.cjs (not
kept in the repo).

| breeding | same seeds: babies / their parents | fresh seeds: babies / their parents |
|---|---|---|
| old (every child crossed and mutated) | 7,037 / 11,775 = **60%** | 6,247 / 7,450 = **84%** |
| new, all babies | 9,270 / 12,200 = **76%** | 6,983 / 7,395 = **94%** |
| new, exact copy (n 80) | 100% | 100% |
| new, one body nudge only (62) | 79% | 98% |
| new, one structural change only (18) | 35% | 38% |
| new, brain noise only (73) | 78% | 103% |
| new, body change and brain noise (75) | 67% | 80% |
| new, crossover, brain whole (230) | 73% | 99% |
| new, crossover, brains mixed too (62) | 73% | 90% |

So on the measurement used before (same seeds), the new breeding keeps 76%
against the old 60% (81% against 60% measured the old way, against the whole
top 50 / top 40). But most of the old "loss" was not breeding damage: the
parents were picked as the best on those 2 seeds, and on 2 fresh seeds the
same parents eat only 7,400 (not 12,000). Any baby whose trajectory differs
at all loses that seed luck, which is why a single 0.6-unit nudge "costs"
21% on the same seeds and ~2% on fresh ones. On fresh seeds the old breeding
keeps 84% and the new 94%. Structural changes cost ~60% either way (few of
them, 18).

## Results

**A null result, and worse than coevo-p200.** The plateau rule stopped it
after 925 generations (0..924) and 82.7 min (the 20-generation mean had not
risen 2% since generation 627); 5.2 s per generation.

Windows of 100 generations. "Mean" is over all 250 scored that generation
(50 list members and 200 babies); "list average" is the members' running
averages; held-out is the list's best (members with 10+ scorings first, see
above) on the 20 held-out seeds, every 10 generations.

| generations | best single score | mean (all scored) | babies mean | list mean average | list best average | survivors / 250 | held-out list best | held-out live / 20 | sigma | entered / generation | list founders | list plans |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 0 | 165 | 6 | 6 | 26 | 165 | 0 | 119 | 0 | 0.050 | | 50 | 49 |
| 0-99 | 687 | 186 | 180 | 434 | 741 | 0 | 302 | 0 | 0.024 | 22.2 | 1.9 | 8.1 |
| 100-199 | 1,156 | 398 | 372 | 838 | 1,257 | 0 | 606 | 0 | 0.019 | 20.4 | 1.0 | 2.4 |
| 200-299 | 2,046 | 496 | 466 | 1,434 | 2,378 | 0 | 787 | 0.8 | 0.016 | 17.3 | 1.0 | 2.0 |
| 300-399 | 2,453 | 582 | 542 | 1,802 | 2,875 | 0 | 911 | 0.8 | 0.014 | 17.1 | 1.0 | 1.5 |
| 400-499 | 2,071 | 541 | 516 | 1,670 | 2,487 | 0 | 768 | 0.1 | 0.013 | 16.0 | 1.0 | 1.4 |
| 500-599 | 2,318 | 555 | 534 | 1,772 | 2,840 | 0 | 1,052 | 0.9 | 0.012 | 17.2 | 1.0 | 2.4 |
| 600-699 | 2,686 | 792 | 749 | 2,301 | 3,253 | 1 | 1,368 | 2.2 | 0.011 | 18.1 | 1.0 | 1.9 |
| 700-799 | 2,459 | 576 | 556 | 1,843 | 2,952 | 0 | 1,240 | 1.1 | 0.012 | 17.1 | 1.0 | 1.8 |
| 800-899 | 2,946 | 806 | 760 | 2,325 | 3,522 | 0 | 1,496 | 2.1 | 0.011 | 19.1 | 1.0 | 1.5 |
| 900-924 | 2,705 | 729 | 685 | 2,141 | 3,162 | 0 | 1,348 | 2.3 | 0.011 | 18.8 | 1.0 | 1.4 |

coevo-p200 for comparison: by generations 300-349 its population mean was
3,740 with 38 survivors and its held-out best 5,734; by 500 it was ~11,000.
Here the best held-out score of the whole run was 2,048 (generation 800,
2/20 live). Sigma fell to its floor region (0.011-0.012) and stayed.

### The champions list did not work as meant

- **Entries follow the seeds, not the babies.** How hard a generation's two
  worlds are varies enormously (the mean of all 250 scores ran from 0 to
  3,374; coefficient of variation 1.13). Members' running averages are over
  other seeds, so on easy seeds dozens of babies beat the worst average and
  on hard ones none do: the number entering correlates 0.83 with how well
  the list members themselves did that generation relative to their
  averages. 189 generations had no entries at all, 183 had 40 or more (of
  50). Mean 18.3 per generation, median 12.
- **So members do not stay long enough to average.** 16,921 members left
  during the run; they stayed a median of 3 scorings (mean 3.7: 5,838 after
  2, 3,800 after 3, 291 ever reached 10+). The longest stay was 23. At the
  end the median member had 1 scoring: the whole top 20 had entered in the
  last generation or two (all born in generation 924 or close), so the
  10-scoring rule had nobody to pick and fell back to plain running
  averages, which here were single lucky scores.
- **Exact copies flood the list.** A copy scores exactly what its parent
  scores on the same seeds (alone, it is the same episode), so on an easy
  generation the parent's copies come in beside it with fresh one-scoring
  averages. Entry rates by kind of baby: exact copy 13.6%, one body change
  10.9%, crossover 9.0%, brain noise 6.6%, both 5.8%. The final list held 41
  distinct body+brain combinations among its 50 (26 distinct brains).
- **Babies against their parents in the run** (same generation, same seeds;
  median over generations): exact copy 1.00, one body change 0.93,
  crossover 0.85, brain noise 0.80, both 0.76; all 0.86.

### Diversity

| generation | list founders | list plans (top share) | none / bilateral / radial | parts | fins | eyes | mouths | shields | upkeep | best on the list |
|---|---|---|---|---|---|---|---|---|---|---|
| 0 | 50 | 49 (4%) | 42 / 44 / 14% | 7.6 | 2.7 | 1.3 | 1.5 | 2.1 | 0.192 | bilateral, 16 parts: 4 fin, 2 eye, 8 mouth, 2 shield |
| 10 | 2 | 15 (32%) | 2 / 98 / 0% | 15.3 | 4.7 | 1.9 | 5.6 | 3.1 | 0.418 | bilateral, 14 parts: 3 fin, 6 mouth, 5 shield |
| 20 | 1 | 14 (32%) | 42 / 58 / 0% | 13.4 | 3.9 | 1.7 | 5.3 | 2.5 | 0.373 | none, 8 parts: 3 fin, 1 eye, 3 mouth, 1 shield |
| 50 | 1 | 5 (80%) | 100 / 0 / 0% | 8.9 | 2.1 | 1.0 | 5.0 | 0.9 | 0.268 | none, 9 parts: 2 fin, 1 eye, 5 mouth, 1 shield |
| 100 | 1 | 2 (98%) | 100 / 0 / 0% | 8.0 | 2.0 | 1.0 | 5.0 | 0.0 | 0.250 | none, 8 parts: 2 fin, 1 eye, 5 mouth |
| 400 | 1 | 3 (86%) | 100 / 0 / 0% | 8.1 | 3.1 | 1.0 | 4.0 | 0.0 | 0.239 | none, 8 parts: 3 fin, 1 eye, 4 mouth |
| 924 | 1 | 1 (100%) | 100 / 0 / 0% | 9.0 | 3.0 | 1.0 | 5.0 | 0.0 | 0.248 | none, 9 parts: 3 fin, 1 eye, 5 mouth |

"Founders": distinct generation-0 heads of the members' lines through first
parents; one founder from generation 14 on. Every list member was
asymmetric ('none') from generation 28 on (coevo-p200: from ~50). From
generation ~100 the list was one plan of 8-9 parts (2-3 fins, 1 eye, 4-5
mouths) for 800 generations; the babies held 10-17 plans, but the extra
ones never stayed. coevo-p200 grew from 9 to 13 parts at generation ~480,
which is when its score jumped; nothing like that happened here.

**The final champion** (#184842, born in generation 924, one scoring of
3,870; 20th of the 20 finalists on the held-out seeds at 666, so the
held-out seeds did **not** confirm it; the held-out best finalist,
#184837, ate 2,259 there): no symmetry, 9 parts: 3 fins, 1 eye, 5 mouths;
total length 119, mass 123, upkeep 0.247 per tick. Three short arms from
the hub: a fin chain ending in a mouth, the eye on a stalk carrying two
mouths, and a mouth-fin-mouth chain. It creeps backward (mean velocity at
169 degrees in its own frame, 1.05 units per tick), turning left on ~66% of
ticks, fins at 0.5-0.7 thrust. The top 6 are all this plan, all born in the
last generation; top 4 and top 5 are exact copies of each other.

### Final evaluation (40 fresh seeds x 20,000 ticks, alone)

| controller | eaten mean +- se | median | survivors | ticks lived | right % | left % | champion minus this (champion more) |
|---|---|---|---|---|---|---|---|
| new champion | 771 +- 264 | 90 | 2/40 | 3,579 | 6.0 | 66.3 | |
| top 2 | 936 +- 305 | 150 | 2/40 | 3,991 | 3.9 | 76.5 | -165 +- 315 (15/40) |
| top 3 | 1,434 +- 384 | 150 | 4/40 | 5,248 | 3.5 | 83.4 | -663 +- 330 (14/40) |
| top 4 | 1,355 +- 363 | 180 | 4/40 | 5,150 | 4.0 | 83.3 | -584 +- 313 (11/40) |
| top 5 | 1,355 +- 363 | 180 | 4/40 | 5,150 | 4.0 | 83.3 | -584 +- 313 (11/40) |
| top 6 | 1,156 +- 334 | 180 | 3/40 | 4,642 | 3.9 | 73.1 | -385 +- 309 (13/40) |
| forager body + trained brain | 7,885 +- 93 | 7,860 | 40/40 | 20,000 | 38.2 | 41.6 | -7,114 +- 262 (0/40) |
| forager body + script | 8,390 +- 96 | 8,400 | 40/40 | 20,000 | 43.7 | 43.2 | -7,619 +- 264 (0/40) |
| coevo-p200 champion | 11,249 +- 889 | 13,980 | 30/40 | 16,036 | 4.8 | 83.8 | -10,478 +- 944 (2/40) |

(The last three rows are exactly the numbers in coevo-p200: same seeds, same
creatures.) The new champion ate nothing at all on 14 of the 40 seeds.

### Caveats and surprises

- The surprise is the mechanism: the list was meant to wash out lucky
  scores, but because each generation's seeds make everyone score high or
  low together, a running average over other seeds is not comparable with a
  baby's one score. The list mostly measured which generation had easy
  seeds. coevo-p200 avoided this by ranking everyone on the same seeds
  every generation (common random numbers). Changing the rule is the
  owner's call; it was not changed here.
- One run, one breeding seed. Generation 0 is coevo-p200's, so the runs
  differ only in breeding (and in that the log's "0/200 live" counts
  survivors among all 250 scored).
- In the log's "gen" lines, "best" is the list's best running average (as
  ranked for tracking), not the best single score; curve.csv's `best` is the
  best single score.
- The champion is the first of the list's order, not re-ranked on the
  held-out seeds (as asked); the held-out seeds ranked it last of 20.

## Files

As in coevo-p200 (curve.csv, body-stats.csv (the babies' bodies),
references.json, checkpoints/, champion.json, top6.json,
final-evaluation.json, coevolve.log, done.json), plus the champions-list
columns at the end of curve.csv (list averages, babies' scores, entries by
kind of baby, exits, scorings, age, founders, plans and symmetry of the
list, babies against their parents by kind). Not in git (gitignored):
population.json (the list and the last babies, 4.8 MB), curve.json
(2.4 MB) and tenure.json (every member that left, with its stay, and the
final list; 1.3 MB). The top 6 are bundled for the forage page as
src/forage/evolved-archive-solo-top6.json ("Champions-list champion (evolved
alone)", "Champions-list top 6 (evolved alone), same world").
