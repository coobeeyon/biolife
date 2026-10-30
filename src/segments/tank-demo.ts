// Stage 3 demo: a tank of creatures. Each grows from a seed, and any muscles
// in its genome bend its joints, so it may swim. Creatures share the water
// but do not yet interact: no shading between creatures and no collisions.
// A segment that dies turns into a food particle where it was. Mouths, at
// the tips of segments whose genes have one, eat food and drain stored
// energy from other creatures' segments they touch. When a whole creature
// dies, a newborn takes its place, and every 100 game seconds an extra
// newborn joins regardless, so the population grows. For each newborn two
// parents are picked from the living, weighted by stored energy; the page's
// crossover chance and per-number mutation rate decide how its genome is made.

import { DEFAULT_GROWTH, EnergyLedger, GrowingBody, GrowthGenome, Remains } from './growth';
import { DEFAULT_MUTATION, breed, pickWeighted } from './evolution';
import { canopyLight } from './canopy';
import { feedMouths } from './feeding';
import { HAND_TUNED_SWIMMER, LEAFY_SWIMMER, describeGenome, randomGenome, seededRandom } from './plants';
import { Vec } from './swim-physics';

const DT = 0.1;
const TANK = { width: 48, height: 28 };   // World units; edges wrap around
const CREATURES = 20;
const MAX_SEGMENTS = 150;                 // Per creature, to keep the tank fast
const MAX_TICKS_PER_FRAME = 20;
const MAX_TRAIL = 1500;

interface Creature {
  name: string;                           // Short name: #seed for founders, nN for newborns
  label: string;
  generation: number;
  genome: GrowthGenome;
  body: GrowingBody;
  trail: Vec[];
  travelled: number;                      // Total path length of its centre
  lastCentre: Vec | null;
}

const canvas = document.getElementById('tank') as HTMLCanvasElement;
const context = canvas.getContext('2d')!;
const playButton = document.getElementById('play') as HTMLButtonElement;
const speedSelect = document.getElementById('speed') as HTMLSelectElement;
const sunSlider = document.getElementById('sun') as HTMLInputElement;
const sunValue = document.getElementById('sunValue') as HTMLSpanElement;
const resetButton = document.getElementById('reset') as HTMLButtonElement;
const randomButton = document.getElementById('random') as HTMLButtonElement;
const handTunedButton = document.getElementById('handTuned') as HTMLButtonElement;
const crossoverSlider = document.getElementById('crossover') as HTMLInputElement;
const crossoverValue = document.getElementById('crossoverValue') as HTMLSpanElement;
const mutationSlider = document.getElementById('mutation') as HTMLInputElement;
const mutationValue = document.getElementById('mutationValue') as HTMLSpanElement;

// ?batch=N shows twenty random genomes, seeds 100N+1 to 100N+20.
// ?single shows the hand-tuned swimmer alone; ?single=leafy shows it with a
// rosette of green leaves for a head. Default: batch 1.
const params = new URLSearchParams(window.location.search);
let batch = params.has('single') ? 0 : Number(params.get('batch')) || 1;
const leafy = params.get('single') === 'leafy';

