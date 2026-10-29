// Rigid segments swimming in syrup.
//
// Fluid model: resistive force theory in the overdamped (low-Reynolds) limit.
// Each point on a segment feels drag opposing its velocity, stronger broadside
// (normalDrag) than lengthwise (tangentDrag). Inertia is ignored, so at every
// instant the swimmer's total force and torque must be zero. Given the shape
// and how fast the shape is changing, that condition fixes the rigid-body
// velocity of the whole swimmer; integrating it gives the swimming motion.
//
// Actuation is hard-coded: a swimmer is a function from time to its shape in
// its own body frame. Nothing here knows about muscles or energy budgets yet.

export interface Vec {
  x: number;
  y: number;
}

// Endpoints of one rigid segment in the swimmer's body frame.
export interface Segment {
  a: Vec;
  b: Vec;
}

export type Shape = Segment[];

export interface Swimmer {
  name: string;
  period: number;                 // Seconds per stroke cycle
  bodyLength: number;             // Reference length for reporting distances
  shapeAt(time: number): Shape;   // Hard-coded actuation
}

export interface Fluid {
  normalDrag: number;             // Drag per unit length per unit broadside speed
  tangentDrag: number;            // Drag per unit length per unit lengthwise speed
}

// A slender rod in viscous fluid has roughly twice the broadside drag of its
// lengthwise drag.
export const SYRUP: Fluid = { normalDrag: 2, tangentDrag: 1 };

export interface Pose {
  x: number;
  y: number;
  heading: number;                // Radians; body +x points along this heading
}

// Velocity of the body frame, expressed in body-frame coordinates.
export interface BodyVelocity {
  vx: number;
  vy: number;
  omega: number;
  power: number;                  // Rate of energy dissipated into the fluid
}

// Three-point Gauss-Legendre rule on [0, 1]. Velocity and drag vary linearly
// along a rigid segment, so force and torque integrals are low-order
// polynomials and this rule is exact for them.
const GAUSS_POINTS = [
  { s: 0.5 - Math.sqrt(15) / 10, w: 5 / 18 },
  { s: 0.5, w: 8 / 18 },
  { s: 0.5 + Math.sqrt(15) / 10, w: 5 / 18 },
];

interface QuadraturePoint {
  segment: number;
  r: Vec;       // Position in body frame
  u: Vec;       // Velocity from shape change alone, in body frame
  t: Vec;       // Unit tangent
  weight: number;
}

function lerp(a: Vec, b: Vec, s: number): Vec {
  return { x: a.x + (b.x - a.x) * s, y: a.y + (b.y - a.y) * s };
}

// Body-frame velocities of a segment's two endpoints due to shape change.
export interface SegmentMotion {
  a: Vec;
  b: Vec;
}

// Shape velocity of a swimmer whose stroke is a function of time, by central
// difference.
function strokeMotion(swimmer: Swimmer, time: number): SegmentMotion[] {
  const h = swimmer.period * 1e-6;
  const before = swimmer.shapeAt(time - h);
  const after = swimmer.shapeAt(time + h);
  return before.map((segment, index) => ({
    a: { x: (after[index].a.x - segment.a.x) / (2 * h), y: (after[index].a.y - segment.a.y) / (2 * h) },
    b: { x: (after[index].b.x - segment.b.x) / (2 * h), y: (after[index].b.y - segment.b.y) / (2 * h) },
  }));
}

function quadraturePoints(now: Shape, motion: SegmentMotion[]): QuadraturePoint[] {
  const points: QuadraturePoint[] = [];

  now.forEach((segment, index) => {
    const dx = segment.b.x - segment.a.x;
    const dy = segment.b.y - segment.a.y;
    const length = Math.hypot(dx, dy);
    if (length === 0) {
      return;
    }
    const t = { x: dx / length, y: dy / length };

    for (const { s, w } of GAUSS_POINTS) {
      points.push({
        segment: index,
        r: lerp(segment.a, segment.b, s),
        u: lerp(motion[index].a, motion[index].b, s),
        t,
        weight: w * length,
      });
    }
  });

  return points;
}

