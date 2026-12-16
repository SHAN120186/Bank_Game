import type { FloorStats, FlowObjective, FlowOutcome, FlowPhase, FlowScreenPayload, IFlowDirector } from '../core/contracts';
import type { GameContext } from '../core/GameContext';
import { SystemOrder, type GameSystem } from '../core/Systems';
import type { Disposer } from '../core/types';

export type { FlowScreenPayload } from '../core/contracts';

/** What the hero had when the attempt at the floor began; a restart gives exactly this back. */
export interface FlowCheckpoint {
  score: number;
  karma: number;
  totalXp: number;
  currency: number;
}

/**
 * The foundation flow director: the arcade loop of the shift.
 *
 *   "Play"      startShift()     a new run: day 1, first floor, score 0 (career kept)
 *   "Continue"  continueShift()  the saved day, floor, score and karma
 *   run start                    ActionMode: the visor (debug flag), `robberyStarted`, the waves
 *                                (with startState 'BankRoutine' the run waits in phase 'idle'
 *                                for beginFight() instead)
 *   every wave down              phase 'cleared', `floorCleared`, the exit unlocks
 *   exit used                    proceed(): phase 'transition', state MissionSummary
 *   "Continue" on a screen       advance(): MissionSummary -> UpgradeHub -> the next floor, or
 *                                after the last floor of the day the first floor of day + 1
 *   hero knocked out             phase 'defeated' -> after balance.gameOverDelay state GameOver
 *   "Restart"                    restartFloor(): the floor again; score, karma, XP and currency
 *                                go back to what they were when the attempt began
 *   "To menu"                    returnToMenu(): from GameOver the run is over (`runEnded`, the
 *                                leaderboard takes the score); from anywhere else the run stays
 *                                resumable at the start of the unfinished floor
 *
 * It reacts to events (`runStarted`, `allWavesCleared`, `playerDefeated`, `exitRequested`) and is
 * itself reached only through ctx.services.flow. To replace it, ship a plugin with the id 'flow'
 * (the foundation's has priority -100) that provides another IFlowDirector; a subclass may reuse
 * the protected parts of this one.
 */
export class FlowDirector implements IFlowDirector, GameSystem {
  readonly id = 'flow';
  readonly order = SystemOrder.Flow;
  autoStartWaves = true;
  grantVisorAtStart = true;
  startState: 'ActionMode' | 'BankRoutine' = 'ActionMode';
  protected _phase: FlowPhase = 'idle';
  protected defeatLeft = 0;
  protected checkpoint: FlowCheckpoint = { score: 0, karma: 1, totalXp: 0, currency: 0 };
  /** The payload of the between-floors screens that are open now; null during play. */
  protected transition: FlowScreenPayload | null = null;
  protected _objectives: FlowObjective[] = [];
  protected readonly disposers: Disposer[] = [];

  constructor(protected readonly ctx: GameContext) {
    const events = ctx.events;
    this.disposers.push(
      events.on('runStarted', () => this.onRunStarted()),
      events.on('allWavesCleared', ({ floorId }) => this.onFloorCleared(floorId)),
      events.on('playerDefeated', () => this.onPlayerDefeated()),
      events.on('exitRequested', ({ toFloor }) => this.proceed(toFloor)),
      events.on('gameStateChanged', ({ to }) => {
        if (to !== 'MainMenu') return;
        this.transition = null;
        this.setPhase('idle');
        this.setObjectives([]);
      }),
    );
  }

  // ---- IFlowDirector -----------------------------------------------------------------------------

  get phase(): FlowPhase {
    return this._phase;
  }

  get canContinue(): boolean {
    return this.ctx.save.data.hasProgress;
  }

  get objectives(): readonly FlowObjective[] {
    return this._objectives;
  }

  startShift(floorId?: string, options?: { resetCareer?: boolean }): void {
    const ctx = this.ctx;
    if (options?.resetCareer) ctx.game.resetCareer();
    this.transition = null;
    ctx.game.startRun({ floorId, newGame: true, state: this.startState });
  }

  continueShift(): void {
    const ctx = this.ctx;
    if (!this.canContinue) {
      this.startShift();
      return;
    }
    const profile = ctx.save.data.profile;
    const order = ctx.registries.floors.all();
    const floor = order[Math.min(Math.max(0, profile.floorIndex), Math.max(0, order.length - 1))];
    this.transition = null;
    ctx.run.score = profile.totalScore;
    ctx.run.karmaMultiplier = profile.karmaMultiplier;
    ctx.game.startRun({ floorId: floor?.id, day: profile.day, state: this.startState });
  }

  beginFight(): void {
    const ctx = this.ctx;
    if (!ctx.level || this._phase === 'fighting' || this._phase === 'defeated' || this._phase === 'transition') return;
    if (ctx.state.current !== 'ActionMode') ctx.state.set('ActionMode');
    this.enterFight();
  }

  restartFloor(): void {
    const ctx = this.ctx;
    this.rollbackAttempt();
    this.transition = null;
    ctx.game.startRun({ floorId: ctx.run.floorId ?? undefined, state: this.startState });
  }

