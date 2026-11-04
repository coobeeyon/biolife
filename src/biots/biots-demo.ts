// The biots page: draws a World on a canvas and runs it a chosen number of
// ticks per frame. Lines are drawn in their type colours (darker when
// damaged, purple shades when the biot is sick, one flash colour for a moment
// after a fight or a mating). Click a biot to follow its numbers, including
// how many of its lines are flapping right now and what its eyes see; its
// eyes' cones are drawn faintly, a little brighter while they see something.
// Eyes are drawn thicker than other lines so they stand out. Its learning line
// shows its learning rate and trace decay genes, its average reward per brain
// step (energy gained / adult base) and how far learning has moved its brain
// weights from the ones it was born with. The side panel
// counts how many biots have each kind of part and charts those counts and
// the population over time.
// The seed comes from ?seed=N (default 1), so a world can be replayed exactly.

import { Biot, FLASH_FERTILISED, FLASH_HIGHLIGHT } from './biot';
import {
  DAMAGED_COLOUR, EYE, HIGHLIGHT_COLOUR, INJECTOR, LINE_COLOUR, LINE_NAMES, LINE_TYPES, SICK_COLOUR,
} from './rules';
import { EYE_HALF_ANGLE, SIGHTS, SIGHT_NAMES, eyeCone } from './vision';
import { World } from './world';

const FLASH_TICKS = 3;
const CONE_HALF_ANGLE = (EYE_HALF_ANGLE * Math.PI) / 180;
const STATS_EVERY_FRAMES = 6;
const HISTORY_EVERY_TICKS = 1000;
const HISTORY_SAMPLES = 400;
const EYE_COLOURS = new Set([LINE_COLOUR[EYE], DAMAGED_COLOUR[EYE]]);

const canvas = document.getElementById('world') as HTMLCanvasElement;
const context = canvas.getContext('2d')!;
const playButton = document.getElementById('play') as HTMLButtonElement;
const speedSelect = document.getElementById('speed') as HTMLSelectElement;
const element = (id: string) => document.getElementById(id)!;

let seed = Number(new URLSearchParams(location.search).get('seed') ?? 1) || 1;
let world = new World(seed);
let selected: Biot | null = null;
let paused = false;
let frame = 0;
// Samples of [population, biots with each part...], evenly spaced in ticks.
let samples: number[][] = [];
let nextSample = 0;
let sampleEvery = HISTORY_EVERY_TICKS;

function setSeed(next: number): void {
  seed = next;
  const url = new URL(location.href);
  url.searchParams.set('seed', String(seed));
  history.replaceState(null, '', url);
  world = new World(seed);
  selected = null;
  samples = [];
  nextSample = 0;
  sampleEvery = HISTORY_EVERY_TICKS;
  element('seed').textContent = `seed ${seed}`;
}

function resize(): void {
  const width = canvas.clientWidth * devicePixelRatio;
  canvas.width = Math.round(width);
  canvas.height = Math.round((width * world.settings.height) / world.settings.width);
}

function lineColour(biot: Biot, type: number, damaged: boolean): string {
  if (biot.sick > 0) return SICK_COLOUR[type];
  if (world.tick - biot.flashTick <= FLASH_TICKS && biot.flash >= 0) {
    if (biot.flash === FLASH_HIGHLIGHT) return HIGHLIGHT_COLOUR;
    if (biot.flash === FLASH_FERTILISED) return LINE_COLOUR[INJECTOR];
    return LINE_COLOUR[biot.flash];
  }
  return damaged ? DAMAGED_COLOUR[type] : LINE_COLOUR[type];
}

function draw(): void {
  const scale = canvas.width / world.settings.width;
  context.fillStyle = '#000';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = '#33475c';
  context.lineWidth = 2;
  context.strokeRect(1, 1, canvas.width - 2, canvas.height - 2);

  // Batch lines by colour: one path per colour per frame.
  const batches = new Map<string, number[]>();
  for (const biot of world.biots) {
    for (const slot of biot.body.builtSlots) {
      if (!biot.present(slot)) continue;
      const line = biot.body.lines[slot];
      const colour = lineColour(biot, line.type, line.state < line.length);
      let batch = batches.get(colour);
      if (!batch) batches.set(colour, (batch = []));
      batch.push(biot.x + line.sx, biot.y + line.sy, biot.x + line.ex, biot.y + line.ey);
    }
  }
  context.lineCap = 'round';
  for (const [colour, batch] of batches) {
    context.lineWidth = Math.max(1, (EYE_COLOURS.has(colour) ? 3 : 1.6) * scale);
    context.strokeStyle = colour;
    context.beginPath();
    for (let i = 0; i < batch.length; i += 4) {
      context.moveTo(batch[i] * scale, batch[i + 1] * scale);
      context.lineTo(batch[i + 2] * scale, batch[i + 3] * scale);
    }
    context.stroke();
  }

  if (selected && !selected.dead) {
    drawEyes(selected, scale);
    const pad = 4;
    context.strokeStyle = HIGHLIGHT_COLOUR;
    context.lineWidth = 1;
    context.setLineDash([4, 4]);
    context.strokeRect((selected.left - pad) * scale, (selected.top - pad) * scale,
      (selected.right - selected.left + 2 * pad) * scale, (selected.bottom - selected.top + 2 * pad) * scale);
    context.setLineDash([]);
  }
}

