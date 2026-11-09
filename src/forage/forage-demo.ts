// The forage page: draws a ForageWorld on a canvas and runs it a chosen
// number of ticks per frame. Patches show as faint green discs (two standard
// deviations across), pellets as green dots. Creatures are drawn part by part
// in their type colours (fin orange, eye blue, mouth red, shield grey), with
// a short faint trail behind them; a fin that is firing shows a pale jet off
// its tip, longer for more thrust. The selected creature (click one; the
// first is selected at the start) also shows its eyes' rays: a faint line
// from the eye to what the ray met, coloured by what it is (grey-blue wall,
// green pellet, a part's colour for another creature's part, white for a
// hub), and a very faint one to the end of a ray that met nothing. The side
// panel follows its numbers and shows each eye's retina as text, one
// character per ray from left to right: '.' nothing, 'w' wall, 'o' pellet,
// 'f', 'e', 'm', 's' another creature's fin, eye, mouth or shield, 'h' its
// hub; upper case when the thing is in the nearer half of the ray's range.
//
// The "Show" menu picks what lives in the world: the scripted forager alone,
// the forager's body with a baseline controller, or a few random bodies
// (drawn from the world's seed) with constant thrust, random thrust or the
// forager's script. Two choices show the trained transformer brain
// (brain.ts, weights trained by tools/train-forage.cjs and bundled from
// trained-brain.json: the layer-norm brain, ~4.6 h of training) driving the
// forager's body: alone, or in the same world as the scripted forager (they
// then compete for the same pellets); a third shows the earlier default, the
// brain trained without layer norm at sense gain 10
// (trained-brain-gain10.json), alone. Two more show creatures whose bodies
// and brains evolved together from a random start (tools/coevolve.cjs,
// bundled from evolved-top6.json): the final champion alone, or the six
// best of the last generation together in one world (so they compete for
// the same pellets), each labelled with its rank. Two more show the run
// that evolved in tanks of four (tools/coevolve.cjs --group 4, bundled from
// evolved-group4-top4.json): its champion alone, or its four best in one
// world, placed the way the tanks were (at least TANK_APART apart).
// Four more show the two runs bred from a champions list (tools/coevolve.cjs
// --breeding archive): the one evolved alone (evolved-archive-solo-top6.json:
// its champion alone, or its top 6 in one world) and the one evolved in
// tanks of four (evolved-archive-group4-top4.json: its champion alone, or
// its top 4 placed as in the tanks). Four more show the same two runs with
// head-to-head entry to the list (--entry h2h): alone
// (evolved-h2h-solo-top6.json) and in tanks of four
// (evolved-h2h-group4-top4.json), shown the same way.
// A brain-driven creature's hub is drawn gold, the others' white.
// The seed comes from ?seed=N and the choice from ?show=, so a run can be
// replayed exactly.

import { Random } from '../biots/random';
import { BrainController } from './brain';
import type { Creature } from './creature';
import { ControllerKind, makeController } from './episode';
import { foragerGenome } from './forager';
import { randomGenome } from './genome';
import { EYE, FIN, HIT_LETTERS, HIT_NOTHING, HIT_PART, HIT_PELLET, HIT_WALL, HUB_RADIUS, PART_COLOUR, PART_NAMES, PART_TYPES, PELLET_COLOUR, RETINA } from './rules';
import { rayEnd } from './senses';
import { ForageWorld } from './world';
import trainedBrain from './trained-brain.json';
import gain10Brain from './trained-brain-gain10.json';
import evolvedTop from './evolved-top6.json';
import evolvedGroup4 from './evolved-group4-top4.json';
import archiveSolo from './evolved-archive-solo-top6.json';
import archiveGroup4 from './evolved-archive-group4-top4.json';
import h2hSolo from './evolved-h2h-solo-top6.json';
import h2hGroup4 from './evolved-h2h-group4-top4.json';
import type { BodyGenome } from './genome';

const STATS_EVERY_FRAMES = 6;
const RATE_WINDOW = 1000;                    // Ticks, for "eaten in the last 1000 ticks"
const RATE_SAMPLE = 100;
const RANDOM_BODIES = 6;
const DEGREES = Math.PI / 180;
const BRAIN_HUB_COLOUR = '#ffd166';          // A brain-driven creature's hub, to tell it from the script
const TANK_APART = 250;                      // How far apart the tank-of-four run placed its creatures (coevolve.cjs --apart)

