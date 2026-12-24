/** Synthesised sounds: no audio files, nothing fetched. */
let ctx: AudioContext | null = null;
let born = 0; // when it was made
let muted = false;
/** the context's own clock when a sound was last asked for, since when it has been standing there, and when it was last started anew */
let clock = 0;
let since = 0;
let restarted = -Infinity;
const STANDS_MS = 1000;

export function setMuted(m: boolean): void {
  muted = m;
}

/** The context, if a sound can be heard now. One that cannot is dropped: later they would all come out at once. */
function ready(): AudioContext | null {
  if (muted) return null;
  const now = performance.now();
  if (ctx && !clock && !ctx.currentTime && now - born > STANDS_MS) {
    // the phone could not start it, during a call for example, and will not later: it goes, with the sounds waiting in it
    const stillborn = ctx;
    ctx = null;
    stillborn.close().catch(() => {});
  }
  if (!ctx) {
    // Safari before 14.1 knows it by its old name only
    const Context = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    ctx = new Context();
    born = now;
  }
  const c = ctx;
  const wake = (): void => void c.resume().catch(() => {});
  if (c.currentTime !== clock) {
    clock = c.currentTime;
    since = now;
  }
  if (!clock) {
    wake(); // it has never run: a phone starts it inside a tap, and the sound asked for in that tap is heard
    return c;
  }
  const stands = now - since > STANDS_MS;
  if (stands && c.state !== 'interrupted') {
    // after a call, an alarm or a locked screen an iPhone may say "running" while nothing runs: only a stop and a new start help
    if (now - restarted > STANDS_MS) {
      restarted = now;
      c.suspend().then(wake, () => {});
    }
    return null;
  }
  if (c.state !== 'running') {
    wake();
    return null;
  }
  return c;
}

/** The game goes on whatever happens to its sound. */
function play(draw: (a: AudioContext) => void): void {
  try {
    const a = ready();
    if (a) draw(a);
  } catch {
    /* silence */
  }
}

/** Soft rustle of the counting machine. */
export function rustle(seconds = 1.1): void {
  play((a) => {
    const len = Math.floor(a.sampleRate * seconds);
    const buf = a.createBuffer(1, len, a.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      const flutter = 0.55 + 0.45 * Math.sin(i / (a.sampleRate / 38));
      data[i] = (Math.random() * 2 - 1) * flutter * 0.35;
    }
    const src = a.createBufferSource();
    src.buffer = buf;
    const bp = a.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 3200;
    bp.Q.value = 0.8;
    const g = a.createGain();
    g.gain.setValueAtTime(0.0001, a.currentTime);
    g.gain.exponentialRampToValueAtTime(0.5, a.currentTime + 0.06);
    g.gain.setValueAtTime(0.5, a.currentTime + seconds - 0.15);
    g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + seconds);
    src.connect(bp).connect(g).connect(a.destination);
    src.start();
  });
}

/** One sound of one or more tones: [frequency, start, length]. */
function tones(list: [number, number, number][], vol = 0.18, type: OscillatorType = 'sine'): void {
  play((a) => {
    for (const [freq, at, dur] of list) {
      const o = a.createOscillator();
      const g = a.createGain();
      o.type = type;
      o.frequency.value = freq;
      g.gain.setValueAtTime(0.0001, a.currentTime + at);
      g.gain.exponentialRampToValueAtTime(vol, a.currentTime + at + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, a.currentTime + at + dur);
      o.connect(g).connect(a.destination);
      o.start(a.currentTime + at);
      o.stop(a.currentTime + at + dur + 0.05);
    }
  });
}

export function click(): void {
  tones([[1800, 0, 0.05]], 0.08, 'square');
}
export function chime(): void {
  tones([
    [880, 0, 0.18],
    [1320, 0.09, 0.22],
  ]);
}
export function bad(): void {
  tones([[220, 0, 0.2]], 0.15, 'triangle');
}
/** A client gives up and walks out. */
export function leave(): void {
  tones(
    [
      [330, 0, 0.18],
      [247, 0.14, 0.26],
    ],
    0.1,
    'triangle',
  );
}
export function fanfare(): void {
  tones(
    [523, 659, 784, 1046].map((f, i) => [f, i * 0.11, 0.3]),
    0.16,
    'triangle',
  );
}
export function ding(): void {
  tones([[1568, 0, 0.35]], 0.12);
}
