import type { GamePlugin } from '../core/Systems';
import { FlowDirector } from './Director';

/**
 * Installs the foundation flow director. Its priority is -100: a plugin with the id 'flow' and the
 * default priority replaces this one, so another director takes over without editing this file.
 */
export default {
  id: 'flow',
  order: 40,
  priority: -100,
  install(ctx) {
    const director = new FlowDirector(ctx);
    ctx.services.provide('flow', director);
    return ctx.systems.add(director);
  },
} satisfies GamePlugin;
