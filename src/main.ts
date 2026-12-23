import '@fontsource-variable/onest';
import './ui/style.css';
import { App } from './ui/app';

const root = document.getElementById('app');
if (!root) throw new Error('#app missing');
const app = new App(root);

declare global {
  interface Window {
    __BANK__?: { step: () => string; screen: () => string; state: () => unknown; diff: () => number | null; timeScale: (k: number) => void; clock: () => number | null; solution: () => unknown };
  }
}

// Debug hooks for automated play-throughs (no effect on normal play).
window.__BANK__ = {
  step: () => app.debugStep(),
  screen: () => app.screen,
  state: () => app.st,
  diff: () => (app.shift ? app.shift.ledger.diff() : null),
  timeScale: (k: number) => {
    app.timeScale = k;
  },
  clock: () => (app.shift ? app.shift.clock : null),
  solution: () => app.debugSolution(),
};
