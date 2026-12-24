type Attrs = Record<string, string | number | boolean | ((e: Event) => void) | undefined>;
type Child = Node | string | number | null | undefined | false;

/** Tiny hyperscript helper: h('div.card', {onclick}, 'text', child). */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K | `${K}.${string}`, attrs: Attrs = {}, ...children: Child[]): HTMLElementTagNameMap[K] {
  const [name, ...classes] = tag.split('.');
  const el = document.createElement(name as K);
  if (classes.length) el.className = classes.join(' ');
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') el.className += ` ${String(v)}`;
    else if (k === 'html') el.innerHTML = String(v);
    else if (v === true) el.setAttribute(k, '');
    else el.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined || c === false) continue;
    el.append(typeof c === 'object' ? c : document.createTextNode(String(c)));
  }
  return el;
}

export function clear(el: Element): void {
  while (el.firstChild) el.firstChild.remove();
}

export function svg(markup: string): HTMLSpanElement {
  const s = document.createElement('span');
  s.className = 'svg';
  s.innerHTML = markup;
  return s;
}

export function button(label: Child, onclick: () => void, cls = '', extra: Attrs = {}): HTMLButtonElement {
  return h(`button.btn${cls ? `.${cls.split(' ').join('.')}` : ''}` as 'button', { type: 'button', onclick: () => onclick(), ...extra }, label);
}

/** The main way forward: Enter presses it too. */
export function enterLabel(text: string): HTMLSpanElement {
  return h('span', {}, text, h('kbd', {}, 'Enter'));
}

/** Something that cannot be undone asks first. The answer counts only after a pause: a double tap is not an answer. */
export function confirmButton(label: string, ask: string, run: () => void, cls = '', extra: Attrs = {}): HTMLButtonElement {
  let askedAt = 0;
  const b = button(label, () => {
    if (askedAt) {
      if (performance.now() - askedAt > 700) run();
      return;
    }
    askedAt = performance.now();
    b.textContent = ask;
    b.classList.add('danger');
    window.setTimeout(() => {
      askedAt = 0;
      b.textContent = label;
      b.classList.remove('danger');
    }, 5000);
  }, cls, extra);
  return b;
}

/** One finger on the glass. */
interface Finger {
  id: number;
  /** where it came down and where it left */
  spots: [number, number][];
  /** when it left; Infinity while it is down */
  left: number;
  /** a key has counted it without waiting for its click: the click, if the browser makes one, is the same press again */
  counted: boolean;
}
/** The click of a finger comes right after it and in the same place… */
const CLICK_MS = 400;
const SAME_PX = 3;
/** …or a little aside: an iPhone hears a finger between two keys where it is, but clicks the key beside it (up to 15 px away). */
const NEAR_PX = 30;
/** A finger that has moved less than this has not slid off the key it came down on. */
const SLID_PX = 8;
/** The last fingers whose click has not come yet, the newest first. */
let fingers: Finger[] = [];
/** The finger behind the click that is being heard now: none if it is the second click of a counted finger or belongs to nobody. */
let clicker: Finger | undefined;
let mouse = false;
/** Nothing has happened since a finger was counted: the next click is its own, wherever the browser puts it. */
let own = false;
/** The key under a finger that is still down. The next finger counts it first: two thumbs must not swap digits or press "Готово" without the last one. */
let held: (() => void) | null = null;
let armed = false;
function armClickGuard(): void {
  if (armed) return;
  armed = true;
  window.addEventListener(
    'pointerdown',
    (e) => {
      const now = performance.now();
      own = false;
      mouse = e.pointerType === 'mouse';
      if (e.isPrimary) for (const f of fingers) f.left = Math.min(f.left, now); // no other finger is down
      fingers = fingers.filter((f) => now - f.left < CLICK_MS);
      if (!mouse) fingers.unshift({ id: e.pointerId, spots: [[e.clientX, e.clientY]], left: Infinity, counted: false });
      held?.();
    },
    true,
  );
  for (const type of ['pointerup', 'pointercancel'] as const) {
    window.addEventListener(
      type,
      (e) => {
        if (type === 'pointercancel') held = null; // the page is being scrolled: nothing was pressed
        const f = fingers.find((x) => x.id === e.pointerId);
        if (!f) return;
        f.spots.push([e.clientX, e.clientY]);
        f.left = performance.now();
      },
      true,
    );
  }
  window.addEventListener(
    'click',
    (e) => {
      clicker = undefined;
      if (e.detail === 0 || (mouse && (e as PointerEvent).pointerType !== 'touch')) return; // a key, a script or a mouse
      const now = performance.now();
      const near = (px: number) => (f: Finger) => f.spots.some(([x, y]) => Math.hypot(e.clientX - x, e.clientY - y) < px);
      const done = fingers.filter((f) => f.counted);
      const waiting = fingers.filter((f) => !f.counted && f.left < Infinity);
      const again = done.filter((f) => now - f.left < CLICK_MS).find(near(SAME_PX)) ?? (own && !waiting.some(near(SAME_PX)) ? done[0] : undefined);
      own = false;
      if (again) {
        // a counted finger must press nothing more, wherever the page has moved by now
        e.preventDefault();
        e.stopImmediatePropagation();
      } else clicker = waiting.find(near(NEAR_PX));
      fingers = fingers.filter((f) => f !== again && f !== clicker);
    },
    true,
  );
}

/** For keys pressed in a hurry: a browser makes no click when two thumbs overlap, so every finger is counted by itself. */
export function onTap(el: HTMLElement, fn: () => void): void {
  let finger: Finger | undefined;
  armClickGuard();
  const count = (): void => {
    held = null;
    if (!finger || !el.isConnected) return;
    finger.counted = own = true;
    fn();
  };
  el.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse') return; // a mouse always clicks
    finger = fingers.find((f) => f.id === e.pointerId);
    held = count;
  });
  el.addEventListener('pointerup', (e) => {
    if (held !== count || finger?.id !== e.pointerId) return; // a mouse, or the next finger has counted it
    held = null;
    const r = el.getBoundingClientRect();
    const [x, y] = finger.spots[0] ?? [0, 0];
    // Chrome gives a key the fingers that come down just beside it, but may send their click between the keys: such a finger counts here
    const stayed = Math.hypot(e.clientX - x, e.clientY - y) < SLID_PX;
    if (!stayed && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) return; // slid off: if it is still a tap for the browser, a click follows
    count();
  });
  el.addEventListener('click', (e) => {
    if (e.detail > 0 && !mouse && !clicker && (e as PointerEvent).pointerType !== '') return; // two fingers at once: an iPhone may click half-way between them ('' is a screen reader in Firefox)
    fn();
  });
}

/** A button for fingers in a hurry. */
export function quickButton(label: Child, run: () => void, cls = '', extra: Attrs = {}): HTMLButtonElement {
  const b = button(label, () => {}, cls, extra);
  onTap(b, () => {
    if (!b.disabled) run();
  });
  return b;
}

/** Two quick taps on one thing are one tap of an unsure finger: the second must not undo the first. */
export function steady<T>(fn: (what: T) => void, ms = 400): (what: T) => void {
  let last: T | undefined;
  let at = -Infinity;
  return (what) => {
    const now = performance.now();
    if (what === last && now - at < ms) return;
    last = what;
    at = now;
    fn(what);
  };
}
