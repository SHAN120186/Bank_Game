import { execSync } from 'node:child_process';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/** "23.12.2026 · 1a2b3c4" ("+" = uncommitted changes): tells which version a tester played. */
function buildId(): string {
  const git = (args: string): string => {
    try {
      return execSync(`git ${args}`, { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    } catch {
      return '';
    }
  };
  const sha = git('rev-parse --short=7 HEAD');
  if (!sha) return 'local';
  return `${git('log -1 --format=%cd --date=format:%d.%m.%Y')} · ${sha}${git('status --porcelain') ? '+' : ''}`;
}

// One self-contained dist/index.html: JS, CSS and fonts are inlined (no runtime network).
export default defineConfig({
  base: './',
  define: { __BUILD__: JSON.stringify(buildId()) },
  plugins: [viteSingleFile({ removeViteModuleLoader: true })],
  build: {
    // phones of 2020-2021 (iOS 14, Chrome 87) still play; newer CSS degrades to a simpler layout
    target: ['es2020', 'safari14', 'chrome87', 'firefox78'],
    assetsInlineLimit: 100_000_000,
    cssCodeSplit: false,
    chunkSizeWarningLimit: 8000,
    sourcemap: false,
    // No preload polyfill: it would be the only code path that could call fetch().
    modulePreload: { polyfill: false },
  },
  server: { host: '127.0.0.1', port: 5173 },
  preview: { host: '127.0.0.1', port: 4173 },
});
