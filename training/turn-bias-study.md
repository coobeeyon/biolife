# Turn-bias study (November 2026)

## Question

Trained forage brains turn left far more than right. The bundled gain-10
brain (forage-d8-gain10-cont3) turns left on 66% of ticks and right on 11%;
its 60-minute ancestor 85% and 1%; the 110-minute layer-norm brain
(forage-d8-ln) 60% and 37%. The scripted forager turns 43% / 44%. ("Right"
and "left" are ticks spinning faster than 0.002 rad/tick that way;
episode.ts.) Is something in the set-up asymmetric (a bug or a bias), or
does training pick a side by chance and keep it? And what does the bias
cost?

All of those brains came from the same starting brain (random seed 1; the
layer-norm run had the same layer weights plus norms) and the same CMA-ES
sampling seed, and every forage run trains on the same world seeds (iteration
g of every run uses world 300000 + g). So "they all turn left" was one or
two draws, not many.

## Method

Code: test/forage-symmetry.test.cjs (exact symmetry checks),
tools/turn-bias-study.cjs (measurements; `--part world|init|mirror|sightings|runs`),
tools/turn-bias-runs.cjs (short trainings). Data: training/turn-bias/
(not meant for keeping: per-run curve.json files and the parts' JSON).

To test mirror symmetry the world got a study-only setting,
`settings.mirror` (world.ts, food.ts): the same seed's world reflected top
to bottom (patches, pellets and regrowth spots at height - y, the creature at
height - y with its heading negated). That swaps the creature's left and
right. Top to bottom rather than left to right because negating the heading
is exact in floating point (cos and sin of -h are exactly cos h and -sin h).
brain.ts gained `mirrorBrainWeights`: the mirror image of a brain (see 1d).
The trainer gained `--mirror` (1: score each sample on each training world
and its mirror; 2: on the mirror worlds only); only 2 was used here.

## Results

### 1. Systematic asymmetry: none found

a. Body. The forager's genome is bilateral; mirrored parts are exact
   reflections (existing test, 1e-9) and the centre of mass is on the axis.

b. Physics. With one creature on random thrust in a plain world and a second
   in the mirror world replaying those thrusts left fin for right fin, the two
   runs mirror over 3,000 ticks, wall bounces included (549 ticks of wall
   contact in 17 touches, 2,596 ticks turning): x equal, y reflected and spin negated to
   1e-6 / 1e-9, the same energy eaten and wall ticks (test). Remaining tie
   rules (which point touches a wall when two tips are exactly level; the
   food grid eats rows top to bottom, which can swap two regrowth delays if
   pellets in two rows are eaten on one tick) prefer up/down in the arena,
   not the creature's left/right, and come up with probability ~0.

c. Eyes and tokens. In those mirrored runs every ray of one eye reads
   exactly what the twin eye's ray at the mirrored angle reads (same hit
   class, nearness to 1e-6), and every token row equals its twin's with y,
   dirY and spin negated, nothing else changed (test). RETINA is symmetric;
   rays never point exactly ahead, so the script's left/right split of rays
   has no ties.

d. Brain. Nothing in it depends on token order: shuffling the part and ray
   tokens shuffles the thrusts the same way (test, layer norm on). So the
   mirror of a brain is the same brain with the embedding's weights on y,
   dirY and spin negated (mirrorBrainWeights), and the mirror brain in the
   mirror world runs the brain's run mirrored (test, with and without layer
   norm, tick by tick). Random starting weights are normal with mean 0, so a
   brain and its mirror are equally likely starts.

   One caveat found on the way: runs are chaotic. A mirror brain in a mirror
   world matches its original to 1e-15 at first, but for some brains the gap
   grows ~10x every ~25 ticks, so over 20,000 ticks the two (equal in law)
   runs differ seed by seed: the bundled brain's two versions differ by
   58 +- 60 in mean eaten over 40 seeds (per-seed spread ~380). This is
   floating-point rounding amplified, not a bias.

e. World generator. Seen from the creature as placed (tools/turn-bias-study.cjs --part world):

   | seeds | pellets on its right | nearest pellet right | nearest patch right | nearer side wall right |
   |---|---|---|---|---|
   | 1..20,000 | 49.6% +- 0.2 | 49.3% +- 0.4 | 49.4% +- 0.4 | 50.0% +- 0.4 |
   | training 300001..303930 | 50.3% +- 0.5 | 50.6% +- 0.8 | 50.1% +- 0.8 | 48.7% +- 0.8 |
   | training, first 100 | 45.7% +- 3.3 | **39.0% +- 4.9** | 44.0% +- 5.0 | 55.0% +- 5.0 |
   | training, first 300 | 51.1% +- 1.9 | 48.3% +- 2.9 | 49.3% +- 2.9 | 47.7% +- 2.9 |

   No handedness in the generator. The first 100 training worlds, which
   every run sees in the same order, happen to have the nearest pellet on the
   left 61% of the time (2.2 standard errors), see 2c.

