import type { GamePlugin } from '../core/Systems';
import { WaveManager } from './WaveManager';

/** Installs the wave manager (system + `waves` service). */
export default {
  id: 'waves',
  order: 30,
  install(ctx) {
    const waves = new WaveManager(ctx);
    ctx.services.provide('waves', waves);
    return ctx.systems.add(waves);
  },
} satisfies GamePlugin;
