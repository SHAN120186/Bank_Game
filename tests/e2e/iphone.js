// Runs in the page before the game: makes the events an iPhone makes for a finger. MODE=ios in real.cjs presses with it.
//
// Chrome sends a touch and its click to the same element. An iPhone hears the touch where the finger is, but sends the click to the
// button it takes the finger for, up to 15 px away: a finger between two keys is "nowhere" for pointer events and a press for the click.
// The search for that button follows WebKit (LocalFrame::qualifyingNodeAtViewportLocation, WebPage::commitPotentialTap).
(() => {
  const RADIUS = 14; // px, a finger on a phone with a 460 ppi screen
  const AROUND = [[-0.3, -0.3], [0.3, -0.3], [-0.3, 0.3], [0.3, 0.3], [-0.6, -0.6], [0.6, -0.6], [-0.6, 0.6], [0.6, 0.6], [-1, 0], [1, 0], [0, 1], [0, -1]];

  // the game tells a finger from a script by isTrusted: these events must pass for real ones
  const mine = new WeakSet();
  const listensToClicks = new WeakSet();
  const wrapped = new WeakMap();
  const { addEventListener: add, removeEventListener: remove } = EventTarget.prototype;
  const real = (e) => new Proxy(e, {
    get(t, k) {
      const v = Reflect.get(t, k, t);
      return k === 'isTrusted' ? true : typeof v === 'function' ? v.bind(t) : v;
    },
  });
  EventTarget.prototype.addEventListener = function (type, fn, opts) {
    if (['click', 'mousedown', 'mouseup'].includes(type) && this instanceof Node) listensToClicks.add(this);
    if (typeof fn !== 'function') return add.call(this, type, fn, opts);
    if (!wrapped.has(fn)) wrapped.set(fn, function (e) { return fn.call(this, mine.has(e) ? real(e) : e); });
    return add.call(this, type, wrapped.get(fn), opts);
  };
  EventTarget.prototype.removeEventListener = function (type, fn, opts) {
    return remove.call(this, type, wrapped.get(fn) ?? fn, opts);
  };

  const at = (x, y) => document.elementFromPoint(x, y);
  const answers = (n) => (n instanceof HTMLButtonElement ? !n.disabled : (n instanceof HTMLElement && n.matches('a[href], input, textarea, select, summary, [tabindex]')) || listensToClicks.has(n));
  const button = (el) => {
    for (let n = el; n; n = n.parentElement) if (answers(n)) return n;
    return null;
  };
  /** Who gets the click of a finger at this point, and where: { node, x, y } or null. */
  const target = (px, py) => {
    const [cx, cy] = [Math.round(px), Math.round(py)];
    const under = at(cx, cy);
    const node = button(under);
    if (node) {
      for (const k of [-0.3, -0.6, 0.3, -0.9]) { // a button inside something that listens to clicks too
        const [x, y] = [cx + Math.trunc(k * RADIUS), cy + Math.trunc(k * RADIUS)];
        const inner = button(at(x, y));
        if (inner && inner !== node && node.contains(inner)) return { node: inner, x, y };
      }
      return { node, x: cx, y: cy };
    }
    let best = null;
    let area = 0;
    let ring = 0;
    for (const [ox, oy] of AROUND) { // nothing answers under the finger: the button nearby that it covers most
      const [dx, dy] = [Math.trunc(ox * RADIUS), Math.trunc(oy * RADIUS)];
      const r = Math.max(Math.abs(dx), Math.abs(dy));
      if (r > ring) {
        ring = r;
        if (best) break;
      }
      const near = button(at(cx + dx, cy + dy));
      if (!near || near.contains(under)) continue;
      const b = near.getBoundingClientRect();
      const w = Math.min(b.right, cx + RADIUS) - Math.max(b.left, cx - RADIUS);
      const h = Math.min(b.bottom, cy + RADIUS) - Math.max(b.top, cy - RADIUS);
      if (w > 0 && h > 0 && w * h > area) {
        area = w * h;
        best = { node: near, x: cx + dx, y: cy + dy };
      }
    }
    return best;
  };

  const send = (el, type, x, y, id) => {
    const init = { bubbles: true, cancelable: true, composed: true, view: window, clientX: x, clientY: y, button: 0, detail: type.startsWith('pointer') ? 0 : 1, pointerId: id, pointerType: 'touch', isPrimary: true };
    const e = new (type.startsWith('mouse') ? MouseEvent : PointerEvent)(type, init);
    mine.add(e);
    el?.dispatchEvent(e);
  };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  let id = 100;
  /** One finger: down, `hold` ms on the glass, up, and the click `late` ms after it, if the same button still answers there. */
  const tap = async (x, y, { hold = 0, late = 0 } = {}) => {
    const el = at(x, y);
    const n = ++id;
    send(el, 'pointerdown', x, y, n);
    await wait(hold);
    send(el?.isConnected ? el : at(x, y), 'pointerup', x, y, n);
    const first = target(x, y);
    await wait(late);
    const last = first && target(first.x, first.y);
    if (!last || last.node !== first.node || !first.node.isConnected) return;
    for (const type of ['mousedown', 'mouseup', 'click']) send(at(last.x, last.y), type, last.x, last.y, n);
  };

  /** A person presses a button: half of the time at its lower edge, where thumbs land, and up to 5 px beside it. Says whether it was beside. */
  window.__IPHONE__ = async (selector, seed) => {
    let v = seed;
    const rnd = () => ((v = (v * 48271) % 2147483647) / 2147483647);
    const el = document.querySelector(selector);
    const seen = () => {
      const r = el.getBoundingClientRect();
      return r.top >= 0 && r.bottom <= innerHeight && el.contains(at(r.left + r.width / 2, r.top + r.height / 2));
    };
    if (!seen()) {
      el.scrollIntoView({ block: 'center' });
      await wait(40);
    }
    const r = el.getBoundingClientRect();
    for (let i = 0; i < 60; i++) {
      const low = rnd() < 0.5;
      const x = r.left + (low ? 0.2 + 0.6 * rnd() : -0.02 + 1.04 * rnd()) * r.width;
      const y = low ? r.bottom - 4 + 9 * rnd() : r.top - 4 + (r.height + 8) * rnd();
      // the phone would take this finger for another button, or it is exactly half-way and the touch and the click differ
      if (target(x, y)?.node !== el || ![el, null].includes(button(at(x, y)))) continue;
      await tap(x, y, { hold: 30 + 60 * rnd(), late: rnd() < 0.3 ? 60 + 100 * rnd() : 0 });
      return x < r.left || x > r.right || y < r.top || y > r.bottom;
    }
    throw new Error(`no finger can reach ${selector}`);
  };
})();