  respawn(): void {
    const ctx = this.ctx;
    const level = ctx.level;
    if (!level) return;
    const point = level.spawnPointsWithTag('respawn')[0] ?? level.def.playerSpawn;
    const player = ctx.player;
    player.revive();
    player.teleport(point.x, point.z, point.facing);
    // A moment to get the bearings before the Auditors close in again.
    player.controller.setInvulnerable(ctx.config.balance.respawnInvulnerability);
    this.defeatLeft = 0;
    if (!ctx.state.isSimulating) ctx.state.set('ActionMode');
    this.setPhase(ctx.services.waves.cleared ? 'cleared' : 'fighting');
    ctx.events.emit('playerRespawned', { x: player.position.x, z: player.position.z });
  }

  proceed(toFloor?: string | null): void {
    const ctx = this.ctx;
    if (this._phase === 'transition' || this._phase === 'defeated' || !ctx.level) return;
    const floors = ctx.registries.floors;
    let next: string | null = null;
    if (toFloor) {
      if (floors.has(toFloor)) next = toFloor;
      else console.warn(`[Flow] exit leads to the unknown floor "${toFloor}"; the day ends here instead.`);
    } else {
      // No explicit destination: the next floor in play order, if there is one.
      next = floors.all()[ctx.run.floorIndex + 1]?.id ?? null;
    }
    const payload = this.payload('cleared', next, next === null);
    this.transition = payload;
    this.setPhase('transition');
    this.setObjectives([]);
    // What the floor earned is banked, and "Continue" from the menu resumes after it.
    this.bankFloor(payload);
    ctx.state.set('MissionSummary', payload);
  }

  advance(): void {
    const ctx = this.ctx;
    const state = ctx.state.current;
    if (state === 'GameOver' || state === 'Victory') {
      this.restartFloor();
      return;
    }
    const payload = this.transition;
    if (!payload) return;
    if (state === 'MissionSummary') {
      ctx.state.set('UpgradeHub', payload);
      return;
    }
    if (state !== 'UpgradeHub') return;
    this.transition = null;
    if (payload.nextFloorId) {
      ctx.game.startRun({ floorId: payload.nextFloorId, state: this.startState });
      return;
    }
    // The last floor of the day: the same floors again, one day later and harder.
    const previous = ctx.run.day;
    const day = previous + 1;
    ctx.run.day = day;
    ctx.events.emit('dayStarted', { day, previous });
    ctx.game.startRun({ day, state: this.startState });
  }

  returnToMenu(): void {
    const ctx = this.ctx;
    const state = ctx.state.current;
    if (state === 'GameOver' || state === 'Victory') {
      // The run is over: its score goes to the leaderboard and there is nothing left to continue.
      this.endRun(state === 'Victory' ? 'victory' : 'defeated');
      return;
    }
    if (this._phase === 'transition' || this._phase === 'idle' || !ctx.level) {
      // Between floors the next one is already saved as the place to continue from.
      this.transition = null;
      ctx.game.returnToMenu();
      return;
    }
    if (this._phase === 'cleared') {
      // The floor is done, only the lift was not used: bank it as if it had been.
      const next = ctx.registries.floors.all()[ctx.run.floorIndex + 1]?.id ?? null;
      this.bankFloor(this.payload('cleared', next, next === null));
      this.resumeAtSavedProgress();
      return;
    }
    // In the middle of a floor: "Continue" starts this floor again, so the attempt is taken back.
    this.rollbackAttempt();
    ctx.game.returnToMenu();
  }

  // ---- GameSystem ------------------------------------------------------------------------------------

  fixedUpdate(dt: number): void {
    if (this._phase !== 'defeated') return;
    this.defeatLeft -= dt;
    if (this.defeatLeft > 0) return;
    this.ctx.state.set('GameOver', this.payload('defeated', null, false));
  }

  snapshot(): unknown {
    return {
      phase: this._phase,
      canContinue: this.canContinue,
      autoStartWaves: this.autoStartWaves,
      grantVisorAtStart: this.grantVisorAtStart,
      startState: this.startState,
      defeatLeft: Math.round(Math.max(0, this.defeatLeft) * 1000) / 1000,
      objectives: this._objectives.map((o) => ({ id: o.id, textKey: o.textKey, done: o.done })),
      nextFloorId: this.transition?.nextFloorId ?? null,
    };
  }

  dispose(): void {
    for (const d of this.disposers) d();
    this.disposers.length = 0;
  }

  // ---- for subclasses ------------------------------------------------------------------------------

  protected onRunStarted(): void {
    const ctx = this.ctx;
    this.transition = null;
    this.checkpoint = {
      score: ctx.run.score,
      karma: ctx.run.karmaMultiplier,
      totalXp: ctx.player.stats.totalXp,
      currency: ctx.upgrades.currency,
    };
    this.defeatLeft = 0;
    this.saveProgress(ctx.run.day, ctx.run.floorIndex, true);
    if (ctx.state.current !== 'ActionMode') {
      // The routine comes first; it calls beginFight() when the Auditors arrive.
      this.setPhase('idle');
      this.setObjectives([]);
      return;
    }
    this.enterFight();
  }

