// Stage 4 demo: a tank of creatures that grow, swim, shade each other, and
// bud mutated seeds from their tips.

import { EnergyLedger, GrowingBody, TraitShares } from './growth';
import { HAND_TUNED_SWIMMER, describeGenome, randomGenome } from './plants';
import { Vec } from './swim-physics';
import { DEFAULT_TANK, MIN_SHARE, Tank, TankCreature } from './tank';

const DT = 0.1;
const HEIGHT = 720;
// ?w=16&h=10&limit=3000 changes the tank's size and population limit.
const query = new URLSearchParams(window.location.search);
const TANK_OPTIONS = {
  ...DEFAULT_TANK,
  width: Number(query.get('w')) || DEFAULT_TANK.width,
  height: Number(query.get('h')) || DEFAULT_TANK.height,
  maxCreatures: Number(query.get('limit')) || DEFAULT_TANK.maxCreatures,
};
const TANK = { width: TANK_OPTIONS.width, height: TANK_OPTIONS.height };
const CREATURES = 20;
const MAX_TICKS_PER_FRAME = 20;
const MAX_TRAIL = 1500;

const canvas = document.getElementById('tank') as HTMLCanvasElement;
const context = canvas.getContext('2d')!;
const playButton = document.getElementById('play') as HTMLButtonElement;
const speedSelect = document.getElementById('speed') as HTMLSelectElement;
const sunSlider = document.getElementById('sun') as HTMLInputElement;
const sunValue = document.getElementById('sunValue') as HTMLSpanElement;
const resetButton = document.getElementById('reset') as HTMLButtonElement;
const randomButton = document.getElementById('random') as HTMLButtonElement;
const handTunedButton = document.getElementById('handTuned') as HTMLButtonElement;

// ?batch=N shows twenty random genomes, seeds 100N+1 to 100N+20.
// ?single shows the hand-tuned swimmer alone. Default: batch 1.
const params = new URLSearchParams(window.location.search);
let batch = params.has('single') ? 0 : Number(params.get('batch')) || 1;

let sun = Number(sunSlider.value);
let tank: Tank;
let trails = new Map<number, Vec[]>();
let travelled = new Map<number, number>();
let selectedId = 0;
let pendingTicks = 0;
let playing = true;
let lastFrame = performance.now();
let rates = { income: 0, upkeep: 0, building: 0, muscle: 0 };
let lastLedger: EnergyLedger | null = null;
let lastRateTime = 0;

function wrap(value: number, size: number): number {
  return ((value % size) + size) % size;
}

function reset(): void {
  const founders = batch === 0
    ? [HAND_TUNED_SWIMMER]
    : Array.from({ length: CREATURES }, (_, k) => randomGenome(batch * 100 + k + 1, { muscles: true, traits: true }));
  tank = new Tank(founders, () => sun, TANK_OPTIONS, batch + 1);
  trails = new Map();
  travelled = new Map();
  selectedId = tank.creatures[0].id;
  pendingTicks = 0;
  rates = { income: 0, upkeep: 0, building: 0, muscle: 0 };
  lastLedger = { ...tank.creatures[0].body.ledger };
  lastRateTime = 0;
  const keep = ['w', 'h', 'limit'].filter(key => query.has(key)).map(key => `&${key}=${query.get(key)}`).join('');
  history.replaceState(null, '', (batch === 0 ? '?single' : `?batch=${batch}`) + keep);
}

function selectedCreature(): TankCreature {
  return tank.creatures.find(c => c.id === selectedId) ?? tank.creatures[0];
}

function label(creature: TankCreature): string {
  return creature.parent < 0 ? `founder ${creature.id}` : `${creature.id} (gen ${creature.generation}, child of ${creature.parent})`;
}

function resize(): void {
  const ratio = window.devicePixelRatio || 1;
  canvas.style.height = `${HEIGHT}px`;
  canvas.width = Math.round(canvas.clientWidth * ratio);
  canvas.height = Math.round(HEIGHT * ratio);
  context.setTransform(ratio, 0, 0, ratio, 0, 0);
}

