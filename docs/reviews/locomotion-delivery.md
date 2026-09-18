# Locomotion and gait delivery review

## Initial verdict: revise

The source at `8ff23ef` passed its ten tests, but those tests did not establish
a coherent elapsed-time model. Independent probes reproduced three defects:

- `dt=0` changed a passive rod's endpoint speed from 0.1 to 0.0920543. With
  actuation enabled it also spent energy despite no elapsed time.
- Reversing the link array of an otherwise identical three-node state changed
  one-step position/velocity components by up to 0.1130034. Each link was
  reading velocities already changed by earlier links.
- Halving the step size increased passive damping over the same elapsed time;
  it did not approach the analytic solution of the stated linear drag law.

The three new assertions fail on a clean archive of `8ff23ef`. The earlier
canonical-only refinement check was insufficient: its distance converged even
while force application and actuation clocks described different elapsed time.
The physics implementation, rather than the passing-test summary, determined
the initial verdict.

## Corrected design: approve

The smallest correction retains the existing spring, damping, anisotropic rod
and node drag model. It accumulates accelerations from one pre-step velocity
state, multiplies the combined acceleration and actuation cost by `dt`, and
advances an explicit elapsed physics clock. Self-overlap projection precedes
force evaluation. Velocities are updated before positions (semi-implicit Euler
for position integration). A zero-time step is a no-op; invalid steps fail before
simulation mutation. The browser and test harness drive the same canonical
stroke with elapsed time.

The former stroke, with 75-unit extended arms, travels 7.08064 units under the
corrected equations. Its previous 9.92581-unit result included the sequential
force artifact. The positive threshold was NOT reduced: the canonical swimmer
now extends its arms to 85 units, retaining the 45-unit short arms, 20/70 hand
separation, phase timing and all existing closure, >8-unit forward/reverse,
drift/yaw, repeatability and refinement assertions. An exploratory 80-unit arm
also passed at 8.15659; 85 gives useful margin under refinement without changing
drag coefficients to recover an old result.

This is still an inertial approximation, not a Stokes-flow solver. Purcell's
[Life at low Reynolds number](https://doi.org/10.1119/1.10903) discusses the
zero-inertia regime; its scallop argument is not proof for this implementation.
The reciprocal control remains a bounded slow-stroke test of this model, and
random-population selection for effective swimming is not claimed. The existing
per-tick food, aging and maintenance economy remains per-tick; only physical
motion and actuation cost use elapsed time. Arbitrary large timesteps, arbitrary
mutated bodies, and a full fluid solution are outside this acceptance.

## Feature fitness: fit for source integration

Defining evidence: locomotion epic `lb-q2d7`, its negative-control/canonical/
inheritance tasks, and the repository wiki's acceptance constraints. Implementing
evidence: `src/physics.ts`, `src/canonical-swimmer.ts`, `src/genome.ts`,
`src/creature.ts`, `src/simulation.ts`, `src/main.ts`. Prior handoff claims were
context, not proof. README and CLAUDE model claims have been corrected.

| Requirement | Evidence |
| --- | --- |
| Passive angular damping and symmetric rest | Existing `test/physics.test.cjs` controls pass |
| Slow reciprocal stroke has negligible travel | Existing <0.1-unit control passes |
| Meaningful forward/reverse travel and shape closure | Existing `test/breaststroke.test.cjs` limits pass unchanged |
| Elapsed-time refinement | Canonical refinement plus analytic passive decay, zero-time and mixed-clock controls |
| Order-independent shared-node forces | One-step link permutation regression |
| Gaits survive unmutated inheritance | Exact gene and actuation assertions in `test/genome.test.cjs` |
| Actual reproduction preserves gait | Real `simulation.step` creates child with copied genome and matching runtime actuation |
| Legacy strings and bounded mutation | Existing parse/serialize/crossover/mutation tests pass |
| Visible isolated demo | Built-app Chromium shows one three-node creature, no food, correct direction and working pause in both modes |

Measured after two settling cycles:

| dt | Forward distance/cycle | Reverse distance/cycle |
| --- | --- | --- |
| 1 | 9.212634684 | -9.540113783 |
| 0.5 | 9.206203494 | -9.546416198 |
| 0.25 | 9.202988492 | -9.549569858 |
| 0.125 | 9.201381146 | -9.551147302 |

Four successive cycles at each setting differ by less than 1e-12, lateral
motion is zero to measured precision and yaw stays below 2e-18 radians.
Forward/reverse speed differences are retained, not concealed as reversible
Stokes-flow behavior. Three deterministic normal-population probes (seeds 42,
1337, 1984) each completed 1,500 production simulation steps with finite node
positions and velocities; this is bounded regression evidence, not a fitness
or long-run stability claim.

The production build passes with its pre-existing chunk-size and mixed-import
warnings. Sixteen deterministic tests cover the controls above, including real
runtime clock advancement. The runtime fixture bundles the actual collision
library because its extensionless imports do not load directly in Node's
CommonJS compilation path. Browser checks used accelerated animation callbacks
while retaining the production fixed `dt=1` steps; screenshots were inspected.

Known pre-existing limits remain: empty-genome asexual mutation can throw,
inter-creature collisions do not wrap across the world edge, initialization
still randomizes body placement, and there is no seeded evolutionary fitness
experiment. No new ecosystem or mating behavior is part of this change.

Review provenance: the original implementation was independently reviewed.
Corrections and final verification were performed by that reviewer; no separate
reviewer of the corrections is claimed. Publication on the tailnet is separately
owned by `lb-1czv` and is not performed by this source-integration change.
