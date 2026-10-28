# Biolife

A 2D artificial life simulation where soft-bodied creatures made of nodes and links swim in a viscous fluid, evolving through natural selection.

## Quick Start

```bash
npm install
npm run dev
```

Open http://localhost:5181 in your browser for the current stage's demo.
The original spring-based prototype is at http://localhost:5181/prototype.html.

To watch the validated swimmer by itself, open:

```text
http://localhost:5181/prototype.html?demo=breaststroke
```

The view is zoomed in, plays the validated fixed-step simulation at 4x wall
clock speed, and reports the current stroke phase and forward distance. Add
`&reverse=1` to run the same shape loop backward.

## Stage 2: seeds grow in the sun

The root page (`http://localhost:5181/`) grows four hand-written genomes from
a single seed segment. A genome is a small continuous L-system
(`src/segments/growth.ts`): each symbol says how long and wide a segment
grows, how strongly it photosynthesizes, and which children sprout from its
tip when it is full grown. Each segment keeps its own energy: it earns from
sunlight on its area, pays upkeep and building costs, and exchanges energy
with the segment it grew from. Where k segments overlap, each gets 1/k of the
light, so crowded growth starves. A segment whose energy debt grows too deep
dies with everything grown from it. `test/growth.test.cjs` checks energy
conservation, light sharing, finite and unbounded growth, symmetry,
starvation in the dark, and determinism.

## Stage 1: segments swim

The redesign starts from rigid segments joined by hinges, swimming in syrup
(see the staged development plan in the project wiki). To watch the three
hard-coded Stage 1 swimmers, run `npm run dev` and open:

```text
http://localhost:5181/swim.html
```

- **Frog legs**: tuck, kick out, sweep together. Swims forward.
- **Three segments** (Purcell's swimmer): two hinges moving out of step. Swims forward.
- **Single hinge**: a fast flick and a slow return. Rocks back and forth but goes nowhere.

The physics (`src/segments/swim-physics.ts`) uses resistive force theory with
no inertia: each segment drags twice as hard broadside as lengthwise, and the
swimmer moves so that total force and torque stay zero. `test/segments.test.cjs`
checks force balance, zero net travel for the single hinge at any timing,
steady forward travel, reversal, timestep convergence, and that distance per
stroke does not depend on stroke speed.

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
- **Mutation** - offspring have mutated genomes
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
