import { describe, expect, it } from 'vitest';
import { GAME_BALANCE } from '../../src/configs/GameBalanceConfig';
import { PLAYER_CONFIG } from '../../src/configs/PlayerConfig';
import {
  actionScore,
  clampKarma,
  dayScaling,
  enemyLevelFactor,
  finalDamage,
  levelFromTotalXp,
  scaledWaveCount,
  totalXpForLevel,
  xpRequiredForLevel,
} from '../../src/configs/balance';
import { BASE_ENEMY_STATS } from '../../src/configs/EnemyDefinition';
import { UPGRADE_BRANCHES, upgradeCost, type UpgradeDefinition } from '../../src/configs/UpgradeDefinition';
import { GAME_STATES, SIMULATED_STATES } from '../../src/core/GameStateManager';

describe('PlayerConfig: exact values of the specification table', () => {
  it('matches every row', () => {
    expect(PLAYER_CONFIG).toEqual({
      maxHealth: 100,
      moveSpeed: 6.5,
      sprintMultiplier: 1.45,
      dashSpeed: 18,
      dashDuration: 0.22,
      dashCooldown: 1.2,
      maxStamina: 100,
      staminaRegenRate: 15,
      maxVisorEnergy: 100,
      visorDrainRate: 8.5,
      visorRegenRate: 5,
      visorDamageBonus: 0.25,
      baseAttackDamage: 15,
      critChance: 0.15,
      critMultiplier: 1.75,
      comboResetTime: 3.5,
      isVisorActive: false,
      currentLevel: 1,
    });
  });

  it('is frozen', () => {
    expect(Object.isFrozen(PLAYER_CONFIG)).toBe(true);
    expect(Object.isFrozen(GAME_BALANCE)).toBe(true);
  });
});

describe('GameBalanceConfig: constants of the reference code', () => {
  it('sprint, dash and visor thresholds', () => {
    expect(GAME_BALANCE.sprintMinStamina).toBe(5);
    expect(GAME_BALANCE.sprintStaminaDrain).toBe(20);
    expect(GAME_BALANCE.dashStaminaCost).toBe(25);
    expect(GAME_BALANCE.visorMinEnergyToActivate).toBe(10);
  });

  it('basic enemy numbers', () => {
    expect(GAME_BALANCE.enemyDetectionRadius).toBe(12);
    expect(GAME_BALANCE.enemyAttackRange).toBe(2.2);
    expect(GAME_BALANCE.enemyAttackCooldown).toBe(1.5);
    expect(GAME_BALANCE.enemyAttackDamage).toBe(12);
    expect(GAME_BALANCE.enemyLoseTargetFactor).toBe(1.5);
    expect(GAME_BALANCE.enemyAttackExitFactor).toBe(1.2);
    expect(BASE_ENEMY_STATS.detectionRadius).toBe(12);
    expect(BASE_ENEMY_STATS.attackRange).toBe(2.2);
    expect(BASE_ENEMY_STATS.attackCooldown).toBe(1.5);
    expect(BASE_ENEMY_STATS.attackDamage).toBe(12);
  });

  it('formula coefficients and limits', () => {
    expect(GAME_BALANCE.damagePerLevel).toBe(0.08);
    expect(GAME_BALANCE.xpBase).toBe(100);
    expect(GAME_BALANCE.xpExponent).toBe(1.45);
    expect(GAME_BALANCE.comboScoreFactor).toBe(0.1);
    expect(GAME_BALANCE.maxLevel).toBe(100);
    expect(GAME_BALANCE.karmaMin).toBe(1);
    expect(GAME_BALANCE.karmaMax).toBe(3);
  });

  it('game states include the six of the specification', () => {
    for (const s of ['MainMenu', 'BankRoutine', 'ActionMode', 'UpgradeHub', 'Paused', 'GameOver']) {
      expect(GAME_STATES).toContain(s);
    }
    expect(SIMULATED_STATES).toEqual(['BankRoutine', 'ActionMode']);
  });
});