interface Scenario { label: string; build: (world: ForageWorld) => void }

const forager = (kind: ControllerKind) => (world: ForageWorld) => {
  world.add(foragerGenome(), makeController(kind, world.controllerRandom(0), world.settings));
};

interface SavedBrain { run: string; iteration: number; thinkEvery: number; senseGain: number; layerNorm?: boolean; weights: number[] }

/** Adds the forager's body driven by a bundled brain, run with the options it was trained with. */
const brained = (saved: SavedBrain) => (world: ForageWorld) => {
  const name = `trained brain (run ${saved.run}, iteration ${saved.iteration})`;
  world.add(foragerGenome(), new BrainController(Float64Array.from(saved.weights), {
    thinkEvery: saved.thinkEvery, senseGain: saved.senseGain, layerNorm: saved.layerNorm ?? false, name,
  }));
};
const trained = brained(trainedBrain);

interface Evolved { rank: number; id: number; born: number; thinkEvery: number; senseGain: number; layerNorm: boolean; genome: unknown; weights: number[] }

/** Labels drawn beside creatures, by creature id (cleared for every new world). */
let labels = new Map<number, string>();

/** Adds evolved individuals (body and brain) of a run, each labelled with its rank when there are several. */
const evolved = (run: string, top: Evolved[], apart = 0) => (world: ForageWorld) => {
  for (const individual of top) {
    const creature = world.add(individual.genome as BodyGenome, new BrainController(Float64Array.from(individual.weights), {
      thinkEvery: individual.thinkEvery, senseGain: individual.senseGain, layerNorm: individual.layerNorm,
      name: `evolved #${individual.id} (rank ${individual.rank}, run ${run}, born generation ${individual.born})`,
    }), undefined, apart);
    if (top.length > 1) labels.set(creature.id, String(individual.rank));
  }
};

const randomBodies = (kind: ControllerKind) => (world: ForageWorld) => {
  const random = new Random(world.seed * 31 + 17);
  for (let i = 0; i < RANDOM_BODIES; i++) world.add(randomGenome(random), makeController(kind, world.controllerRandom(i), world.settings));
};

const SCENARIOS: Record<string, Scenario> = {
  forager: { label: 'Scripted forager alone', build: forager('scripted') },
  'forager-brain': { label: 'Trained brain (forager body)', build: trained },
  'forager-brain-gain10': { label: 'Gain-10 brain, the earlier default (forager body)', build: brained(gain10Brain) },
  'brain-and-script': {
    label: 'Trained brain and scripted forager, same world',
    build: (world) => { trained(world); forager('scripted')(world); },
  },
  'evolved-champion': { label: 'Evolved champion (body and brain)', build: evolved(evolvedTop.run, evolvedTop.top.slice(0, 1)) },
  'evolved-top6': { label: 'Evolved top 6, same world (labelled by rank)', build: evolved(evolvedTop.run, evolvedTop.top.slice(0, 6)) },
  'evolved-group4-champion': { label: 'Evolved champion (tank of 4)', build: evolved(evolvedGroup4.run, evolvedGroup4.top.slice(0, 1)) },
  'evolved-group4-top4': { label: 'Evolved top 4, same tank (labelled by rank)', build: evolved(evolvedGroup4.run, evolvedGroup4.top.slice(0, 4), TANK_APART) },
  'archive-solo-champion': { label: 'Champions-list champion (evolved alone)', build: evolved(archiveSolo.run, archiveSolo.top.slice(0, 1)) },
  'archive-solo-top6': { label: 'Champions-list top 6 (evolved alone), same world', build: evolved(archiveSolo.run, archiveSolo.top.slice(0, 6)) },
  'archive-group4-champion': { label: 'Champions-list champion (tank of 4)', build: evolved(archiveGroup4.run, archiveGroup4.top.slice(0, 1)) },
  'archive-group4-top4': { label: 'Champions-list top 4, same tank (labelled by rank)', build: evolved(archiveGroup4.run, archiveGroup4.top.slice(0, 4), TANK_APART) },
  'h2h-solo-champion': { label: 'Head-to-head list champion (evolved alone)', build: evolved(h2hSolo.run, h2hSolo.top.slice(0, 1)) },
  'h2h-solo-top6': { label: 'Head-to-head list top 6 (evolved alone), same world', build: evolved(h2hSolo.run, h2hSolo.top.slice(0, 6)) },
  'h2h-group4-champion': { label: 'Head-to-head list champion (tank of 4)', build: evolved(h2hGroup4.run, h2hGroup4.top.slice(0, 1)) },
  'h2h-group4-top4': { label: 'Head-to-head list top 4, same tank (labelled by rank)', build: evolved(h2hGroup4.run, h2hGroup4.top.slice(0, 4), TANK_APART) },
  'forager-none': { label: 'Forager body, no thrust', build: forager('none') },
  'forager-constant': { label: 'Forager body, constant thrust', build: forager('constant') },
  'forager-random': { label: 'Forager body, random thrust', build: forager('random') },
  'random-constant': { label: `${RANDOM_BODIES} random bodies, constant thrust`, build: randomBodies('constant') },
  'random-random': { label: `${RANDOM_BODIES} random bodies, random thrust`, build: randomBodies('random') },
  'random-scripted': { label: `${RANDOM_BODIES} random bodies, forager script`, build: randomBodies('scripted') },
  mixed: {
    label: 'Forager among random bodies (random thrust)',
    build: (world) => { forager('scripted')(world); randomBodies('random')(world); },
  },
};

