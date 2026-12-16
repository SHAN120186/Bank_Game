import type { GameBalanceConfig } from '../configs/GameBalanceConfig';
import type { EventBus } from '../core/EventBus';
import type { InputManager } from '../core/Input';
import { approachAngle, dirToYaw, wrapAngle } from '../core/types';
import { createMoveResult, type CircleBody, type CollisionWorld } from '../level/CollisionWorld';
import type { PlayerStats } from './PlayerStats';

export type PlayerMoveState = 'idle' | 'run' | 'sprint' | 'dash' | 'locked';

interface Impulse {
  vx: number;
  vz: number;
  timeLeft: number;
}

/**
 * Hero movement (TZ PlayerController), numbers from PlayerConfig via PlayerStats:
 *
 * - camera-relative run at moveSpeed, tight acceleration/deceleration, body turns to the move direction;
 * - sprint: x sprintMultiplier while the sprint action is held, the hero is moving and stamina > 5;
 *   drains 20 stamina per second;
 * - dash: needs stamina >= 25 and the 1.2 s cooldown; costs 25; dashSpeed for dashDuration in the
 *   move direction (or the facing when standing); brief invulnerability;
 * - stamina regenerates at staminaRegenRate whenever the hero is not actually sprinting or dashing
 *   (holding sprint while standing still does not block it).
 *
 * Other systems steer it through setMovementLocked / addImpulse / faceTowards, never by writing
 * velocity directly.
 */
export class PlayerController {
  /** Velocity on the floor plane, m/s (what actually happened last step, after collisions). */
  readonly velocity = { x: 0, z: 0 };
  /** Body yaw in radians. */
  facing = Math.PI;
  /** Set false to forbid dashing / sprinting (e.g. during the routine phase). */
  dashEnabled = true;
  sprintEnabled = true;

  private body: CircleBody | null = null;
  private world: CollisionWorld | null = null;
  private wantVX = 0;
  private wantVZ = 0;
  private sprinting = false;
  private sprintExhausted = false;
  private dashTimeLeft = 0;
  private dashCooldown = 0;
  private dashQueued = false;
  private dashDirX = 0;
  private dashDirZ = 1;
  private invulnerableLeft = 0;
  private sinceExertion = 99;
  private readonly moveLocks = new Set<string>();
  private readonly facingLocks = new Set<string>();
  private readonly impulses: Impulse[] = [];
  private readonly moveResult = createMoveResult();
  private _speed = 0;
  private _turnRate = 0;
  private _touchingWall = false;

  constructor(
    private readonly stats: PlayerStats,
    private readonly balance: Readonly<GameBalanceConfig>,
    private readonly events: EventBus,
  ) {}

  // ---- wiring ---------------------------------------------------------------------------------

  /** Connects the controller to a collision body (done by Player.spawn). */
  attach(world: CollisionWorld | null, body: CircleBody | null): void {
    this.world = world;
    this.body = body;
  }

  // ---- state ----------------------------------------------------------------------------------

  /** Actual speed on the floor plane after collisions, m/s. */
  get speed(): number {
    return this._speed;
  }
  /** Signed turn rate of the body last step, rad/s (for leaning). */
  get turnRate(): number {
    return this._turnRate;
  }
  get isSprinting(): boolean {
    return this.sprinting;
  }
  get isDashing(): boolean {
    return this.dashTimeLeft > 0;
  }
  /** True during dash invulnerability frames (or after setInvulnerable). */
  get isInvulnerable(): boolean {
    return this.invulnerableLeft > 0;
  }
  get dashCooldownLeft(): number {
    return this.dashCooldown;
  }
  /** True when a dash would start right now if the button were pressed. */
  get canDash(): boolean {
    return (
      this.dashEnabled &&
      this.dashTimeLeft <= 0 &&
      this.dashCooldown <= 0 &&
      this.moveLocks.size === 0 &&
      this.stats.stamina + 1e-9 >= this.stats.get('dashStaminaCost')
    );
  }
  get movementLocked(): boolean {
    return this.moveLocks.size > 0;
  }
  /** True when the last move was stopped or deflected by a wall. */
  get touchingWall(): boolean {
    return this._touchingWall;
  }
  get moveState(): PlayerMoveState {
    if (this.dashTimeLeft > 0) return 'dash';
    if (this.moveLocks.size > 0) return 'locked';
    if (this.sprinting) return 'sprint';
    return this._speed > 0.25 ? 'run' : 'idle';
  }

  // ---- control from other systems ---------------------------------------------------------------

  /**
   * Blocks/unblocks player-driven movement and dashing under a named reason
   * ('attack', 'stun', 'knockdown', 'cutscene'...). Movement resumes when no lock is left.
   */
  setMovementLocked(reason: string, locked: boolean): void {
    if (locked) this.moveLocks.add(reason);
    else this.moveLocks.delete(reason);
  }