let sun = Number(sunSlider.value);
let creatures: Creature[] = [];
let food: Remains[] = [];
let births = 0;
const EXTRA_BIRTH_INTERVAL = 100;          // Game seconds between unconditional extra newborns
let nextExtraBirth = EXTRA_BIRTH_INTERVAL;
let foodEaten = 0;
let drained = 0;
let breedRandom = seededRandom(1);
let selected = 0;
let time = 0;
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
  const random = seededRandom(batch * 7919 + 17);
  const specs: { label: string; genome: GrowthGenome }[] = batch === 0
    ? [leafy
      ? { label: 'Hand-tuned swimmer with a rosette of leaves for a head', genome: LEAFY_SWIMMER }
      : { label: 'Hand-tuned swimmer', genome: HAND_TUNED_SWIMMER }]
    : Array.from({ length: CREATURES }, (_, k) => {
      const seed = batch * 100 + k + 1;
      return { label: `#${seed}`, genome: randomGenome(seed, { muscles: true, mouths: true }) };
    });
  creatures = specs.map((spec, k) => {
    // Spread seeds over a grid with a little jitter and random headings.
    const columns = 5;
    const rows = Math.ceil(specs.length / columns);
    const x = specs.length === 1 ? TANK.width / 2 : ((k % columns) + 0.5 + (random() - 0.5) * 0.4) * (TANK.width / columns);
    const y = specs.length === 1 ? TANK.height / 2 : (Math.floor(k / columns) + 0.5 + (random() - 0.5) * 0.4) * (TANK.height / rows);
    const body = new GrowingBody(spec.genome, () => sun, { ...DEFAULT_GROWTH, maxSegments: MAX_SEGMENTS }, {
      x,
      y,
      heading: specs.length === 1 ? 0 : random() * Math.PI * 2,
    });
    return { ...spec, name: spec.label, generation: 0, body, trail: [], travelled: 0, lastCentre: null };
  });
  births = 0;
  nextExtraBirth = EXTRA_BIRTH_INTERVAL;
  foodEaten = 0;
  drained = 0;
  breedRandom = seededRandom(batch * 104729 + 3);
  selected = 0;
  time = 0;
  food = [];
  pendingTicks = 0;
  rates = { income: 0, upkeep: 0, building: 0, muscle: 0 };
  lastLedger = { ...creatures[0].body.ledger };
  lastRateTime = 0;
  history.replaceState(null, '', batch === 0 ? (leafy ? '?single=leafy' : '?single') : `?batch=${batch}`);
}

// The canvas keeps the tank's shape: as wide as its column, as tall as the
// tank's proportions need, but never taller than the window.
function canvasHeight(width: number): number {
  return Math.min(width * (TANK.height / TANK.width), window.innerHeight - 140);
}

