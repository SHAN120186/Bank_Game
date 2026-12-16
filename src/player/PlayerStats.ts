import type { EventBus } from '../core/EventBus';
import type { Disposer } from '../core/types';
import { GAME_BALANCE, type GameBalanceConfig } from '../configs/GameBalanceConfig';
import { PLAYER_CONFIG, type PlayerConfig } from '../configs/PlayerConfig';
import { levelFromTotalXp, totalXpForLevel } from '../configs/balance';

/** The stats the foundation defines. The first block mirrors PlayerConfig one to one. */
export interface CorePlayerStatBases {
  maxHealth: number;
  moveSpeed: number;
  sprintMultiplier: number;
  dashSpeed: number;
  dashDuration: number;
  dashCooldown: number;
  maxStamina: number;
  staminaRegenRate: number;
  maxVisorEnergy: number;
  visorDrainRate: number;
  visorRegenRate: number;
  visorDamageBonus: number;
  baseAttackDamage: number;
  critChance: number;
  critMultiplier: number;
  comboResetTime: number;
  /** Stamina per second while sprinting (TZ reference code: 20). */
  sprintStaminaDrain: number;
  /** Stamina per dash (TZ reference code: 25). */
  dashStaminaCost: number;
  /** Multiplies incoming damage (1 = normal, 0.8 = 20 % less). */
  damageTakenMultiplier: number;
  /** Multiplies XP gains. */
  xpGainMultiplier: number;
  /** Multiplies healing received. */
  healingMultiplier: number;
  /** Multiplies karma gains from good deeds. */
  karmaGainMultiplier: number;
}

/**
 * Every numeric stat that modifiers can change. Add your own stat from another module by
 * declaration merging and give it a base value when your module is installed (a stat without a
 * base counts as 0):
 *
 *   declare module '../player/PlayerStats' { interface PlayerStatBases { coffeeHeal: number } }
 *   ctx.player.stats.setBase('coffeeHeal', 20);
 */
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
export interface PlayerStatBases extends CorePlayerStatBases {}
export type StatId = keyof PlayerStatBases;

/** add: base + value. mul: multiplied after all adds. set: overrides the result (last one wins). */
export type StatModifierOp = 'add' | 'mul' | 'set';

export interface StatModifier {
  /** Unique id; adding a modifier with an existing id replaces it (and restarts its timer). */
  id: string;
  stat: StatId;
  op: StatModifierOp;
  value: number;
  /** Seconds until it expires. Omit for a permanent modifier. */
  duration?: number;
  /** Group label for bulk removal, e.g. 'upgrade:coffee-master' or 'gadget:coffee'. */
  source?: string;
}

interface ActiveModifier extends StatModifier {
  remaining: number;
  seq: number;
}

/** Payload of `statsChanged`. The same object is reused for every event - copy what you keep. */
export interface PlayerStatsSnapshot {
  health: number;
  maxHealth: number;
  stamina: number;
  maxStamina: number;
  visorEnergy: number;
  maxVisorEnergy: number;
  level: number;
  totalXp: number;
  xpIntoLevel: number;
  xpForNextLevel: number;
  /** 0..1 progress to the next level. */
  xpProgress: number;
  isVisorActive: boolean;
  alive: boolean;
}

/**
 * Hero resources (HP, stamina, visor energy), level/XP, and the stat MODIFIER pipeline:
 *
 *   value(stat) = (base + sum of 'add') x product of 'mul', then an optional 'set' override.
 *
 * Gadgets and upgrades add timed or permanent modifiers; nobody edits player code to change a number.
 * Changes are coalesced: `statsChanged` is published at most once per update() (or on flush()).
 */
export class PlayerStats {
  private readonly bases: PlayerStatBases;
  private readonly modifiers = new Map<string, ActiveModifier>();
  private readonly cache = new Map<StatId, number>();
  private seq = 0;
  private dirty = true;
  private _health: number;
  private _stamina: number;
  private _visorEnergy: number;
  private _totalXp = 0;
  private _level: number;
  private _xpInto = 0;
  private _xpNext = 0;
  private _isVisorActive: boolean;
  private readonly snap: PlayerStatsSnapshot;

