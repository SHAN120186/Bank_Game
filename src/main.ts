import '@fontsource-variable/onest';
import './ui/style.css';
import { App } from './ui/app';

const root = document.getElementById('app');
if (!root) throw new Error('#app missing');
// iPhones before iOS 15.4 and Chrome before 108: their 100vh is the page without the browser's bars, and the main button would lie under them
if (!CSS.supports('height', '1dvh')) {
  const fit = (): void => document.documentElement.style.setProperty('--vh', `${window.innerHeight / 100}px`);
  fit();
  window.addEventListener('resize', fit);
}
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

/** Phones go dark after 30 seconds without a touch, and a player who reads or thinks aloud touches nothing. */
let awake: WakeLockSentinel | null = null;
async function stayAwake(): Promise<void> {
  if (document.visibilityState !== 'visible' || (awake && !awake.released)) return;
  try {
    awake = (await navigator.wakeLock?.request('screen')) ?? null;
  } catch {
    awake = null; // not allowed (a low battery, an old browser): the phone goes dark as usual
  }
}
window.addEventListener('pointerup', () => void stayAwake());
document.addEventListener('visibilitychange', () => void stayAwake());
