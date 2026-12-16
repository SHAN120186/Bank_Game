import { finalDamage } from '../configs/balance';
import { COMBAT_CONFIG, type CombatConfig, type PlayerAttackDefinition } from '../configs/CombatConfig';
import type { Combatant, EnemyHandle, IPlayerCombat, PlayerAttackId, PlayerAttackPhase } from '../core/contracts';
import { teamsHostile, type DamageResult, type DamageTarget } from '../core/Damage';
import type { GameContext } from '../core/GameContext';
import { angleDelta, dirToYaw, type Disposer } from '../core/types';

const DEG = Math.PI / 180;

/**
 * Hero melee (TZ PlayerCombat).
 *
 * - Light: a 3-hit briefcase combo. Presses are buffered and start the next hit as soon as the
 *   cancel window of the running one opens; after the third hit the chain starts over.
 * - Heavy: a slower smash that breaks guards and knocks back.
 * - Soft lock: at the start of every attack the best enemy in the cone of the wanted direction
 *   (the stick, else the facing) is chosen - the previous target stays preferred for a moment -
 *   and the hero turns to it and lunges into reach. With a neutral stick enemies beside and
 *   behind him (within lockOnNeutralRadius) count too, one that is winding up before the others.
 * - Hits: an arc sweep during the active window against every hostile target registered with
 *   ctx.damage.registerTarget (enemies, breakable bank property, ...); each is hit at most once per
 *   swing. Animation meshes are never tested. A swing does not pass through walls or glass
 *   (CollisionWorld.meleeClear).
 * - Damage: exactly the TZ formula, balance.finalDamage(), with BaseDamage = baseAttackDamage x
 *   the attack's damageScale; the crit is rolled on the seeded RNG; everything goes through
 *   ctx.damage.deal().
 * - Combo: +1 for every hit of the hero that lands on an enemy (gadget hits through the pipeline
 *   count too); resets comboResetTime after the last hit or when the hero is hurt.
 * - Publishes `attackStarted`, `attackHit`, `comboChanged` and the TZ `enemyDefeated` (for every
 *   enemy knocked out through the damage pipeline, with the combo counter of that moment).
 *
 * Deterministic: only simulation time and ctx.rng are used; the hit-stop freezes the swing for a
 * fixed number of simulation steps.
 */
export class PlayerCombat implements IPlayerCombat {
  private _comboCount = 0;
  private _comboTimeLeft = 0;
  private attack: PlayerAttackDefinition | null = null;
  private time = 0;
  private _phase: PlayerAttackPhase = 'idle';
  private _target: Combatant | null = null;
  private targetHold = 0;
  private queued: 'light' | 'heavy' | null = null;
  private queuedAge = 0;
  private chainNext: PlayerAttackId | null = null;
  private chainLeft = 0;
  private _hitStop = 0;
  private readonly hitIds: number[] = [];
  private readonly candidates: EnemyHandle[] = [];
  private readonly swept: DamageTarget[] = [];
  private readonly blockers = new Set<string>();
  private readonly disposers: Disposer[] = [];
  private readonly defeatedPos = { x: 0, y: 0, z: 0 };
  private readonly hitPos = { x: 0, y: 1.1, z: 0 };

  constructor(
    private readonly ctx: GameContext,
    readonly config: CombatConfig = COMBAT_CONFIG,
  ) {
    const events = ctx.events;
    this.disposers.push(
      events.on('damageDealt', (result) => this.onDamageDealt(result)),
      events.on('playerDamaged', () => this.resetCombo('hurt')),
      events.on('runStarted', () => this.reset()),
      events.on('floorUnloading', () => this.reset()),
      events.on('gameStateChanged', ({ to }) => {
        if (to !== 'ActionMode' && to !== 'Paused') this.cancel();
      }),
    );
  }

  // ---- IPlayerCombat --------------------------------------------------------------------------