  constructor(
    private readonly events: EventBus,
    readonly config: Readonly<PlayerConfig> = PLAYER_CONFIG,
    readonly balance: Readonly<GameBalanceConfig> = GAME_BALANCE,
  ) {
    const core: CorePlayerStatBases = {
      maxHealth: config.maxHealth,
      moveSpeed: config.moveSpeed,
      sprintMultiplier: config.sprintMultiplier,
      dashSpeed: config.dashSpeed,
      dashDuration: config.dashDuration,
      dashCooldown: config.dashCooldown,
      maxStamina: config.maxStamina,
      staminaRegenRate: config.staminaRegenRate,
      maxVisorEnergy: config.maxVisorEnergy,
      visorDrainRate: config.visorDrainRate,
      visorRegenRate: config.visorRegenRate,
      visorDamageBonus: config.visorDamageBonus,
      baseAttackDamage: config.baseAttackDamage,
      critChance: config.critChance,
      critMultiplier: config.critMultiplier,
      comboResetTime: config.comboResetTime,
      sprintStaminaDrain: balance.sprintStaminaDrain,
      dashStaminaCost: balance.dashStaminaCost,
      damageTakenMultiplier: 1,
      xpGainMultiplier: 1,
      healingMultiplier: 1,
      karmaGainMultiplier: 1,
    };
    // Stats merged in by other modules get their base later through setBase().
    this.bases = core as PlayerStatBases;
    this._health = config.maxHealth;
    this._stamina = config.maxStamina;
    this._visorEnergy = config.maxVisorEnergy;
    this._isVisorActive = config.isVisorActive;
    this._level = 1;
    this.snap = {
      health: 0,
      maxHealth: 0,
      stamina: 0,
      maxStamina: 0,
      visorEnergy: 0,
      maxVisorEnergy: 0,
      level: 1,
      totalXp: 0,
      xpIntoLevel: 0,
      xpForNextLevel: 0,
      xpProgress: 0,
      isVisorActive: false,
      alive: true,
    };
    this.setLevel(config.currentLevel);
  }

  // ---- stat values ---------------------------------------------------------------------------

  /** Final value of a stat after all modifiers. Cached; cheap to call every step. */
  get(stat: StatId): number {
    const cached = this.cache.get(stat);
    if (cached !== undefined) return cached;
    let add = 0;
    let mul = 1;
    let setValue = 0;
    let setSeq = -1;
    for (const m of this.modifiers.values()) {
      if (m.stat !== stat) continue;
      if (m.op === 'add') add += m.value;
      else if (m.op === 'mul') mul *= m.value;
      else if (m.seq > setSeq) {
        setSeq = m.seq;
        setValue = m.value;
      }
    }
    const value = setSeq >= 0 ? setValue : (this.baseOf(stat) + add) * mul;
    this.cache.set(stat, value);
    return value;
  }

  getBase(stat: StatId): number {
    return this.baseOf(stat);
  }

  private baseOf(stat: StatId): number {
    return (this.bases[stat] as number | undefined) ?? 0;
  }

  /** Changes a base value (also how a merged-in custom stat gets its base). */
  setBase(stat: StatId, value: number): void {
    this.bases[stat] = value;
    this.invalidate(stat);
  }

  // ---- modifiers -----------------------------------------------------------------------------

  /** Adds (or replaces by id) a modifier. Returns a disposer that removes it. */
  addModifier(modifier: StatModifier): Disposer {
    const existing = this.modifiers.get(modifier.id);
    if (existing) this.invalidate(existing.stat);
    this.modifiers.set(modifier.id, {
      ...modifier,
      remaining: modifier.duration ?? Infinity,
      seq: this.seq++,
    });
    this.invalidate(modifier.stat);
    return () => {
      this.removeModifier(modifier.id);
    };
  }

