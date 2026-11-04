// Contact between biots: where their lines cross, what that does to energy
// and lines, and how they bounce.
//
// Every crossing of one biot's line with another's is a line pair. Each biot
// remembers, per other biot, which pairs are crossing and for how many ticks.
// On first contact with a biot every pair bounces (an elastic collision at the
// crossing point, using each body's point velocity including limb bending)
// and is evaluated for combat. While contact continues only newly crossing
// pairs are evaluated, and pairs crossing for five ticks or more are pushed
// apart gently. If no pair of a first contact bounced (every line was cut
// through) the next tick counts as first contact again, so biting continues.
//
// Combat follows a table of line types: mouths eat leaves, eyes and
// injectors (gaining 1.5x the eaten length times the victim's energy per
// pixel, the victim losing 2x); teeth destroy without eating; shields defend;
// mouth against mouth favours the biot with more mouth. Cutting a line through
// severs every higher segment of its limb too, and cut lines do not bounce.
// Siblings and parent/child pairs leave each other alone unless one of them
// carries the matching attack gene. An injector touching an adult female of a
// compatible species fertilises her.
//
// Detection only records consequences; they are applied in a later phase so
// that both sides see the same state.

import { Biot, ContactMemory, FLASH_HIGHLIGHT, PairMemory } from './biot';
import { compatibleSpecies } from './genome';
import { Random } from './random';
import { INJECTOR, LEAF, MOUTH, SLOTS, WorldSettings, clamp, roundHalfUp } from './rules';

const IGNORE = 0, EATEN = 1, DAMAGED = 2, EAT = 3, DAMAGE = 4, ATTACK = 5, DEFEND = 6;
type Effect = [number, number];
const I: Effect = [IGNORE, 1];
const PREY: Effect[] = [I, I, [EATEN, 0.5], [DAMAGED, 0.5], I, I];

/** What happens to me (row: my line type) when touching their line type (column). */
export const INTERACTIONS: Effect[][] = [
  PREY,                                                                       // leaf
  [I, I, [DEFEND, 2], [DEFEND, 0.5], I, I],                                   // shield
  [[EAT, 2], [DEFEND, 0.5], [ATTACK, 1], [DEFEND, 2], [EAT, 2], [EAT, 2]],    // mouth
  [[DAMAGE, 2], [DAMAGE, 2], [DEFEND, 0.5], [DEFEND, 1], [DAMAGE, 2], [DAMAGE, 2]], // tooth
  PREY,                                                                       // eye
  PREY,                                                                       // injector
];

/** Kin that leave each other alone. */
export function protectedKin(a: Biot, b: Biot): boolean {
  const siblings = a.motherId !== 0 && a.motherId === b.motherId;
  if (siblings && !(a.genome.attackSiblings || b.genome.attackSiblings)) return true;
  const family = a.id === b.motherId || b.id === a.motherId;
  return family && !(a.genome.attackChildren || b.genome.attackChildren);
}

/**
 * Crossing point of two segments, or null. Nearly coincident parallel
 * segments cross at the middle of their overlap.
 */
export function crossing(
  ax: number, ay: number, bx: number, by: number,
  cx: number, cy: number, dx: number, dy: number,
): { x: number; y: number } | null {
  const rx = bx - ax, ry = by - ay;
  const sx = dx - cx, sy = dy - cy;
  const qx = cx - ax, qy = cy - ay;
  const denominator = rx * sy - ry * sx;
  const rr = rx * rx + ry * ry;
  if (Math.abs(denominator) < 1e-9 * Math.max(1, rr)) {
    if (rr === 0 || Math.abs(qx * ry - qy * rx) > 0.5 * Math.sqrt(rr)) return null;
    const t0 = (qx * rx + qy * ry) / rr;
    const t1 = t0 + (sx * rx + sy * ry) / rr;
    const low = Math.max(0, Math.min(t0, t1));
    const high = Math.min(1, Math.max(t0, t1));
    if (low > high) return null;
    const t = (low + high) / 2;
    return { x: ax + t * rx, y: ay + t * ry };
  }
  const t = (qx * sy - qy * sx) / denominator;
  const u = (qx * ry - qy * rx) / denominator;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { x: ax + t * rx, y: ay + t * ry };
}