  get comboCount(): number {
    return this._comboCount;
  }
  get comboTimeLeft(): number {
    return this._comboTimeLeft;
  }
  get isAttacking(): boolean {
    return this.attack !== null;
  }
  get currentAttack(): PlayerAttackId | null {
    return this.attack?.id ?? null;
  }
  get phase(): PlayerAttackPhase {
    return this._phase;
  }
  get target(): Combatant | null {
    return this._target;
  }
  get hitStopLeft(): number {
    return this._hitStop;
  }
  /** Seconds into the attack in progress (0 when idle). */
  get attackTime(): number {
    return this.attack ? this.time : 0;
  }
  /** The light attack the next press would start. */
  get nextLight(): PlayerAttackId {
    return this.chainNext ?? 'light1';
  }

  startAttack(kind: 'light' | 'heavy'): boolean {
    if (!this.canAct()) return false;
    if (this.attack) {
      // Same rule as a button press: it is buffered and fires when the cancel window opens.
      this.queued = kind;
      this.queuedAge = 0;
      return true;
    }
    if (!this.canStart()) return false;
    this.begin(kind);
    return true;
  }

  setEnabled(reason: string, enabled: boolean): void {
    if (enabled) this.blockers.delete(reason);
    else {
      this.blockers.add(reason);
      this.cancel();
    }
  }

  addCombo(amount: number, reason = 'bonus'): void {
    if (!(amount > 0)) return;
    const previous = this._comboCount;
    this._comboCount += Math.floor(amount);
    this._comboTimeLeft = this.ctx.player.stats.get('comboResetTime');
    this.ctx.events.emit('comboChanged', { count: this._comboCount, previous, reason });
  }

  resetCombo(reason = 'reset'): void {
    this._comboTimeLeft = 0;
    if (this._comboCount === 0) return;
    const previous = this._comboCount;
    this._comboCount = 0;
    this.ctx.events.emit('comboChanged', { count: 0, previous, reason });
  }

  cancel(): void {
    this.queued = null;
    this._hitStop = 0;
    if (this.attack) this.finish(false);
  }

  update(dt: number): void {
    const ctx = this.ctx;
    const input = ctx.input;
    const cfg = this.config;

    if (this._comboCount > 0) {
      this._comboTimeLeft -= dt;
      if (this._comboTimeLeft <= 0) this.resetCombo('timeout');
    }
    if (!this.attack) {
      if (this.targetHold > 0) {
        this.targetHold -= dt;
        if (this.targetHold <= 0) this._target = null;
      }
      if (this.chainLeft > 0) {
        this.chainLeft -= dt;
        if (this.chainLeft <= 0) this.chainNext = null;
      }
    }
    if (this._target && !this._target.alive) this._target = null;

    if (this.canAct()) {
      if (input.consumePress('attackHeavy')) {
        this.queued = 'heavy';
        this.queuedAge = 0;
      } else if (input.consumePress('attackLight')) {
        this.queued = 'light';
        this.queuedAge = 0;
      }
    } else {
      this.queued = null;
      if (this.attack) this.finish(false);
    }
    // The buffer is measured in swing time: it does not run out while the hit-stop holds the swing.
    if (this.queued && this._hitStop <= 0) {
      this.queuedAge += dt;
      if (this.queuedAge > cfg.inputBuffer + 1e-9) this.queued = null;
    }

    // Hit-stop: the swing hangs on the impact for a few steps.
    if (this._hitStop > 0) {
      this._hitStop = Math.max(0, this._hitStop - dt);
      return;
    }

    let attack = this.attack;
    if (!attack) {
      if (this.queued && this.canStart()) this.begin(this.queued);
      return;
    }

    this.time += dt;
    // A dash cancels the wind-up or the recovery. Cancel and dash are one action: the press is
    // taken here and the controller starts the dash at its next step whatever the buffer says.
    if (this._phase !== 'active' && (this._phase === 'windup' || this.time >= attack.dashFrom) && input.wasPressed('dash') && this.dashReady()) {
      this.finish(false);
      input.consume('dash');
      this.ctx.player.controller.queueDash();
      return;
    }
    if (this._phase === 'windup' && this.time >= attack.hitTime - 1e-9) this._phase = 'active';
    if (this._phase === 'active') {
      this.sweep(attack);
      // A hit may have ended the attack (the hero's state can change inside the pipeline).
      attack = this.attack;
      if (!attack) return;
      if (this.time >= attack.hitTime + attack.activeTime - 1e-9) this._phase = 'recovery';
    }
    if (this._phase === 'recovery') {
      if (this.queued && this.time >= attack.comboFrom - 1e-9) {
        const kind = this.queued;
        this.finish(true);
        this.begin(kind);
      } else if (this.time >= attack.duration - 1e-9) {
        this.finish(true);
      }
    }
  }