  /** Stops the body from turning to the move direction (during an attack swing). */
  setFacingLocked(reason: string, locked: boolean): void {
    if (locked) this.facingLocks.add(reason);
    else this.facingLocks.delete(reason);
  }

  /** Forced motion on top of input for `duration` seconds: attack lunges, knock-back. */
  addImpulse(vx: number, vz: number, duration: number): void {
    if (duration > 0) this.impulses.push({ vx, vz, timeLeft: duration });
  }

  /** Turns the body towards a yaw; `instant` snaps. */
  faceTowards(yaw: number, instant = false): void {
    if (instant) this.facing = wrapAngle(yaw);
    else this.pendingFace = wrapAngle(yaw);
  }
  private pendingFace: number | null = null;

  /**
   * Starts a dash at the next step even if the buffered press has run out by then. Used by the
   * attack's dash-cancel, which consumes the press itself, so that cancel and dash are one action.
   * The usual conditions (stamina, cooldown, movement not locked) still apply at that step.
   */
  queueDash(): void {
    this.dashQueued = true;
  }

  /** Grants invulnerability for at least `seconds` from now. */
  setInvulnerable(seconds: number): void {
    this.invulnerableLeft = Math.max(this.invulnerableLeft, seconds);
  }

  /** Cancels a dash in progress and clears momentum (teleport, respawn, knock-down). */
  stop(): void {
    this.velocity.x = this.velocity.z = 0;
    this.wantVX = this.wantVZ = 0;
    this.dashTimeLeft = 0;
    this.impulses.length = 0;
    this._speed = 0;
    if (this.sprinting) {
      this.sprinting = false;
      this.events.emit('playerSprintChanged', { sprinting: false });
    }
  }

  /** Full reset for a new run. */
  reset(): void {
    this.stop();
    this.dashCooldown = 0;
    this.invulnerableLeft = 0;
    this.sprintExhausted = false;
    this.moveLocks.clear();
    this.facingLocks.clear();
    this.pendingFace = null;
    this.sinceExertion = 99;
  }

  // ---- simulation -------------------------------------------------------------------------------

