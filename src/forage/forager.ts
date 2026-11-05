// The hand-designed forager: a body and a script that prove the forage task
// can be done by behaviour alone, seeing only through its eyes' rays.
//
// Body (a bilateral genome, so it is an ordinary evolvable genome too): a
// mouth sticking straight forward from the hub, two eyes angled 30 degrees
// to the front-left and front-right (shorter than the mouth, so the mouth is
// the nose), a short shield tail, and on each side a shield shoulder
// sticking straight out with a long fin hanging from its tip pointing
// straight back and a short fin pointing straight forward. A back-pointing
// fin on the left shoulder pushes forward and turns the body to the right
// (like a paddle on a boat's left side); the right one turns it left; both
// together drive it straight ahead. The short forward-pointing fins push
// backward: fins only push, so without them it could never back off or turn on the spot.
//
// Script. It reads its own body from the part tokens and the world only from
// the ray tokens (what each ray met first and how near), so it would steer
// any body with eyes and fins either side of its centre:
//
//   - Each fin's turning effect (its torque per unit thrust) is worked out
//     from its position and direction. Fins pointing mostly backward are
//     drive fins, mostly forward reverse fins, the rest rudders. It aims
//     from the middle of its mouths' tips (its centre of mass if it has no
//     mouth).
//   - Each ray's hit is placed in the body frame (the eye's tip plus the
//     distance along the ray). The way ahead: the nearest wall hit among the
//     rays within lookAhead degrees of straight ahead (clear if none). How
//     open each side is: the mean distance its rays run
//     before meeting a wall.
//   - Pellets: every ray that met a pellet votes for the direction of its
//     hit point seen from the mouth, with weight nearness ^ pelletSharpness
//     times how central it is ((1 + cos angle) / 2), so the nearest pellet,
//     nearly ahead, wins (and the rays that see the same pellet share the
//     vote). The votes are added as unit vectors; the error is the angle of
//     the sum. A pellet nearer than sharpNear and more than sharpTurn
//     degrees off (beside or behind the mouth) is turned to on the spot,
//     keeping the way it chose until the pellet is nearly ahead. Otherwise
//     the turn command is turnGain * error - spinGain * spin (the second
//     term damps the swing), limited to -1..1, and drive eases off when the
//     target is well off to one side. A pellet nearer than the wall ahead is
//     chased up to the wall, with drive easing off as the wall comes near.
//   - Walls, when no pellet is in front of them: a wall nearer than
//     avoidDistance ahead makes it turn toward the more open side (chosen
//     when the wall first comes into the way and kept until the way is
//     clear, so it does not dither), easing drive as the wall comes near.
//     Nearer than spinDistance it stops driving and turns on the spot that
//     way until the way ahead is clear past clearDistance.
//   - When a pellet was seen recently but is not seen now (it slid out of
//     the fan while turning), it keeps turning the way it last turned.
//   - With nothing in sight it wanders: full drive ahead with a gentle turn
//     that changes now and then.
//   - Fallback (stuckTicks; Infinity turns it off): if it has been slow for
//     a while despite driving hard, it backs off on its reverse fins, then
//     turns on the spot toward the side it was sliding to until it has
//     turned roughly half a circle, trying the other way if stuck again soon
//     after. The forager body, watching walls with its rays, never needs it
//     (tools/measure-forage.cjs counts how often it fires); it stays for
//     bodies whose eyes do not look where they are going.
//
// Fin thrusts: a drive fin gets the forward drive plus or minus the turn
// command, according to which way it turns the body; a reverse fin gets the
// backward drive (when backing off) plus or minus the turn command; a rudder
// gets the turn command if it turns the body that way; all within 0..1.
// Turning on the spot (toward a pellet, away from a wall, or escaping) uses
// its own plan (planSpin): a forward fin on one side against a reverse fin
// on the other.

import { Random } from '../biots/random';
import type { Controller, ControllerInput, PartToken, RayToken } from './controller';
import type { BodyGenome } from './genome';
import { EYE, FIN, HIT_PELLET, HIT_WALL, MOUTH, SHIELD } from './rules';

const DEGREES = Math.PI / 180;