// Drag force density on a point moving with velocity v.
function dragDensity(v: Vec, t: Vec, fluid: Fluid): Vec {
  const along = v.x * t.x + v.y * t.y;
  const nx = v.x - along * t.x;
  const ny = v.y - along * t.y;
  return {
    x: -(fluid.tangentDrag * along * t.x + fluid.normalDrag * nx),
    y: -(fluid.tangentDrag * along * t.y + fluid.normalDrag * ny),
  };
}

function pointVelocity(
  point: QuadraturePoint,
  vx: number,
  vy: number,
  omega: number,
  includeShapeChange: boolean,
): Vec {
  return {
    x: vx - omega * point.r.y + (includeShapeChange ? point.u.x : 0),
    y: vy + omega * point.r.x + (includeShapeChange ? point.u.y : 0),
  };
}

// Total drag force and torque (about the body origin).
function wrench(
  points: QuadraturePoint[],
  fluid: Fluid,
  vx: number,
  vy: number,
  omega: number,
  includeShapeChange: boolean,
): [number, number, number] {
  let fx = 0;
  let fy = 0;
  let torque = 0;
  for (const point of points) {
    const v = pointVelocity(point, vx, vy, omega, includeShapeChange);
    const f = dragDensity(v, point.t, fluid);
    fx += point.weight * f.x;
    fy += point.weight * f.y;
    torque += point.weight * (point.r.x * f.y - point.r.y * f.x);
  }
  return [fx, fy, torque];
}

function solve3(m: number[][], rhs: number[]): number[] {
  const det = (a: number[][]) =>
    a[0][0] * (a[1][1] * a[2][2] - a[1][2] * a[2][1]) -
    a[0][1] * (a[1][0] * a[2][2] - a[1][2] * a[2][0]) +
    a[0][2] * (a[1][0] * a[2][1] - a[1][1] * a[2][0]);
  const d = det(m);
  return [0, 1, 2].map(column => {
    const replaced = m.map((row, i) => row.map((value, j) => (j === column ? rhs[i] : value)));
    return det(replaced) / d;
  });
}

// Rigid-body velocity that makes the swimmer force-free and torque-free.
export function bodyVelocity(swimmer: Swimmer, time: number, fluid: Fluid = SYRUP): BodyVelocity {
  return forceFreeVelocity(swimmer.shapeAt(time), strokeMotion(swimmer, time), fluid);
}

// Same, for any body given its current shape and how fast each segment's
// endpoints are moving in the body frame.
export function forceFreeVelocity(shape: Shape, motion: SegmentMotion[], fluid: Fluid = SYRUP): BodyVelocity {
  const points = quadraturePoints(shape, motion);
  if (points.length === 0) {
    return { vx: 0, vy: 0, omega: 0, power: 0 };
  }

  // Drag is linear in velocity: wrench = A * [vx, vy, omega] + b.
  const columns = [
    wrench(points, fluid, 1, 0, 0, false),
    wrench(points, fluid, 0, 1, 0, false),
    wrench(points, fluid, 0, 0, 1, false),
  ];
  const a = [0, 1, 2].map(row => columns.map(column => column[row]));
  const b = wrench(points, fluid, 0, 0, 0, true);
  const [vx, vy, omega] = solve3(a, b.map(value => -value));

  let power = 0;
  for (const point of points) {
    const v = pointVelocity(point, vx, vy, omega, true);
    const f = dragDensity(v, point.t, fluid);
    power -= point.weight * (f.x * v.x + f.y * v.y);
  }

  return { vx, vy, omega, power };
}

