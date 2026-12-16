import type * as THREE from 'three';
import { NullPlayerCombat, NullVisorSystem, type Combatant, type IPlayerCombat, type IVisorSystem } from '../core/contracts';
import { DamageInterceptorList, type DamageInfo, type DamageInterceptor, type Team } from '../core/Damage';
import type { GameContext } from '../core/GameContext';
import { lerp, wrapAngle, type Disposer, type Vec2 } from '../core/types';
import { CollisionLayer, type CircleBody } from '../level/CollisionWorld';
import type { Level } from '../level/Level';
import type { CameraFollowTarget } from '../render/CameraRig';
import { HERO_APPEARANCE, type AnimationId, type CharacterRig } from '../render/CharacterRig';
import { PALETTE } from '../render/materials';
import { Inventory } from './Inventory';
import { PlayerController } from './PlayerController';
import { PlayerStats } from './PlayerStats';

export interface ActionAnimationOptions {
  /** Length in seconds (default: the animation's own). */
  duration?: number;
  fade?: number;
  /** Lock player movement for the duration. Default false. */
  lockMovement?: boolean;
}

/**
 * The hero, Alex: stats, controller, inventory, rig and collision body in one entity.
 * `combat` and `visor` start as inert defaults and are replaced by the real implementations.
 *
 * Simulation order inside fixedUpdate: controller -> combat.update -> visor.update -> stats.update.
 */
export class Player implements Combatant, CameraFollowTarget {
  readonly id = 1;
  readonly team: Team = 'player';
  readonly kind = 'player';
  readonly stats: PlayerStats;
  readonly controller: PlayerController;
  readonly inventory: Inventory;
  readonly rig: CharacterRig;
  /** Live position on the floor plane (the same object every step). */
  readonly position: Vec2 = { x: 0, z: 0 };
  /** Replaced by PlayerCombat. */
  combat: IPlayerCombat = new NullPlayerCombat();
  /** Replaced by VisorSystem. */
  visor: IVisorSystem = new NullVisorSystem();
  body: CircleBody | null = null;
  /**
   * The hero's own damage interceptors (IDamageable.damageInterceptors): dash / mercy
   * invulnerability (priority 100) and damageTakenMultiplier (priority 20). Shields and other
   * gadgets add theirs with addDamageInterceptor().
   */
  private readonly interceptors = new DamageInterceptorList();
  private animFreeze = 0;

  private level: Level | null = null;
  private prevX = 0;
  private prevZ = 0;
  private prevFacing = Math.PI;
  private actionAnim: AnimationId | null = null;
  private actionLeft = 0;
  private actionLocksMovement = false;
  private locomotionAnim: AnimationId = 'idle';
  private defeated = false;
  private leanRoll = 0;
  private leanPitch = 0;
  private lastStride = 0;
  private readonly disposers: Disposer[] = [];

  constructor(private readonly ctx: GameContext) {
    this.stats = new PlayerStats(ctx.events, ctx.config.player, ctx.config.balance);
    this.controller = new PlayerController(this.stats, ctx.config.balance, ctx.events);
    this.inventory = new Inventory(ctx.events);
    this.rig = ctx.characters.create(HERO_APPEARANCE);
    this.rig.root.name = 'hero';
    this.rig.setAccessory('visor', false);
    ctx.scene.add(this.rig.root);

    // Dash (and anything else that calls controller.setInvulnerable) makes the hero untouchable.
    this.interceptors.add({
      id: 'player-invulnerable',
      priority: 100,
      intercept: (info) => {
        if (this.controller.isInvulnerable) info.cancel('invulnerable');
      },
    });
    this.interceptors.add({
      id: 'player-damage-taken',
      priority: 20,
      intercept: (info) => info.scale(this.stats.get('damageTakenMultiplier')),
    });
    this.disposers.push(
      ctx.events.on('playerDashed', () => ctx.services.audio.play('player.dash')),
      ctx.events.on('playerLevelUp', () => ctx.services.audio.play('level.up')),
    );
  }

  // ---- Combatant --------------------------------------------------------------------------------

  get object3d(): THREE.Object3D {
    return this.rig.root;
  }
  get facing(): number {
    return this.controller.facing;
  }
  get radius(): number {
    return this.ctx.config.balance.playerRadius;
  }
  get height(): number {
    return this.ctx.config.balance.playerHeight;
  }
  get alive(): boolean {
    return this.stats.alive;
  }
  /** CameraFollowTarget */
  get x(): number {
    return this.position.x;
  }
  get z(): number {
    return this.position.z;
  }
  get speed(): number {
    return this.controller.speed;
  }
  /** True after health reached 0 until revive(). */
  get isDefeated(): boolean {
    return this.defeated;
  }
  /** IDamageable: interceptors that only see hits aimed at the hero, highest priority first. */
  get damageInterceptors(): readonly DamageInterceptor[] {
    return this.interceptors.items;
  }