function resize(): void {
  const ratio = window.devicePixelRatio || 1;
  const width = canvas.clientWidth;
  const height = canvasHeight(width);
  canvas.style.height = `${height}px`;
  canvas.width = Math.round(width * ratio);
  canvas.height = Math.round(height * ratio);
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

// A newborn bred from the living: two parents weighted by stored energy.
function newborn(): Creature {
  const living = creatures.filter(c => c.body.alive);
  let genome: GrowthGenome;
  let generation = 0;
  let label: string;
  births++;
  const name = `n${births}`;
  if (living.length === 0) {
    const seed = batch * 100 + 50 + births;
    genome = randomGenome(seed, { muscles: true, mouths: true });
    label = `${name}: random #${seed} (everything had died)`;
  } else {
    const weights = living.map(c => c.body.totalEnergy());
    const a = living[pickWeighted(weights, breedRandom)];
    const b = living[pickWeighted(weights, breedRandom)];
    genome = breed(a.genome, b.genome, Number(crossoverSlider.value) / 100,
      { ...DEFAULT_MUTATION, pointChance: Number(mutationSlider.value) / 100 }, breedRandom);
    generation = Math.max(a.generation, b.generation) + 1;
    label = `${name}: generation ${generation}, from ${a.name} and ${b.name}`;
  }
  const body = new GrowingBody(genome, () => sun, { ...DEFAULT_GROWTH, maxSegments: MAX_SEGMENTS }, {
    x: breedRandom() * TANK.width,
    y: breedRandom() * TANK.height,
    heading: breedRandom() * Math.PI * 2,
  });
  return { name, label, generation, genome, body, trail: [], travelled: 0, lastCentre: null };
}

// Replace a dead creature with a newborn.
function replace(dead: Creature): void {
  Object.assign(dead, newborn());
  if (creatures[selected] === dead) {
    lastLedger = { ...dead.body.ledger };
    lastRateTime = 0;
  }
}

function advance(seconds: number): void {
  pendingTicks = Math.min(pendingTicks + (seconds * Number(speedSelect.value)) / DT, MAX_TICKS_PER_FRAME);
  while (pendingTicks >= 1) {
    pendingTicks -= 1;
    time += DT;
    // Every 100 game seconds an extra newborn joins the tank, whatever happens.
    if (batch !== 0 && time >= nextExtraBirth) {
      creatures.push(newborn());
      nextExtraBirth += EXTRA_BIRTH_INTERVAL;
    }
    const fed = feedMouths(creatures.map(c => c.body), food, TANK, DT);
    foodEaten += fed.eaten;
    drained += fed.drained;
    food = food.filter(item => item.energy > 0.01);
    // Sunlight is shared: creatures shade each other as well as themselves.
    const light = canopyLight(creatures.map(c => c.body), TANK, () => sun);
    creatures.forEach((creature, k) => {
      creature.body.step(DT, light[k]);
    });
    for (const creature of creatures) {
      const body = creature.body;
      for (const remains of body.remains) {
        food.push({ position: { x: wrap(remains.position.x, TANK.width), y: wrap(remains.position.y, TANK.height) }, energy: remains.energy });
      }
      body.remains = [];
      if (!body.alive) {
        if (batch !== 0) {
          replace(creature);
        }
        continue;
      }
      // Keep the creature's root inside the tank; edges wrap around.
      const before = { x: body.pose.x, y: body.pose.y };
      body.pose.x = wrap(body.pose.x, TANK.width);
      body.pose.y = wrap(body.pose.y, TANK.height);
      const wrapped = before.x !== body.pose.x || before.y !== body.pose.y;
      const c = centre(body);
      if (c) {
        if (creature.lastCentre && !wrapped) {
          creature.travelled += Math.hypot(c.x - creature.lastCentre.x, c.y - creature.lastCentre.y);
        }
        creature.lastCentre = c;
        if (wrapped) {
          creature.trail = [];
        }
        creature.trail.push(c);
        if (creature.trail.length > MAX_TRAIL) {
          creature.trail.shift();
        }
      }
    }
  }

  const body = creatures[selected].body;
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

function tissueColor(photosynthesis: number, density: number): string {
  const brightness = 0.45 + 0.55 * Math.min(1, density / 4);
  const r = (150 - 90 * photosynthesis) * brightness;
  const g = (125 + 95 * photosynthesis) * brightness;
  const b = (90 - 40 * photosynthesis) * brightness;
  return `rgb(${r.toFixed(0)}, ${g.toFixed(0)}, ${b.toFixed(0)})`;
}

// The whole tank fills the canvas; a lone creature is followed up close.
function view() {
  const width = canvas.clientWidth;
  const height = canvasHeight(width);
  if (creatures.length > 1) {
    const scale = Math.min(width / TANK.width, height / TANK.height);
    const offsetX = (width - TANK.width * scale) / 2;
    const offsetY = (height - TANK.height * scale) / 2;
    return { width, height, scale, toScreen: (p: Vec) => ({ x: offsetX + p.x * scale, y: offsetY + (TANK.height - p.y) * scale }) };
  }
  const scale = 90;
  const c = centre(creatures[0].body) ?? { x: TANK.width / 2, y: TANK.height / 2 };
  return { width, height, scale, toScreen: (p: Vec) => ({ x: width / 2 + (p.x - c.x) * scale, y: height / 2 - (p.y - c.y) * scale }) };
}

let hovered = -1;

function draw(): void {
  const { width, height, scale, toScreen } = view();
  context.fillStyle = '#0b1118';
  context.fillRect(0, 0, width, height);

  // Water, warmer with more sun, with a faint one-unit grid.
  const corner = toScreen({ x: 0, y: TANK.height });
  const glow = Math.min(1, sun / 2);
  context.fillStyle = `rgb(${(14 + 30 * glow).toFixed(0)}, ${(22 + 22 * glow).toFixed(0)}, ${(32 - 6 * glow).toFixed(0)})`;
  context.fillRect(corner.x, corner.y, TANK.width * scale, TANK.height * scale);
  context.strokeStyle = 'rgba(255, 255, 255, 0.035)';
  context.lineWidth = 1;
  for (let gx = 0; gx <= TANK.width; gx++) {
    const a = toScreen({ x: gx, y: 0 }); const b = toScreen({ x: gx, y: TANK.height });
    context.beginPath(); context.moveTo(a.x, a.y); context.lineTo(b.x, b.y); context.stroke();
  }
  for (let gy = 0; gy <= TANK.height; gy++) {
    const a = toScreen({ x: 0, y: gy }); const b = toScreen({ x: TANK.width, y: gy });
    context.beginPath(); context.moveTo(a.x, a.y); context.lineTo(b.x, b.y); context.stroke();
  }

  // Food: small, muted blue dots, a little bigger with more energy.
  context.fillStyle = 'rgba(77, 163, 255, 0.6)';
  for (const item of food) {
    const s = toScreen(item.position);
    context.beginPath(); context.arc(s.x, s.y, Math.max(1, Math.sqrt(item.energy) * 0.06 * scale), 0, Math.PI * 2); context.fill();
  }

  creatures.forEach((creature, k) => {
    const body = creature.body;
    // Trail, only for the selected creature.
    if (k === selected && creature.trail.length > 1) {
      context.strokeStyle = 'rgba(242, 179, 90, 0.5)';
      context.lineWidth = 1;
      context.beginPath();
      creature.trail.forEach((p, i) => {
        const s = toScreen(p);
        if (i === 0) context.moveTo(s.x, s.y); else context.lineTo(s.x, s.y);
      });
      context.stroke();
    }

    // Body.
    context.lineCap = 'round';
    const segments = body.worldSegments();
    for (const { index, segment } of segments) {
      const m = body.modules[index];
      const gene = body.gene(m);
      const area = Math.max(body.area(m), 0.05 * gene.width);
      const a = toScreen(segment.a);
      const b = toScreen(segment.b);
      context.strokeStyle = tissueColor(gene.photosynthesis, m.energy / area);
      context.lineWidth = Math.max(1.5, gene.width * scale);
      context.beginPath(); context.moveTo(a.x, a.y); context.lineTo(b.x, b.y); context.stroke();
    }
    // Muscles at the joints they bend: a solid orange dot if it pushed last
    // tick, a hollow grey ring if it wanted to but was broke, a faint dot if
    // its net asked for nothing.
    for (const { index, segment } of segments) {
      if (!body.hasMuscle(index)) {
        continue;
      }
      const a = toScreen(segment.a);
      const radius = Math.max(2, 0.06 * scale);
      const state = body.modules[index].muscleState;
      context.beginPath(); context.arc(a.x, a.y, radius, 0, Math.PI * 2);
      if (state === 'broke') {
        context.strokeStyle = '#8a9bb0';
        context.lineWidth = 1.2;
        context.stroke();
      } else if (state === 'active') {
        context.fillStyle = '#f2b35a';
        context.fill();
      } else {
        context.fillStyle = 'rgba(242, 179, 90, 0.3)';
        context.fill();
      }
    }
    // Mouths: a thin red ring at the tip showing its reach.
    context.strokeStyle = '#eb463c';
    context.lineWidth = 1.5;
    for (const { index, segment } of segments) {
      const mouth = body.activeMouth(index);
      if (!mouth) {
        continue;
      }
      const b = toScreen(segment.b);
      context.beginPath(); context.arc(b.x, b.y, Math.max(2, mouth.size * scale), 0, Math.PI * 2); context.stroke();
    }

    // Name and ring only for the selected creature and the one under the pointer.
    if (creatures.length > 1 && (k === selected || k === hovered)) {
      const c = centre(body) ?? { x: body.pose.x, y: body.pose.y };
      const s = toScreen(c);
      context.strokeStyle = k === selected ? '#f2b35a' : 'rgba(216, 226, 236, 0.5)';
      context.lineWidth = 1.5;
      context.beginPath(); context.arc(s.x, s.y, 18, 0, Math.PI * 2); context.stroke();
      context.fillStyle = k === selected ? '#f2b35a' : '#d8e2ec';
      context.font = '12px system-ui, sans-serif';
      context.fillText(creature.name, s.x + 21, s.y - 12);
    }
  });
}

// Panel text, refreshed a few times a second rather than every frame.
const text = (id: string, value: string) => { (document.getElementById(id) as HTMLElement).textContent = value; };
let lastPanel = 0;

function updatePanel(now: number): void {
  if (now - lastPanel < 250) {
    return;
  }
  lastPanel = now;
  const alive = creatures.filter(c => c.body.alive).length;
  text('statTime', `${time.toFixed(0)} s`);
  text('statAlive', `${alive} of ${creatures.length}`);
  text('statBorn', `${births}`);
  text('statGeneration', `${Math.max(...creatures.map(c => c.generation))}`);
  text('statMovers', `${creatures.filter(c => c.body.alive && c.travelled > 1).length}`);
  text('statFood', `${food.length} particles, ${food.reduce((sum, item) => sum + item.energy, 0).toFixed(1)} energy`);
  text('statEaten', `${foodEaten.toFixed(1)}`);
  text('statDrained', `${drained.toFixed(1)}`);

  const chosen = creatures[selected];
  const body = chosen.body;
  const [name, ...rest] = chosen.label.split(': ');
  text('selectedName', name);
  text('selectedLineage', rest.join(': ') || (chosen.generation === 0 ? 'founder' : ''));
  text('selState', body.alive ? 'alive' : 'dead');
  text('selSegments', `${body.livingCount()}`);
  text('selMoved', `${chosen.travelled.toFixed(2)} units`);
  text('selStored', body.totalEnergy().toFixed(2));
  text('selSun', `+${rates.income.toFixed(3)} / s`);
  text('selUpkeep', `−${rates.upkeep.toFixed(3)} / s`);
  text('selBuilding', `−${rates.building.toFixed(3)} / s`);
  text('selMuscles', `−${rates.muscle.toFixed(3)} / s`);
  text('selEaten', `${body.ledger.eaten.toFixed(2)} / ${body.ledger.bitten.toFixed(2)}`);
  text('selGenome', describeGenome(chosen.genome).join('\n'));
}

function creatureAt(event: MouseEvent): number {
  const rect = canvas.getBoundingClientRect();
  const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
  const { toScreen } = view();
  let best = -1;
  let bestDistance = 25;
  creatures.forEach((creature, k) => {
    for (const { segment } of creature.body.worldSegments()) {
      for (const p of [segment.a, segment.b]) {
        const s = toScreen(p);
        const d = Math.hypot(s.x - point.x, s.y - point.y);
        if (d < bestDistance) {
          bestDistance = d;
          best = k;
        }
      }
    }
  });
  return best;
}

function frame(now: number): void {
  const seconds = Math.min((now - lastFrame) / 1000, 0.1);
  lastFrame = now;
  if (playing) {
    advance(seconds);
  }
  draw();
  updatePanel(now);
  requestAnimationFrame(frame);
}

canvas.addEventListener('click', event => {
  if (creatures.length === 1) {
    return;
  }
  const best = creatureAt(event);
  if (best >= 0) {
    selected = best;
    lastLedger = { ...creatures[selected].body.ledger };
    lastRateTime = creatures[selected].body.time;
    lastPanel = 0;
  }
});
canvas.addEventListener('mousemove', event => { hovered = creatures.length > 1 ? creatureAt(event) : -1; });
canvas.addEventListener('mouseleave', () => { hovered = -1; });
playButton.addEventListener('click', () => {
  playing = !playing;
  playButton.textContent = playing ? 'Pause' : 'Play';
});
sunSlider.addEventListener('input', () => {
  sun = Number(sunSlider.value);
  sunValue.textContent = sun.toFixed(2);
});
resetButton.addEventListener('click', reset);
crossoverSlider.addEventListener('input', () => { crossoverValue.textContent = `${crossoverSlider.value}%`; });
mutationSlider.addEventListener('input', () => { mutationValue.textContent = `${mutationSlider.value}%`; });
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