/** The hand-designed forager's body genome. */
export function foragerGenome(): BodyGenome {
  return {
    symmetry: 'bilateral',
    copies: 2,
    arms: [
      { angle: 0, midline: true, parts: [{ type: MOUTH, length: 14, angle: 0, parent: -1 }] },
      { angle: 180, midline: true, parts: [{ type: SHIELD, length: 8, angle: 0, parent: -1 }] },
      { angle: 30, midline: false, parts: [{ type: EYE, length: 14, angle: 0, parent: -1 }] },
      {
        angle: 90, midline: false, parts: [
          { type: SHIELD, length: 7, angle: 0, parent: -1 },
          { type: FIN, length: 14, angle: 90, parent: 0 },
          { type: FIN, length: 6, angle: -90, parent: 0 },
        ],
      },
    ],
  };
}

export interface ForagerTuning {
  turnGain: number;             // Turn command per radian of error
  spinGain: number;             // Turn command taken off per radian per tick of spin
  slowTurn: number;             // Forward drive lost per radian of error (down to minDrive)
  minDrive: number;
  pelletSharpness: number;      // Power of nearness in a pellet ray's vote
  sharpTurn: number;            // A target more than this many degrees off ahead...
  sharpNear: number;            // ...and nearer than this: turn on the spot toward it
  rememberTicks: number;        // How long to keep turning toward a lost target
  wanderTurn: number;           // Largest wandering turn command
  wanderMin: number;            // Ticks a wandering turn is held: wanderMin..wanderMax
  wanderMax: number;
  lookAhead: number;            // Degrees either side of straight ahead that count as the way ahead
  avoidDistance: number;        // A wall nearer than this ahead: turn toward the open side
  spinDistance: number;         // Nearer than this: turn on the spot...
  clearDistance: number;        // ...until the way ahead is clear this far
  stuckSpeed: number;           // Fallback: slower than this while pushing hard counts as stuck
  stuckTicks: number;           // ...for this long (Infinity: no fallback)
  backTicks: number;            // Then back off for this long
  escapeMin: number;            // Then turn on the spot until it has turned escapeMin..escapeMax
  escapeMax: number;            //   degrees in all (it feels its own spin), so it faces away
  escapeTicks: number;          // ...or for at most this long
  retryTicks: number;           // Stuck again within this long after an escape: turn the other way
}

export const DEFAULT_TUNING: ForagerTuning = {
  turnGain: 2.5,
  spinGain: 12,
  slowTurn: 0.6,
  minDrive: 0.35,
  pelletSharpness: 30,
  sharpTurn: 90,
  sharpNear: 60,
  rememberTicks: 80,
  wanderTurn: 0.35,
  wanderMin: 40,
  wanderMax: 160,
  lookAhead: 25,
  avoidDistance: 80,
  spinDistance: 25,
  clearDistance: 100,
  stuckSpeed: 0.6,
  stuckTicks: 30,
  backTicks: 45,
  escapeMin: 120,
  escapeMax: 180,
  escapeTicks: 120,
  retryTicks: 150,
};

type FinKind = 'drive' | 'reverse' | 'rudder';
interface FinRole { index: number; kind: FinKind; push: number; turn: number; spinRight: number; spinLeft: number }

export class ScriptedForager implements Controller {
  readonly name = 'scripted forager';
  private fins: FinRole[] = [];
  private canReverse = false;
  private seenFor: readonly PartToken[] | null = null;
  private rayAngle: number[] = [];            // Each ray's direction off straight ahead, radians
  private mouthX = 0;                         // Where it aims from: the middle of its mouths' tips
  private mouthY = 0;                         //   (the centre of mass if it has none)
  private lastTurn = 0;
  private lastSeenAge = -Infinity;
  private wander = 0;
  private wanderUntil = 0;
  private avoidWay = 0;                       // Committed way round a wall: +1 right, -1 left, 0 none
  private spinning = false;
  private sharpWay = 0;                       // Way it is turning on the spot toward a pellet, or 0
  private slowFor = 0;
  private lastDrive = 0;
  private backUntil = -1;
  private escapeUntil = -1;
  private escapeTurn = 1;
  private turned = 0;                         // Radians turned the escaping way so far
  private turnTarget = 0;
  /** How many times the stuck fallback has fired (for measuring). */
  stuckCount = 0;

  constructor(
    private readonly random: Random,
    private readonly tuning: ForagerTuning = DEFAULT_TUNING,
  ) {}

