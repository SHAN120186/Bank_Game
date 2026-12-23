/** Synthesised sounds: no audio files, nothing fetched. */
let ctx: AudioContext | null = null;
let muted = false;

export function setMuted(m: boolean): void {
  muted = m;
}

function ac(): AudioContext | null {
  if (muted) return null;
  try {
    ctx ??= new AudioContext();
    if (ctx.state !== 'running') void ctx.resume(); // suspended, or "interrupted" by a phone call on iOS
    return ctx;
  } catch {
    return null;
  }
}

/** Soft rustle of the counting machine. */
export function rustle(seconds = 1.1): void {
  const a = ac();
  if (!a) return;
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
}

function tone(freq: number, at: number, dur: number, vol = 0.18, type: OscillatorType = 'sine'): void {
  const a = ac();
  if (!a) return;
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

export function click(): void {
  tone(1800, 0, 0.05, 0.08, 'square');
}
export function chime(): void {
  tone(880, 0, 0.18);
  tone(1320, 0.09, 0.22);
}
export function bad(): void {
  tone(220, 0, 0.2, 0.15, 'triangle');
}
/** A client gives up and walks out. */
export function leave(): void {
  tone(330, 0, 0.18, 0.1, 'triangle');
  tone(247, 0.14, 0.26, 0.1, 'triangle');
}
export function fanfare(): void {
  [523, 659, 784, 1046].forEach((f, i) => tone(f, i * 0.11, 0.3, 0.16, 'triangle'));
}
export function ding(): void {
  tone(1568, 0, 0.35, 0.12);
}
