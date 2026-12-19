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