/**
 * All crossings between two biots' present lines, as flat quadruples
 * (slot in a, slot in b, x, y) appended to out.
 */
export function findCrossings(a: Biot, b: Biot, out: number[]): void {
  const left = Math.max(a.left, b.left), right = Math.min(a.right, b.right);
  const top = Math.max(a.top, b.top), bottom = Math.min(a.bottom, b.bottom);
  if (left > right || top > bottom) return;
  const near = (biot: Biot) => {
    const slots: number[] = [];
    for (const slot of biot.body.builtSlots) {
      if (!biot.present(slot)) continue;
      const line = biot.body.lines[slot];
      const x1 = biot.x + line.sx, x2 = biot.x + line.ex, y1 = biot.y + line.sy, y2 = biot.y + line.ey;
      if (Math.max(x1, x2) < left || Math.min(x1, x2) > right || Math.max(y1, y2) < top || Math.min(y1, y2) > bottom) continue;
      slots.push(slot);
    }
    return slots;
  };
  const mine = near(a);
  if (mine.length === 0) return;
  const theirs = near(b);
  for (const i of mine) {
    const p = a.body.lines[i];
    const ax = a.x + p.sx, ay = a.y + p.sy, bx = a.x + p.ex, by = a.y + p.ey;
    for (const j of theirs) {
      const q = b.body.lines[j];
      const cx = b.x + q.sx, cy = b.y + q.sy, dx = b.x + q.ex, dy = b.y + q.ey;
      if (Math.max(ax, bx) < Math.min(cx, dx) || Math.min(ax, bx) > Math.max(cx, dx)) continue;
      if (Math.max(ay, by) < Math.min(cy, dy) || Math.min(ay, by) > Math.max(cy, dy)) continue;
      const point = crossing(ax, ay, bx, by, cx, cy, dx, dy);
      if (point) out.push(i, j, point.x, point.y);
    }
  }
}

/**
 * Evaluates one line pair from my side, queues my consequences, and returns
 * whether the pair bounces physically.
 */
export function interact(me: Biot, other: Biot, mySlot: number, theirSlot: number, tick: number): boolean {
  if (me.energy <= 0 || other.energy <= 0 || protectedKin(me, other)) return true;
  const myLine = me.body.lines[mySlot];
  const theirLine = other.body.lines[theirSlot];
  if (myLine.type === INJECTOR && !other.male && other.adult && compatibleSpecies(me.genome.species, other.genome.species)) {
    other.fertilise(me, tick);
  }
  const [effect, strength] = INTERACTIONS[myLine.type][theirLine.type];
  if (effect === IGNORE) return true;

  const m = myLine.state, e = theirLine.state;
  const reach = roundHalfUp(e / strength);    // How much their line takes out of mine
  const bite = roundHalfUp(strength * m);      // How much mine takes out of theirs
  const E = me.energy, T = Math.max(1, me.body.liveLength);
  const E2 = other.energy, T2 = Math.max(1, other.body.liveLength);
  const myDensity = Math.floor(E / T), theirDensity = Math.floor(E2 / T2);
  let lost = 0, energy = 0, bounce = true;

  switch (effect) {
    case EATEN:
    case DAMAGED: {
      const cut = Math.min(m, reach);
      lost = me.body.lossIfCut(mySlot, cut);
      energy = Math.max(-E, -(effect === EATEN ? 2 : 1) * lost * (myDensity + 1));
      bounce = cut < m;
      break;
    }
    case EAT: {
      const cut = Math.min(e, bite);
      const theirLoss = other.body.lossIfCut(theirSlot, cut);
      energy = Math.min(E2, Math.floor(0.75 * 2 * theirLoss * (theirDensity + 1)));
      bounce = cut < e;
      break;
    }
    case DAMAGE:
      bounce = Math.min(e, bite) < e;
      break;
    case ATTACK: {
      const cut = Math.min(reach, m);
      lost = me.body.lossIfCut(mySlot, cut);
      const mine = me.body.liveByType[MOUTH], theirs = other.body.liveByType[MOUTH];
      const advantage = mine + theirs > 0 ? (mine - theirs) / (mine + theirs) : 0;
      energy = advantage > 0
        ? Math.trunc(advantage * (2 * lost * theirDensity + 1))
        : Math.trunc(advantage * (2 * lost * myDensity + 1));
      bounce = cut < m && Math.min(e, bite) < e;
      break;
    }
    case DEFEND: {
      const cut = Math.min(reach, m);
      lost = me.body.lossIfCut(mySlot, cut);
      energy = Math.max(-E, -lost * (myDensity + 1));
      bounce = cut < m && Math.min(e, bite) < e;
      break;
    }
  }
  me.hits.push({ slot: mySlot, lost, energy, flash: myLine.type === LEAF ? FLASH_HIGHLIGHT : myLine.type });
  return bounce;
}

