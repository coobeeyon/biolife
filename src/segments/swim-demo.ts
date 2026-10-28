// Stage 1 demo: three hard-coded swimmers side by side, one lane each.

import { SwimSimulation, Swimmer, Vec, runCycle } from './swim-physics';
import { StrokeOptions, createFlapper, createFrog, createPurcell } from './swimmers';

const STEPS_PER_CYCLE = 400;
const PIXELS_PER_UNIT = 48;
const LANE_HEIGHT = 220;
const START_X = 4;
const MAX_TRAIL = 4000;

interface LaneSpec {
  create: (options: StrokeOptions) => Swimmer;
  color: string;
  caption: string;
}

const LANES: LaneSpec[] = [
  {
    create: createFrog,
    color: '#7ed957',
    caption: 'Tuck, kick out, sweep together',
  },
  {
    create: createPurcell,
    color: '#5ab0f2',
    caption: 'Two hinges moving out of step',
  },
  {
    create: createFlapper,
    color: '#f28c5a',
    caption: 'One hinge: fast flick, slow return',
  },
];

interface Lane {
  spec: LaneSpec;
  simulation: SwimSimulation;
  trail: Vec[];
  pendingSteps: number;           // Fractional steps carried between frames
  steps: number;
  strokes: number;                // Completed stroke cycles
  strokeEnd: Vec;                 // Position at the end of the last completed stroke
}

const canvas = document.getElementById('lanes') as HTMLCanvasElement;
const context = canvas.getContext('2d')!;
const playButton = document.getElementById('play') as HTMLButtonElement;
const speedSelect = document.getElementById('speed') as HTMLSelectElement;
const reverseBox = document.getElementById('reverse') as HTMLInputElement;
const resetButton = document.getElementById('reset') as HTMLButtonElement;

let lanes: Lane[] = [];
let playing = true;
let lastFrame = performance.now();

// Turn each swimmer so its net direction of travel points right. The
// three-segment swimmer's middle segment is not aligned with its path.
function travelHeading(swimmer: Swimmer): number {
  const probe = new SwimSimulation(swimmer);
  const cycle = runCycle(probe, STEPS_PER_CYCLE);
  if (Math.hypot(cycle.forward, cycle.lateral) < 1e-6) {
    return 0;
  }
  const heading = -Math.atan2(cycle.lateral, cycle.forward);
  // Keep reversed swimmers facing the same way, so they visibly back up.
  return cycle.forward < 0 ? heading + Math.PI : heading;
}

function reset(): void {
  const options = { reverse: reverseBox.checked };
  lanes = LANES.map(spec => {
    const swimmer = spec.create(options);
    const simulation = new SwimSimulation(swimmer, undefined, {
      x: START_X,
      y: 0,
      heading: travelHeading(swimmer),
    });
    return {
      spec,
      simulation,
      trail: [{ x: START_X, y: 0 }],
      pendingSteps: 0,
      steps: 0,
      strokes: 0,
      strokeEnd: { x: START_X, y: 0 },
    };
  });
}