// Drag force on each quadrature point (already weighted by its share of
// segment length), given the body's solved velocity. Used to work out the
// torque each joint must supply.
export function pointForces(
  shape: Shape,
  motion: SegmentMotion[],
  velocity: BodyVelocity,
  fluid: Fluid = SYRUP,
): { segment: number; r: Vec; f: Vec }[] {
  return quadraturePoints(shape, motion).map(point => {
    const v = pointVelocity(point, velocity.vx, velocity.vy, velocity.omega, true);
    const f = dragDensity(v, point.t, fluid);
    return { segment: point.segment, r: point.r, f: { x: f.x * point.weight, y: f.y * point.weight } };
  });
}

// Residual force and torque after solving; should be zero up to rounding.
export function residualWrench(swimmer: Swimmer, time: number, fluid: Fluid = SYRUP): [number, number, number] {
  const velocity = bodyVelocity(swimmer, time, fluid);
  const points = quadraturePoints(swimmer.shapeAt(time), strokeMotion(swimmer, time));
  return wrench(points, fluid, velocity.vx, velocity.vy, velocity.omega, true);
}

export function toWorld(point: Vec, pose: Pose): Vec {
  const c = Math.cos(pose.heading);
  const s = Math.sin(pose.heading);
  return {
    x: pose.x + c * point.x - s * point.y,
    y: pose.y + s * point.x + c * point.y,
  };
}

export class SwimSimulation {
  time = 0;
  pose: Pose;
  dissipated = 0;                 // Energy lost to the fluid so far

  constructor(
    readonly swimmer: Swimmer,
    readonly fluid: Fluid = SYRUP,
    pose: Pose = { x: 0, y: 0, heading: 0 },
  ) {
    this.pose = { ...pose };
  }

  // Fourth-order Runge-Kutta on position, heading, and dissipated energy.
  step(dt: number): void {
    const derivative = (time: number, heading: number) => {
      const v = bodyVelocity(this.swimmer, time, this.fluid);
      const c = Math.cos(heading);
      const s = Math.sin(heading);
      return [c * v.vx - s * v.vy, s * v.vx + c * v.vy, v.omega, v.power];
    };

    const t = this.time;
    const h = this.pose.heading;
    const k1 = derivative(t, h);
    const k2 = derivative(t + dt / 2, h + (dt / 2) * k1[2]);
    const k3 = derivative(t + dt / 2, h + (dt / 2) * k2[2]);
    const k4 = derivative(t + dt, h + dt * k3[2]);
    const delta = [0, 1, 2, 3].map(i => (dt / 6) * (k1[i] + 2 * k2[i] + 2 * k3[i] + k4[i]));

    this.pose.x += delta[0];
    this.pose.y += delta[1];
    this.pose.heading += delta[2];
    this.dissipated += delta[3];
    this.time += dt;
  }

  worldShape(): Shape {
    return this.swimmer.shapeAt(this.time).map(segment => ({
      a: toWorld(segment.a, this.pose),
      b: toWorld(segment.b, this.pose),
    }));
  }
}

export interface CycleResult {
  forward: number;                // Along the heading at the start of the cycle
  lateral: number;
  yaw: number;
  dissipated: number;
}

// Run one full stroke cycle and report displacement in the starting body frame.
export function runCycle(simulation: SwimSimulation, stepsPerCycle: number): CycleResult {
  const start = { ...simulation.pose };
  const startEnergy = simulation.dissipated;
  const dt = simulation.swimmer.period / stepsPerCycle;
  for (let i = 0; i < stepsPerCycle; i++) {
    simulation.step(dt);
  }
  const dx = simulation.pose.x - start.x;
  const dy = simulation.pose.y - start.y;
  const c = Math.cos(start.heading);
  const s = Math.sin(start.heading);
  return {
    forward: c * dx + s * dy,
    lateral: -s * dx + c * dy,
    yaw: simulation.pose.heading - start.heading,
    dissipated: simulation.dissipated - startEnergy,
  };
}