  /** JSON-serialisable state for the debug snapshot. */
  snapshot(): Record<string, unknown> {
    return {
      attack: this.attack?.id ?? null,
      phase: this._phase,
      time: Math.round(this.time * 1000) / 1000,
      targetId: this._target?.id ?? null,
      comboCount: this._comboCount,
      comboTimeLeft: Math.round(this._comboTimeLeft * 1000) / 1000,
      nextLight: this.nextLight,
      hitStop: Math.round(this._hitStop * 1000) / 1000,
      queued: this.queued,
    };
  }

  dispose(): void {
    this.cancel();
    for (const d of this.disposers) d();
    this.disposers.length = 0;
  }

  // ---- internals --------------------------------------------------------------------------------

  private canAct(): boolean {
    const ctx = this.ctx;
    return this.blockers.size === 0 && ctx.player.alive && !ctx.player.isDefeated && ctx.state.current === 'ActionMode';
  }

  /** Idle and free to begin: not dashing, not staggered, not busy with something that locks movement. */
  private canStart(): boolean {
    const c = this.ctx.player.controller;
    return !c.isDashing && !c.movementLocked;
  }

  private dashReady(): boolean {
    const c = this.ctx.player.controller;
    const stats = this.ctx.player.stats;
    return c.dashEnabled && c.dashCooldownLeft <= 0 && stats.stamina + 1e-9 >= stats.get('dashStaminaCost');
  }

  private reset(): void {
    this.cancel();
    this.resetCombo('reset');
    this._target = null;
    this.targetHold = 0;
    this.chainNext = null;
    this.chainLeft = 0;
  }

  private begin(kind: 'light' | 'heavy'): void {
    const ctx = this.ctx;
    const cfg = this.config;
    const player = ctx.player;
    const c = player.controller;
    const id: PlayerAttackId = kind === 'heavy' ? 'heavy' : (this.chainNext ?? 'light1');
    const def = cfg.attacks[id];
    this.attack = def;
    this.time = 0;
    this._phase = 'windup';
    this.hitIds.length = 0;
    this.queued = null;
    this.chainNext = null;
    this.chainLeft = 0;

    // Wanted direction: the stick (camera-relative) when it is pushed, else where the hero looks.
    const m = ctx.input.move;
    const hasInput = Math.hypot(m.x, m.y) > 0.3;
    let wanted = c.facing;
    if (hasInput) {
      const yaw = ctx.camera.yaw;
      const fx = Math.sin(yaw);
      const fz = Math.cos(yaw);
      wanted = dirToYaw(fx * m.y - fz * m.x, fz * m.y + fx * m.x);
    }
    const target = this.pickTarget(def, wanted, hasInput);
    this._target = target;

    c.setMovementLocked('attack', true);
    c.setFacingLocked('attack', true);
    const px = player.position.x;
    const pz = player.position.z;
    if (target) {
      const dx = target.position.x - px;
      const dz = target.position.z - pz;
      const d = Math.hypot(dx, dz);
      if (d > 1e-4) {
        c.faceTowards(dirToYaw(dx, dz), true);
        const gap = d - target.radius - player.radius - cfg.lungeStopGap;
        const lunge = Math.min(def.lunge, Math.max(0, gap));
        if (lunge > 0.05) c.addImpulse(((dx / d) * lunge) / def.hitTime, ((dz / d) * lunge) / def.hitTime, def.hitTime);
      }
    } else {
      c.faceTowards(wanted, true);
      if (def.step > 0) c.addImpulse((Math.sin(wanted) * def.step) / def.hitTime, (Math.cos(wanted) * def.step) / def.hitTime, def.hitTime);
    }
    player.playAction(def.animation, { duration: def.duration, fade: 0.04 });
    ctx.services.audio.play(def.kind === 'heavy' ? 'combat.swing.heavy' : 'combat.swing.light');
    ctx.events.emit('attackStarted', { attack: id, targetId: target?.id ?? null });
  }

