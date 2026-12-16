import { actionScore, clampKarma, dayScaling } from '../configs/balance';
import { createFloorStats, type FloorStats, type IScoreManager } from '../core/contracts';
import type { GameContext } from '../core/GameContext';
import type { Disposer } from '../core/types';

/**
 * Score, XP, karma and the upgrade currency (TZ ScoreManager).
 *
 * It only listens to the event bus; combat never calls it:
 *
 *   enemyDefeated   XP, score and currency of the enemy type, through the TZ formula
 *                   Score = Base x (1 + 0.1 x ComboCount) x KarmaMultiplier
 *                   (the same formula for XP, with the type's xpReward as the base)
 *   waveCleared     the wave's own reward
 *   comboChanged    best combo of the floor
 *   playerDamaged   damage and hits taken
 *   hostageRescued  a good deed: karma up, rescue score
 *   propertyBroken  a bad deed: karma down
 *   colleagueHurt   a bad deed, once per colleague and floor
 *   runStarted      a new statistics sheet for the floor
 *
 * Rewards grow with the day (balance.dayScaling().rewardMultiplier). XP goes through
 * PlayerStats.addXp(), which walks the XP curve and publishes the level-ups. Karma lives in
 * ctx.run.karmaMultiplier (1.0 .. 3.0), score in ctx.run.score, currency in the save profile.
 */
export class ScoreManager implements IScoreManager {
  private readonly stats: FloorStats = createFloorStats();
  private readonly disposers: Disposer[] = [];
  private readonly hurtColleagues = new Set<string>();

  constructor(private readonly ctx: GameContext) {
    const events = ctx.events;
    this.disposers.push(
      events.on('runStarted', ({ floorId }) => this.resetFloorStats(floorId)),
      events.on('enemyDefeated', (e) => this.onEnemyDefeated(e.enemyType, e.comboCount)),
      events.on('waveCleared', ({ waveId }) => this.onWaveCleared(waveId)),
      events.on('comboChanged', ({ count }) => {
        if (count > this.stats.maxCombo) this.stats.maxCombo = count;
      }),
      events.on('playerDamaged', ({ applied }) => {
        this.stats.damageTaken += applied;
        this.stats.hitsTaken++;
      }),
      events.on('hostageRescued', ({ hostageId }) => {
        this.stats.rescued++;
        this.goodDeed(`rescue:${hostageId}`);
        this.addScore(ctx.config.balance.rescueScore, 'rescue');
        this.addActionXp(ctx.config.balance.rescueScore, 'rescue');
      }),
      events.on('propertyBroken', ({ propId, value }) => {
        this.stats.propertyBroken++;
        this.stats.propertyValue += Math.max(0, value);
        this.badDeed(`property:${propId}`);
      }),
      // A colleague who gets hurt costs karma once per floor, however many hits follow.
      events.on('colleagueHurt', ({ hostageId }) => {
        if (this.hurtColleagues.has(hostageId)) return;
        this.hurtColleagues.add(hostageId);
        this.badDeed(`colleague:${hostageId}`);
      }),
    );
  }

  // ---- IScoreManager -----------------------------------------------------------------------------

  get score(): number {
    return this.ctx.run.score;
  }

  get karma(): number {
    return this.ctx.run.karmaMultiplier;
  }

  get floorStats(): Readonly<FloorStats> {
    this.stats.time = this.ctx.run.floorTime;
    return this.stats;
  }

  addScore(baseActionScore: number, reason: string, comboCount?: number): number {
    const ctx = this.ctx;
    const combo = comboCount ?? ctx.player.combat.comboCount;
    const points = Math.round(actionScore(baseActionScore, combo, ctx.run.karmaMultiplier, ctx.config.balance));
    if (!(points > 0)) return 0;
    ctx.run.score += points;
    this.stats.score += points;
    ctx.events.emit('scoreChanged', { score: ctx.run.score, delta: points, reason });
    return points;
  }

  addActionXp(baseXp: number, reason: string, comboCount?: number): number {
    const ctx = this.ctx;
    const combo = comboCount ?? ctx.player.combat.comboCount;
    const xp = Math.round(actionScore(baseXp, combo, ctx.run.karmaMultiplier, ctx.config.balance));
    if (!(xp > 0)) return 0;
    const gained = ctx.player.stats.addXp(xp, reason);
    this.stats.xp += gained;
    return gained;
  }

  addCurrency(amount: number, reason: string): number {
    const whole = Math.round(amount);
    if (!(whole > 0)) return 0;
    const ctx = this.ctx;
    const total = ctx.upgrades.addCurrency(whole);
    this.stats.currency += whole;
    ctx.events.emit('currencyEarned', { amount: whole, total, reason });
    return whole;
  }

  addKarma(delta: number, reason: string): number {
    const ctx = this.ctx;
    const previous = ctx.run.karmaMultiplier;
    const next = clampKarma(previous + delta, ctx.config.balance);
    if (next !== previous) {
      ctx.run.karmaMultiplier = next;
      ctx.events.emit('karmaChanged', { karma: next, previous, reason });
    }
    return next;
  }

  goodDeed(id: string, weight = 1): number {
    this.stats.goodDeeds++;
    // The hero's karmaGainMultiplier stat (the "Employee of the month" upgrades) scales what a good deed is worth.
    const gain = this.ctx.player.stats.get('karmaGainMultiplier');
    return this.addKarma(this.ctx.config.balance.karmaGoodDeed * weight * gain, id);
  }

  badDeed(id: string, weight = 1): number {
    this.stats.badDeeds++;
    return this.addKarma(-this.ctx.config.balance.karmaBadDeed * weight, id);
  }

  resetFloorStats(floorId: string | null): void {
    Object.assign(this.stats, createFloorStats(floorId));
    this.hurtColleagues.clear();
  }

  /** JSON-serialisable state for the debug snapshot. */
  snapshot(): Record<string, unknown> {
    return {
      score: this.ctx.run.score,
      karma: this.ctx.run.karmaMultiplier,
      currency: this.ctx.upgrades.currency,
      floorStats: { ...this.floorStats },
    };
  }

  dispose(): void {
    for (const d of this.disposers) d();
    this.disposers.length = 0;
  }

  // ---- event handlers --------------------------------------------------------------------------------

  private onEnemyDefeated(enemyType: string, comboCount: number): void {
    const ctx = this.ctx;
    this.stats.enemiesDefeated++;
    const def = ctx.registries.enemies.get(enemyType);
    if (!def) return;
    const reward = dayScaling(ctx.run.day, ctx.config.balance).rewardMultiplier;
    const reason = `enemy:${enemyType}`;
    this.addActionXp(def.xpReward * reward, reason, comboCount);
    this.addScore(def.scoreReward * reward, reason, comboCount);
    this.addCurrency(def.currencyReward * reward, reason);
  }

  private onWaveCleared(waveId: string): void {
    const ctx = this.ctx;
    const wave = ctx.services.waves.waves.find((w) => w.id === waveId);
    const reward = wave?.reward;
    if (!reward) return;
    const mult = dayScaling(ctx.run.day, ctx.config.balance).rewardMultiplier;
    const reason = `wave:${waveId}`;
    // A wave bonus is not a combo action: it is scaled by karma only.
    if (reward.xp) this.addActionXp(reward.xp * mult, reason, 0);
    if (reward.currency) this.addCurrency(reward.currency * mult, reason);
  }
}