f. Starting brains. 200 random brains of each kind ('g10': no layer norm,
   sense gain 10; 'ln': layer norm, gain 1), each on the 20 held-out worlds
   and on their mirrors. A brain's own lean is the mean of (right % - left %)
   over the plain and mirror worlds; the half-difference is what those 20
   worlds add whatever the brain:

   | kind | brain lean, mean +- se | leaning right / left (by > 0) | > 5 points right / left | the 20 worlds' own push |
   |---|---|---|---|---|
   | g10 | +0.2 +- 0.2 points | 100 / 100 | 5 / 6 | +1.2 +- 0.1 (right) |
   | ln | -0.3 +- 0.5 points | 84 / 116 | 4 / 5 | +1.2 +- 0.1 (right) |

   Fresh brains mostly swim nearly straight (a few % of ticks turning) and
   lean either way equally. Seed 1, the start of every observed left turner,
   is neutral as g10 (+0.1) and leans left as ln (-8).

Verdict: no bug and no built-in bias. Body, physics, eyes, encoding, brain
and world generator are mirror-symmetric (exactly, or in distribution).

### 2. Spontaneous symmetry breaking: yes, but steered by the shared training worlds

Short from-scratch runs (tools/turn-bias-runs.cjs): seeds 1-6, each 16 min
on 4 worker threads, lambda 40, sigma0 0.2, 1 world per sample, the
held-out mean and turning every 20 iterations. Seed 1 repeats the start of
forage-d8-gain10 / forage-d8-ln exactly. "Side" is the mean over the last
quarter of the held-out checks; * marks runs that had learnt to forage
(held-out mean > 2,000).

| seed | ln (plain worlds) | lnw (same start, mirror worlds) | g10 (plain worlds) |
|---|---|---|---|
| 1 | left 29/64 * (4,672) | right 81/0 * (3,144) | left 7/30 (195) |
| 2 | left 15/75 * (4,780) | right 74/10 * (3,556) | left 17/36 (393) |
| 3 | left 13/72 * (4,774) | right 93/0 (584) | right 28/1 (202) |
| 4 | right 87/7 (458) | right 60/4 (333) | both 13/22 (266) |
| 5 | left 16/57 (489) | right 63/16 * (4,864) | left 8/20 (231) |
| 6 | left 0/65 (600) | left 7/72 (573) | left 6/58 (915) |

(right % / left %, held-out mean at the end, 430-640 iterations.)

a. Training does break symmetry, and early. In the blind phase (the first
   100-300 iterations) the side swings: ln-s1 was 0/99 at iteration 60,
   ln-s3 67/9 at 180 and 0/86 at 240, ln-s5 81/3 at 240 and 0/89 at 540. By
   the time a run forages it has a side and keeps it: all six runs that
   learnt to forage (ln-s1..s3, lnw-s1, s2, s5) stayed on their side from
   then on. The g10 runs had not
   learnt to forage in 16 min (their side was still moving), so they say
   little.

b. On the plain training worlds 9 of 11 runs that settled went left (ln 5 of
   6, g10 4 of 5). With the same starting brains and the training worlds
   mirrored, 5 of 6 went right. The side followed the worlds in 10 of 12 runs,
   and flipped with them on 4 of 6 seeds (s1, s2, s3, s5); ln-s1 and lnw-s1
   are near mirror images at iteration 60 (0/99 and 92/1) although their
   starting brains are the same, not mirrored.

c. So the left bias comes from the shared sequence of training worlds, not
   from the start: with one world per iteration for every sample (common
   random numbers), the first few hundred worlds decide which gaits do best
   while the brain is still blind, and every run sees the same ones. The first
   100 have the nearest pellet on the left 61% of the time (1e), a plausible
   lever but not shown to be the mechanism. It is a lean, not a rule:
   ln-s4 went right on plain worlds and lnw-s6 left on mirrored ones, and the
   first forage run (forage-d8, gain 1, seed 1, the same worlds) settled into
   a blind right-hand circle (84% right / 1% left).

Verdict: spontaneous symmetry breaking early in training, biased toward
left by the particular training world seeds all runs share. Different seeds
for the world sequence (or mirror pairs) would be expected to give right
turners about as often.

### 3. Cost of the bias

a. Mirrored worlds (40 final seeds, as they are and mirrored; --part mirror):

   | controller | plain | mirrored | mirrored - plain (paired) | right/left % plain | mirrored |
   |---|---|---|---|---|---|
   | forage-d8 (gain 1, blind) | 500 +- 49 | 596 +- 49 | +96 +- 49 | 84/1 | 83/1 |
   | forage-d8-gain10 (60 min) | 4,761 +- 300 | 4,586 +- 301 | -175 +- 390 | 1/85 | 1/87 |
   | forage-d8-gain10-cont | 5,681 +- 274 | 5,942 +- 234 | +260 +- 348 | 2/63 | 2/65 |
   | forage-d8-gain10-cont2 | 7,319 +- 80 | 7,299 +- 75 | -20 +- 102 | 11/66 | 11/66 |
   | forage-d8-gain10-cont3 (bundled) | 7,700 +- 86 | 7,839 +- 76 | +139 +- 117 | 11/66 | 11/66 |
   | its mirror brain | 7,942 +- 76 | 7,758 +- 91 | -184 +- 108 | 66/11 | 66/11 |
   | forage-d8-ln | 5,718 +- 358 | 5,496 +- 377 | -222 +- 172 | 38/60 | 38/59 |
   | scripted forager | 8,390 +- 96 | 8,366 +- 84 | -24 +- 140 | 44/43 | 44/44 |

   No change beyond noise (all within ~2 standard errors), as expected: the
   world generator has no handedness, so a left turner meets as much food on
   its right as on its left whichever way the world is drawn. Each brain keeps
   its side in the mirror world (the side is the brain's, not the worlds').
   The right-handed mirror of the bundled brain eats the same as the brain
   (7,942 vs 7,839 on the same mirrored worlds, equal in law; 1d).