/** True if the eye at token index i saw anything at the last brain step. */
function eyeSees(biot: Biot, token: number): boolean {
  for (let kind = 0; kind < SIGHTS; kind++) if (biot.brain.sight[token * SIGHTS + kind] > 0) return true;
  return false;
}

/** Each live eye's cone, faint, a little brighter while it sees something. */
function drawEyes(biot: Biot, scale: number): void {
  context.lineWidth = 1;
  for (const token of biot.brain.eyeTokens) {
    const cone = eyeCone(biot, biot.brain.slots[token]);
    if (!cone || cone.range <= 0) continue;
    const seeing = eyeSees(biot, token);
    const facing = Math.atan2(cone.dirY, cone.dirX);
    context.beginPath();
    context.moveTo(cone.x * scale, cone.y * scale);
    context.arc(cone.x * scale, cone.y * scale, cone.range * scale, facing - CONE_HALF_ANGLE, facing + CONE_HALF_ANGLE);
    context.closePath();
    context.fillStyle = seeing ? 'rgba(80,130,255,0.16)' : 'rgba(80,130,255,0.05)';
    context.strokeStyle = seeing ? 'rgba(120,160,255,0.55)' : 'rgba(120,160,255,0.18)';
    context.fill();
    context.stroke();
  }
}

/** "n, seeing: leaf a, threat b, mate c" for a biot's live eyes. */
function eyesText(biot: Biot): string {
  const seeing = new Array(SIGHTS).fill(0);
  let eyes = 0;
  for (const token of biot.brain.eyeTokens) {
    if (!biot.present(biot.brain.slots[token])) continue;
    eyes++;
    for (let kind = 0; kind < SIGHTS; kind++) if (biot.brain.sight[token * SIGHTS + kind] > 0) seeing[kind]++;
  }
  return `${eyes}, seeing: ${SIGHT_NAMES.map((name, kind) => `${name} ${seeing[kind]}`).join(', ')}`;
}

/** "rate α 0.0031, trace λ 0.72, avg reward b 1.2e-4, learned change 0.35%". */
function learningText(biot: Biot): string {
  const brain = biot.brain;
  const reward = brain.rewardedSteps > 0 ? brain.baseline.toExponential(1) : '—';
  const change = world.settings.learning ? `${(100 * brain.learnedChange()).toFixed(2)}%` : 'off';
  return `rate α ${brain.learningRate.toPrecision(2)}, trace λ ${brain.traceDecay.toFixed(2)}, `
    + `avg reward b ${reward} per brain step, learned change ${change}`;
}

