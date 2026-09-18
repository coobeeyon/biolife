import { Creature, Node, World } from './types';
import { getEnergyEfficiency } from './creature';

interface Acceleration {
  x: number;
  y: number;
}

// All accelerations are evaluated from the same pre-step velocities.
function addNodeDrag(node: Node, viscosity: number, acceleration: Acceleration): void {
  const dragRate = viscosity * node.gene.size * 0.1;
  acceleration.x -= dragRate * node.vx;
  acceleration.y -= dragRate * node.vy;
}

// Apply viscous drag to a link (line segment) as a rigid paddle
// The link is a RIGID BODY with both translation and rotation
// Anisotropic: perpendicular motion has high drag, parallel motion has low drag
function addLinkDrag(
  nodeA: Node, nodeB: Node, viscosity: number, width: number, height: number,
  accelerationA: Acceleration, accelerationB: Acceleration,
): void {
  // Use toroidal distance
  const { dx, dy } = toroidalDelta(nodeA.x, nodeA.y, nodeB.x, nodeB.y, width, height);
  const length = Math.sqrt(dx * dx + dy * dy) || 0.001;

  // Link direction (unit vector) - parallel to link
  const lx = dx / length;
  const ly = dy / length;

  // Perpendicular to link
  const px = -ly;
  const py = lx;

  // === TRANSLATIONAL DRAG ===
  // Link center velocity (average of endpoints)
  const centerVx = (nodeA.vx + nodeB.vx) / 2;
  const centerVy = (nodeA.vy + nodeB.vy) / 2;

  // Decompose center velocity into parallel and perpendicular components
  const vParallel = centerVx * lx + centerVy * ly;
  const vPerp = centerVx * px + centerVy * py;

  // Anisotropic drag coefficients
  const perpDragCoeff = length * viscosity;           // High drag broadside
  const parallelDragCoeff = length * viscosity * 0.1; // Low drag lengthwise (10%)

  // Translational drag force on the whole link
  const transDragFx = -(px * vPerp * perpDragCoeff + lx * vParallel * parallelDragCoeff);
  const transDragFy = -(py * vPerp * perpDragCoeff + ly * vParallel * parallelDragCoeff);

  // === ROTATIONAL DRAG ===
  // Angular velocity: difference in perpendicular velocities divided by length
  // vPerpA and vPerpB are the perpendicular velocity components at each endpoint
  const vPerpA = nodeA.vx * px + nodeA.vy * py;
  const vPerpB = nodeB.vx * px + nodeB.vy * py;

  // The difference in perpendicular velocities indicates rotation
  // omega = (vPerpB - vPerpA) / length
  const omega = (vPerpB - vPerpA) / length;

  // Rotational drag creates a torque that opposes rotation
  // For a rod rotating about its center, drag torque = integral of r * drag(r) dr
  // This works out to: torque = (1/12) * length^3 * viscosity * omega
  const rotDragTorque = -(1/12) * length * length * length * viscosity * omega;

  // Convert torque to forces at endpoints (force = torque / (length/2))
  // Force at A is perpendicular, in direction to oppose rotation
  // Force at B is opposite
  // With force A = f*p and force B = -f*p, the resulting torque is
  // -length*f. Negate here so the endpoint forces reproduce rotDragTorque
  // instead of reversing it and amplifying rotation.
  const rotForceMag = -rotDragTorque / (length / 2);
  const rotDragFxA = px * rotForceMag * 0.5;
  const rotDragFyA = py * rotForceMag * 0.5;
  const rotDragFxB = -px * rotForceMag * 0.5;
  const rotDragFyB = -py * rotForceMag * 0.5;

  // === ACCUMULATE ACCELERATIONS ===
  const massA = nodeA.gene.size * nodeA.gene.size;
  const massB = nodeB.gene.size * nodeB.gene.size;

  // Translational drag split equally
  accelerationA.x += (transDragFx * 0.5) / massA;
  accelerationA.y += (transDragFy * 0.5) / massA;
  accelerationB.x += (transDragFx * 0.5) / massB;
  accelerationB.y += (transDragFy * 0.5) / massB;

  // Rotational drag applied differentially
  accelerationA.x += rotDragFxA / massA;
  accelerationA.y += rotDragFyA / massA;
  accelerationB.x += rotDragFxB / massB;
  accelerationB.y += rotDragFyB / massB;

}

// Calculate actuation energy cost for a creature
function getActuationCost(creature: Creature): number {
  return creature.links.reduce((cost, link) => {
    return cost + link.actuationAmp * link.actuationFreq * 0.001;
  }, 0);
}

