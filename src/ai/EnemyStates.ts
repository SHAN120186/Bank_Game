import type { EnemyAIState } from '../configs/EnemyDefinition';
import type { PatrolRoute } from '../configs/FloorDefinition';
import type { State } from '../core/StateMachine';
import type { EnemyController } from './EnemyController';

/**
 * The standard enemy states (TZ): Patrol, Alert, Chase, Attack, Stunned, plus Downed.
 *
 *   Patrol  --notices the hero (<= detectionRadius, in the field of view, in sight)-->  Alert
 *   Alert   --alertDelay passed-->  Chase              (the "!" cue is up meanwhile)
 *   Chase   --distance <= attackRange, in sight-->  Attack
 *   Chase   --distance > detectionRadius x 1.5-->  Patrol (walks to where the hero was last known)
 *   Attack  --between attacks, distance > attackRange x 1.2-->  Chase
 *   any     --stun / flinch-->  Stunned  --timer-->  Chase (or Patrol without a target)
 *   any     --health 0-->  Downed (final: lies, gets zip-tied, fades, despawns)
 *
 * Inside Attack an attack runs wind-up -> active -> recovery (EnemyController.aiUpdateAttack);
 * between attacks the enemy waits for its cooldown and for an attack token, circling meanwhile.
 * The states only use the controller's public surface, the same one a type's hooks get.
 */

function nextRoutePoint(e: EnemyController, route: PatrolRoute): void {
  const n = route.points.length;
  if (n < 2) return;
  if (route.loop) {
    e.routeIndex = (e.routeIndex + 1) % n;
  } else {
    if (e.routeIndex + e.routeStep >= n || e.routeIndex + e.routeStep < 0) e.routeStep = -e.routeStep;
    e.routeIndex += e.routeStep;
  }
}

const Patrol: State<string, EnemyController> = {
  enter(e) {
    e.waitLeft = 0;
    e.searchTime = 0;
  },
  update(e, dt) {
    // Walking in through the door comes first; nothing is noticed from outside.
    if (e.entering) {
      if (e.aiUpdateEntry(dt) && e.aggressive && e.target?.alive) e.setState('Chase');
      return;
    }
    const target = e.target;
    if (target && e.canNotice(target)) {
      e.rememberTarget();
      e.setState('Alert');
      return;
    }
    const stats = e.stats;
    // An enemy that came for the hero keeps looking: it is told his position now and then.
    if ((e.aggressive || e.waveId !== null) && target?.alive) {
      e.searchTime += dt;
      if (!e.hasLastKnown || e.searchTime >= e.ctx.config.balance.enemySearchTipInterval) {
        e.searchTime = 0;
        e.rememberTarget();
      }
    }
    if (e.hasLastKnown) {
      if (e.navigateTo(e.lastKnown.x, e.lastKnown.z, stats.moveSpeed, dt)) e.hasLastKnown = false;
      return;
    }
    const route = e.route;
    if (!route || route.points.length === 0) return;
    if (e.waitLeft > 0) {
      e.waitLeft -= dt;
      return;
    }
    const point = route.points[e.routeIndex % route.points.length];
    if (!point) return;
    if (e.navigateTo(point.x, point.z, stats.moveSpeed, dt)) {
      e.waitLeft = point.wait ?? 0;
      nextRoutePoint(e, route);
    }
  },
};

const Alert: State<string, EnemyController> = {
  enter(e) {
    e.visuals.setAlert(true);
    const ctx = e.ctx;
    ctx.services.audio.play('enemy.alert', { position: { x: e.position.x, y: 1.6, z: e.position.z } });
  },
  update(e, dt) {
    const target = e.target;
    if (!target || !target.alive) {
      e.setState('Patrol');
      return;
    }
    const ctx = e.ctx;
    e.faceTowards(target.position.x, target.position.z, dt);
    if (e.distanceToTarget > e.stats.detectionRadius * ctx.config.balance.enemyLoseTargetFactor) {
      e.setState('Patrol');
      return;
    }
    if (e.timeInState >= e.stats.alertDelay) {
      e.rememberTarget();
      e.aiShout();
      e.setState('Chase');
    }
  },
  exit(e) {
    e.visuals.setAlert(false);
  },
};

