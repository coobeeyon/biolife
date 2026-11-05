// The hand-designed forager: a body and a script that prove the forage task
// can be done by behaviour alone.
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
// backward: fins only push, so without them it could never back off a wall.
//
// Script. It reads its own body from the tokens, so it would steer any body
// with eyes and fins either side of its centre:
//
//   - Each fin's turning effect (its torque per unit thrust) is worked out
//     from its position and direction. Fins pointing mostly backward are
//     drive fins, mostly forward reverse fins, the rest rudders.
//   - If any eye sees a pellet, the nearest one becomes the target: the
//     eye's nearness and bearing give its spot in the body frame, and the
//     error is its angle off straight ahead. The turn command is
//     turnGain * error - spinGain * spin (the second term damps the swing),
//     limited to -1..1. Drive eases off when the target is well off to one
//     side, so the body turns more tightly.
//   - When a pellet was seen recently but is not seen now (it slid out of
//     the cones while turning), it keeps turning the way it last turned.
//   - With nothing in sight it wanders: full drive ahead with a gentle turn
//     that changes now and then.
//   - If it has been slow for a while despite driving hard, it is pressed
//     against a wall (it cannot see walls, but it can feel that it is not
//     getting anywhere). It backs off on its reverse fins for a moment, then
//     turns on the spot (a forward fin on one side against a reverse fin on
//     the other) toward the side it was sliding to, until it has turned
//     roughly half a circle (it adds up its own spin), so it faces away from
//     the wall. If it is stuck again soon after, that way did not work (a
//     corner), so it turns the other way next time.
//
// Fin thrusts: a drive fin gets the forward drive plus or minus the turn
// command, according to which way it turns the body; a reverse fin gets the
// backward drive (when backing) plus or minus the turn command; a rudder
// gets the turn command if it turns the body that way; all within 0..1.
// Turning on the spot uses its own plan (planSpin).

import { Random } from '../biots/random';
import type { Controller, ControllerInput, PartToken } from './controller';
import type { BodyGenome } from './genome';
import { DEFAULT_SETTINGS, EYE, FIN, ForageSettings, MOUTH, SHIELD } from './rules';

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
  rememberTicks: number;        // How long to keep turning toward a lost target
  wanderTurn: number;           // Largest wandering turn command
  wanderMin: number;            // Ticks a wandering turn is held: wanderMin..wanderMax
  wanderMax: number;
  stuckSpeed: number;           // Slower than this while pushing hard counts as stuck
  stuckTicks: number;           // ...for this long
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
  rememberTicks: 80,
  wanderTurn: 0.35,
  wanderMin: 40,
  wanderMax: 160,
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
  private eyes: number[] = [];
  private seenFor: readonly PartToken[] | null = null;
  private lastTurn = 0;
  private lastSeenAge = -Infinity;
  private wander = 0;
  private wanderUntil = 0;
  private slowFor = 0;
  private lastDrive = 0;
  private backUntil = -1;
  private escapeUntil = -1;
  private escapeTurn = 1;
  private turned = 0;                         // Radians turned the escaping way so far
  private turnTarget = 0;
  private readonly half: number;

  constructor(
    private readonly random: Random,
    private readonly settings: ForageSettings = DEFAULT_SETTINGS,
    private readonly tuning: ForagerTuning = DEFAULT_TUNING,
  ) {
    this.half = settings.eyeHalfAngle * DEGREES;
  }

  /** Works out each fin's push and turning effect, once per body. */
  private learnBody(tokens: readonly PartToken[]): void {
    this.seenFor = tokens;
    this.fins = [];
    this.eyes = [];
    tokens.forEach((token, index) => {
      if (token.type === EYE) this.eyes.push(index);
      if (token.type !== FIN) return;
      const fx = -token.dirX * token.length, fy = -token.dirY * token.length;
      const kind: FinKind = token.dirX < -0.5 ? 'drive' : token.dirX > 0.5 ? 'reverse' : 'rudder';
      this.fins.push({ index, kind, push: fx, turn: token.x * fy - token.y * fx, spinRight: 0, spinLeft: 0 });
    });
    const most = Math.max(1e-9, ...this.fins.map((fin) => Math.abs(fin.turn)));
    for (const fin of this.fins) fin.turn /= most;
    this.canReverse = this.fins.some((fin) => fin.kind === 'reverse');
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
    const { tokens, age } = input;
    const t = this.tuning;
    if (this.seenFor !== tokens) this.learnBody(tokens);

    // The nearest pellet any eye sees.
    let best = 0, error = 0;
    for (const i of this.eyes) {
      const eye = tokens[i];
      if (eye.foodNearness <= best) continue;
      best = eye.foodNearness;
      const range = Math.min(this.settings.eyeMaxRange, this.settings.eyeRangePerLength * eye.length);
      const distance = (1 - eye.foodNearness) * range;
      const angle = Math.atan2(eye.dirY, eye.dirX) + eye.foodBearing * this.half;
      error = Math.atan2(eye.tipY + distance * Math.sin(angle), eye.tipX + distance * Math.cos(angle));
    }

    let turn: number;
    let drive = 1;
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
    } else if (best > 0) {
      turn = t.turnGain * error - t.spinGain * input.spin;
      drive = Math.max(t.minDrive, 1 - t.slowTurn * Math.abs(error));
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

    // Driving hard but getting nowhere: back off, then turn toward the way it slides.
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
    }
    this.lastDrive = drive;

    for (const fin of this.fins) {
      let u: number;
      if (escaping && age >= this.backUntil) u = this.escapeTurn > 0 ? fin.spinRight : fin.spinLeft;
      else if (fin.kind === 'drive') u = Math.max(0, drive) + (drive >= 0 ? turn * fin.turn : 0);
      else if (fin.kind === 'reverse') u = drive < 0 ? -drive + turn * fin.turn : 0;
      else u = turn * fin.turn > 0 ? Math.abs(turn) : 0;
      thrust[fin.index] = u < 0 ? 0 : u > 1 ? 1 : u;
    }
  }
}
