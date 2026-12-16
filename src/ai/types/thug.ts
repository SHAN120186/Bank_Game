import { BASE_ENEMY_STATS, type EnemyTypeDefinition } from '../../configs/EnemyDefinition';
import { AUDITOR_APPEARANCE } from '../../render/CharacterRig';

/**
 * The basic Auditor (TZ "basic enemy"): grey coveralls, bar-chart mask, a bat. Walks up and takes
 * one clearly telegraphed swing: 0.55 s of wind-up with the hit sector drawn on the floor, a step
 * into the swing, then 0.45 s of recovery in which he is open.
 *
 * TZ numbers come from BASE_ENEMY_STATS: detection 12 m, attack range 2.2 m, cooldown 1.5 s,
 * damage 12, 60 health. This type uses no hooks: everything it does is the standard state machine
 * reading this data, the same public API every other type builds on.
 */
const thug: EnemyTypeDefinition = {
  id: 'thug',
  order: 10,
  nameKey: 'enemies.thug.name',
  baseLevel: 1,
  stats: { ...BASE_ENEMY_STATS },
  attacks: [
    {
      id: 'swing',
      kind: 'melee',
      damageScale: 1,
      range: BASE_ENEMY_STATS.attackRange,
      reach: 1.5,
      lunge: 1.0,
      windup: 0.55,
      active: 0.12,
      recover: 0.45,
      arc: 100,
      knockback: 3,
    },
  ],
  appearance: { ...AUDITOR_APPEARANCE, held: 'bat' },
  xpReward: 20,
  scoreReward: 100,
  currencyReward: 5,
  attackTokens: 1,
  tags: ['melee', 'basic'],
};

export default thug;