  /** Works out each fin's push and turning effect, and each ray's angle, once per body. */
  private learnBody(tokens: readonly PartToken[], rays: readonly RayToken[]): void {
    this.seenFor = tokens;
    this.fins = [];
    tokens.forEach((token, index) => {
      if (token.type !== FIN) return;
      const fx = -token.dirX * token.length, fy = -token.dirY * token.length;
      const kind: FinKind = token.dirX < -0.5 ? 'drive' : token.dirX > 0.5 ? 'reverse' : 'rudder';
      this.fins.push({ index, kind, push: fx, turn: token.x * fy - token.y * fx, spinRight: 0, spinLeft: 0 });
    });
    const most = Math.max(1e-9, ...this.fins.map((fin) => Math.abs(fin.turn)));
    for (const fin of this.fins) fin.turn /= most;
    this.canReverse = this.fins.some((fin) => fin.kind === 'reverse');
    this.rayAngle = rays.map((ray) => Math.atan2(ray.dirY, ray.dirX));
    const mouths = tokens.filter((token) => token.type === MOUTH);
    this.mouthX = mouths.reduce((sum, token) => sum + token.tipX, 0) / Math.max(1, mouths.length);
    this.mouthY = mouths.reduce((sum, token) => sum + token.tipY, 0) / Math.max(1, mouths.length);
    this.planSpin(1);
    this.planSpin(-1);
  }

  /**
   * Thrusts that turn the body one way (+1 right, -1 left) on the spot: every
   * fin that turns it that way fires, with the forward-pushing and the
   * backward-pushing ones scaled so their pushes cancel. Without fins that
   * push backward it turns at half thrust and creeps forward.
   */
  private planSpin(way: number): void {
    const turning = this.fins.filter((fin) => fin.turn * way > 0.05);
    const ahead = turning.filter((fin) => fin.push > 0).reduce((sum, fin) => sum + fin.push, 0);
    const back = -turning.filter((fin) => fin.push < 0).reduce((sum, fin) => sum + fin.push, 0);
    const both = Math.min(ahead, back);
    for (const fin of turning) {
      let u = 1;
      if (back === 0) u = 0.5;
      else if (fin.push > 0) u = both / ahead;
      else if (fin.push < 0) u = both / back;
      if (way > 0) fin.spinRight = u; else fin.spinLeft = u;
    }
  }