const canvas = document.getElementById('world') as HTMLCanvasElement;
const context = canvas.getContext('2d')!;
const playButton = document.getElementById('play') as HTMLButtonElement;
const speedSelect = document.getElementById('speed') as HTMLSelectElement;
const showSelect = document.getElementById('show') as HTMLSelectElement;
const element = (id: string) => document.getElementById(id)!;

const params = new URLSearchParams(location.search);
let seed = Number(params.get('seed') ?? 1) || 1;
let show = params.get('show') ?? 'forager';
if (!(show in SCENARIOS)) show = 'forager';
let world = new ForageWorld(seed);
let selected: Creature | null = null;
let paused = false;
let frame = 0;
// Energy eaten so far, sampled every RATE_SAMPLE ticks, per creature id.
let eatenSamples = new Map<number, { tick: number; eaten: number }[]>();

for (const [key, scenario] of Object.entries(SCENARIOS)) {
  const option = document.createElement('option');
  option.value = key;
  option.textContent = scenario.label;
  showSelect.append(option);
}
element('legend').innerHTML = PART_NAMES.map((name, type) =>
  `<span class="swatch" style="background:${PART_COLOUR[type]}"></span><span>${name}</span>`).join('')
  + `<span class="swatch dot" style="background:${PELLET_COLOUR}"></span><span>pellet</span>`;

function start(nextSeed: number, nextShow: string): void {
  seed = nextSeed;
  show = nextShow;
  const url = new URL(location.href);
  url.searchParams.set('seed', String(seed));
  url.searchParams.set('show', show);
  history.replaceState(null, '', url);
  world = new ForageWorld(seed);
  labels = new Map();
  SCENARIOS[show].build(world);
  selected = world.creatures[0] ?? null;
  eatenSamples = new Map();
  showSelect.value = show;
  element('seed').textContent = `seed ${seed}`;
  updateStats();
}

function resize(): void {
  const width = canvas.clientWidth * devicePixelRatio;
  canvas.width = Math.round(width);
  canvas.height = Math.round((width * world.settings.height) / world.settings.width);
}

function draw(): void {
  const scale = canvas.width / world.settings.width;
  context.fillStyle = '#000';
  context.fillRect(0, 0, canvas.width, canvas.height);
  context.strokeStyle = '#33475c';
  context.lineWidth = 2;
  context.strokeRect(1, 1, canvas.width - 2, canvas.height - 2);

  const { food, settings } = world;
  context.fillStyle = 'rgba(125,220,90,0.06)';
  for (const patch of food.patches) {
    context.beginPath();
    context.arc(patch.x * scale, patch.y * scale, 2 * settings.patchSpread * scale, 0, 2 * Math.PI);
    context.fill();
  }
  context.fillStyle = PELLET_COLOUR;
  const pellet = Math.max(1.5, settings.pelletRadius * scale);
  context.beginPath();
  for (let i = 0; i < food.count; i++) {
    if (!food.isLying(i)) continue;
    context.moveTo(food.x[i] * scale + pellet, food.y[i] * scale);
    context.arc(food.x[i] * scale, food.y[i] * scale, pellet, 0, 2 * Math.PI);
  }
  context.fill();

  const living = world.creatures.filter((creature) => !creature.dead);
  context.lineWidth = Math.max(1, scale);
  context.strokeStyle = 'rgba(160,190,220,0.35)';
  for (const creature of living) {
    const trail = creature.trail;
    if (trail.length < 4) continue;
    context.beginPath();
    context.moveTo(trail[0] * scale, trail[1] * scale);
    for (let i = 2; i < trail.length; i += 2) context.lineTo(trail[i] * scale, trail[i + 1] * scale);
    context.lineTo(creature.x * scale, creature.y * scale);
    context.stroke();
  }

  if (selected && !selected.dead) drawRays(selected, scale);
  for (const creature of living) drawCreature(creature, scale);
  context.fillStyle = '#e8eef4';
  context.font = `${Math.round(12 * devicePixelRatio)}px system-ui, sans-serif`;
  for (const creature of living) {
    const label = labels.get(creature.id);
    if (label) context.fillText(label, (creature.x + creature.body.radius + 4) * scale, (creature.y - creature.body.radius - 4) * scale);
  }

  if (selected && !selected.dead) {
    context.strokeStyle = '#ffffff';
    context.lineWidth = 1;
    context.setLineDash([4, 4]);
    context.beginPath();
    context.arc(selected.x * scale, selected.y * scale, (selected.body.radius + 6) * scale, 0, 2 * Math.PI);
    context.stroke();
    context.setLineDash([]);
  }
}