/**
 * Velocity of a biot's body at a point on one of its lines: drift, spin about
 * the mass centre, and the bending of that line and every line it grows from.
 */
export function pointVelocity(biot: Biot, px: number, py: number, slot: number): { x: number; y: number } {
  const leverX = px - biot.centreX, leverY = py - biot.centreY;
  const turn = (biot.spin * Math.PI) / 180;
  let vx = biot.dx - turn * leverY;
  let vy = biot.dy + turn * leverX;
  for (let k = slot; k >= 0; k = biot.body.lines[k].parent) {
    const line = biot.body.lines[k];
    const bending = line.flex - line.flexLaidOut;
    if (bending === 0) continue;
    const rate = (bending * Math.PI) / 180;
    vx -= rate * (py - (biot.y + line.sy));
    vy += rate * (px - (biot.x + line.sx));
  }
  return { x: vx, y: vy };
}

/** My new motion from an elastic bounce at a crossing point. */
export function bounceResponse(me: Biot, other: Biot, mySlot: number, theirSlot: number, px: number, py: number): { dx: number; dy: number; spin: number } {
  const v = pointVelocity(me, px, py, mySlot);
  const w = pointVelocity(other, px, py, theirSlot);
  const m1 = me.body.mass, m2 = other.body.mass;
  const ux = ((m1 - m2) * v.x + 2 * m2 * w.x) / (m1 + m2);
  const uy = ((m1 - m2) * v.y + 2 * m2 * w.y) / (m1 + m2);
  const leverX = px - me.centreX, leverY = py - me.centreY;
  const lever = Math.hypot(leverX, leverY);
  const across = lever > 0 ? (leverX * uy - leverY * ux) / lever : 0;
  if (across === 0) return { dx: ux, dy: uy, spin: 0 };
  const squared = ux * ux + uy * uy;
  const along = Math.abs(Math.sqrt(squared) - Math.abs(across)) < 0.0001 ? 0 : Math.sqrt(Math.max(0, squared - across * across));
  // Push away from the crossing, towards my own mass centre.
  return { dx: (-leverX / lever) * along, dy: (-leverY / lever) * along, spin: across };
}