  act(input: ControllerInput, thrust: Float64Array): void {
    const { tokens, rays, age } = input;
    const t = this.tuning;
    if (this.seenFor !== tokens) this.learnBody(tokens, rays);

    // What the rays show: the way ahead, how open each side is, and where the pellets are.
    const ahead = Math.cos(t.lookAhead * DEGREES);
    let wallAhead = Infinity, openLeft = 0, leftRays = 0, openRight = 0, rightRays = 0;
    let voteX = 0, voteY = 0, best = 0, target = Infinity;
    for (let k = 0; k < rays.length; k++) {
      const ray = rays[k];
      const distance = (1 - ray.nearness) * ray.range;
      const angle = this.rayAngle[k];
      const free = ray.hit === HIT_WALL ? distance : ray.range;
      if (angle < 0) { openLeft += free; leftRays++; } else { openRight += free; rightRays++; }
      if (ray.hit === HIT_WALL && Math.cos(angle) >= ahead) wallAhead = Math.min(wallAhead, distance);
      if (ray.hit !== HIT_PELLET) continue;
      const px = ray.x + distance * ray.dirX - this.mouthX, py = ray.y + distance * ray.dirY - this.mouthY;
      const length = Math.hypot(px, py) || 1;
      const weight = ray.nearness ** t.pelletSharpness * (1 + px / length) / 2 + 1e-12;
      voteX += (weight * px) / length;
      voteY += (weight * py) / length;
      if (ray.nearness > best) { best = ray.nearness; target = distance; }
    }
    const error = Math.atan2(voteY, voteX);
    if (leftRays > 0) openLeft /= leftRays;
    if (rightRays > 0) openRight /= rightRays;
    const seesPellet = best > 0;

    // Walls: commit to a way round when one first comes into the way, until it is clear.
    const blocked = wallAhead < t.avoidDistance && !(seesPellet && target < wallAhead);
    if (this.spinning && wallAhead > t.clearDistance) this.spinning = false;
    if (!blocked && !this.spinning) this.avoidWay = 0;
    else if (this.avoidWay === 0) this.avoidWay = openRight > openLeft ? 1 : openLeft > openRight ? -1 : this.random.coin() ? 1 : -1;
    if (blocked && wallAhead < t.spinDistance) this.spinning = true;
    // How near the wall ahead is, 0 (at avoidDistance or beyond) to 1 (at spinDistance).
    const nearWall = Math.max(0, Math.min(1, (t.avoidDistance - wallAhead) / (t.avoidDistance - t.spinDistance)));

    let turn: number;
    let drive = 1;
    let spinWay = 0;
    if (age < this.escapeUntil) {
      this.turned += input.spin * this.escapeTurn;
      if (age >= this.backUntil && this.turned >= this.turnTarget) this.escapeUntil = age;
    }
    const escaping = age < this.escapeUntil;
    if (age < this.backUntil) {
      turn = this.escapeTurn * 0.5;
      drive = -1;
    } else if (escaping) {
      turn = this.escapeTurn;
      drive = 0;
      spinWay = this.escapeTurn;
    } else if (this.spinning) {
      turn = this.avoidWay;
      drive = 0;
      spinWay = this.avoidWay;
    } else if (blocked) {
      turn = this.avoidWay * (0.5 + 0.5 * nearWall);
      drive = Math.max(t.minDrive, 1 - nearWall);
    } else if (seesPellet && (this.sharpWay !== 0 || Math.abs(error) > t.sharpTurn * DEGREES) && target < t.sharpNear) {
      // Turning on the spot toward a near pellet: keep turning the same way until it is nearly ahead.
      if (this.sharpWay === 0) this.sharpWay = error > 0 ? 1 : -1;
      turn = this.sharpWay;
      drive = 0;
      spinWay = turn;
      this.lastSeenAge = age;
    } else if (seesPellet) {
      turn = t.turnGain * error - t.spinGain * input.spin;
      drive = Math.max(t.minDrive, 1 - t.slowTurn * Math.abs(error)) * (1 - 0.7 * nearWall);
      this.lastSeenAge = age;
    } else if (age - this.lastSeenAge < t.rememberTicks) {
      turn = Math.sign(this.lastTurn) * 0.8;
      drive = t.minDrive;
    } else {
      if (age >= this.wanderUntil) {
        this.wander = (this.random.real() * 2 - 1) * t.wanderTurn;
        this.wanderUntil = age + t.wanderMin + this.random.below(t.wanderMax - t.wanderMin + 1);
      }
      turn = this.wander - t.spinGain * input.spin * 0.5;
    }
    turn = Math.max(-1, Math.min(1, turn));
    this.lastTurn = turn;
    if (!seesPellet || Math.abs(error) < (t.sharpTurn * DEGREES) / 2 || spinWay !== this.sharpWay) this.sharpWay = 0;

    // Fallback: driving hard but getting nowhere. Back off, then turn toward the way it slides.
    if (this.lastDrive >= 0.9 && input.speed < t.stuckSpeed && !escaping) this.slowFor++;
    else this.slowFor = 0;
    if (this.slowFor > t.stuckTicks) {
      // Stuck again soon after an escape: that way did not work, try the other.
      if (age - this.escapeUntil < t.retryTicks) this.escapeTurn = -this.escapeTurn;
      else this.escapeTurn = Math.abs(input.sideSpeed) > 0.05 ? Math.sign(input.sideSpeed) : this.random.coin() ? 1 : -1;
      this.backUntil = this.canReverse ? age + t.backTicks : age;
      this.escapeUntil = this.backUntil + t.escapeTicks;
      this.turned = 0;
      this.turnTarget = (t.escapeMin + this.random.real() * (t.escapeMax - t.escapeMin)) * DEGREES;
      this.slowFor = 0;
      this.stuckCount++;
    }
    this.lastDrive = drive;

    for (const fin of this.fins) {
      let u: number;
      if (spinWay !== 0) u = spinWay > 0 ? fin.spinRight : fin.spinLeft;
      else if (fin.kind === 'drive') u = Math.max(0, drive) + (drive >= 0 ? turn * fin.turn : 0);
      else if (fin.kind === 'reverse') u = drive < 0 ? -drive + turn * fin.turn : 0;
      else u = turn * fin.turn > 0 ? Math.abs(turn) : 0;
      thrust[fin.index] = u < 0 ? 0 : u > 1 ? 1 : u;
    }
  }
}