function drawCreature(creature: Creature, scale: number): void {
  const at = (bx: number, by: number): [number, number] => [creature.worldX(bx, by) * scale, creature.worldY(bx, by) * scale];
  context.lineCap = 'round';
  creature.body.parts.forEach((part, i) => {
    const [x1, y1] = at(part.baseX, part.baseY);
    const [x2, y2] = at(part.tipX, part.tipY);
    const thrust = creature.thrust[i];
    if (part.type === FIN && thrust > 0) {
      // A jet off the fin's tip, the way the fin pushes water.
      const [x3, y3] = at(part.tipX + part.dirX * 10 * thrust, part.tipY + part.dirY * 10 * thrust);
      context.strokeStyle = `rgba(255,220,150,${0.25 + 0.35 * thrust})`;
      context.lineWidth = Math.max(1, 1.5 * scale);
      context.beginPath();
      context.moveTo(x2, y2);
      context.lineTo(x3, y3);
      context.stroke();
    }
    context.strokeStyle = PART_COLOUR[part.type];
    context.lineWidth = Math.max(1.2, (part.type === FIN ? 3.2 : part.type === EYE ? 2.4 : 2.8) * scale);
    context.beginPath();
    context.moveTo(x1, y1);
    context.lineTo(x2, y2);
    context.stroke();
  });
  const [hx, hy] = at(creature.body.hubX, creature.body.hubY);
  context.fillStyle = creature.controller instanceof BrainController ? BRAIN_HUB_COLOUR : '#e8eef4';
  context.beginPath();
  context.arc(hx, hy, Math.max(1.5, HUB_RADIUS * scale), 0, 2 * Math.PI);
  context.fill();
}

/** Colour of a ray by what it met. */
function hitColour(hit: number): string {
  if (hit === HIT_WALL) return 'rgba(150,175,205,0.55)';
  if (hit === HIT_PELLET) return 'rgba(125,220,90,0.7)';
  if (hit >= HIT_PART && hit < HIT_PART + PART_TYPES) return PART_COLOUR[hit - HIT_PART];
  return 'rgba(232,238,244,0.7)';
}

/** The selected creature's rays, each to what it met (very faint to its end if nothing). */
function drawRays(creature: Creature, scale: number): void {
  context.lineWidth = 1;
  for (const ray of creature.rays) {
    const end = rayEnd(creature, ray);
    const nothing = ray.hit === HIT_NOTHING;
    context.strokeStyle = nothing ? 'rgba(111,211,255,0.07)' : hitColour(ray.hit);
    context.globalAlpha = nothing ? 1 : 0.6;
    context.beginPath();
    context.moveTo(end.fromX * scale, end.fromY * scale);
    context.lineTo(end.x * scale, end.y * scale);
    context.stroke();
    if (nothing) continue;
    context.fillStyle = hitColour(ray.hit);
    context.beginPath();
    context.arc(end.x * scale, end.y * scale, Math.max(1, 1.5 * scale), 0, 2 * Math.PI);
    context.fill();
  }
  context.globalAlpha = 1;
}

