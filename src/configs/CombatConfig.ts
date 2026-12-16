import type { PlayerAttackId } from '../core/contracts';
import type { DamageKind } from '../core/Damage';

/**
 * The hero's attack table and the feel constants of melee. Plain data: PlayerCombat reads it,
 * designers tune it. The TZ fixes the damage formula and the stats it uses (PlayerConfig); the
 * timings, ranges and windows here are ours.
 *
 * Times are seconds from the start of the attack:
 *
 *   0 ......... hitTime ...... hitTime + activeTime ......... duration
 *      wind-up         arc sweep live            recovery
 *                                   comboFrom: the next attack may start (cancels the recovery)
 *                                   dashFrom:  a dash may cancel the recovery
 *   The wind-up can also be cancelled by a dash. The active window is committed.
 */
export interface PlayerAttackDefinition {
  readonly id: PlayerAttackId;
  readonly kind: 'light' | 'heavy';
  /** Damage kind sent through the pipeline. */
  readonly damageKind: DamageKind;
  /** Character animation; it is stretched to `duration`. */
  readonly animation: string;
  readonly duration: number;
  readonly hitTime: number;
  readonly activeTime: number;
  readonly comboFrom: number;
  readonly dashFrom: number;
  /** BaseDamage of the TZ formula = baseAttackDamage x this. */
  readonly damageScale: number;
  /** Reach from the hero's centre to the edge of the target's capsule, metres. */
  readonly range: number;
  /** Full sweep arc in degrees. */
  readonly arc: number;
  /** Knock-back impulse on the target, m/s. */
  readonly knockback: number;
  /** Stun on the target, seconds (0 = the target's own flinch). */
  readonly stun: number;
  readonly guardBreak: boolean;
  /** Seconds the swing freezes on impact. */
  readonly hitStop: number;
  /** Longest lunge towards a locked target, metres. */
  readonly lunge: number;
  /** Step forward without a target, metres. */
  readonly step: number;
  /** Camera shake amplitude on impact, metres. */
  readonly shake: number;
  /** Light chain: the attack that follows when the button is pressed again in time. */
  readonly next: PlayerAttackId | null;
}

export interface CombatConfig {
  readonly attacks: Readonly<Record<PlayerAttackId, PlayerAttackDefinition>>;
  /** A press this long before the cancel window still counts (input buffering); hit-stop time is not counted. */
  readonly inputBuffer: number;
  /** After an attack ends the chain continues if the next press comes within this time. */
  readonly chainGrace: number;
  /** Soft lock: enemies farther than the attack's range + lunge + this are ignored. */
  readonly lockOnSlack: number;
  /** Soft lock: full cone (degrees) around the wanted direction. */
  readonly lockOnCone: number;
  /**
   * Soft lock with a neutral stick: an enemy whose edge is within this many metres is a candidate
   * whatever side it stands on (to the side, behind).
   */
  readonly lockOnNeutralRadius: number;
  /** Soft lock with a neutral stick: what one radian off the facing costs, in metres (less than lockOnAngleWeight). */
  readonly lockOnNeutralAngleWeight: number;
  /** Soft lock with a neutral stick: an enemy that is winding up is preferred by this many metres of score. */
  readonly lockOnWindupBonus: number;
  /** Soft lock: how much one radian off the wanted direction costs, in metres. */
  readonly lockOnAngleWeight: number;
  /** Soft lock: the previous target stays preferred for this long after an attack... */
  readonly lockOnStickyTime: number;
  /** ...by this many metres of score. */
  readonly lockOnStickyBonus: number;
  /** The lunge stops this far (edge to edge) from the target. */
  readonly lungeStopGap: number;
}

const ATTACKS: Record<PlayerAttackId, PlayerAttackDefinition> = {
  light1: {
    id: 'light1',
    kind: 'light',
    damageKind: 'melee',
    animation: 'attackLight1',
    duration: 0.36,
    hitTime: 0.1,
    activeTime: 0.07,
    comboFrom: 0.22,
    dashFrom: 0.18,
    damageScale: 1,
    range: 2.0,
    arc: 120,
    knockback: 2.2,
    stun: 0,
    guardBreak: false,
    hitStop: 0.05,
    lunge: 2.2,
    step: 0.35,
    shake: 0.03,
    next: 'light2',
  },
  light2: {
    id: 'light2',
    kind: 'light',
    damageKind: 'melee',
    animation: 'attackLight2',
    duration: 0.36,
    hitTime: 0.1,
    activeTime: 0.07,
    comboFrom: 0.22,
    dashFrom: 0.18,
    damageScale: 1,
    range: 2.0,
    arc: 120,
    knockback: 2.2,
    stun: 0,
    guardBreak: false,
    hitStop: 0.05,
    lunge: 2.2,
    step: 0.35,
    shake: 0.03,
    next: 'light3',
  },
  light3: {
    id: 'light3',
    kind: 'light',
    damageKind: 'melee',
    animation: 'attackLight3',
    duration: 0.48,
    hitTime: 0.16,
    activeTime: 0.1,
    comboFrom: 0.4,
    dashFrom: 0.28,
    damageScale: 1.3,
    range: 2.2,
    arc: 140,
    knockback: 4.5,
    stun: 0.45,
    guardBreak: false,
    hitStop: 0.08,
    lunge: 2.4,
    step: 0.45,
    shake: 0.06,
    next: null,
  },
  heavy: {
    id: 'heavy',
    kind: 'heavy',
    damageKind: 'heavy',
    animation: 'attackHeavy',
    duration: 0.9,
    hitTime: 0.42,
    activeTime: 0.12,
    comboFrom: 0.72,
    dashFrom: 0.58,
    damageScale: 2.2,
    range: 2.4,
    arc: 150,
    knockback: 7,
    stun: 0.9,
    guardBreak: true,
    hitStop: 0.11,
    lunge: 2.8,
    step: 0.5,
    shake: 0.11,
    next: null,
  },
};

export const COMBAT_CONFIG: CombatConfig = Object.freeze({
  attacks: Object.freeze(ATTACKS),
  inputBuffer: 0.3,
  chainGrace: 0.45,
  lockOnSlack: 0.9,
  lockOnCone: 150,
  lockOnNeutralRadius: 2.6,
  lockOnNeutralAngleWeight: 0.5,
  lockOnWindupBonus: 0.8,
  lockOnAngleWeight: 1.6,
  lockOnStickyTime: 1.0,
  lockOnStickyBonus: 1.5,
  lungeStopGap: 0.55,
});
