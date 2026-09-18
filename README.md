# Biolife

A 2D artificial life simulation where soft-bodied creatures made of nodes and links swim in a viscous fluid, evolving through natural selection.

## Quick Start

```bash
npm install
npm run dev
```

Open http://localhost:5173 in your browser.

To watch the validated swimmer by itself, open:

```text
http://localhost:5173/?demo=breaststroke
```

The view is zoomed in, plays the validated fixed-step simulation at 4x wall
clock speed, and reports the current stroke phase and forward distance. Add
`&reverse=1` to run the same shape loop backward.

## Overview

Creatures are built from:
- **Nodes** - circular segments with different types (colors)
- **Links** - springs connecting nodes, some with actuation (muscles)

Node types:
- **Green (Solar)** - generates energy from sunlight
- **Red (Sucker)** - drains energy from other creatures
- **Gray (Neutral)** - cheap structural nodes
- **Magenta (Mating)** - triggers sexual reproduction on contact

Creatures swim using anisotropic drag physics - links act as paddles that push harder broadside than lengthwise. Actuated links oscillate their rest length, creating swimming motion.

## Key Features

- **Toroidal world** - edges wrap around
- **Asexual reproduction** - creatures divide when energy exceeds threshold (150)
- **Sexual reproduction** - mating nodes trigger crossover between genomes
- **Heritable swimming gaits** - link actuation passes through reproduction
- **Mutation** - offspring have bounded mutations to body and gait genes
- **Energy economy** - different node types have different maintenance costs

## Project Structure

```
src/
  types.ts      - Type definitions
  genome.ts     - Genome generation and mutation
  creature.ts   - Creature instantiation from genome
  physics.ts    - Spring forces, drag, toroidal wrapping
  collision.ts  - Collision detection and interactions
  simulation.ts - Main simulation loop, energy, reproduction
  renderer.ts   - Three.js rendering
  main.ts       - Entry point and configuration
```

## Configuration

Key parameters in `main.ts`:
- `WORLD_WIDTH/HEIGHT` - World size (currently 2400x1800)
- `viscosity` - Drag coefficient
- `insolation` - Solar energy rate
- `divisionEnergyThreshold` - Energy needed to divide (150)

## Build

```bash
npm run build
npm run preview
```

## Physics Tests

```bash
npm test
```

The headless physics suite includes passive rotational damping, symmetry,
and reciprocal-stroke controls, plus a deterministic breaststroke swimmer
that checks directed travel, shape closure, reversed strokes, bounded drift,
and timestep convergence. It does not require WebGL or a browser.

### Scope of the locomotion checks

The physics is a damped inertial approximation with local anisotropic link drag,
not a full fluid or Stokes-flow solver. Forces use one shared pre-step state;
velocity and actuation energy changes scale with elapsed time. `World.time`
drives strokes, while `World.tick` retains the ecosystem's existing per-step
food, aging, and maintenance rules. Changing the timestep is therefore a
physics experiment, not an equivalent change to the entire energy economy.

The reference swimmer extends its arms from 45 to 85 units and opens its hands
from 20 to 70. After settling, it travels about 9.21 units per cycle at `dt=1`
and about 9.20 at `dt=0.25`; reversing the stroke reverses travel. These checks
establish bounded behavior of this particular model and swimmer. They do not
prove that random creatures swim effectively or that evolution selects swimming.

Tests also cover zero elapsed time, link-order invariance, passive drag against
its analytic decay, mixed timestep actuation, and gait inheritance through the
real asexual reproduction path. The reproduction fixture is bundled for Node
because the collision dependency's extensionless imports need bundler resolution.
