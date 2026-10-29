// Stage 3 demo: one creature in one tank. It grows from a seed, and any
// muscles in its genome bend its joints, so it may swim.

import { EnergyLedger, GrowingBody, GrowthGenome } from './growth';
import { HAND_TUNED_SWIMMER, describeGenome, randomGenome } from './plants';
import { Vec } from './swim-physics';

const DT = 0.1;
const HEIGHT = 640;
const MAX_STEPS_PER_FRAME = 30;
const PIXELS_PER_UNIT = 90;
const MAX_TRAIL = 3000;

const canvas = document.getElementById('tank') as HTMLCanvasElement;
const context = canvas.getContext('2d')!;
const playButton = document.getElementById('play') as HTMLButtonElement;
const speedSelect = document.getElementById('speed') as HTMLSelectElement;
const sunSlider = document.getElementById('sun') as HTMLInputElement;
const sunValue = document.getElementById('sunValue') as HTMLSpanElement;
const resetButton = document.getElementById('reset') as HTMLButtonElement;
const randomButton = document.getElementById('random') as HTMLButtonElement;
const handTunedButton = document.getElementById('handTuned') as HTMLButtonElement;

// ?random=N shows random genome N; otherwise the hand-tuned swimmer.
const params = new URLSearchParams(window.location.search);
let randomSeed = params.has('random') ? Number(params.get('random')) || 1 : 0;

let sun = Number(sunSlider.value);
let body: GrowingBody;
let label = '';
let genomeLines: string[] = [];
let trail: Vec[] = [];
let camera: Vec = { x: 0, y: 0 };
let pendingSteps = 0;
let playing = true;
let lastFrame = performance.now();
let rates = { income: 0, upkeep: 0, building: 0, muscle: 0 };
let lastLedger: EnergyLedger;
let lastRateTime = 0;
let scale = PIXELS_PER_UNIT;

function currentGenome(): GrowthGenome {
  return randomSeed === 0 ? HAND_TUNED_SWIMMER : randomGenome(randomSeed, { muscles: true });
}

function reset(): void {
  const genome = currentGenome();
  body = new GrowingBody(genome, () => sun);
  label = randomSeed === 0 ? 'Hand-tuned swimmer' : `Random #${randomSeed}`;
  genomeLines = describeGenome(genome);
  trail = [];
  camera = { x: 0, y: 0 };
  pendingSteps = 0;
  rates = { income: 0, upkeep: 0, building: 0, muscle: 0 };
  lastLedger = { ...body.ledger };
  lastRateTime = 0;
  scale = PIXELS_PER_UNIT;
  history.replaceState(null, '', randomSeed === 0 ? window.location.pathname : `?random=${randomSeed}`);
}

