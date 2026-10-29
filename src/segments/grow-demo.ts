// Stage 2 demo: four hand-written genomes growing side by side from a seed.

import { EnergyLedger, GrowingBody } from './growth';
import { PLANTS, describeGenome, randomGenome } from './plants';
import { Vec } from './swim-physics';

const DT = 0.1;
const PANEL_HEIGHT = 380;
const MAX_STEPS_PER_FRAME = 40;
const MAX_SCALE = 140;            // Pixels per unit when the plant is tiny

interface Panel {
  label: string;
  caption: string;
  genomeLines: string[];
  body: GrowingBody;
  pendingSteps: number;
  scale: number;
  center: Vec;
  rates: { income: number; upkeep: number; building: number };
  lastLedger: EnergyLedger;
  lastRateTime: number;
}

const canvas = document.getElementById('plants') as HTMLCanvasElement;
const context = canvas.getContext('2d')!;
const playButton = document.getElementById('play') as HTMLButtonElement;
const speedSelect = document.getElementById('speed') as HTMLSelectElement;
const sunSlider = document.getElementById('sun') as HTMLInputElement;
const sunValue = document.getElementById('sunValue') as HTMLSpanElement;
const resetButton = document.getElementById('reset') as HTMLButtonElement;
const newRandomButton = document.getElementById('random') as HTMLButtonElement;
const examplesButton = document.getElementById('examples') as HTMLButtonElement;

let sun = Number(sunSlider.value);
let panels: Panel[] = [];
let playing = true;
let lastFrame = performance.now();

// ?random=N shows four random genomes, seeds N to N+3; otherwise the
// hand-written examples.
const params = new URLSearchParams(window.location.search);
let randomStart = params.has('random') ? Number(params.get('random')) || 1 : 0;

function plantsToShow() {
  if (randomStart === 0) {
    return PLANTS;
  }
  return [0, 1, 2, 3].map(k => ({
    genome: randomGenome(randomStart + k),
    label: `Random #${randomStart + k}`,
    caption: '',
  }));
}

function reset(): void {
  panels = plantsToShow().map(plant => {
    const body = new GrowingBody(plant.genome, () => sun);
    return {
      label: plant.label,
      caption: plant.caption,
      genomeLines: randomStart === 0 ? [] : describeGenome(plant.genome),
      body,
      pendingSteps: 0,
      scale: MAX_SCALE,
      center: { x: 0, y: 0 },
      rates: { income: 0, upkeep: 0, building: 0 },
      lastLedger: { ...body.ledger },
      lastRateTime: 0,
    };
  });
}

function columns(): number {
  return canvas.clientWidth > 900 ? 2 : 1;
}