function centre(body: GrowingBody): Vec | null {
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
  pendingTicks = Math.min(pendingTicks + (seconds * Number(speedSelect.value)) / DT, MAX_TICKS_PER_FRAME);
  while (pendingTicks >= 1) {
    pendingTicks -= 1;
    tank.step(DT);
    for (const creature of tank.living()) {
      const c = centre(creature.body);
      if (!c) {
        continue;
      }
      const trail = trails.get(creature.id) ?? [];
      const last = trail[trail.length - 1];
      // Edges wrap; start a fresh trail rather than draw across the tank.
      if (last && Math.hypot(c.x - last.x, c.y - last.y) > 5) {
        trail.length = 0;
      } else if (last) {
        travelled.set(creature.id, (travelled.get(creature.id) ?? 0) + Math.hypot(c.x - last.x, c.y - last.y));
      }
      trail.push(c);
      if (trail.length > MAX_TRAIL) {
        trail.shift();
      }
      trails.set(creature.id, trail);
    }
  }

  const body = selectedCreature().body;
  if (!body.alive || !lastLedger) {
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

// Colour mixes the segment's trait shares: green leaf, red mouth, blue nose,
// tan plain structure. Brighter means more stored energy; magenta means debt.
function tissueColor(shares: TraitShares, density: number): string {
  if (density < 0) {
    return '#d24bd8';
  }
  const brightness = 0.45 + 0.55 * Math.min(1, density / 4);
  const mix = (green: number, mouth: number, nose: number, plain: number) =>
    (shares.green * green + shares.mouth * mouth + shares.nose * nose + shares.plain * plain) * brightness;
  const r = mix(60, 230, 80, 165);
  const g = mix(220, 70, 140, 140);
  const b = mix(60, 50, 245, 100);
  return `rgb(${r.toFixed(0)}, ${g.toFixed(0)}, ${b.toFixed(0)})`;
}

// Fixed view of the whole tank, or a closer view following a lone creature.
function single(): boolean {
  return batch === 0 && tank.creatures.length === 1;
}

function view(width: number) {
  const tankTop = 20;
  const tankHeight = HEIGHT - 90;
  const scale = single() ? 90 : Math.min((width - 20) / TANK.width, tankHeight / TANK.height);
  const offsetX = (width - TANK.width * scale) / 2;
  const base = (p: Vec) => ({ x: offsetX + p.x * scale, y: tankTop + tankHeight - p.y * scale + (TANK.height * scale - tankHeight) / 2 });
  if (!single()) {
    return { scale, toScreen: base };
  }
  const c = centre(tank.creatures[0].body) ?? { x: TANK.width / 2, y: TANK.height / 2 };
  const shift = { x: width / 2 - base(c).x, y: (HEIGHT - 70) / 2 - base(c).y };
  return { scale, toScreen: (p: Vec) => { const s = base(p); return { x: s.x + shift.x, y: s.y + shift.y }; } };
}

function draw(): void {
  const width = canvas.clientWidth;
  context.fillStyle = '#0b1118';
  context.fillRect(0, 0, width, HEIGHT);
  const { scale, toScreen } = view(width);

  // Water, warmer with more sun, with a one-unit grid.
  const corner = toScreen({ x: 0, y: TANK.height });
  const glow = Math.min(1, sun / 2);
  context.fillStyle = `rgb(${(14 + 30 * glow).toFixed(0)}, ${(22 + 22 * glow).toFixed(0)}, ${(32 - 6 * glow).toFixed(0)})`;
  context.fillRect(corner.x, corner.y, TANK.width * scale, TANK.height * scale);
  context.strokeStyle = 'rgba(255, 255, 255, 0.05)';
  context.lineWidth = 1;
  for (let gx = 0; gx <= TANK.width; gx++) {
    const a = toScreen({ x: gx, y: 0 }); const b = toScreen({ x: gx, y: TANK.height });
    context.beginPath(); context.moveTo(a.x, a.y); context.lineTo(b.x, b.y); context.stroke();
  }
  for (let gy = 0; gy <= TANK.height; gy++) {
    const a = toScreen({ x: 0, y: gy }); const b = toScreen({ x: TANK.width, y: gy });
    context.beginPath(); context.moveTo(a.x, a.y); context.lineTo(b.x, b.y); context.stroke();
  }

  // Food: brown dots, bigger with more energy.
  context.fillStyle = '#b8864b';
  for (const food of tank.food) {
    const s = toScreen(food);
    context.beginPath(); context.arc(s.x, s.y, Math.max(1.5, Math.sqrt(food.energy) * 0.12 * scale), 0, Math.PI * 2); context.fill();
  }

  const chosen = selectedCreature();
  for (const creature of tank.creatures) {
    const body = creature.body;
    const isSelected = creature.id === chosen.id;
    // Trail.
    context.strokeStyle = isSelected ? 'rgba(242, 179, 90, 0.7)' : 'rgba(126, 184, 230, 0.35)';
    context.lineWidth = 1.5;
    context.beginPath();
    (trails.get(creature.id) ?? []).forEach((p, i) => {
      const s = toScreen(p);
      if (i === 0) context.moveTo(s.x, s.y); else context.lineTo(s.x, s.y);
    });
    context.stroke();

    // Body.
    context.lineCap = 'round';
    const segments = body.worldSegments(true);
    for (const { index, segment } of segments) {
      const m = body.modules[index];
      const gene = body.gene(m);
      const area = Math.max(body.area(m), 0.05 * gene.width);
      const a = toScreen(segment.a);
      const b = toScreen(segment.b);
      if (!m.alive) {
        continue;
      }
      context.strokeStyle = tissueColor(body.shares(m), m.energy / area);
      context.lineWidth = Math.max(1.5, gene.width * scale);
      context.beginPath(); context.moveTo(a.x, a.y); context.lineTo(b.x, b.y); context.stroke();
    }
    // Working mouths and noses are usually small shares that barely tint
    // the colour, so mark them: a red dot mid-segment for a mouth, a blue
    // dot at the tip for a nose, larger for a bigger share.
    for (const { index, segment } of segments) {
      const m = body.modules[index];
      if (!m.alive) {
        continue;
      }
      const shares = body.shares(m);
      const a = toScreen(segment.a);
      const b = toScreen(segment.b);
      if (shares.mouth >= MIN_SHARE) {
        context.fillStyle = '#ff4d3d';
        context.beginPath();
        context.arc((a.x + b.x) / 2, (a.y + b.y) / 2, Math.max(2.5, (0.06 + 0.25 * shares.mouth) * scale), 0, Math.PI * 2);
        context.fill();
      }
      if (shares.nose >= MIN_SHARE) {
        context.fillStyle = '#4da3ff';
        context.beginPath();
        context.arc(b.x, b.y, Math.max(2.5, (0.06 + 0.25 * shares.nose) * scale), 0, Math.PI * 2);
        context.fill();
      }
    }
    for (const { index, segment } of segments) {
      if (!body.modules[index].alive || !body.hasMuscle(index)) {
        continue;
      }
      const a = toScreen(segment.a);
      context.fillStyle = '#ffffff';
      context.beginPath(); context.arc(a.x, a.y, Math.max(2, 0.07 * scale), 0, Math.PI * 2); context.fill();
    }
    if (isSelected && !single()) {
      const c = centre(body) ?? { x: body.pose.x, y: body.pose.y };
      const s = toScreen(c);
      context.strokeStyle = '#f2b35a';
      context.lineWidth = 1;
      context.beginPath(); context.arc(s.x, s.y, 14, 0, Math.PI * 2); context.stroke();
    }
  }

  // Selected creature's details.
  const body = chosen.body;
  const lines = describeGenome(chosen.genome);
  context.fillStyle = 'rgba(11, 17, 24, 0.8)';
  context.fillRect(8, 8, 560, 30 + lines.length * 14);
  context.fillStyle = '#d8e2ec';
  context.font = '600 14px system-ui, sans-serif';
  context.fillText(`${label(chosen)}${single() ? '' : '  (click a creature to select it)'}`, 16, 26);
  context.fillStyle = '#8a9bb0';
  context.font = '11px ui-monospace, monospace';
  lines.forEach((line, k) => context.fillText(line, 16, 44 + k * 14));

  const living = tank.living();
  const generation = Math.max(0, ...living.map(c => c.generation));
  context.fillStyle = '#d8e2ec';
  context.font = '13px system-ui, sans-serif';
  context.fillText(
    `${tank.time.toFixed(0)} s · ${living.length} alive (limit ${TANK_OPTIONS.maxCreatures}) · ${tank.births} born · ${tank.deaths} died · newest generation ${generation} · ${tank.food.length} food, ${tank.foodEaten.toFixed(1)} food eaten, ${tank.bitten.toFixed(1)} bitten from the living`,
    14, HEIGHT - 34,
  );
  context.fillText(
    `selected: ${body.alive ? 'alive' : 'dead'}, ${body.livingCount()} segments, moved ${(travelled.get(chosen.id) ?? 0).toFixed(2)} · stores ${body.totalEnergy().toFixed(1)} · per second: sun +${rates.income.toFixed(2)}, upkeep −${rates.upkeep.toFixed(2)}, building −${rates.building.toFixed(2)}, muscles −${rates.muscle.toFixed(3)} · eaten ${body.ledger.eaten.toFixed(1)}, seeds ${body.ledger.seeds.toFixed(1)} total`,
    14, HEIGHT - 14,
  );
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

canvas.addEventListener('click', event => {
  if (single()) {
    return;
  }
  const rect = canvas.getBoundingClientRect();
  const click = { x: event.clientX - rect.left, y: event.clientY - rect.top };
  const { toScreen } = view(canvas.clientWidth);
  let best: TankCreature | null = null;
  let bestDistance = 40;
  for (const creature of tank.creatures) {
    for (const { segment } of creature.body.worldSegments(true)) {
      for (const p of [segment.a, segment.b]) {
        const s = toScreen(p);
        const d = Math.hypot(s.x - click.x, s.y - click.y);
        if (d < bestDistance) {
          bestDistance = d;
          best = creature;
        }
      }
    }
  }
  if (best) {
    selectedId = best.id;
    lastLedger = { ...best.body.ledger };
    lastRateTime = best.body.time;
  }
});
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
  batch = 1 + Math.floor(Math.random() * 9999);
  reset();
});
handTunedButton.addEventListener('click', () => {
  batch = 0;
  reset();
});
window.addEventListener('resize', resize);

resize();
reset();
requestAnimationFrame(frame);
