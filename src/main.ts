import './ui/styles/base.css';
import { installDebugApi } from './core/DebugApi';
import { Game } from './core/Game';
import type { QualityPreset } from './core/SaveSystem';

/**
 * Entry point. The debug API is installed first so `window.__FT__` exists even when the game
 * cannot start (no WebGL); in that case a plain message is shown instead of a blank page.
 */
const debug = installDebugApi(window);

// Every other stylesheet under src/ is bundled without being listed anywhere: a new `*.css` file is
// picked up by its presence. base.css is imported first (above) so the rest can build on it; the
// others follow in path order.
import.meta.glob(['./**/*.css', '!./ui/styles/base.css'], { eager: true });

function showFatal(message: string): void {
  const root = document.getElementById('ui-root') ?? document.body;
  const box = document.createElement('div');
  box.className = 'ft-fatal';
  // Shown before localisation may be available, so both languages are written out.
  box.textContent = `Free Teller\n\nНе удалось запустить игру: нужен браузер с поддержкой WebGL.\nThe game could not start: a browser with WebGL support is required.\n\n${message}`;
  root.append(box);
}

function readQualityOverride(): QualityPreset | 'auto' | undefined {
  try {
    const q = new URLSearchParams(window.location.search).get('quality');
    return q === 'low' || q === 'medium' || q === 'high' || q === 'auto' ? q : undefined;
  } catch {
    return undefined;
  }
}

async function main(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement | null;
  const uiRoot = document.getElementById('ui-root');
  if (!canvas || !uiRoot) throw new Error('index.html is missing #game-canvas or #ui-root');
  const game = new Game({ canvas, uiRoot, quality: readQualityOverride() });
  // Plugins are installed and get their chance to finish platform work (a cloud save, launch data)
  // before the first screen; without such plugins this resolves at once.
  await game.prepare();
  game.boot();
  debug.attach(game);
  game.start();
}

main().catch((error: unknown) => {
  debug.fail(error);
  console.error('[Free Teller] boot failed', error);
  showFatal(error instanceof Error ? error.message : String(error));
});