  /**
   * One simulation step. `cameraYaw` is the yaw the camera looks along; the move vector is
   * interpreted relative to it (y = forward, x = right).
   */
  fixedUpdate(dt: number, input: InputManager, cameraYaw: number): void {
    const stats = this.stats;
    const balance = this.balance;
    if (this.dashCooldown > 0) this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    if (this.invulnerableLeft > 0) this.invulnerableLeft = Math.max(0, this.invulnerableLeft - dt);

    const locked = this.moveLocks.size > 0 || !stats.alive;

    // Camera-relative wish direction on the floor plane.
    const fx = Math.sin(cameraYaw);
    const fz = Math.cos(cameraYaw);
    const rx = -fz;
    const rz = fx;
    let wishX = 0;
    let wishZ = 0;
    if (!locked) {
      const m = input.move;
      wishX = fx * m.y + rx * m.x;
      wishZ = fz * m.y + rz * m.x;
    }
    const wishLen = Math.min(1, Math.hypot(wishX, wishZ));
    const hasInput = wishLen > 0.08;

    // ---- dash start (buffered press, or one queued by an attack's dash-cancel) ----
    const dashQueued = this.dashQueued;
    this.dashQueued = false;
    if (!locked && this.dashEnabled && this.dashTimeLeft <= 0 && (dashQueued || input.wasPressed('dash'))) {
      const cost = stats.get('dashStaminaCost');
      if (this.dashCooldown <= 0 && stats.stamina + 1e-9 >= cost) {
        input.consume('dash');
        stats.spendStamina(cost);
        if (hasInput) {
          this.dashDirX = wishX / wishLen;
          this.dashDirZ = wishZ / wishLen;
        } else {
          this.dashDirX = Math.sin(this.facing);
          this.dashDirZ = Math.cos(this.facing);
        }
        this.dashTimeLeft = stats.get('dashDuration');
        this.dashCooldown = stats.get('dashCooldown');
        this.invulnerableLeft = Math.max(this.invulnerableLeft, balance.dashInvulnerability);
        this.facing = dirToYaw(this.dashDirX, this.dashDirZ);
        this.pendingFace = null;
        this.sinceExertion = 0;
        const b = this.body;
        this.events.emit('playerDashed', { x: b?.x ?? 0, z: b?.z ?? 0, dirX: this.dashDirX, dirZ: this.dashDirZ });
      }
    }

    let moveX = 0;
    let moveZ = 0;
    const wasSprinting = this.sprinting;

    if (this.dashTimeLeft > 0) {
      // ---- dashing: constant speed, exact total distance (partial last step) ----
      const dashSpeed = stats.get('dashSpeed');
      const t = Math.min(dt, this.dashTimeLeft);
      moveX = this.dashDirX * dashSpeed * t;
      moveZ = this.dashDirZ * dashSpeed * t;
      this.dashTimeLeft -= t;
      this.sprinting = false;
      this.sinceExertion = 0;
      if (this.dashTimeLeft <= 1e-9) {
        this.dashTimeLeft = 0;
        const exit = dashSpeed * balance.dashExitSpeedFactor;
        this.wantVX = this.dashDirX * exit;
        this.wantVZ = this.dashDirZ * exit;
      } else {
        this.wantVX = this.dashDirX * dashSpeed;
        this.wantVZ = this.dashDirZ * dashSpeed;
      }
    } else {
      // ---- sprint decision ----
      const sprintHeld = this.sprintEnabled && !locked && input.isDown('sprint');
      if (!sprintHeld) this.sprintExhausted = false;
      if (input.justPressed('sprint')) this.sprintExhausted = false;
      let sprint = sprintHeld && hasInput && stats.stamina > balance.sprintMinStamina;
      if (sprint && this.sprintExhausted) sprint = stats.stamina >= balance.sprintResumeStamina;
      if (sprint) this.sprintExhausted = false;
      else if (sprintHeld && hasInput && this.sprinting) this.sprintExhausted = true;
      this.sprinting = sprint;

      // ---- acceleration towards the wanted velocity ----
      const maxSpeed = stats.get('moveSpeed') * (sprint ? stats.get('sprintMultiplier') : 1);
      const targetX = hasInput ? (wishX / wishLen) * maxSpeed * wishLen : 0;
      const targetZ = hasInput ? (wishZ / wishLen) * maxSpeed * wishLen : 0;
      const dvx = targetX - this.wantVX;
      const dvz = targetZ - this.wantVZ;
      const dv = Math.hypot(dvx, dvz);
      if (dv > 1e-6) {
        // Reversing direction gets extra bite so turning on the spot feels immediate.
        const opposing = hasInput && this.wantVX * targetX + this.wantVZ * targetZ < 0;
        const rate = (hasInput ? balance.moveAcceleration : balance.moveDeceleration) * (opposing ? 1.6 : 1);
        const step = Math.min(dv, rate * dt);
        this.wantVX += (dvx / dv) * step;
        this.wantVZ += (dvz / dv) * step;
      }
      moveX = this.wantVX * dt;
      moveZ = this.wantVZ * dt;

      // ---- stamina ----
      if (sprint) {
        stats.drainStamina(stats.get('sprintStaminaDrain') * dt);
        this.sinceExertion = 0;
      } else {
        this.sinceExertion += dt;
        if (this.sinceExertion >= balance.staminaRegenDelay) stats.restoreStamina(stats.get('staminaRegenRate') * dt);
      }
    }

    // ---- forced motion (lunges, knock-back) ----
    for (let i = this.impulses.length - 1; i >= 0; i--) {
      const imp = this.impulses[i] as Impulse;
      const t = Math.min(dt, imp.timeLeft);
      moveX += imp.vx * t;
      moveZ += imp.vz * t;
      imp.timeLeft -= dt;
      if (imp.timeLeft <= 0) this.impulses.splice(i, 1);
    }

    // ---- move with collisions ----
    this._touchingWall = false;
    if (this.body && this.world) {
      const res = this.world.moveBody(this.body, moveX, moveZ, this.moveResult);
      this.velocity.x = res.movedX / dt;
      this.velocity.z = res.movedZ / dt;
      if (res.blocked) {
        this._touchingWall = true;
        // Lose the velocity component that pushes into the wall so the hero slides instead of sticking.
        const into = this.wantVX * res.nx + this.wantVZ * res.nz;
        if (into < 0) {
          this.wantVX -= res.nx * into;
          this.wantVZ -= res.nz * into;
        }
      }
    } else {
      this.velocity.x = moveX / dt;
      this.velocity.z = moveZ / dt;
    }
    this._speed = Math.hypot(this.velocity.x, this.velocity.z);

    // ---- facing ----
    const before = this.facing;
    if (this.dashTimeLeft > 0) {
      this.facing = dirToYaw(this.dashDirX, this.dashDirZ);
    } else if (this.pendingFace !== null) {
      this.facing = approachAngle(this.facing, this.pendingFace, balance.turnSpeed * 1.5 * dt);
      if (this.facing === this.pendingFace) this.pendingFace = null;
    } else if (hasInput && this.facingLocks.size === 0) {
      this.facing = approachAngle(this.facing, dirToYaw(wishX, wishZ), balance.turnSpeed * dt);
    }
    this._turnRate = wrapAngle(this.facing - before) / dt;

    if (wasSprinting !== this.sprinting) this.events.emit('playerSprintChanged', { sprinting: this.sprinting });
  }
}
