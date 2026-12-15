import type { QualitySettings } from '../render/Renderer';
import type { Interactable } from '../level/Interactable';
import type { Level } from '../level/Level';
import type { PlayerStatsSnapshot } from '../player/PlayerStats';
import type { GadgetFailReason, QuickSlot } from '../configs/GadgetDefinition';
import type { PlayerAttackId, VisorToggleReason } from './contracts';
import type { DamageResult } from './Damage';
import type { GameState } from './GameStateManager';
import type { InputDeviceKind } from './Input';
import type { QualityPreset, SettingsData } from './SaveSystem';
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

    // ---- game flow ---------------------------------------------------------------------------
    gameStateChanged: { from: GameState | null; to: GameState; payload: unknown };
    /** A floor was built and the hero placed; `level` is also ctx.level. */
    floorLoaded: { floorId: string; level: Level; buildMs: number };
    /** The current floor is about to be disposed. */
    floorUnloading: { floorId: string };
    runStarted: { floorId: string; day: number; newGame: boolean };

    // ---- settings / platform ---------------------------------------------------------------------
    languageChanged: { lang: Lang; previous: Lang };
    settingsChanged: { key: keyof SettingsData; value: SettingsData[keyof SettingsData] };
    inputDeviceChanged: { device: InputDeviceKind; previous: InputDeviceKind };
    qualityChanged: { preset: QualityPreset; quality: QualitySettings };
    viewportResized: { width: number; height: number; pixelRatio: number };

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

    // ---- waves (published by the wave manager) ---------------------------------------------------------
    waveStarted: { waveId: string; index: number; total: number; boss: boolean };
    waveCleared: { waveId: string; index: number; total: number };
    allWavesCleared: { floorId: string };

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
