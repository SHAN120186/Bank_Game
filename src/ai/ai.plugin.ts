import type { GamePlugin } from '../core/Systems';
import { EnemyManager } from './EnemyManager';
import { ProjectileSystem } from './ProjectileSystem';

/** Installs the enemy manager (AI system + `enemies` service) and the projectile system. */
export default {
  id: 'ai',
  order: 20,
  install(ctx) {
    const enemies = new EnemyManager(ctx);
    const projectiles = new ProjectileSystem(ctx);
    ctx.services.provide('enemies', enemies);
    ctx.services.provide('projectiles', projectiles);
    const removeEnemies = ctx.systems.add(enemies);
    const removeProjectiles = ctx.systems.add(projectiles);
    return () => {
      removeProjectiles();
      removeEnemies();
    };
  },
} satisfies GamePlugin;
