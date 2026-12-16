import { NullARMarkers } from '../../core/services';
import type { GamePlugin } from '../../core/Systems';
import { BasicARMarkers } from './BasicARMarkers';

/**
 * Installs the plain DOM marker layer when there is a UI and nobody provided a real one.
 * A later AR module simply calls ctx.services.provide('arMarkers', ...) from its own plugin.
 */
export default {
  id: 'basic-ar-markers',
  order: -50,
  install(ctx) {
    if (!ctx.ui || !(ctx.services.arMarkers instanceof NullARMarkers)) return;
    ctx.services.provide('arMarkers', new BasicARMarkers(ctx, ctx.ui));
  },
} satisfies GamePlugin;
