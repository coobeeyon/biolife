// A forage creature: a body grown from its genome, a controller that fires
// its fins, its motion and its energy.
//
// Each tick the world (world.ts) asks the creature to live:
//
//   1. its eyes look (senses.ts) and its ray tokens carry what they see;
//   2. its controller sets a thrust 0..1 for every fin;
//   3. it moves (physics.ts);
//   4. each mouth eats every pellet within mouthRadius of its tip;
//   5. it pays upkeep (body.ts) plus thrust * length * thrustCostPerLength
//      for each fin, and dies if its energy is at or below zero.
//
// It has one token per part and one per eye ray (controller.ts), made once
// when it is born; the rays' directions are the eye's direction turned by
// each angle of RETINA (rules.ts).
//
// It also counts what it ate and spent and how often it touched a wall (ticks
// in contact, and separate touches: a touch starts on a tick in contact after
// a tick out of it), and keeps a short trail of where it has been (one point
// every TRAIL_EVERY ticks) for drawing.

import type { BodyGenome } from './genome';
import { Body, growBody } from './body';
import type { Controller, ControllerInput, PartToken, RayToken } from './controller';
import type { Food } from './food';
import { Motion, move } from './physics';
import { EYE, FIN, ForageSettings, HIT_NOTHING, MOUTH, RETINA } from './rules';
import { eyeRange } from './senses';

export const TRAIL_EVERY = 4;
export const TRAIL_POINTS = 90;

export class Creature implements Motion {
  readonly id: number;
  readonly genome: BodyGenome;
  readonly body: Body;
  readonly controller: Controller;
  readonly tokens: PartToken[];
  readonly rays: RayToken[];
  readonly thrust: Float64Array;
  x = 0;
  y = 0;
  heading = 0;
  vx = 0;
  vy = 0;
  spin = 0;
  energy: number;
  age = 0;
  dead = false;
  pelletsEaten = 0;
  energyEaten = 0;
  upkeepPaid = 0;
  thrustPaid = 0;
  wallTicks = 0;
  wallTouches = 0;
  private touching = false;
  /** Recent positions, oldest first, as x, y pairs. */
  readonly trail: number[] = [];
  private readonly input: { -readonly [K in keyof ControllerInput]: ControllerInput[K] };

  constructor(id: number, genome: BodyGenome, controller: Controller, settings: ForageSettings) {
    this.id = id;
    this.genome = genome;
    this.body = growBody(genome, settings);
    this.controller = controller;
    this.energy = settings.startEnergy;
    this.tokens = this.body.parts.map((part) => ({
      type: part.type, length: part.length,
      x: part.midX, y: part.midY, dirX: part.dirX, dirY: part.dirY, tipX: part.tipX, tipY: part.tipY,
    }));
    this.rays = [];
    this.body.parts.forEach((part, eye) => {
      if (part.type !== EYE) return;
      const facing = Math.atan2(part.dirY, part.dirX);
      for (const degrees of RETINA) {
        const offset = (degrees * Math.PI) / 180;
        this.rays.push({
          eye, offset, x: part.tipX, y: part.tipY,
          dirX: Math.cos(facing + offset), dirY: Math.sin(facing + offset),
          range: eyeRange(part.length, settings), hit: HIT_NOTHING, nearness: 0,
        });
      }
    });
    this.thrust = new Float64Array(this.body.parts.length);
    this.input = { tokens: this.tokens, rays: this.rays, energy: 0, speed: 0, forwardSpeed: 0, sideSpeed: 0, spin: 0, age: 0 };
  }

  get speed(): number {
    return Math.hypot(this.vx, this.vy);
  }

  /** A body-frame point in the world. */
  worldX(bx: number, by: number): number {
    return this.x + bx * Math.cos(this.heading) - by * Math.sin(this.heading);
  }

  worldY(bx: number, by: number): number {
    return this.y + bx * Math.sin(this.heading) + by * Math.cos(this.heading);
  }

  /** Steps 2 to 5 of the header (the world has filled the rays). */
  live(food: Food, settings: ForageSettings, tick: number): void {
    if (this.dead) return;
    const input = this.input;
    input.energy = this.energy;
    input.speed = this.speed;
    input.forwardSpeed = this.vx * Math.cos(this.heading) + this.vy * Math.sin(this.heading);
    input.sideSpeed = -this.vx * Math.sin(this.heading) + this.vy * Math.cos(this.heading);
    input.spin = this.spin;
    input.age = this.age;
    this.thrust.fill(0);
    this.controller.act(input, this.thrust);

    let thrustCost = 0;
    const parts = this.body.parts;
    for (let i = 0; i < parts.length; i++) {
      const u = this.thrust[i];
      if (parts[i].type !== FIN) { this.thrust[i] = 0; continue; }
      const clamped = u > 1 ? 1 : u > 0 ? u : 0;     // Also turns NaN into 0
      this.thrust[i] = clamped;
      thrustCost += clamped * parts[i].length * settings.thrustCostPerLength;
    }
    const touched = move(this, this.body, this.thrust, settings);
    if (touched) { this.wallTicks++; if (!this.touching) this.wallTouches++; }
    this.touching = touched;

    for (const part of parts) {
      if (part.type !== MOUTH) continue;
      const eaten = food.eat(this.worldX(part.tipX, part.tipY), this.worldY(part.tipX, part.tipY), settings.mouthRadius, tick);
      if (eaten === 0) continue;
      this.pelletsEaten += eaten;
      this.energyEaten += eaten * settings.pelletEnergy;
      this.energy += eaten * settings.pelletEnergy;
    }

    this.energy -= this.body.upkeep + thrustCost;
    this.upkeepPaid += this.body.upkeep;
    this.thrustPaid += thrustCost;
    this.age++;
    if (this.age % TRAIL_EVERY === 0) {
      this.trail.push(this.x, this.y);
      if (this.trail.length > 2 * TRAIL_POINTS) this.trail.splice(0, 2);
    }
    if (this.energy <= 0 && !settings.immortal) this.dead = true;
  }
}
