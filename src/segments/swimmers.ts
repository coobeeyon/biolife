// Hand-built scaffolding swimmers with hard-coded strokes. Each is defined by
// the shape it takes at every moment; the physics decides how it moves.

import { Segment, Shape, Swimmer, Vec } from './swim-physics';

const TAU = Math.PI * 2;

function smoothstep(x: number): number {
  return x * x * (3 - 2 * x);
}

function cyclePhase(time: number, period: number): number {
  const phase = (time / period) % 1;
  return phase < 0 ? phase + 1 : phase;
}

// Visit corners of a loop in shape space in order, easing in and out of each
// corner so the shape changes smoothly.
function cornerLoop(corners: number[][], phase: number): number[] {
  const position = phase * corners.length;
  const edge = Math.min(Math.floor(position), corners.length - 1);
  const e = smoothstep(position - edge);
  const from = corners[edge];
  const to = corners[(edge + 1) % corners.length];
  return from.map((value, i) => value + (to[i] - value) * e);
}

function ray(from: Vec, angle: number, length: number): Segment {
  return { a: from, b: { x: from.x + Math.cos(angle) * length, y: from.y + Math.sin(angle) * length } };
}

export interface StrokeOptions {
  reverse?: boolean;              // Run the same stroke backward in time
}

export interface FlapperOptions extends StrokeOptions {
  flickFraction?: number;         // Share of the cycle spent on the fast flick
}

// Body plus one hinged tail flapping back and forth. Its stroke is
// deliberately lopsided in time: a fast flick one way and a slow return.
// In syrup that makes no difference, so it should go nowhere.
export function createFlapper(options: FlapperOptions = {}): Swimmer {
  const amplitude = 1.0;
  const flickFraction = options.flickFraction ?? 0.2;
  const period = 4;

  const tailAngle = (time: number) => {
    let phase = cyclePhase(time, period);
    if (options.reverse) {
      phase = 1 - phase;
    }
    if (phase < flickFraction) {
      return -amplitude + 2 * amplitude * smoothstep(phase / flickFraction);
    }
    return amplitude - 2 * amplitude * smoothstep((phase - flickFraction) / (1 - flickFraction));
  };

  return {
    name: 'Single hinge',
    period,
    bodyLength: 2,
    shapeAt(time: number): Shape {
      const hinge = { x: 0, y: 0 };
      return [
        { a: hinge, b: { x: 1, y: 0 } },
        ray(hinge, Math.PI + tailAngle(time), 1),
      ];
    },
  };
}

// Purcell's three-link swimmer: three equal segments, two hinges, the hinge
// angles tracing a circle in shape space.
export function createPurcell(options: StrokeOptions = {}): Swimmer {
  const amplitude = 1.0;
  const period = 4;
  const direction = options.reverse ? 1 : -1;

  return {
    name: 'Three segments',
    period,
    bodyLength: 3,
    shapeAt(time: number): Shape {
      const phase = TAU * cyclePhase(time, period) * direction;
      const front = amplitude * Math.cos(phase);
      const back = amplitude * Math.sin(phase);
      const frontHinge = { x: 0.5, y: 0 };
      const backHinge = { x: -0.5, y: 0 };
      return [
        { a: backHinge, b: frontHinge },
        ray(frontHinge, front, 1),
        ray(backHinge, Math.PI + back, 1),
      ];
    },
  };
}

// Frog: a torso with two mirrored two-segment legs at the hip. The kick
// cycles through three leg poses: legs straight back together, knees drawn up
// and out with feet tucked behind, then legs straight out to the sides; from
// there the straight legs sweep back together, which is the power stroke.
// The shape loop is hip spread and knee bend.
export const FROG_POSES = {
  together: [0.12, 0.0],
  tucked: [1.9, 2.5],
  spread: [1.45, 0.05],
};

export function createFrog(options: StrokeOptions = {}): Swimmer {
  const period = 4;
  const torsoLength = 1.4;
  const thigh = 0.8;
  const shin = 0.8;
  const corners = [FROG_POSES.together, FROG_POSES.tucked, FROG_POSES.spread];

  return {
    name: 'Frog legs',
    period,
    bodyLength: torsoLength + thigh + shin,
    shapeAt(time: number): Shape {
      let phase = cyclePhase(time, period);
      if (options.reverse) {
        phase = 1 - phase;
      }
      const [spread, bend] = cornerLoop(corners, phase);
      const hip = { x: 0, y: 0 };
      const segments: Shape = [{ a: hip, b: { x: torsoLength, y: 0 } }];

      for (const side of [1, -1]) {
        const thighAngle = side * (Math.PI - spread);
        const thighSegment = ray(hip, thighAngle, thigh);
        segments.push(thighSegment);
        segments.push(ray(thighSegment.b, thighAngle + side * bend, shin));
      }
      return segments;
    },
  };
}