describe('finalDamage = Base x (1 + 0.08 x (Level - 1)) x CritMult x (1 + VisorBonus)', () => {
  const base = {
    baseDamage: PLAYER_CONFIG.baseAttackDamage,
    critMultiplier: PLAYER_CONFIG.critMultiplier,
    visorDamageBonus: PLAYER_CONFIG.visorDamageBonus,
  };

  it('level 1, plain hit: 15', () => {
    expect(finalDamage({ ...base, level: 1, isCrit: false, isVisorActive: false })).toBe(15);
  });

  it('level 10, plain hit: 15 x 1.72 = 25.8', () => {
    expect(finalDamage({ ...base, level: 10, isCrit: false, isVisorActive: false })).toBeCloseTo(25.8, 10);
  });

  it('level 10 crit: 45.15', () => {
    expect(finalDamage({ ...base, level: 10, isCrit: true, isVisorActive: false })).toBeCloseTo(45.15, 10);
  });

  it('level 10 crit with the visor on: 56.4375', () => {
    expect(finalDamage({ ...base, level: 10, isCrit: true, isVisorActive: true })).toBeCloseTo(56.4375, 10);
  });

  it('level 1 with the visor on: 15 x 1.25 = 18.75', () => {
    expect(finalDamage({ ...base, level: 1, isCrit: false, isVisorActive: true })).toBeCloseTo(18.75, 10);
  });

  it('level 100, plain hit: 15 x 8.92 = 133.8', () => {
    expect(finalDamage({ ...base, level: 100, isCrit: false, isVisorActive: false })).toBeCloseTo(133.8, 10);
  });

  it('accepts other coefficients', () => {
    const balance = { ...GAME_BALANCE, damagePerLevel: 0.5 };
    expect(finalDamage({ ...base, level: 3, isCrit: false, isVisorActive: false }, balance)).toBe(30);
  });
});

describe('XP curve: XP_required(L) = floor(100 x L^1.45)', () => {
  it('pins the curve', () => {
    expect(xpRequiredForLevel(1)).toBe(100);
    expect(xpRequiredForLevel(2)).toBe(273);
    expect(xpRequiredForLevel(3)).toBe(491);
    expect(xpRequiredForLevel(5)).toBe(1031);
    expect(xpRequiredForLevel(10)).toBe(2818);
    expect(xpRequiredForLevel(25)).toBe(10641);
    expect(xpRequiredForLevel(50)).toBe(29074);
    expect(xpRequiredForLevel(99)).toBe(78283);
    expect(xpRequiredForLevel(100)).toBe(79432);
    expect(xpRequiredForLevel(0)).toBe(0);
  });

  it('total XP for level 100 is about 3.2 million', () => {
    expect(totalXpForLevel(1)).toBe(0);
    expect(totalXpForLevel(2)).toBe(100);
    expect(totalXpForLevel(3)).toBe(373);
    expect(totalXpForLevel(50)).toBe(578859);
    expect(totalXpForLevel(100)).toBe(3202487);
    expect(totalXpForLevel(250)).toBe(3202487);
  });

  it('levelFromTotalXp is the inverse and caps at 100', () => {
    expect(levelFromTotalXp(0)).toEqual({ level: 1, xpIntoLevel: 0, xpForNextLevel: 100, progress: 0 });
    expect(levelFromTotalXp(99)).toMatchObject({ level: 1, xpIntoLevel: 99, xpForNextLevel: 100 });
    expect(levelFromTotalXp(100)).toMatchObject({ level: 2, xpIntoLevel: 0, xpForNextLevel: 273 });
    expect(levelFromTotalXp(372)).toMatchObject({ level: 2, xpIntoLevel: 272 });
    expect(levelFromTotalXp(373)).toMatchObject({ level: 3, xpIntoLevel: 0, xpForNextLevel: 491 });
    expect(levelFromTotalXp(3202486).level).toBe(99);
    expect(levelFromTotalXp(3202487)).toEqual({ level: 100, xpIntoLevel: 0, xpForNextLevel: 0, progress: 1 });
    expect(levelFromTotalXp(1e9).level).toBe(100);
    expect(levelFromTotalXp(-5).level).toBe(1);
    for (const level of [1, 2, 7, 33, 64, 100]) expect(levelFromTotalXp(totalXpForLevel(level)).level).toBe(level);
  });
});