/** Records one biot's view of its crossings with another (detection phase). */
export function recordContact(me: Biot, other: Biot, crossings: number[], meFirst: boolean, tick: number, random: Random): void {
  let memory: ContactMemory | undefined = me.contacts.get(other.id);
  if (!memory) {
    memory = { ticks: 0, seen: tick, pairs: new Map<number, PairMemory>() };
    me.contacts.set(other.id, memory);
  }
  memory.ticks += 1;
  memory.seen = tick;
  me.touching = true;
  const first = memory.ticks === 1;
  let anyBounce = false;

  for (let k = 0; k < crossings.length; k += 4) {
    const mySlot = meFirst ? crossings[k] : crossings[k + 1];
    const theirSlot = meFirst ? crossings[k + 1] : crossings[k];
    const px = crossings[k + 2], py = crossings[k + 3];
    const key = mySlot * SLOTS + theirSlot;
    let pair = memory.pairs.get(key);
    if (!pair) {
      pair = { ticks: 0, seen: tick };
      memory.pairs.set(key, pair);
    }
    pair.ticks += 1;
    pair.seen = tick;

    const bounce = first || pair.ticks === 1 ? interact(me, other, mySlot, theirSlot, tick) : true;
    if (!bounce) continue;
    anyBounce = true;
    if (first) {
      const response = bounceResponse(me, other, mySlot, theirSlot, px, py);
      me.firstX += response.dx; me.firstY += response.dy; me.firstSpin += response.spin; me.firstCount++;
    } else {
      me.ongoingCount++;
      if (pair.ticks >= 5) {
        const push = 0.005 * pair.ticks;
        const awayX = me.centreX - other.centreX, awayY = me.centreY - other.centreY;
        const distance = Math.hypot(awayX, awayY);
        if (distance > 0) {
          me.ongoingX += (awayX / distance) * push;
          me.ongoingY += (awayY / distance) * push;
        } else {
          me.ongoingX += random.sign() * 0.7 * push;
          me.ongoingY += random.sign() * 0.7 * push;
        }
      }
    }
  }
  if (first && !anyBounce) memory.ticks = 0;
  if (anyBounce) me.bumped.push(other);
}

/** Drops remembered contacts and pairs not seen this tick. */
export function forgetStale(biot: Biot, tick: number): void {
  for (const [id, memory] of biot.contacts) {
    if (memory.seen !== tick) { biot.contacts.delete(id); continue; }
    for (const [key, pair] of memory.pairs) if (pair.seen !== tick) memory.pairs.delete(key);
  }
}

/**
 * Applies a biot's queued contact consequences: first-contact bounces replace
 * its motion (averaged), ongoing pushes are added, energy changes and cuts
 * are applied, and a sick biot infects every biot it bumped into.
 */
export function applyContacts(biot: Biot, settings: WorldSettings, tick: number): void {
  const { maxSpeed, maxSpin } = settings;
  if (biot.firstCount > 0) {
    biot.dx = clamp(biot.firstX / biot.firstCount, maxSpeed);
    biot.dy = clamp(biot.firstY / biot.firstCount, maxSpeed);
    biot.spin = clamp(biot.firstSpin / biot.firstCount, maxSpin);
  }
  if (biot.ongoingCount > 0) {
    biot.dx = clamp(biot.dx + biot.ongoingX / biot.ongoingCount, maxSpeed);
    biot.dy = clamp(biot.dy + biot.ongoingY / biot.ongoingCount, maxSpeed);
    biot.spin = clamp(biot.spin + biot.ongoingSpin / biot.ongoingCount, maxSpin);
  }
  for (const hit of biot.hits) {
    biot.energy += hit.energy;
    if (hit.energy > 0) biot.gathered += hit.energy;   // Eaten (or won in a mouth fight)
    biot.flash = hit.flash;
    biot.flashTick = tick;
    if (hit.lost > 0) {
      biot.body.cut(hit.slot, hit.lost);
      biot.injured = true;
    }
  }
  if (biot.sick > 0) {
    for (const other of biot.bumped) if (other.sick <= 0) other.sick = settings.sickTicks;
  }
  biot.hits = [];
  biot.bumped = [];
  biot.firstX = biot.firstY = biot.firstSpin = biot.firstCount = 0;
  biot.ongoingX = biot.ongoingY = biot.ongoingSpin = biot.ongoingCount = 0;
}
