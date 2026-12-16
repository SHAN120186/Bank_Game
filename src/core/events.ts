import type { QualitySettings } from '../render/Renderer';
import type { Interactable } from '../level/Interactable';
import type { Level } from '../level/Level';
import type { PlayerStatsSnapshot } from '../player/PlayerStats';
import type { GadgetFailReason, QuickSlot } from '../configs/GadgetDefinition';
import type { FloorStats, FlowObjective, FlowPhase, PlayerAttackId, VisorToggleReason } from './contracts';
import type { DamageResult } from './Damage';
import type { GameState } from './GameStateManager';
import type { InputDeviceKind } from './Input';
import type { LocParams } from './Loc';
import type { SafeAreaInsets } from './platform';
import type { LeaderboardEntry, QualityPreset, SettingsData } from './SaveSystem';
import type { Lang, Vec3 } from './types';

/**
 * Core events. Modules add their own in their own files with the same `declare module` pattern
 * (see the comment on GameEvents in EventBus.ts).
 */
declare module './EventBus' {
  interface GameEvents {
    // ---- the three events named in the TZ ------------------------------------------------------
    /** TZ OnEnemyDefeatedEvent(enemyType, comboCount, isNonLethal). Published by PlayerCombat. */
    enemyDefeated: {
      enemyType: string;
      /** Combo counter after this knock-out. */
      comboCount: number;
      /** Always true in this game; kept for the TZ contract. */
      isNonLethal: boolean;
      enemyId: number;
      enemyLevel: number;
      position: Vec3;
      /** Attack or gadget that finished the enemy. */
      sourceId: string;
    };
    /** TZ OnStatsChangedEvent. At most once per simulation step. The payload object is reused. */
    statsChanged: PlayerStatsSnapshot;
    /** TZ OnVisorToggledEvent. Published by the visor system. */
    visorToggled: { active: boolean; reason: VisorToggleReason; energy: number };
    /** The visor became jammed / the jam ended (also published while the visor is off). */
    visorJamChanged: { jammed: boolean };

    // ---- game flow ---------------------------------------------------------------------------
    gameStateChanged: { from: GameState | null; to: GameState; payload: unknown };
    /** A floor was built and the hero placed; `level` is also ctx.level. */
    floorLoaded: { floorId: string; level: Level; buildMs: number };
    /** The current floor is about to be disposed. */
    floorUnloading: { floorId: string };
    runStarted: { floorId: string; day: number; newGame: boolean };
    /**
     * A run ended for good: the hero left it ('quit' from the pause or game-over screen), was
     * defeated without restarting ('defeated' is published together with the GameOver state), or
     * beat the last boss ('victory'). The leaderboard listens to this.
     */
    runEnded: { outcome: 'defeated' | 'victory' | 'quit'; score: number; day: number; level: number; floorId: string | null };
    /** The local leaderboard changed: an entry was added at `rank` (1-based), or it was cleared (rank -1, entry null). */
    leaderboardChanged: { rank: number; entry: LeaderboardEntry | null };
    /** A new day began (the floors repeat with stronger waves). Published before the day's first runStarted. */
    dayStarted: { day: number; previous: number };

    // ---- settings / platform ---------------------------------------------------------------------
    languageChanged: { lang: Lang; previous: Lang };
    settingsChanged: { key: keyof SettingsData; value: SettingsData[keyof SettingsData] };
    inputDeviceChanged: { device: InputDeviceKind; previous: InputDeviceKind };
    qualityChanged: { preset: QualityPreset; quality: QualitySettings };
    viewportResized: { width: number; height: number; pixelRatio: number };
    /** The app was hidden or deactivated by the browser or the host (active false), or came back. */
    appActiveChanged: { active: boolean };
    /** Published by a platform module when its insets change; the UI root turns them into CSS variables. */
    safeAreaChanged: SafeAreaInsets;
    /** A save from elsewhere replaced the local one (IGame.adoptSave); settings and profile are already applied. */
    saveAdopted: { revision: number };

    // ---- player ----------------------------------------------------------------------------------
    playerSpawned: { x: number; z: number; facing: number };
    playerDashed: { x: number; z: number; dirX: number; dirZ: number };
    playerSprintChanged: { sprinting: boolean };
    /** The hero lost health (after the damage pipeline). */
    playerDamaged: DamageResult;
    /** The hero's health reached 0 (knocked out, never killed). */
    playerDefeated: { byId: number | null };
    playerLevelUp: { level: number; previousLevel: number };
    xpGained: { amount: number; totalXp: number; source: string };
    inventoryChanged: { itemId: string; count: number; delta: number };

    // ---- damage pipeline ---------------------------------------------------------------------------
    /** Any hit that landed, on anyone. */
    damageDealt: DamageResult;
    /** A hit an interceptor cancelled (shield, invulnerability, guard). */
    damageBlocked: DamageResult;

    // ---- combat (published by PlayerCombat) ----------------------------------------------------------
    comboChanged: { count: number; previous: number; reason: string };
    attackStarted: { attack: PlayerAttackId; targetId: number | null };
    attackHit: { attack: PlayerAttackId; result: DamageResult };