function resize(): void {
  const ratio = window.devicePixelRatio || 1;
  canvas.style.height = `${HEIGHT}px`;
  canvas.width = Math.round(canvas.clientWidth * ratio);
  canvas.height = Math.round(HEIGHT * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
}

// Centre of the living body, for the camera and the trail.
function bodyCentre(): Vec | null {
  const segments = body.worldSegments();
  if (segments.length === 0) {
    return null;
  }
  let x = 0;
  let y = 0;
  for (const { segment } of segments) {
    x += segment.a.x + segment.b.x;
    y += segment.a.y + segment.b.y;
  }
  return { x: x / (2 * segments.length), y: y / (2 * segments.length) };
}

function advance(seconds: number): void {
  pendingSteps = Math.min(pendingSteps + (seconds * Number(speedSelect.value)) / DT, MAX_STEPS_PER_FRAME);
  while (pendingSteps >= 1) {
    body.step(DT);
    pendingSteps -= 1;
    const centre = bodyCentre();
    if (centre && body.alive) {
      trail.push(centre);
      if (trail.length > MAX_TRAIL) {
        trail.shift();
      }
    }
  }
  if (!body.alive) {
    rates = { income: 0, upkeep: 0, building: 0, muscle: 0 };
    return;
  }
  const elapsed = body.time - lastRateTime;
  if (elapsed >= 2) {
    const l = body.ledger;
    rates = {
      income: (l.income - lastLedger.income) / elapsed,
      upkeep: (l.upkeep - lastLedger.upkeep) / elapsed,
      building: (l.building - lastLedger.building) / elapsed,
      muscle: (l.muscle - lastLedger.muscle) / elapsed,
    };
    lastLedger = { ...l };
    lastRateTime = body.time;
  }
}

function tissueColor(photosynthesis: number, density: number): string {
  if (density < 0) {
    return '#d9534f';
  }
  const brightness = 0.45 + 0.55 * Math.min(1, density / 4);
  const r = (150 - 90 * photosynthesis) * brightness;
  const g = (125 + 95 * photosynthesis) * brightness;
  const b = (90 - 40 * photosynthesis) * brightness;
  return `rgb(${r.toFixed(0)}, ${g.toFixed(0)}, ${b.toFixed(0)})`;
}

function draw(): void {
  const width = canvas.clientWidth;
  const segments = body.worldSegments(true);

  // Zoom out if the body outgrows the view; follow its centre smoothly.
  const living = segments.filter(({ index }) => body.modules[index].alive);
  if (living.length > 0) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const { segment } of living) {
      for (const p of [segment.a, segment.b]) {
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
      }
    }
    scale = Math.min(scale, (width * 0.6) / (maxX - minX + 1), (HEIGHT * 0.6) / (maxY - minY + 1));
  }
  const centre = bodyCentre();
  if (centre) {
    camera.x += (centre.x - camera.x) * 0.05;
    camera.y += (centre.y - camera.y) * 0.05;
  }
  const toScreen = (p: Vec) => ({
    x: width / 2 + (p.x - camera.x) * scale,
    y: HEIGHT / 2 - (p.y - camera.y) * scale,
  });

  // Water, warmer with more sun, with a one-unit grid so motion is visible.
  const glow = Math.min(1, sun / 2);
  context.fillStyle = `rgb(${(14 + 30 * glow).toFixed(0)}, ${(22 + 22 * glow).toFixed(0)}, ${(32 - 6 * glow).toFixed(0)})`;
  context.fillRect(0, 0, width, HEIGHT);
  context.strokeStyle = 'rgba(255, 255, 255, 0.05)';
  context.lineWidth = 1;
  const left = camera.x - width / 2 / scale;
  const top = camera.y + HEIGHT / 2 / scale;
  for (let gx = Math.floor(left); gx <= left + width / scale + 1; gx++) {
    const x = toScreen({ x: gx, y: 0 }).x;
    context.beginPath(); context.moveTo(x, 0); context.lineTo(x, HEIGHT); context.stroke();
  }
  for (let gy = Math.floor(top - HEIGHT / scale) - 1; gy <= top + 1; gy++) {
    const y = toScreen({ x: 0, y: gy }).y;
    context.beginPath(); context.moveTo(0, y); context.lineTo(width, y); context.stroke();
  }

  // Trail of the body's centre.
  context.strokeStyle = 'rgba(126, 184, 230, 0.5)';
  context.lineWidth = 1.5;
  context.beginPath();
  trail.forEach((p, i) => {
    const s = toScreen(p);
    if (i === 0) context.moveTo(s.x, s.y); else context.lineTo(s.x, s.y);
  });
  context.stroke();

  // Body, then a dot at every joint that has a muscle.
  context.lineCap = 'round';
  for (const { index, segment } of segments) {
    const m = body.modules[index];
    const gene = body.gene(m);
    const area = Math.max(body.area(m), 0.05 * gene.width);
    const a = toScreen(segment.a);
    const b = toScreen(segment.b);
    context.strokeStyle = m.alive ? tissueColor(gene.photosynthesis, m.energy / area) : 'rgba(120, 120, 120, 0.35)';
    context.lineWidth = Math.max(1.5, gene.width * scale);
    context.beginPath(); context.moveTo(a.x, a.y); context.lineTo(b.x, b.y); context.stroke();
  }
  for (const { index, segment } of segments) {
    if (!body.modules[index].alive || !body.hasMuscle(index)) {
      continue;
    }
    const a = toScreen(segment.a);
    context.fillStyle = '#f2b35a';
    context.beginPath(); context.arc(a.x, a.y, Math.max(3, 0.06 * scale), 0, Math.PI * 2); context.fill();
  }

  // Text.
  context.fillStyle = '#d8e2ec';
  context.font = '600 15px system-ui, sans-serif';
  context.fillText(label, 14, 24);
  context.fillStyle = '#8a9bb0';
  context.font = '11px ui-monospace, monospace';
  genomeLines.forEach((line, k) => context.fillText(line, 14, 44 + k * 14));

  const swum = trail.length > 0 ? Math.hypot(trail[trail.length - 1].x - trail[0].x, trail[trail.length - 1].y - trail[0].y) : 0;
  const status = !body.alive ? 'dead' : 'alive';
  context.font = '13px system-ui, sans-serif';
  context.fillText(
    `${status} · ${body.time.toFixed(0)} s · ${body.livingCount()} segments · ${body.deaths} died · moved ${swum.toFixed(2)} units from start`,
    14, HEIGHT - 34,
  );
  context.fillText(
    `stored ${body.totalEnergy().toFixed(1)} · per second: sun +${rates.income.toFixed(2)}, upkeep −${rates.upkeep.toFixed(2)}, building −${rates.building.toFixed(2)}, muscles −${rates.muscle.toFixed(3)}`,
    14, HEIGHT - 14,
  );
  context.fillStyle = '#f2b35a';
  context.fillText('● muscle', width - 80, HEIGHT - 14);
}

function frame(now: number): void {
  const seconds = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  if (playing) {
    advance(seconds);
  }
  draw();
  requestAnimationFrame(frame);
}

playButton.addEventListener('click', () => {
  playing = !playing;
  playButton.textContent = playing ? 'Pause' : 'Play';
});
sunSlider.addEventListener('input', () => {
  sun = Number(sunSlider.value);
  sunValue.textContent = sun.toFixed(2);
});
resetButton.addEventListener('click', reset);
randomButton.addEventListener('click', () => {
  randomSeed = 1 + Math.floor(Math.random() * 99999);
  reset();
});
handTunedButton.addEventListener('click', () => {
  randomSeed = 0;
  reset();
});
window.addEventListener('resize', resize);

resize();
reset();
requestAnimationFrame(frame);