  private finish(natural: boolean): void {
    const def = this.attack;
    if (!def) return;
    const player = this.ctx.player;
    const c = player.controller;
    this.attack = null;
    this._phase = 'idle';
    this.time = 0;
    c.setMovementLocked('attack', false);
    c.setFacingLocked('attack', false);
    if (player.currentAction === def.animation) player.cancelAction();
    if (natural) {
      this.chainNext = def.next;
      this.chainLeft = def.next ? this.config.chainGrace : 0;
    } else {
      this.chainNext = null;
      this.chainLeft = 0;
    }
    this.targetHold = this.config.lockOnStickyTime;
  }

  /**
   * The enemy the attack goes for; null when nobody is close enough. Candidates are scored by
   * distance plus the angle off the wanted direction. With a held direction only its cone counts
   * (plus anybody in the hero's face). With a neutral stick the angle weighs little, an enemy
   * within lockOnNeutralRadius counts on any side, and one that is winding up is preferred.
   * Enemies behind a wall or glass are never chosen.
   */
  private pickTarget(def: PlayerAttackDefinition, wantedYaw: number, hasInput: boolean): Combatant | null {
    const ctx = this.ctx;
    const cfg = this.config;
    const player = ctx.player;
    const px = player.position.x;
    const pz = player.position.z;
    const maxEdge = def.range + def.lunge + cfg.lockOnSlack;
    const halfCone = (cfg.lockOnCone / 2) * DEG;
    const world = ctx.level?.collision ?? null;
    const list = this.candidates;
    list.length = 0;
    ctx.services.enemies.queryRadius(player.position, maxEdge + 1.5, list);
    let best: Combatant | null = null;
    let bestScore = Infinity;
    // A neutral stick cares less about the facing, and somebody winding up is the one to stop.
    const angleWeight = hasInput ? cfg.lockOnAngleWeight : cfg.lockOnNeutralAngleWeight;
    const outsideCone = hasInput ? 1.0 : cfg.lockOnNeutralRadius;
    for (let i = 0; i < list.length; i++) {
      const e = list[i] as EnemyHandle;
      const dx = e.position.x - px;
      const dz = e.position.z - pz;
      const d = Math.hypot(dx, dz);
      const edge = d - e.radius;
      if (edge > maxEdge) continue;
      const off = d > 1e-4 ? Math.abs(angleDelta(wantedYaw, dirToYaw(dx, dz))) : 0;
      // Outside the cone only somebody close counts: right in the hero's face when a direction
      // is held, anywhere around him (lockOnNeutralRadius) when it is not.
      if (off > halfCone && edge > outsideCone) continue;
      if (world && !world.meleeClear(px, pz, e.position.x, e.position.z)) continue;
      let score = edge + off * angleWeight;
      if (!hasInput && e.telegraphing) score -= cfg.lockOnWindupBonus;
      if (e === this._target && this.targetHold > 0) score -= cfg.lockOnStickyBonus;
      if (score < bestScore) {
        bestScore = score;
        best = e;
      }
    }
    list.length = 0;
    return best;
  }

  /**
   * The arc sweep of one active step: circle against sector, each target once per swing. Every
   * living hostile target registered with the damage system is tested, nearest first.
   */
  private sweep(def: PlayerAttackDefinition): void {
    const ctx = this.ctx;
    const player = ctx.player;
    const px = player.position.x;
    const pz = player.position.z;
    const facing = player.facing;
    const half = (def.arc / 2) * DEG;
    const world = ctx.level?.collision ?? null;
    const list = ctx.damage.queryTargets(px, pz, def.range, this.swept, hostileToHero);
    if (list.length > 1) list.sort((a, b) => distSq(a, px, pz) - distSq(b, px, pz) || a.id - b.id);
    for (let i = 0; i < list.length; i++) {
      const t = list[i] as DamageTarget;
      if (t === player || this.hitIds.includes(t.id)) continue;
      const dx = t.position.x - px;
      const dz = t.position.z - pz;
      const d = Math.hypot(dx, dz);
      if (d - t.radius > def.range) continue;
      if (d > t.radius) {
        const off = Math.abs(angleDelta(facing, dirToYaw(dx, dz)));
        if (off - Math.asin(Math.min(1, t.radius / d)) > half) continue;
      }
      if (world && d > 1e-4) {
        if (t.team === 'neutral') {
          // A prop may be its own obstacle (a glass pane): only what stands before its edge counts.
          const k = Math.max(0, d - t.radius - 0.05) / d;
          if (k > 0 && !world.hasLineOfSight(px, pz, px + dx * k, pz + dz * k)) continue;
        } else if (!world.meleeClear(px, pz, t.position.x, t.position.z)) continue;
      }
      this.hitIds.push(t.id);
      this.strike(def, t);
      if (this.attack !== def) break;
    }
    list.length = 0;
    // The briefcase bats slow shots back at whoever fired them.
    ctx.services.projectiles.reflectArc(px, pz, facing, def.range, def.arc, player);
  }