b. Where food first appears (--part sightings; 40 final seeds plain and
   mirrored, 20,000 ticks). A sighting starts when a ray sees a pellet after
   at least 30 ticks with none in sight; its side is the bearing of the
   nearest pellet seen from the mouth (ahead: within 10 degrees). "Bite" =
   eats any pellet within 200 ticks; spin is the mean over the next 30 ticks
   (+ right):

   | controller | side | sightings | bite within 200 ticks | median ticks to bite | mean spin (mrad/tick) |
   |---|---|---|---|---|---|
   | bundled gain-10 brain | left | 1,183 (61%) | 56.1% +- 1.4 | 152 | -9.8 |
   | | ahead | 140 (7%) | 93.6% +- 2.1 | 140 | +3.0 |
   | | right | 617 (32%) | 63.5% +- 1.9 | 157 | +4.8 |
   | layer-norm brain (110 min) | left | 3,666 (93%) | 97.5% +- 0.3 | 85 | -46.0 |
   | | ahead | 35 (1%) | 97.1% +- 2.8 | 96 | -8.1 |
   | | right | 228 (6%) | 82.5% +- 2.5 | 85 | -9.6 |
   | scripted forager | left | 1,179 (47%) | 92.1% +- 0.8 | 123 | -28.6 |
   | | ahead | 86 (3%) | 94.2% +- 2.5 | 147 | -0.1 |
   | | right | 1,236 (49%) | 91.4% +- 0.8 | 120 | +28.7 |

   Where food first appears is mostly the brain's own doing: a creature
   sweeping left brings new food into view on its left (61% and 93% of
   sightings). The layer-norm brain handles left-side food well (97.5% bitten,
   turning hard left toward it) and right-side food worse (82.5%; it keeps
   turning left, i.e. goes the long way round): a cost of ~15 points of bite
   rate on 6% of its sightings. The bundled gain-10 brain does turn right
   toward food on its right (+4.8) and bites it no less often than food on
   its left (63.5% vs 56.1%); its weakness is follow-through on both sides
   (about 60% against the script's 92%), not right-side food as such.

c. The continued layer-norm brain (forage-d8-ln-cont2, ~4.6 h of training,
   now the page's default) turns right about as often as left (38.2% /
   41.6% of ticks) and eats 7,885 +- 93, 185 +- 107 more than the bundled
   left-turner. But its search is still left-handed: 82% of its sightings are
   on its left, and food first seen on its right is bitten less often and
   later (78.3% +- 1.8 within 200 ticks, median 158 ticks, against 87.6% +-
   0.6 and 81 ticks on its left). Its first 100-minute session already had
   even turning (37.5 / 36.0) and ate 249 +- 99 less than the gain-10 brain,
   so turning both ways is not by itself what makes a brain better here.

Verdict: the bias costs little that can be measured. Mirroring the world
does not change any brain's score; the one clear cost is the layer-norm
brains' weaker grip on food that appears on their right.

### 4. Remedy experiment: not run

Mirror augmentation (`--mirror 1`) and a mirror-tied brain were set up but
stopped at the owner's request (the layer-norm brain's turning had evened
out); no results.

## Conclusion

There is no asymmetry in the set-up: body, physics, eyes, token encoding,
brain and world generator are mirror-symmetric, checked exactly by tests.
The left turning is spontaneous symmetry breaking during the blind early
phase of training, and it leans left because every run trains on the same
sequence of world seeds: with the same starting brains and those worlds
mirrored, 5 of 6 runs went right instead of 5 of 6 left. Once a run can
forage it keeps the side it had. The bias costs little: mirrored worlds
score the same, and only the layer-norm brains were measurably worse at food
appearing on their right.

## Still unknown

- Which feature of the early training worlds pushes runs left (the 61%
  nearest-pellet-on-the-left share of the first 100 is a guess).
- Whether more world seeds per sample, or mirror pairs (`--mirror 1`), give
  runs whose sides split evenly, and whether that changes final scores.
- The g10 runs never learnt to forage in their 16 minutes, so their sides
  are early and unsettled; and 6 seeds per setting is few.
- Why the bundled brain's follow-through on sighted food is ~60% on either
  side against the script's ~92%.