describe('actionScore = Base x (1 + 0.1 x Combo) x Karma', () => {
  it('pins values', () => {
    expect(actionScore(100, 0, 1)).toBe(100);
    expect(actionScore(100, 5, 2)).toBeCloseTo(300, 10);
    expect(actionScore(50, 10, 1.5)).toBeCloseTo(150, 10);
    expect(actionScore(100, 12, 3)).toBeCloseTo(660, 10);
  });

  it('clamps karma to 1..3 and ignores a negative combo', () => {
    expect(clampKarma(0.2)).toBe(1);
    expect(clampKarma(5)).toBe(3);
    expect(clampKarma(2.4)).toBe(2.4);
    expect(actionScore(100, 0, 9)).toBe(300);
    expect(actionScore(100, 0, 0)).toBe(100);
    expect(actionScore(100, -4, 1)).toBe(100);
  });
});

describe('day scaling', () => {
  it('day 1 is the base game', () => {
    expect(dayScaling(1)).toEqual({
      day: 1,
      enemyLevelBonus: 0,
      enemyHealthMultiplier: 1,
      enemyDamageMultiplier: 1,
      waveSizeMultiplier: 1,
      rewardMultiplier: 1,
    });
    expect(dayScaling(0).day).toBe(1);
  });

  it('grows linearly and caps the wave size', () => {
    const d2 = dayScaling(2);
    expect(d2.enemyLevelBonus).toBe(8);
    expect(d2.enemyHealthMultiplier).toBeCloseTo(1.35, 10);
    expect(d2.enemyDamageMultiplier).toBeCloseTo(1.2, 10);
    expect(d2.waveSizeMultiplier).toBeCloseTo(1.25, 10);
    expect(d2.rewardMultiplier).toBeCloseTo(1.5, 10);
    expect(dayScaling(7).waveSizeMultiplier).toBe(2.5);
    expect(dayScaling(40).waveSizeMultiplier).toBe(2.5);
    expect(dayScaling(4).enemyLevelBonus).toBe(24);
  });

  it('scaledWaveCount rounds up and never shrinks', () => {
    expect(scaledWaveCount(4, 1)).toBe(4);
    expect(scaledWaveCount(4, 2)).toBe(5);
    expect(scaledWaveCount(3, 2)).toBe(4);
    expect(scaledWaveCount(1, 99)).toBe(3);
  });

  it('enemy stats grow 8 % per level', () => {
    expect(enemyLevelFactor(1)).toBe(1);
    expect(enemyLevelFactor(11)).toBeCloseTo(1.8, 10);
    expect(enemyLevelFactor(0)).toBe(1);
  });
});

describe('upgrade definitions', () => {
  it('has exactly the three branches', () => {
    expect(UPGRADE_BRANCHES.map((b) => b.id)).toEqual(['employee', 'visor', 'security']);
  });

  it('upgradeCost repeats the last price', () => {
    const def = { id: 'x', branch: 'employee', tier: 1, nameKey: '', descKey: '', icon: '', maxRank: 5, costs: [100, 250] } as UpgradeDefinition;
    expect(upgradeCost(def, 1)).toBe(100);
    expect(upgradeCost(def, 2)).toBe(250);
    expect(upgradeCost(def, 5)).toBe(250);
    expect(upgradeCost({ ...def, costs: [] }, 1)).toBe(0);
  });
});