  /** Adds an interceptor for hits on the hero (shield, armour buff). Returns a disposer. */
  addDamageInterceptor(interceptor: DamageInterceptor): Disposer {
    return this.interceptors.add(interceptor);
  }

  /** Called by the damage pipeline after the interceptors. Returns true when this knocked the hero out. */
  applyDamage(info: DamageInfo): boolean {
    const applied = this.stats.damage(info.amount);
    info.amount = applied;
    if (applied <= 0) return false;
    this.rig.flash(0xff5a4a, 0.14);
    if (info.knockback > 0) this.controller.addImpulse(info.dirX * info.knockback, info.dirZ * info.knockback, 0.16);
    this.ctx.camera.shake(Math.min(0.22, 0.05 + applied * 0.004), 0.22);
    this.ctx.services.audio.play('player.hurt');
    const defeated = !this.stats.alive;
    this.ctx.events.emit('playerDamaged', {
      applied,
      cancelled: false,
      cancelReason: null,
      defeated,
      info,
    });
    if (defeated) {
      this.defeated = true;
      this.combat.cancel();
      this.controller.stop();
      this.controller.setMovementLocked('defeated', true);
      this.playAction('knockDown');
      this.ctx.events.emit('playerDefeated', { byId: info.attacker?.id ?? null });
    } else {
      // Hurt reaction: the swing in progress is lost, the hero staggers for a moment and then has
      // a short mercy window so a crowd cannot chain hits.
      const balance = this.ctx.config.balance;
      this.combat.cancel();
      this.controller.setInvulnerable(balance.playerMercyInvulnerability);
      if (info.knockdown) this.playAction('knockDown', { lockMovement: true, duration: 0.7 });
      else this.playAction('hit', { lockMovement: true, duration: balance.playerHurtStagger });
    }
    return defeated;
  }

  // ---- lifecycle --------------------------------------------------------------------------------

  /** Puts the hero on a floor (creating the collision body) at a position. */
  spawn(level: Level, x: number, z: number, facing: number): void {
    this.despawn();
    this.level = level;
    this.body = level.collision.addBody({
      x,
      z,
      radius: this.radius,
      height: this.height,
      collidesWith: CollisionLayer.Move | CollisionLayer.PlayerBlock,
      activatesTriggers: true,
      pushability: 0.5,
      owner: this,
    });
    this.controller.attach(level.collision, this.body);
    this.ctx.damage.registerTarget(this);
    this.teleport(x, z, facing);
    this.rig.root.visible = true;
    this.ctx.events.emit('playerSpawned', { x, z, facing });
  }

  /** Removes the hero's body from the current floor (the rig stays in the scene, hidden). */
  despawn(): void {
    if (this.level && this.body) this.level.collision.removeBody(this.body);
    this.ctx.damage.unregisterTarget(this);
    this.body = null;
    this.level = null;
    this.controller.attach(null, null);
  }

  /** Moves the hero instantly; the camera should be snapped by the caller if it follows. */
  teleport(x: number, z: number, facing?: number): void {
    if (this.body) {
      this.body.x = x;
      this.body.z = z;
      if (this.level) this.level.collision.resolveStatics(this.body);
      x = this.body.x;
      z = this.body.z;
    }
    this.controller.stop();
    if (facing !== undefined) this.controller.facing = wrapAngle(facing);
    this.position.x = this.prevX = x;
    this.position.z = this.prevZ = z;
    this.prevFacing = this.controller.facing;
    this.rig.root.position.set(x, 0, z);
    this.rig.root.rotation.y = this.controller.facing;
  }

  /**
   * Fresh hero for a new run or after a knock-out: full bars, standing, unlocked. With
   * `keepVitals` the bars stay as they are (carried from floor to floor); a hero without health
   * is still stood up with full bars.
   */
  revive(keepVitals = false): void {
    const wasDown = this.defeated || !this.stats.alive;
    this.defeated = false;
    if (!keepVitals || wasDown) this.stats.refill();
    this.controller.reset();
    this.actionAnim = null;
    this.actionLeft = 0;
    this.actionLocksMovement = false;
    this.animFreeze = 0;
    this.rig.play('idle', { fade: 0 });
    this.stats.flush();
  }

  /** Holds the body animation still for a moment (hit-stop). Simulation time, so it is deterministic. */
  freezeAnimation(seconds: number): void {
    this.animFreeze = Math.max(this.animFreeze, seconds);
  }

  /** Shows the visor on the hero's head; `glow` is the lens brightness (0 = dark lens). */
  setVisorWorn(worn: boolean, glow = 0.12): void {
    this.rig.setAccessory('visor', worn);
    this.rig.setVisorGlow(glow);
  }

  // ---- animation ---------------------------------------------------------------------------------