const Chase: State<string, EnemyController> = {
  update(e, dt) {
    const target = e.target;
    if (!target || !target.alive) {
      e.hasLastKnown = false;
      e.setState('Patrol');
      return;
    }
    const ctx = e.ctx;
    const stats = e.stats;
    const d = e.distanceToTarget;
    if (d > stats.detectionRadius * ctx.config.balance.enemyLoseTargetFactor) {
      // Lost: go and look where the hero was last known to be.
      e.setState('Patrol');
      return;
    }
    e.rememberTarget();
    // In range only counts when the attack could land: not through a column or a glass partition.
    if (d <= stats.attackRange && e.canReachTarget) {
      e.setState('Attack');
      return;
    }
    e.aiEngage(target, dt, stats.attackRange * 0.9);
  },
};

const Attack: State<string, EnemyController> = {
  update(e, dt) {
    if (e.currentAttack) {
      e.aiUpdateAttack(dt);
      return;
    }
    const target = e.target;
    if (!target || !target.alive) {
      e.setState('Patrol');
      return;
    }
    const ctx = e.ctx;
    const stats = e.stats;
    if (e.distanceToTarget > stats.attackRange * ctx.config.balance.enemyAttackExitFactor) {
      e.setState('Chase');
      return;
    }
    e.rememberTarget();
    // The target stepped behind an obstacle: go round it instead of swinging at the obstacle.
    if (!e.canReachTarget) {
      e.setState('Chase');
      return;
    }
    // Waiting for the cooldown or for a token: hold the line (or circle), then swing.
    if (e.attackCooldownLeft <= 0 && e.startAttack()) return;
    e.aiEngage(target, dt, stats.attackRange);
  },
  exit(e) {
    e.cancelAttack();
  },
};

const Stunned: State<string, EnemyController> = {
  enter(e) {
    e.aiPlayStunned();
  },
  update(e, dt) {
    e.stunLeft -= dt;
    if (e.stunLeft > 0) return;
    e.stunLeft = 0;
    e.setState(e.target?.alive && !e.entering ? 'Chase' : 'Patrol');
  },
  exit(e) {
    e.visuals.setStars(false);
  },
};

const Downed: State<string, EnemyController> = {
  enter(e) {
    e.downedTime = 0;
    e.tiedUp = false;
    e.visuals.setAlert(false);
    e.visuals.setTelegraph(null);
    e.visuals.setStars(true);
    e.rig.play('knockDown', { restart: true });
  },
  update(e, dt) {
    const ctx = e.ctx;
    const balance = ctx.config.balance;
    const def = e.definition;
    const tieAt = def.downedTieDelay ?? balance.enemyDownedTieDelay;
    const fadeAt = tieAt + (def.downedFadeDelay ?? balance.enemyDownedFadeDelay);
    e.downedTime += dt;
    if (!e.tiedUp && e.downedTime >= tieAt) {
      // Non-lethal ending: the dizzy Auditor is zip-tied and left for the police.
      e.tiedUp = true;
      e.visuals.setStars(false);
      e.visuals.setTied(true);
      ctx.services.audio.play('enemy.ziptie', { position: { x: e.position.x, y: 0.3, z: e.position.z } });
    }
    if (e.downedTime >= fadeAt) {
      const k = (e.downedTime - fadeAt) / balance.enemyDownedFadeTime;
      if (k >= 1) {
        e.despawn();
        return;
      }
      e.visuals.setTied(false);
      e.setOpacity(1 - k);
    }
  },
  canExit() {
    return false;
  },
};

export const STANDARD_ENEMY_STATES: Readonly<Record<EnemyAIState, State<string, EnemyController>>> = {
  Patrol,
  Alert,
  Chase,
  Attack,
  Stunned,
  Downed,
};
