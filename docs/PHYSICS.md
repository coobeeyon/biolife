# Physics Model

BioLife is a two-dimensional damped inertial toy model. Nodes are point masses
connected by spring links, and links receive anisotropic drag. The deterministic
canonical swimmer demonstrates locomotion within this model. BioLife does not
solve the fluid equations or establish an overdamped Stokes-flow approximation.

## Coordinates and state

The world is centred at the origin, with X increasing right and Y increasing up.
Node mass is `size^2`. Positions and velocities are retained between steps.
`World.time` records elapsed physics time; `World.tick` counts positive simulation steps.
A timestep must be finite and nonnegative. A zero timestep leaves the simulation
unchanged.

## Force evaluation and integration

Self-overlap projection runs first. All spring and drag accelerations are then
accumulated using that geometry and the same pre-step velocities. Updating one
link therefore does not change the velocities read by another link.

For each node, the combined acceleration is applied before position integration:

```text
v_new = v_old + acceleration * dt
position_new = position_old + v_new * dt
```

This is an explicit force update with semi-implicit Euler position integration.
The tests establish convergence for their bounded fixtures; arbitrary timesteps
or arbitrary mutated bodies are not guaranteed stable.

## Node drag

Isotropic node drag contributes acceleration directly:

```text
dragRate = viscosity * size * 0.1
acceleration -= dragRate * velocity
```

The passive-node test compares the numerical velocity with
`v(t) = v(0) * exp(-dragRate * t)` over equal elapsed time.

## Spring links and inherited actuation

Each link has a rest length and stiffness. Its target length is:

```text
phase = inheritedPhase + World.time * inheritedFrequency * 0.1
targetLength = restLength * (1 + sin(phase) * inheritedAmplitude * efficiency)
springForce = stiffness * (currentLength - targetLength)
```

Absent gait genes leave the link passive. Energy efficiency is clamped between
zero and one and declines below 50 energy. The canonical demonstration instead
prescribes link rest lengths from one shared simulation-time shape cycle.

Spring damping opposes relative velocity along the link:

```text
reducedMass = massA * massB / (massA + massB)
dampingCoefficient = 0.5 * 2 * sqrt(stiffness * reducedMass)
```

Equal and opposite spring/damping forces are divided by endpoint masses and
added to their accelerations. Actuation energy cost is proportional to
`sum(amplitude * frequency * 0.001) * efficiency * dt`. Solar energy, maintenance,
food spawning, aging and other ecosystem rules remain per-tick; timestep
convergence of the whole ecosystem is not claimed.

## Link drag

A link is approximated as a straight paddle. Its centre velocity is the average
of endpoint velocities. Translational drag opposes its perpendicular and
parallel velocity components with coefficients `length * viscosity` and
`length * viscosity * 0.1`, respectively. The force is split equally between
endpoints, then divided by their masses.

Rotational drag opposes the difference in perpendicular endpoint velocities:

```text
omega = (vPerpB - vPerpA) / length
torque = -viscosity * length^3 * omega / 12
```

The factor comes from integrating the moment of linear local drag along the
rod: `integral(r^2 dr) = length^3 / 12`. The equal and opposite endpoint forces
produce that torque. It is a drag integral, not an inertial torque law.

## What the swimming checks establish

The shared canonical swimmer performs a symmetric, non-reciprocal shape cycle
with arm lengths 45–85 and hand separation 20–70. After settling, the tests
require body-relative shape closure, more than eight units of forward travel
per cycle, bounded lateral drift and yaw, repeatable travel, reversed travel
for the reversed shape loop, and timestep refinement. Passive rotational decay,
symmetric rest and a slow reciprocal stroke are complementary negative controls.

Purcell's [Life at low Reynolds number](https://doi.org/10.1119/1.10903) explains
why reciprocal motion cannot propel a swimmer when inertia is negligible.
BioLife retains inertia, so that argument does not validate this implementation.
Its slow reciprocal-stroke test is a bounded numerical control, not proof of
the scallop theorem. Forward/reverse speed magnitudes need not match.

Gait amplitude, frequency and phase are inherited and can mutate. Creature
placement remains partly random. Neither inheritance nor the canonical example
establishes that an evolving population selects effective swimming; that would
require a separate reproducible fitness experiment.

## Toroidal geometry and collisions

Spring forces, link drag and self-overlap projection use the shortest-path
vector on the torus. Nodes wrap after position integration; link rendering
also uses toroidal distances. Self-overlapping nodes are separated in inverse
proportion to their masses. These are geometric corrections, not a fluid solve.

Inter-creature and food collisions use a separate collision library without
periodic ghost bodies. Those interactions do not cross the world seam. Ordinary
Cartesian centre-of-mass calculations can also misreport a seam-spanning body.