  /**
   * Plays a one-shot body animation (attack, interact, hit) that overrides locomotion until it
   * ends. Gameplay timing stays with the caller; pass `duration` to match it.
   */
  playAction(animation: AnimationId, options: ActionAnimationOptions = {}): void {
    const def = this.ctx.characters.getAnimation(animation);
    if (!def) return;
    if (this.actionLocksMovement) this.controller.setMovementLocked('action', false);
    this.actionAnim = animation;
    this.actionLeft = options.duration ?? def.duration;
    this.actionLocksMovement = options.lockMovement ?? false;
    if (this.actionLocksMovement) this.controller.setMovementLocked('action', true);
    this.rig.play(animation, { duration: options.duration, fade: options.fade, restart: true });
  }

  /** Ends the action animation early and returns to locomotion. */
  cancelAction(): void {
    if (!this.actionAnim) return;
    if (this.actionLocksMovement) this.controller.setMovementLocked('action', false);
    this.actionAnim = null;
    this.actionLeft = 0;
    this.actionLocksMovement = false;
  }

  get currentAction(): AnimationId | null {
    return this.actionAnim;
  }

  // ---- updates -----------------------------------------------------------------------------------

  fixedUpdate(dt: number): void {
    this.prevX = this.position.x;
    this.prevZ = this.position.z;
    this.prevFacing = this.controller.facing;

    this.controller.fixedUpdate(dt, this.ctx.input, this.ctx.camera.yaw);
    if (this.body) {
      this.position.x = this.body.x;
      this.position.z = this.body.z;
    }
    this.combat.update(dt);
    this.visor.update(dt);

    if (this.animFreeze > 0) {
      this.animFreeze = Math.max(0, this.animFreeze - dt);
    } else if (this.actionAnim && !this.defeated) {
      this.actionLeft -= dt;
      if (this.actionLeft <= 0) this.cancelAction();
    }
    this.stats.update(dt);
  }

  /** Called after the level separated overlapping bodies so the position reflects pushes. */
  syncFromBody(): void {
    if (!this.body) return;
    this.position.x = this.body.x;
    this.position.z = this.body.z;
  }

  frameUpdate(visualDt: number, alpha: number): void {
    const root = this.rig.root;
    root.position.x = lerp(this.prevX, this.position.x, alpha);
    root.position.z = lerp(this.prevZ, this.position.z, alpha);
    root.rotation.y = this.prevFacing + wrapAngle(this.controller.facing - this.prevFacing) * alpha;

    const c = this.controller;
    this.rig.setSpeed(c.speed);
    if (!this.actionAnim) {
      let next: AnimationId;
      switch (c.moveState) {
        case 'dash':
          next = 'dash';
          break;
        case 'sprint':
          next = 'sprint';
          break;
        case 'run':
          next = c.speed < 2.6 ? 'walk' : 'run';
          break;
        default:
          next = c.speed > 0.6 ? 'run' : 'idle';
      }
      if (next !== this.locomotionAnim || this.rig.current !== next) {
        this.locomotionAnim = next;
        this.rig.play(next, next === 'dash' ? { duration: this.stats.get('dashDuration'), restart: true } : {});
      }
    } else {
      this.locomotionAnim = 'idle';
    }

    // Lean into turns and acceleration a little; it sells the weight of the run.
    const k = 1 - Math.exp(-10 * visualDt);
    const moving = c.speed > 1 && !this.actionAnim;
    this.leanRoll += ((moving ? Math.max(-0.16, Math.min(0.16, -c.turnRate * 0.018)) : 0) - this.leanRoll) * k;
    this.leanPitch += ((c.isSprinting ? 0.04 : 0) - this.leanPitch) * k;
    this.rig.setLean(this.leanRoll, this.leanPitch);
    this.rig.update(this.animFreeze > 0 ? 0 : visualDt);

    // Footsteps follow the stride of the run cycle.
    const stride = Math.floor(this.rig.stridePhase / Math.PI);
    if (stride !== this.lastStride) {
      this.lastStride = stride;
      if (visualDt > 0 && !this.actionAnim && !c.isDashing && c.speed > 1.5) {
        this.ctx.services.audio.play('player.step', c.isSprinting ? STEP_SPRINT : STEP_RUN);
      }
    }

    this.ctx.camera.setFovKick(c.isDashing ? 5 : c.isSprinting ? 2.5 : 0);
  }

  dispose(): void {
    for (const d of this.disposers) d();
    this.despawn();
    this.rig.dispose();
  }
}

const STEP_RUN = Object.freeze({ volume: 0.7, pitchJitter: 0.08 });
const STEP_SPRINT = Object.freeze({ volume: 1, pitchJitter: 0.08 });

/** Colour used for the hero's hit flash and UI accents elsewhere. */
export const HERO_ACCENT = PALETTE.shirtBlue;