  private strike(def: PlayerAttackDefinition, enemy: DamageTarget): void {
    const ctx = this.ctx;
    const player = ctx.player;
    const stats = player.stats;
    const isCrit = ctx.rng.chance(stats.get('critChance'));
    const amount = finalDamage(
      {
        baseDamage: stats.get('baseAttackDamage') * def.damageScale,
        level: stats.level,
        isCrit,
        critMultiplier: stats.get('critMultiplier'),
        isVisorActive: stats.isVisorActive,
        visorDamageBonus: stats.get('visorDamageBonus'),
      },
      ctx.config.balance,
    );
    const pos = this.hitPos;
    pos.x = enemy.position.x;
    pos.y = (enemy.height ?? 1.6) * 0.62;
    pos.z = enemy.position.z;
    const result = ctx.damage.deal({
      target: enemy,
      attacker: player,
      amount,
      kind: def.damageKind,
      isCrit,
      isHeavy: def.kind === 'heavy',
      guardBreak: def.guardBreak,
      knockback: def.knockback,
      stun: def.stun,
      nonLethal: true,
      sourceId: def.id,
    });
    const services = ctx.services;
    if (result.cancelled) {
      this._hitStop = Math.max(this._hitStop, def.hitStop * 0.5);
      services.vfx.spawn('shieldHit', pos);
      services.audio.play('combat.blocked', { position: pos });
    } else {
      const stop = def.hitStop * (isCrit ? 1.4 : 1);
      this._hitStop = Math.max(this._hitStop, stop);
      player.freezeAnimation(stop);
      ctx.camera.shake(def.shake * (isCrit ? 1.5 : 1), 0.14);
      services.vfx.spawn(def.kind === 'heavy' || isCrit ? 'hitHeavy' : 'hitSpark', pos, { crit: isCrit });
      services.vfx.spawn('floatingNumber', pos, { value: Math.round(result.applied), crit: isCrit });
      services.audio.play(isCrit ? 'combat.hit.crit' : def.kind === 'heavy' ? 'combat.hit.heavy' : 'combat.hit.light', { position: pos });
    }
    ctx.events.emit('attackHit', { attack: def.id, result });
  }

  /** Every landed hit on an enemy: the hero's hits feed the combo, knock-outs are announced. */
  private onDamageDealt(result: DamageResult): void {
    const info = result.info;
    const target = info.target;
    if (target.team !== 'enemy') return;
    const ctx = this.ctx;
    const enemy = ctx.services.enemies.getById(target.id);
    if (!enemy || enemy !== target) return;
    if (info.attacker === ctx.player && result.applied > 0) this.addCombo(1, 'hit');
    if (!result.defeated) return;
    const pos = this.defeatedPos;
    pos.x = enemy.position.x;
    pos.y = 0;
    pos.z = enemy.position.z;
    ctx.events.emit('enemyDefeated', {
      enemyType: enemy.type,
      comboCount: this._comboCount,
      isNonLethal: info.nonLethal,
      enemyId: enemy.id,
      enemyLevel: enemy.level,
      position: { x: pos.x, y: pos.y, z: pos.z },
      sourceId: info.sourceId,
    });
  }
}

function hostileToHero(target: DamageTarget): boolean {
  return teamsHostile('player', target.team);
}

function distSq(t: DamageTarget, x: number, z: number): number {
  const dx = t.position.x - x;
  const dz = t.position.z - z;
  return dx * dx + dz * dz;
}