// Apply spring forces between linked nodes, with oscillating rest length
// World dimensions are passed to handle toroidal wrapping
function addLinkForces(
  creature: Creature, time: number, width: number, height: number,
  accelerations: Acceleration[],
): void {
  const efficiency = getEnergyEfficiency(creature);

  for (const link of creature.links) {
    const nodeA = creature.nodes[link.nodeA];
    const nodeB = creature.nodes[link.nodeB];
    const accelerationA = accelerations[link.nodeA];
    const accelerationB = accelerations[link.nodeB];

    if (!nodeA || !nodeB) continue;

    // Use toroidal distance for links that may cross boundaries
    const { dx, dy } = toroidalDelta(nodeA.x, nodeA.y, nodeB.x, nodeB.y, width, height);
    const dist = Math.sqrt(dx * dx + dy * dy) || 0.001;

    // Calculate target length (rest length + actuation)
    let targetLength = link.restLength;
    if (efficiency > 0 && link.actuationAmp > 0) {
      const phase = link.actuationPhase + time * link.actuationFreq * 0.1;
      const wave = Math.sin(phase);
      targetLength = link.restLength * (1 + wave * link.actuationAmp * efficiency);
    }

    // Spring force to reach target length
    const displacement = dist - targetLength;
    const springForce = displacement * link.stiffness;

    const nx = dx / dist;
    const ny = dy / dist;

    // Mass proportional to size squared
    const massA = nodeA.gene.size * nodeA.gene.size;
    const massB = nodeB.gene.size * nodeB.gene.size;

    // Damping force - opposes relative velocity along the spring
    // Critical damping: c = 2 * sqrt(k * m_reduced)
    const relVx = nodeB.vx - nodeA.vx;
    const relVy = nodeB.vy - nodeA.vy;
    const relVelAlongSpring = relVx * nx + relVy * ny;
    const reducedMass = (massA * massB) / (massA + massB);
    const criticalDamping = 2 * Math.sqrt(link.stiffness * reducedMass);
    const dampingForce = relVelAlongSpring * criticalDamping * 0.5;  // 0.5x worked before

    // Total force = spring + damping
    const fx = (springForce + dampingForce) * nx;
    const fy = (springForce + dampingForce) * ny;

    // Accumulate forces without changing velocities.
    accelerationA.x += fx / massA;
    accelerationA.y += fy / massA;
    accelerationB.x -= fx / massB;
    accelerationB.y -= fy / massB;
  }
}

// Prevent nodes of the same creature from overlapping
function applySelfCollision(creature: Creature, width: number, height: number): void {
  for (let i = 0; i < creature.nodes.length; i++) {
    for (let j = i + 1; j < creature.nodes.length; j++) {
      const nodeA = creature.nodes[i];
      const nodeB = creature.nodes[j];

      // Use toroidal distance
      const { dx, dy } = toroidalDelta(nodeA.x, nodeA.y, nodeB.x, nodeB.y, width, height);
      const dist = Math.sqrt(dx * dx + dy * dy) || 0.001;
      const minDist = nodeA.gene.size + nodeB.gene.size;

      if (dist < minDist) {
        // Push apart
        const overlap = minDist - dist;
        const nx = dx / dist;
        const ny = dy / dist;

        const massA = nodeA.gene.size * nodeA.gene.size;
        const massB = nodeB.gene.size * nodeB.gene.size;
        const totalMass = massA + massB;

        nodeA.x -= nx * overlap * (massB / totalMass);
        nodeA.y -= ny * overlap * (massB / totalMass);
        nodeB.x += nx * overlap * (massA / totalMass);
        nodeB.y += ny * overlap * (massA / totalMass);
      }
    }
  }
}

// Update positions based on velocities
function integrate(creature: Creature, dt: number): void {
  for (const node of creature.nodes) {
    node.x += node.vx * dt;
    node.y += node.vy * dt;
  }
}

// Wrap position to toroidal world
export function wrapPosition(x: number, y: number, width: number, height: number): { x: number; y: number } {
  const hw = width / 2;
  const hh = height / 2;

  // Wrap x
  let wx = x;
  if (wx < -hw) wx += width;
  else if (wx > hw) wx -= width;

  // Wrap y
  let wy = y;
  if (wy < -hh) wy += height;
  else if (wy > hh) wy -= height;

  return { x: wx, y: wy };
}

// Get shortest vector between two points in toroidal space
export function toroidalDelta(x1: number, y1: number, x2: number, y2: number, width: number, height: number): { dx: number; dy: number } {
  let dx = x2 - x1;
  let dy = y2 - y1;

  // Wrap to shortest path
  if (dx > width / 2) dx -= width;
  else if (dx < -width / 2) dx += width;

  if (dy > height / 2) dy -= height;
  else if (dy < -height / 2) dy += height;

  return { dx, dy };
}

// Apply toroidal wrapping to creature nodes
function applyToroidalWrap(creature: Creature, width: number, height: number): void {
  for (const node of creature.nodes) {
    const wrapped = wrapPosition(node.x, node.y, width, height);
    node.x = wrapped.x;
    node.y = wrapped.y;
  }
}

// Main physics step for a single creature
export function updateCreaturePhysics(
  creature: Creature,
  world: World,
  dt: number
): void {
  if (!creature.alive || dt === 0) return;
  if (!Number.isFinite(dt) || dt < 0) {
    throw new Error('Physics timestep must be finite and nonnegative');
  }

  applySelfCollision(creature, world.config.width, world.config.height);
  const accelerations = creature.nodes.map(() => ({ x: 0, y: 0 }));
  addLinkForces(creature, world.time, world.config.width, world.config.height, accelerations);

  for (const link of creature.links) {
    const nodeA = creature.nodes[link.nodeA];
    const nodeB = creature.nodes[link.nodeB];
    if (nodeA && nodeB) {
      addLinkDrag(
        nodeA, nodeB, world.config.viscosity, world.config.width, world.config.height,
        accelerations[link.nodeA], accelerations[link.nodeB],
      );
    }
  }

  creature.nodes.forEach((node, index) => {
    const acceleration = accelerations[index];
    addNodeDrag(node, world.config.viscosity, acceleration);
    node.vx += acceleration.x * dt;
    node.vy += acceleration.y * dt;
  });
  creature.energy -= getActuationCost(creature) * getEnergyEfficiency(creature) * dt;

  integrate(creature, dt);
  applyToroidalWrap(creature, world.config.width, world.config.height);
}

// Update all physics in the world
export function updatePhysics(world: World, dt: number): void {
  for (const creature of world.creatures) {
    updateCreaturePhysics(creature, world, dt);
  }
}