    // ---- enemies (published by the enemy manager) -----------------------------------------------------
    enemySpawned: { enemyId: number; enemyType: string; level: number; waveId: string | null; x: number; z: number };
    /** An enemy's AI state changed ('Patrol' | 'Alert' | 'Chase' | 'Attack' | 'Stunned' | 'Downed' | custom). */
    enemyStateChanged: { enemyId: number; enemyType: string; from: string | null; to: string };
    /** A wind-up began: the attack lands `windup` seconds from now unless interrupted or dodged. */
    enemyAttackTelegraphed: { enemyId: number; enemyType: string; attackId: string; windup: number };
    /** An attack connected with its target (after the damage pipeline). */
    enemyAttackHit: { enemyId: number; attackId: string; targetId: number; applied: number };
    /** The hero was inside the attack but invulnerable (a dash through the active frames). */
    enemyAttackDodged: { enemyId: number; attackId: string; targetId: number };
    /**
     * An enemy was knocked out, whoever or whatever did it. Bookkeeping event (waves, markers);
     * rewards hang on `enemyDefeated`.
     */
    enemyDowned: { enemyId: number; enemyType: string; waveId: string | null; x: number; z: number };
    /** The enemy left the scene (after the knock-out fade, or removed while still fighting). */
    enemyDespawned: { enemyId: number; enemyType: string; waveId: string | null; wasDowned: boolean };
    enemyPhaseChanged: { enemyId: number; enemyType: string; phase: number; phaseId: string };

    // ---- projectiles ----------------------------------------------------------------------------------
    projectileFired: { projectileId: number; ownerId: number | null; sourceId: string };
    projectileReflected: { projectileId: number; byId: number | null };
    /**
     * A shot ended: on a target (`targetId`), or on a wall / when its time ran out (`targetId` null;
     * `colliderTag` is the tag of the collider that stopped it, e.g. 'wall', 'glass', or null).
     * `x`, `z` is where it ended.
     */
    projectileHit: { projectileId: number; targetId: number | null; applied: number; x: number; z: number; colliderTag: string | null };

    // ---- waves (published by the wave manager) ---------------------------------------------------------
    waveStarted: { waveId: string; index: number; total: number; boss: boolean };
    waveCleared: { waveId: string; index: number; total: number };
    /** Every wave of the floor is cleared (the TZ "floor cleared" signal of the wave manager). */
    allWavesCleared: { floorId: string };
    /** Extra enemies were queued into the running wave. */
    waveReinforcements: { waveId: string; count: number; sourceId: number | null };

    // ---- flow (published by the flow director) -----------------------------------------------------------
    flowPhaseChanged: { phase: FlowPhase; previous: FlowPhase };
    /** The floor is clear and its statistics are final. */
    floorCleared: { floorId: string; stats: FloorStats };
    /** The hero was stood up again without restarting the floor. */
    playerRespawned: { x: number; z: number };
    /** The director's objective list changed (ctx.services.flow.objectives). */
    objectivesChanged: { objectives: readonly FlowObjective[] };
    /** The routine is over: the Auditors are here (alarm, music, the HUD switches). Published by a director with a routine. */
    robberyStarted: { floorId: string };
    /**
     * A one-line message for the player (event feed / toast): "Visor jammed", "Coffee +1",
     * "Colleague freed". Anyone may publish it; the HUD decides how to show it.
     */
    hudNotice: { textKey: string; params?: LocParams; tone?: 'info' | 'good' | 'bad' | 'warn'; icon?: string };

    // ---- score and karma (published by the score manager) ------------------------------------------------
    scoreChanged: { score: number; delta: number; reason: string };
    karmaChanged: { karma: number; previous: number; reason: string };
    currencyEarned: { amount: number; total: number; reason: string };

    // ---- deeds (published by hostage / prop code; the score manager listens) ----------------------------
    hostageRescued: { hostageId: string };
    propertyBroken: { propId: string; value: number };
    /** The hero greeted a colleague during the routine. */
    colleagueGreeted: { hostageId: string };
    /** A colleague lost health (after the damage pipeline). The score manager counts it as a bad deed. */
    colleagueHurt: { hostageId: string; attackerId: number | null; applied: number };
    /**
     * Something was picked up (medkit, cash bag, coffee, the visor). `kind` is the interactable
     * kind, `id` its placement id, `itemId` the inventory item it gave (or null), `amount` how much.
     */
    pickupCollected: { kind: string; id: string; itemId: string | null; amount: number; x: number; z: number };

    // ---- interaction ---------------------------------------------------------------------------------
    /** The interactable the prompt should show changed (null = none in range). */
    interactionFocusChanged: { interactable: Interactable | null };
    /** A hold interaction began / was abandoned. */
    interactionHoldStarted: { interactable: Interactable };
    interactionHoldCancelled: { interactable: Interactable };
    /** An interaction completed. */
    interacted: { interactable: Interactable; kind: string; id: string };
    /** The hero used an exit (lift, stairs). The flow director decides what happens. */
    exitRequested: { exitId: string; toFloor: string | null };

    // ---- gadgets and upgrades ---------------------------------------------------------------------------
    gadgetUsed: { gadgetId: string; slot: QuickSlot };
    gadgetFailed: { gadgetId: string | null; slot: QuickSlot; reason: GadgetFailReason };
    upgradePurchased: { upgradeId: string; rank: number; cost: number };
  }
}

export {};