function resize(): void {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = LANE_HEIGHT * LANES.length;
  canvas.style.height = `${height}px`;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function advance(seconds: number): void {
  const speed = Number(speedSelect.value);
  for (const lane of lanes) {
    const dt = lane.simulation.swimmer.period / STEPS_PER_CYCLE;
    lane.pendingSteps += (seconds * speed) / dt;
    const steps = Math.floor(lane.pendingSteps);
    lane.pendingSteps -= steps;
    for (let i = 0; i < steps; i++) {
      lane.simulation.step(dt);
      lane.steps++;
      const position = { x: lane.simulation.pose.x, y: lane.simulation.pose.y };
      lane.trail.push(position);
      // Only compare whole strokes: mid-stroke, a swimmer that goes nowhere
      // still rocks back and forth.
      if (lane.steps % STEPS_PER_CYCLE === 0) {
        lane.strokes++;
        lane.strokeEnd = position;
      }
    }
    if (lane.trail.length > MAX_TRAIL) {
      lane.trail.splice(0, lane.trail.length - MAX_TRAIL);
    }
  }
}

function drawLane(lane: Lane, index: number, width: number): void {
  const top = index * LANE_HEIGHT;
  const centerY = top + LANE_HEIGHT / 2 + 10;
  const widthUnits = width / PIXELS_PER_UNIT;
  const pose = lane.simulation.pose;
  // Follow the swimmer in whichever direction it travels.
  const ahead = pose.x - widthUnits * 0.7;
  const behind = pose.x - 3;
  const cameraX = ahead > 0 ? ahead : Math.min(0, behind);
  const toScreen = (p: Vec) => ({
    x: (p.x - cameraX) * PIXELS_PER_UNIT,
    y: centerY - p.y * PIXELS_PER_UNIT,
  });

  context.save();
  context.beginPath();
  context.rect(0, top, width, LANE_HEIGHT);
  context.clip();

  context.fillStyle = index % 2 === 0 ? '#0e1620' : '#101a25';
  context.fillRect(0, top, width, LANE_HEIGHT);

  // Grid, one line per world unit.
  context.strokeStyle = '#1d2a38';
  context.lineWidth = 1;
  for (let gx = Math.floor(cameraX); gx <= cameraX + widthUnits + 1; gx++) {
    const x = (gx - cameraX) * PIXELS_PER_UNIT;
    context.beginPath();
    context.moveTo(x, top);
    context.lineTo(x, top + LANE_HEIGHT);
    context.stroke();
  }
  for (let gy = -3; gy <= 3; gy++) {
    const y = centerY - gy * PIXELS_PER_UNIT;
    context.beginPath();
    context.moveTo(0, y);
    context.lineTo(width, y);
    context.stroke();
  }

  // Start line.
  const startX = (START_X - cameraX) * PIXELS_PER_UNIT;
  context.strokeStyle = '#506478';
  context.setLineDash([4, 4]);
  context.beginPath();
  context.moveTo(startX, top + 30);
  context.lineTo(startX, top + LANE_HEIGHT);
  context.stroke();
  context.setLineDash([]);

  // Trail of the body origin.
  context.strokeStyle = lane.spec.color + '88';
  context.lineWidth = 1.5;
  context.beginPath();
  lane.trail.forEach((point, i) => {
    const s = toScreen(point);
    if (i === 0) {
      context.moveTo(s.x, s.y);
    } else {
      context.lineTo(s.x, s.y);
    }
  });
  context.stroke();

  // Body.
  const shape = lane.simulation.worldShape();
  context.strokeStyle = lane.spec.color;
  context.lineCap = 'round';
  context.lineWidth = 0.14 * PIXELS_PER_UNIT;
  for (const segment of shape) {
    const a = toScreen(segment.a);
    const b = toScreen(segment.b);
    context.beginPath();
    context.moveTo(a.x, a.y);
    context.lineTo(b.x, b.y);
    context.stroke();
  }
  context.fillStyle = '#0b1118';
  for (const segment of shape) {
    for (const end of [segment.a, segment.b]) {
      const p = toScreen(end);
      context.beginPath();
      context.arc(p.x, p.y, 0.04 * PIXELS_PER_UNIT, 0, Math.PI * 2);
      context.fill();
    }
  }

  // Readout.
  const swimmer = lane.simulation.swimmer;
  const strokes = lane.strokes;
  const net = (lane.strokeEnd.x - START_X) / swimmer.bodyLength;
  context.fillStyle = '#d8e2ec';
  context.font = '600 14px system-ui, sans-serif';
  context.fillText(swimmer.name, 12, top + 20);
  context.fillStyle = '#8a9bb0';
  context.font = '13px system-ui, sans-serif';
  context.fillText(lane.spec.caption, 12, top + 38);
  const perStroke = strokes >= 1 ? net / strokes : 0;
  context.fillText(
    `${strokes} complete strokes · net ${net.toFixed(3)} body lengths` +
      (strokes >= 1 ? ` · ${perStroke.toFixed(4)} per stroke` : ''),
    12,
    top + LANE_HEIGHT - 12,
  );

  context.restore();
}

function frame(now: number): void {
  const seconds = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  if (playing) {
    advance(seconds);
  }
  const width = canvas.clientWidth;
  lanes.forEach((lane, index) => drawLane(lane, index, width));
  requestAnimationFrame(frame);
}

playButton.addEventListener('click', () => {
  playing = !playing;
  playButton.textContent = playing ? 'Pause' : 'Play';
});
reverseBox.addEventListener('change', reset);
resetButton.addEventListener('click', reset);
window.addEventListener('resize', resize);

resize();
reset();
requestAnimationFrame(frame);