  addModifiers(modifiers: readonly StatModifier[]): Disposer {
    for (const m of modifiers) this.addModifier(m);
    return () => {
      for (const m of modifiers) this.removeModifier(m.id);
    };
  }

  removeModifier(id: string): boolean {
    const m = this.modifiers.get(id);
    if (!m) return false;
    this.modifiers.delete(id);
    this.invalidate(m.stat);
    return true;
  }

  /** Removes every modifier whose `source` equals the argument. Returns how many were removed. */
  removeModifiersBySource(source: string): number {
    let n = 0;
    for (const m of [...this.modifiers.values()]) {
      if (m.source === source) {
        this.modifiers.delete(m.id);
        this.invalidate(m.stat);
        n++;
      }
    }
    return n;
  }

  hasModifier(id: string): boolean {
    return this.modifiers.has(id);
  }

  /** Seconds left on a timed modifier; Infinity for permanent, 0 when absent. */
  modifierTimeLeft(id: string): number {
    return this.modifiers.get(id)?.remaining ?? 0;
  }

  listModifiers(): ReadonlyArray<Readonly<StatModifier> & { readonly remaining: number }> {
    return [...this.modifiers.values()];
  }

  // ---- resources -----------------------------------------------------------------------------

  get health(): number {
    return this._health;
  }
  get maxHealth(): number {
    return this.get('maxHealth');
  }
  get stamina(): number {
    return this._stamina;
  }
  get maxStamina(): number {
    return this.get('maxStamina');
  }
  get visorEnergy(): number {
    return this._visorEnergy;
  }
  get maxVisorEnergy(): number {
    return this.get('maxVisorEnergy');
  }
  get alive(): boolean {
    return this._health > 0;
  }

  /** AR mode flag (TZ PlayerConfig.isVisorActive). Written by the visor system only. */
  get isVisorActive(): boolean {
    return this._isVisorActive;
  }
  set isVisorActive(active: boolean) {
    if (this._isVisorActive === active) return;
    this._isVisorActive = active;
    this.dirty = true;
  }

  /** Removes health (already scaled by the damage pipeline). Returns the amount actually removed. */
  damage(amount: number): number {
    if (!(amount > 0) || this._health <= 0) return 0;
    const applied = Math.min(this._health, amount);
    this._health -= applied;
    this.dirty = true;
    return applied;
  }

  /** Restores health (scaled by healingMultiplier). Returns the amount actually restored. */
  heal(amount: number): number {
    if (!(amount > 0)) return 0;
    const before = this._health;
    this._health = Math.min(this.maxHealth, this._health + amount * this.get('healingMultiplier'));
    if (this._health !== before) this.dirty = true;
    return this._health - before;
  }

  /** Spends stamina only when enough is available. */
  spendStamina(amount: number): boolean {
    if (this._stamina + 1e-9 < amount) return false;
    this.setStamina(this._stamina - amount);
    return true;
  }

  /** Removes up to `amount` stamina (never below 0). Returns the amount removed. */
  drainStamina(amount: number): number {
    const before = this._stamina;
    this.setStamina(this._stamina - amount);
    return before - this._stamina;
  }

  restoreStamina(amount: number): void {
    this.setStamina(this._stamina + amount);
  }

  spendVisorEnergy(amount: number): boolean {
    if (this._visorEnergy + 1e-9 < amount) return false;
    this.setVisorEnergy(this._visorEnergy - amount);
    return true;
  }

  drainVisorEnergy(amount: number): number {
    const before = this._visorEnergy;
    this.setVisorEnergy(this._visorEnergy - amount);
    return before - this._visorEnergy;
  }

  restoreVisorEnergy(amount: number): void {
    this.setVisorEnergy(this._visorEnergy + amount);
  }

  /** Fills HP, stamina and visor energy (respawn, floor start). */
  refill(): void {
    this._health = this.maxHealth;
    this._stamina = this.maxStamina;
    this._visorEnergy = this.maxVisorEnergy;
    this.dirty = true;
  }

  // ---- level and XP --------------------------------------------------------------------------