function resize(): void {
  const ratio = window.devicePixelRatio || 1;
  const rows = Math.ceil(PLANTS.length / columns());
  canvas.style.height = `${rows * PANEL_HEIGHT}px`;
  canvas.width = Math.round(canvas.clientWidth * ratio);
  canvas.height = Math.round(rows * PANEL_HEIGHT * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function advance(seconds: number): void {
  const speed = Number(speedSelect.value);
  for (const panel of panels) {
    panel.pendingSteps = Math.min(panel.pendingSteps + (seconds * speed) / DT, MAX_STEPS_PER_FRAME);
    while (panel.pendingSteps >= 1) {
      panel.body.step(DT);
      panel.pendingSteps -= 1;
    }
    if (!panel.body.alive) {
      panel.rates = { income: 0, upkeep: 0, building: 0 };
      continue;
    }
    // Energy flow rates, averaged over the last few simulated seconds.
    const elapsed = panel.body.time - panel.lastRateTime;
    if (elapsed >= 2) {
      const l = panel.body.ledger;
      panel.rates = {
        income: (l.income - panel.lastLedger.income) / elapsed,
        upkeep: (l.upkeep - panel.lastLedger.upkeep) / elapsed,
        building: (l.building - panel.lastLedger.building) / elapsed,
      };
      panel.lastLedger = { ...l };
      panel.lastRateTime = panel.body.time;
    }
  }
}

function tissueColor(photosynthesis: number, density: number): string {
  if (density < 0) {
    return '#d9534f';
  }
  // Tan stem to green leaf; brighter with more stored energy per unit area.
  const brightness = 0.45 + 0.55 * Math.min(1, density / 4);
  const r = (150 - 90 * photosynthesis) * brightness;
  const g = (125 + 95 * photosynthesis) * brightness;
  const b = (90 - 40 * photosynthesis) * brightness;
  return `rgb(${r.toFixed(0)}, ${g.toFixed(0)}, ${b.toFixed(0)})`;
}

function status(panel: Panel): string {
  const body = panel.body;
  if (!body.alive) {
    return 'dead';
  }
  if (body.livingCount() >= body.params.maxSegments) {
    return 'segment limit reached';
  }
  const growing = body.modules.some(m => m.alive && (m.length < body.gene(m).maxLength - 1e-9 || !m.sprouted));
  return growing ? 'growing' : 'full grown';
}

function drawPanel(panel: Panel, index: number, panelWidth: number): void {
  const left = (index % columns()) * panelWidth;
  const top = Math.floor(index / columns()) * PANEL_HEIGHT;
  const body = panel.body;
  const segments = body.worldSegments(true);

  // Fit the plant in view, zooming out smoothly as it grows and never back in.
  if (segments.length > 0) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const { segment } of segments) {
      for (const p of [segment.a, segment.b]) {
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
      }
    }
    const fit = Math.min((panelWidth - 40) / (maxX - minX + 1), (PANEL_HEIGHT - 110) / (maxY - minY + 1));
    panel.scale = Math.min(panel.scale, fit, MAX_SCALE);
    const target = { x: (minX + maxX) / 2, y: (minY + maxY) / 2 };
    panel.center.x += (target.x - panel.center.x) * 0.1;
    panel.center.y += (target.y - panel.center.y) * 0.1;
  }
  const cx = left + panelWidth / 2;
  const cy = top + 50 + (PANEL_HEIGHT - 110) / 2;
  const toScreen = (p: Vec) => ({
    x: cx + (p.x - panel.center.x) * panel.scale,
    y: cy - (p.y - panel.center.y) * panel.scale,
  });

  context.save();
  context.beginPath();
  context.rect(left, top, panelWidth, PANEL_HEIGHT);
  context.clip();

  // Sunlit water: warmer with more sun.
  const glow = Math.min(1, sun / 2);
  context.fillStyle = `rgb(${(14 + 30 * glow).toFixed(0)}, ${(22 + 22 * glow).toFixed(0)}, ${(32 - 6 * glow).toFixed(0)})`;
  context.fillRect(left, top, panelWidth, PANEL_HEIGHT);
  context.strokeStyle = '#0b1118';
  context.lineWidth = 2;
  context.strokeRect(left, top, panelWidth, PANEL_HEIGHT);

  // Body: each segment drawn at its real width.
  context.lineCap = 'round';
  for (const { index: i, segment } of segments) {
    const m = body.modules[i];
    const gene = body.gene(m);
    const area = Math.max(body.area(m), 0.05 * gene.width);
    const a = toScreen(segment.a);
    const b = toScreen(segment.b);
    // Dead tissue stays where it died, faded.
    context.strokeStyle = m.alive ? tissueColor(gene.photosynthesis, m.energy / area) : 'rgba(120, 120, 120, 0.35)';
    context.lineWidth = Math.max(1.5, gene.width * panel.scale);
    context.beginPath();
    context.moveTo(a.x, a.y);
    context.lineTo(b.x, b.y);
    context.stroke();
  }

  // Text.
  context.fillStyle = '#d8e2ec';
  context.font = '600 14px system-ui, sans-serif';
  context.fillText(panel.label, left + 12, top + 20);
  context.fillStyle = '#8a9bb0';
  context.font = '13px system-ui, sans-serif';
  context.fillText(panel.caption, left + 12, top + 38);
  context.font = '11px ui-monospace, monospace';
  panel.genomeLines.forEach((line, k) => context.fillText(line, left + 12, top + 38 + k * 14));

  const r = panel.rates;
  const lines = [
    `${status(panel)} · ${body.time.toFixed(0)} s · ${body.livingCount()} segments · ${body.deaths} died`,
    `stored ${body.totalEnergy().toFixed(1)} · per second: sun +${r.income.toFixed(2)}, upkeep −${r.upkeep.toFixed(2)}, building −${r.building.toFixed(2)}`,
  ];
  lines.forEach((line, k) => context.fillText(line, left + 12, top + PANEL_HEIGHT - 32 + k * 18));

  context.restore();
}

function frame(now: number): void {
  const seconds = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  if (playing) {
    advance(seconds);
  }
  const panelWidth = canvas.clientWidth / columns();
  panels.forEach((panel, index) => drawPanel(panel, index, panelWidth));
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
newRandomButton.addEventListener('click', () => {
  randomStart = randomStart === 0 ? 1 : randomStart + 4;
  history.replaceState(null, '', `?random=${randomStart}`);
  reset();
});
examplesButton.addEventListener('click', () => {
  randomStart = 0;
  history.replaceState(null, '', window.location.pathname);
  reset();
});
window.addEventListener('resize', resize);

resize();
reset();
requestAnimationFrame(frame);
