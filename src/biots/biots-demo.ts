// The biots page: draws a World on a canvas and runs it a chosen number of
// ticks per frame. Lines are drawn in their type colours (darker when
// damaged, purple shades when the biot is sick, one flash colour for a moment
// after a fight or a mating). Click a biot to follow its numbers, including
// how many of its lines are flapping right now and what its eyes see; its
// eyes' cones are drawn faintly, a little brighter while they see something.
// The seed comes from ?seed=N (default 1), so a world can be replayed exactly.

import { Biot, FLASH_FERTILISED, FLASH_HIGHLIGHT } from './biot';
import {
  DAMAGED_COLOUR, HIGHLIGHT_COLOUR, INJECTOR, LINE_COLOUR, LINE_NAMES, LINE_TYPES, SICK_COLOUR,
} from './rules';
import { EYE_HALF_ANGLE, SIGHTS, SIGHT_NAMES, eyeCone } from './vision';
import { World, dominantType } from './world';

const FLASH_TICKS = 3;
const CONE_HALF_ANGLE = (EYE_HALF_ANGLE * Math.PI) / 180;
const STATS_EVERY_FRAMES = 6;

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

function setSeed(next: number): void {
  seed = next;
  const url = new URL(location.href);
  url.searchParams.set('seed', String(seed));
  history.replaceState(null, '', url);
  world = new World(seed);
  selected = null;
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
  context.lineWidth = Math.max(1, 1.6 * scale);
  context.lineCap = 'round';
  for (const [colour, batch] of batches) {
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

  const counts = new Array(LINE_TYPES).fill(0);
  for (const biot of biots) counts[dominantType(biot)]++;
  element('dominant').innerHTML = LINE_NAMES.map((name, type) =>
    `<span class="swatch" style="background:${LINE_COLOUR[type]}"></span><span>${name}</span><span class="count">${counts[type]}</span>`).join('');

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
  const state = [!alive ? 'dead' : '', biot.sick > 0 ? 'sick' : '', biot.injured ? 'injured' : '',
    biot.dissolving ? 'dissolving' : '', biot.mate ? 'fertilised' : '', biot.adult ? 'adult' : 'juvenile'].filter(Boolean);
  element('selState').textContent = state.join(', ');
}

function tick(): void {
  if (!paused) {
    const steps = Number(speedSelect.value);
    for (let i = 0; i < steps; i++) world.step();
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