/** Each eye's retina as text: its direction, then one character per ray (see the header). */
function retinaText(creature: Creature): string {
  const lines: string[] = [];
  for (let first = 0; first < creature.rays.length; first += RETINA.length) {
    const eye = creature.tokens[creature.rays[first].eye];
    const facing = Math.round(Math.atan2(eye.dirY, eye.dirX) / DEGREES);
    let text = '';
    for (let k = 0; k < RETINA.length; k++) {
      const ray = creature.rays[first + k];
      const letter = HIT_LETTERS[ray.hit];
      text += ray.nearness >= 0.5 ? letter.toUpperCase() : letter;
    }
    lines.push(`${`${facing}°`.padStart(5)}  ${text}`);
  }
  return lines.join('\n');
}

function sampleEating(): void {
  if (world.tick % RATE_SAMPLE !== 0) return;
  for (const creature of world.creatures) {
    if (creature.dead) continue;
    let samples = eatenSamples.get(creature.id);
    if (!samples) eatenSamples.set(creature.id, (samples = []));
    samples.push({ tick: world.tick, eaten: creature.energyEaten });
    if (samples.length > RATE_WINDOW / RATE_SAMPLE + 1) samples.shift();
  }
}

function updateStats(): void {
  const { food } = world;
  element('statTick').textContent = world.tick.toLocaleString();
  element('statFood').textContent = `${food.lying} of ${food.count}`;
  element('statAlive').textContent = `${world.creatures.filter((c) => !c.dead).length} of ${world.creatures.length}`;
  element('statEaten').textContent = world.creatures.reduce((sum, c) => sum + c.pelletsEaten, 0).toLocaleString();

  const creature = selected;
  if (!creature) return;
  const body = creature.body;
  element('selId').textContent = `#${creature.id}, ${creature.controller.name}`;
  element('selBody').textContent = `${creature.genome.symmetry}, ${body.parts.length} parts: `
    + PART_NAMES.map((name, type) => [name, body.countByType[type]] as const).filter(([, n]) => n > 0).map(([name, n]) => `${n} ${name}`).join(', ');
  element('selMass').textContent = `${body.mass.toFixed(0)} (upkeep ${body.upkeep.toFixed(3)} per tick)`;
  element('selEnergy').textContent = creature.energy.toFixed(0);
  element('selPellets').textContent = creature.pelletsEaten.toLocaleString();
  element('selEaten').textContent = creature.energyEaten.toLocaleString();
  element('selRate').textContent = creature.age > 0 ? ((1000 * creature.energyEaten) / creature.age).toFixed(1) : '—';
  const samples = eatenSamples.get(creature.id);
  element('selRecent').textContent = samples && samples.length > 1 && !creature.dead
    ? ((RATE_WINDOW * (creature.energyEaten - samples[0].eaten)) / (world.tick - samples[0].tick)).toFixed(1)
    : '—';
  element('selSpent').textContent = `upkeep ${creature.upkeepPaid.toFixed(0)}, thrust ${creature.thrustPaid.toFixed(0)}`;
  element('selSpeed').textContent = `${creature.speed.toFixed(2)} per tick, turning ${(creature.spin / DEGREES).toFixed(1)}° per tick`;
  element('selEyes').textContent = creature.rays.length === 0 ? 'none' : retinaText(creature);
  element('selState').textContent = creature.dead ? `starved at age ${creature.age.toLocaleString()}` : `alive, age ${creature.age.toLocaleString()}`;
}

function tick(): void {
  if (!paused) {
    const steps = Number(speedSelect.value);
    for (let i = 0; i < steps; i++) { world.step(); sampleEating(); }
  }
  draw();
  if (frame++ % STATS_EVERY_FRAMES === 0) updateStats();
  requestAnimationFrame(tick);
}

canvas.addEventListener('click', (event) => {
  const rect = canvas.getBoundingClientRect();
  const x = ((event.clientX - rect.left) / rect.width) * world.settings.width;
  const y = ((event.clientY - rect.top) / rect.height) * world.settings.height;
  selected = world.creatureAt(x, y, 12) ?? selected;
  updateStats();
});
playButton.addEventListener('click', () => {
  paused = !paused;
  playButton.textContent = paused ? 'Play' : 'Pause';
});
element('reset').addEventListener('click', () => start(seed, show));
element('newWorld').addEventListener('click', () => start(1 + Math.floor(Math.random() * 1_000_000), show));
showSelect.addEventListener('change', () => start(seed, showSelect.value));
window.addEventListener('resize', resize);

start(seed, show);
resize();
requestAnimationFrame(tick);