  get level(): number {
    return this._level;
  }
  get totalXp(): number {
    return this._totalXp;
  }
  get xpIntoLevel(): number {
    return this._xpInto;
  }
  get xpForNextLevel(): number {
    return this._xpNext;
  }

  /**
   * Grants XP (scaled by xpGainMultiplier unless `raw`), levelling up as needed.
   * Publishes `xpGained` and one `playerLevelUp` per level. Returns the XP actually added.
   */
  addXp(amount: number, source = 'unknown', raw = false): number {
    if (!(amount > 0)) return 0;
    const gained = raw ? amount : amount * this.get('xpGainMultiplier');
    const previousLevel = this._level;
    this._totalXp += gained;
    this.recomputeLevel();
    this.dirty = true;
    this.events.emit('xpGained', { amount: gained, totalXp: this._totalXp, source });
    for (let l = previousLevel + 1; l <= this._level; l++) {
      this.events.emit('playerLevelUp', { level: l, previousLevel: l - 1 });
    }
    return gained;
  }

  /** Sets the level directly (debug, save restore): total XP becomes the minimum for that level. */
  setLevel(level: number): void {
    this.setTotalXp(totalXpForLevel(level, this.balance));
  }

  /** Restores progression from a save without publishing level-up events. */
  setTotalXp(totalXp: number): void {
    this._totalXp = Math.max(0, totalXp);
    this.recomputeLevel();
    this.dirty = true;
  }

  // ---- lifecycle -----------------------------------------------------------------------------

  /** Advances timed modifiers and publishes `statsChanged` if anything changed. Once per sim step. */
  update(dt: number): void {
    if (this.modifiers.size > 0) {
      for (const m of this.modifiers.values()) {
        if (m.remaining === Infinity) continue;
        m.remaining -= dt;
        if (m.remaining <= 1e-9) {
          this.modifiers.delete(m.id);
          this.invalidate(m.stat);
        }
      }
    }
    this.flush();
  }

  /** Publishes `statsChanged` now if there are unpublished changes. */
  flush(): void {
    if (!this.dirty) return;
    this.dirty = false;
    // A lower maximum (expired buff) must pull the current value down with it.
    this._health = Math.min(this._health, this.maxHealth);
    this._stamina = Math.min(this._stamina, this.maxStamina);
    this._visorEnergy = Math.min(this._visorEnergy, this.maxVisorEnergy);
    this.events.emit('statsChanged', this.fill(this.snap));
  }

  /** A fresh copy of the current state (safe to keep). */
  snapshot(): PlayerStatsSnapshot {
    return this.fill({ ...this.snap });
  }

  private fill(s: PlayerStatsSnapshot): PlayerStatsSnapshot {
    s.health = this._health;
    s.maxHealth = this.maxHealth;
    s.stamina = this._stamina;
    s.maxStamina = this.maxStamina;
    s.visorEnergy = this._visorEnergy;
    s.maxVisorEnergy = this.maxVisorEnergy;
    s.level = this._level;
    s.totalXp = this._totalXp;
    s.xpIntoLevel = this._xpInto;
    s.xpForNextLevel = this._xpNext;
    s.xpProgress = this._xpNext > 0 ? this._xpInto / this._xpNext : 1;
    s.isVisorActive = this._isVisorActive;
    s.alive = this._health > 0;
    return s;
  }

  private setStamina(value: number): void {
    const v = Math.min(this.maxStamina, Math.max(0, value));
    if (v === this._stamina) return;
    this._stamina = v;
    this.dirty = true;
  }

  private setVisorEnergy(value: number): void {
    const v = Math.min(this.maxVisorEnergy, Math.max(0, value));
    if (v === this._visorEnergy) return;
    this._visorEnergy = v;
    this.dirty = true;
  }

  private recomputeLevel(): void {
    const p = levelFromTotalXp(this._totalXp, this.balance);
    this._level = p.level;
    this._xpInto = p.xpIntoLevel;
    this._xpNext = p.xpForNextLevel;
  }

  private invalidate(stat: StatId): void {
    this.cache.delete(stat);
    this.dirty = true;
  }
}
