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

/** A touch was counted when the finger went up; the click that follows it must press nothing, wherever the page has moved by then. */
let counted = false;
/** The key under a finger that is still down. The next finger counts it first: two thumbs must not swap digits or press "Готово" without the last one. */
let held: (() => void) | null = null;
let armed = false;
function armClickGuard(): void {
  if (armed) return;
  armed = true;
  window.addEventListener(
    'pointerdown',
    () => {
      counted = false;
      held?.();
    },
    true,
  );
  window.addEventListener('pointercancel', () => (held = null), true); // the page is being scrolled: nothing was pressed
  window.addEventListener(
    'click',
    (e) => {
      if (counted && e.detail > 0) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      counted = false;
    },
    true,
  );
}

/** For keys pressed in a hurry: a browser makes no click when two thumbs overlap, so every finger is counted by itself. */
export function onTap(el: HTMLElement, fn: () => void): void {
  let done = false; // this very touch is counted already
  armClickGuard();
  const count = (): void => {
    held = null;
    if (!el.isConnected) return;
    done = true;
    counted = true;
    fn();
  };
  el.addEventListener('pointerdown', (e) => {
    done = false;
    if (e.pointerType !== 'mouse') held = count;
  });
  el.addEventListener('pointerup', (e) => {
    if (held !== count) return; // a mouse, or the next finger has counted it
    held = null;
    const r = el.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return; // slid off: if it is still a tap for the browser, a click follows
    count();
  });
  el.addEventListener('click', (e) => {
    if (e.detail > 0 && done) return; // the same touch again
    fn();
  });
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