function updateStats(): void {
  const biots = world.biots;
  element('statTick').textContent = world.tick.toLocaleString();
  element('statPopulation').textContent = String(biots.length);
  element('statBirths').textContent = world.births.toLocaleString();
  element('statDeaths').textContent = world.deaths.toLocaleString();
  element('statReseeds').textContent = String(world.reseeds);
  element('statSick').textContent = `${world.plagues} / ${biots.filter((b) => b.sick > 0).length}`;
  element('statGeneration').textContent = String(biots.reduce((max, b) => Math.max(max, b.generation), 0));
  element('statSpecies').textContent = String(new Set(biots.map((b) => b.genome.species)).size);

  const { having, length } = partCounts();
  const total = length.reduce((a, b) => a + b, 0) || 1;
  element('parts').innerHTML = LINE_NAMES.map((name, type) =>
    `<span class="swatch" style="background:${LINE_COLOUR[type]}"></span><span>${name}</span>`
    + `<span class="count">${having[type]} biots</span><span class="count">${Math.round((100 * length[type]) / total)}%</span>`).join('');
  drawHistory();

  const biot = selected;
  if (!biot) return;
  const alive = biots.includes(biot);
  element('selId').textContent = `#${biot.id}${biot.motherId ? ` (mother #${biot.motherId})` : ''}`;
  element('selEnergy').textContent = `${Math.round(biot.energy).toLocaleString()} (${Math.round((100 * biot.energy) / biot.adultBase)}% of adult base)`;
  element('selAge').textContent = `${biot.age.toLocaleString()} of ${biot.lifespan.toLocaleString()}`;
  element('selArms').textContent = String(biot.genome.armCount);
  element('selMirrored').textContent = biot.genome.mirrored ? 'yes' : 'no';
  element('selSex').textContent = biot.male ? 'male' : 'female';
  element('selSpecies').textContent = String(biot.genome.species);
  element('selGeneration').textContent = String(biot.generation);
  element('selRatio').textContent = `${biot.body.ratio} (adult ${biot.adultRatio})`;
  element('selLitter').textContent = String(biot.genome.children);
  element('selLines').textContent = LINE_NAMES
    .map((name, type) => [name, Math.round(biot.body.liveByType[type])] as const)
    .filter(([, length]) => length > 0).map(([name, length]) => `${name} ${length}`).join(', ');
  element('selFlapping').textContent = `${biot.brain.flapping} of ${biot.brain.lineCount} lines`;
  element('selEyes').textContent = eyesText(biot);
  element('selLearning').textContent = learningText(biot);
  const state = [!alive ? 'dead' : '', biot.sick > 0 ? 'sick' : '', biot.injured ? 'injured' : '',
    biot.dissolving ? 'dissolving' : '', biot.mate ? 'fertilised' : '', biot.adult ? 'adult' : 'juvenile'].filter(Boolean);
  element('selState').textContent = state.join(', ');
}

/** For each part kind: how many biots have a live line of it, and its total live length. */
function partCounts(): { having: number[]; length: number[] } {
  const having = new Array(LINE_TYPES).fill(0);
  const length = new Array(LINE_TYPES).fill(0);
  for (const biot of world.biots) {
    for (let type = 0; type < LINE_TYPES; type++) {
      const live = biot.body.liveByType[type];
      if (live > 0) { having[type]++; length[type] += live; }
    }
  }
  return { having, length };
}

function sampleHistory(): void {
  if (world.tick < nextSample) return;
  nextSample = world.tick + sampleEvery;
  samples.push([world.biots.length, ...partCounts().having]);
  // Keep the whole run visible: when full, halve the resolution.
  if (samples.length > HISTORY_SAMPLES) {
    samples = samples.filter((_, i) => i % 2 === 0);
    sampleEvery *= 2;
  }
}

/** Population in grey and biots with each part in that part's colour, scaled to the peak. */
function drawHistory(): void {
  const chart = element('history') as HTMLCanvasElement;
  const g = chart.getContext('2d')!;
  g.clearRect(0, 0, chart.width, chart.height);
  if (samples.length < 2) return;
  const peak = Math.max(1, ...samples.map((sample) => sample[0]));
  const x = (i: number) => (i / (samples.length - 1)) * (chart.width - 4) + 2;
  const y = (v: number) => chart.height - 4 - (v / peak) * (chart.height - 8);
  const series = [{ colour: '#8a9bb0', index: 0 }, ...LINE_NAMES.map((_, type) => ({ colour: LINE_COLOUR[type], index: type + 1 }))];
  g.lineWidth = 2;
  for (const { colour, index } of series) {
    g.strokeStyle = colour;
    g.beginPath();
    samples.forEach((sample, i) => (i === 0 ? g.moveTo(x(i), y(sample[index])) : g.lineTo(x(i), y(sample[index]))));
    g.stroke();
  }
  g.fillStyle = '#8a9bb0';
  g.font = '20px system-ui, sans-serif';
  g.fillText(String(peak), 6, 22);
}

function tick(): void {
  if (!paused) {
    const steps = Number(speedSelect.value);
    for (let i = 0; i < steps; i++) { world.step(); sampleHistory(); }
  }
  draw();
  if (frame++ % STATS_EVERY_FRAMES === 0) updateStats();
  requestAnimationFrame(tick);
}

canvas.addEventListener('click', (event) => {
  const rect = canvas.getBoundingClientRect();
  const x = ((event.clientX - rect.left) / rect.width) * world.settings.width;
  const y = ((event.clientY - rect.top) / rect.height) * world.settings.height;
  selected = world.biotAt(x, y, 8);
  updateStats();
});
playButton.addEventListener('click', () => {
  paused = !paused;
  playButton.textContent = paused ? 'Play' : 'Pause';
});
element('reset').addEventListener('click', () => setSeed(seed));
element('newWorld').addEventListener('click', () => setSeed(1 + Math.floor(Math.random() * 1_000_000)));
window.addEventListener('resize', resize);

setSeed(seed);
resize();
requestAnimationFrame(tick);
