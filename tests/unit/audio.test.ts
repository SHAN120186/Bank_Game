import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The sound of a phone, as the game sees it: its clock may stand still while it says "running". */
class FakeContext {
  static last: FakeContext;
  state = 'suspended';
  currentTime = 0;
  sampleRate = 1000;
  destination = {};
  asked: string[] = [];
  /** sounds that were started: the clock at that moment */
  sounds: number[] = [];
  constructor() {
    FakeContext.last = this;
  }
  resume(): Promise<void> {
    this.asked.push('resume');
    this.state = 'running';
    return Promise.resolve();
  }
  suspend(): Promise<void> {
    this.asked.push('suspend');
    this.state = 'suspended';
    return Promise.resolve();
  }
  close(): Promise<void> {
    this.asked.push('close');
    return Promise.resolve();
  }
  createGain(): unknown {
    return { gain: { setValueAtTime: () => {}, exponentialRampToValueAtTime: () => {} }, connect: (x: unknown) => x };
  }
  createOscillator(): unknown {
    return { frequency: {}, connect: (x: unknown) => x, start: () => this.sounds.push(this.currentTime), stop: () => {} };
  }
}

type Sfx = typeof import('../../src/ui/audio');
let sfx: Sfx;
let now = 0;
/** Time goes by; the context's clock goes with it if the phone lets it. */
const pass = (ms: number, runs = true): void => {
  now += ms;
  if (runs) FakeContext.last.currentTime += ms / 1000;
};

beforeEach(async () => {
  now = 5000;
  vi.stubGlobal('window', { AudioContext: FakeContext });
  vi.stubGlobal('performance', { now: () => now });
  vi.resetModules();
  sfx = await import('../../src/ui/audio');
});
afterEach(() => vi.unstubAllGlobals());

describe('sound on a phone', () => {
  it('starts inside the first tap, and that first sound is heard', () => {
    sfx.ding();
    expect(FakeContext.last.asked).toEqual(['resume']);
    expect(FakeContext.last.sounds).toEqual([0]);
  });

  it('that the phone could not start is made anew, without the sounds waiting in it', () => {
    sfx.leave(); // a client has left before the first tap, or the page was opened during a call
    const first = FakeContext.last;
    pass(400, false);
    sfx.click();
    expect(FakeContext.last).toBe(first); // a slow phone gets its second
    pass(1500, false);
    sfx.click();
    const second = FakeContext.last;
    expect(second).not.toBe(first);
    expect(first.asked.at(-1)).toBe('close');
    expect([second.asked, second.sounds]).toEqual([['resume'], [0]]);
    for (let i = 0; i < 20; i++) {
      pass(1100);
      sfx.click();
    }
    expect(FakeContext.last).toBe(second); // one that runs stays
  });

  it('is started anew when the clock stands still, and nothing piles up meanwhile', async () => {
    sfx.ding();
    pass(3000);
    sfx.click();
    const c = FakeContext.last;
    expect(c.sounds.length).toBe(2);
    c.asked = [];
    // an alarm has rung: "running", but the clock stands
    for (let i = 0; i < 20; i++) {
      pass(100, false);
      sfx.click();
    }
    expect(c.asked).toContain('suspend');
    expect(c.asked.filter((x) => x === 'suspend').length).toBeLessThanOrEqual(2);
    expect(c.sounds.length).toBeLessThan(14); // the first second only
    await Promise.resolve();
    expect(c.asked.at(-1)).toBe('resume');
    // and the clock goes again
    pass(100);
    const before = c.sounds.length;
    sfx.click();
    expect(c.sounds.length).toBe(before + 1);
  });

  it('waits for the end of a call and does not restart what the phone has taken away', () => {
    sfx.ding();
    pass(1000);
    sfx.click();
    const c = FakeContext.last;
    c.state = 'interrupted';
    c.asked = [];
    c.resume = () => (c.asked.push('resume'), Promise.reject(new Error('interrupted')));
    for (let i = 0; i < 20; i++) {
      pass(200, false);
      sfx.click();
    }
    expect(c.asked).not.toContain('suspend');
    expect(c.sounds.length).toBe(2);
  });

  it('asks for nothing when it is switched off', () => {
    sfx.setMuted(true);
    sfx.ding();
    sfx.rustle();
    sfx.setMuted(false);
    sfx.ding();
    expect(FakeContext.last.sounds.length).toBe(1);
  });

  it('is heard in Safari 14.0, which knows the context by its old name', () => {
    vi.stubGlobal('window', { webkitAudioContext: FakeContext });
    sfx.ding();
    expect(FakeContext.last.sounds.length).toBe(1);
  });

  it('never stops the game, even if the browser has no sound at all', () => {
    vi.stubGlobal('window', {});
    for (const f of [sfx.click, sfx.chime, sfx.bad, sfx.leave, sfx.fanfare, sfx.ding, sfx.rustle]) expect(() => f()).not.toThrow();
  });
});