  protected enterFight(): void {
    const ctx = this.ctx;
    // Debug flag: until the routine intro hands the visor over, a fight starts with it.
    if (this.grantVisorAtStart) ctx.player.visor.grant(false);
    this.setPhase('fighting');
    this.setObjectives([{ id: 'clear-floor', textKey: 'flow.objective.clear', done: false }]);
    ctx.events.emit('robberyStarted', { floorId: ctx.run.floorId ?? '' });
    // A fight always begins with the wave list at its start, whatever was left of the last one.
    const waves = ctx.services.waves;
    waves.reset();
    if (this.autoStartWaves) waves.start();
  }

  protected onFloorCleared(floorId: string): void {
    if (this._phase !== 'fighting') return;
    const ctx = this.ctx;
    this.setPhase('cleared');
    const exit = ctx.level?.exits[0];
    this.setObjectives([
      { id: 'clear-floor', textKey: 'flow.objective.clear', done: true },
      { id: 'reach-exit', textKey: 'flow.objective.exit', done: false, ...(exit ? { position: { x: exit.x, y: 1.2, z: exit.z } } : {}) },
    ]);
    ctx.events.emit('floorCleared', { floorId, stats: { ...ctx.services.score.floorStats } });
    ctx.game.persistProfile();
  }

  protected onPlayerDefeated(): void {
    const ctx = this.ctx;
    if (!ctx.state.isSimulating && !ctx.state.isPaused) return;
    if (this._phase === 'transition') return;
    this.defeatLeft = ctx.config.balance.gameOverDelay;
    this.setPhase('defeated');
  }

  /** Gives back what the attempt at the current floor earned (score, karma, XP, currency). */
  protected rollbackAttempt(): void {
    const ctx = this.ctx;
    const cp = this.checkpoint;
    ctx.run.score = cp.score;
    ctx.run.karmaMultiplier = cp.karma;
    const stats = ctx.player.stats;
    if (stats.totalXp !== cp.totalXp) stats.setTotalXp(cp.totalXp);
    const currency = ctx.upgrades.currency;
    if (currency !== cp.currency) ctx.upgrades.addCurrency(cp.currency - currency);
  }

  /** Persists the hero and points "Continue" at what comes after the floor of `payload`. */
  protected bankFloor(payload: FlowScreenPayload): void {
    const ctx = this.ctx;
    ctx.game.persistProfile();
    if (payload.nextFloorId) {
      const index = ctx.registries.floors.all().findIndex((f) => f.id === payload.nextFloorId);
      this.saveProgress(ctx.run.day, Math.max(0, index), true);
    } else {
      this.saveProgress(ctx.run.day + 1, 0, true);
    }
  }

  /** Writes where "Continue" resumes. */
  protected saveProgress(day: number, floorIndex: number, hasProgress: boolean): void {
    const save = this.ctx.save;
    const profile = save.data.profile;
    if (save.data.hasProgress === hasProgress && profile.day === day && profile.floorIndex === floorIndex) return;
    save.data.hasProgress = hasProgress;
    profile.day = day;
    profile.floorIndex = floorIndex;
    save.commit();
  }

  /** Ends the run for good: `runEnded`, no saved progress, the menu. */
  protected endRun(outcome: 'defeated' | 'victory' | 'quit'): void {
    const ctx = this.ctx;
    const score = Math.max(0, Math.floor(ctx.run.score));
    const day = ctx.run.day;
    const floorId = ctx.run.floorId;
    this.transition = null;
    ctx.game.returnToMenu();
    ctx.run.day = 1;
    this.saveProgress(1, 0, false);
    ctx.events.emit('runEnded', { outcome, score, day, level: ctx.player.stats.level, floorId });
  }

  protected payload(outcome: FlowOutcome, nextFloorId: string | null, lastFloorOfDay: boolean): FlowScreenPayload {
    const ctx = this.ctx;
    const stats: FloorStats = { ...ctx.services.score.floorStats };
    return { floorId: ctx.run.floorId, stats, day: ctx.run.day, totalScore: ctx.run.score, nextFloorId, lastFloorOfDay, outcome };
  }

  protected setPhase(phase: FlowPhase): void {
    const previous = this._phase;
    if (previous === phase) return;
    this._phase = phase;
    this.ctx.events.emit('flowPhaseChanged', { phase, previous });
  }

  /** Replaces the objective list and publishes `objectivesChanged`. */
  protected setObjectives(objectives: FlowObjective[]): void {
    if (objectives.length === 0 && this._objectives.length === 0) return;
    this._objectives = objectives;
    this.ctx.events.emit('objectivesChanged', { objectives });
  }

  /** After returnToMenu(): the run state follows the saved place to continue from. */
  private resumeAtSavedProgress(): void {
    const ctx = this.ctx;
    const profile = ctx.save.data.profile;
    const day = profile.day;
    const floorIndex = profile.floorIndex;
    this.transition = null;
    ctx.game.returnToMenu();
    // Game.persistProfile() wrote the day of the floor that was left; the resume point wins.
    ctx.run.day = day;
    this.saveProgress(day, floorIndex, true);
  }
}
