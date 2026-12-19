import { DENOM_COLOR, fmt, type Denom } from '../game/money';
import type { Face } from '../game/types';
import { h, svg } from './dom';

const SKIN = ['#f1d2b4', '#e2b48e', '#c99470', '#a8775a'];
const HAIR = ['#1f1a17', '#4a3324', '#7a5636', '#a7a29b'];

/** Procedural portrait. Stable traits: head shape, brows, ears, mole. Changeable: hair, beard, glasses. */
export function faceSvg(f: Face, size = 64, extraClass = ''): HTMLSpanElement {
  const skin = SKIN[f.skin] ?? SKIN[0];
  const hair = HAIR[f.hairColor] ?? HAIR[0];
  const ear = f.ears ? 9 : 5.5;
  let head = '';
  if (f.shape === 0) head = `<circle cx="50" cy="54" r="27" fill="${skin}"/>`;
  else if (f.shape === 1) head = `<ellipse cx="50" cy="54" rx="23" ry="30" fill="${skin}"/>`;
  else head = `<rect x="24" y="27" width="52" height="56" rx="12" fill="${skin}"/>`;
  const ears = `<ellipse cx="${f.shape === 1 ? 26 : 23}" cy="56" rx="${ear * 0.6}" ry="${ear}" fill="${skin}" stroke="#00000022"/><ellipse cx="${f.shape === 1 ? 74 : 77}" cy="56" rx="${ear * 0.6}" ry="${ear}" fill="${skin}" stroke="#00000022"/>`;
  let brows = '';
  if (f.brows === 0) brows = `<path d="M36 45 h11 M53 45 h11" stroke="${hair}" stroke-width="1.6" stroke-linecap="round"/>`;
  else if (f.brows === 1) brows = `<path d="M35 45 h13 M52 45 h13" stroke="${hair}" stroke-width="4.2" stroke-linecap="round"/>`;
  else brows = `<path d="M35 47 q6 -6 12 0 M53 47 q6 -6 12 0" stroke="${hair}" stroke-width="2.4" fill="none" stroke-linecap="round"/>`;
  const eyes = `<circle cx="42" cy="53" r="2.6" fill="#2a2622"/><circle cx="58" cy="53" r="2.6" fill="#2a2622"/>`;
  const mouth = `<path d="M44 69 q6 4 12 0" stroke="#7a3b2e" stroke-width="2" fill="none" stroke-linecap="round"/>`;
  const nose = `<path d="M50 56 l-2 7 h4" stroke="#00000033" stroke-width="1.5" fill="none"/>`;
  const mole = f.mole === 1 ? `<circle cx="37" cy="64" r="2.1" fill="#5a3a2a"/>` : f.mole === 2 ? `<circle cx="63" cy="64" r="2.1" fill="#5a3a2a"/>` : '';
  let hairSvg = '';
  if (f.female) {
    if (f.hair === 3) hairSvg = `<path d="M18 60 q0 -42 32 -42 q32 0 32 42 l-6 26 h-52 z" fill="#c8643b" opacity=".92"/><path d="M28 40 q22 -16 44 0" stroke="#e2a93b" stroke-width="3" fill="none"/>`;
    else if (f.hair === 2) hairSvg = `<path d="M22 58 q-2 -34 28 -34 q30 0 28 34 l2 26 h-8 l-2 -34 q-20 -10 -40 0 l-2 34 h-8 z" fill="${hair}"/>`;
    else if (f.hair === 1) hairSvg = `<path d="M23 50 q2 -26 27 -26 q25 0 27 26 q-14 -12 -27 -10 q-13 -2 -27 10 z" fill="${hair}"/><circle cx="50" cy="22" r="8" fill="${hair}"/>`;
    else hairSvg = `<path d="M23 52 q2 -28 27 -28 q25 0 27 28 q-6 -14 -27 -14 q-21 0 -27 14 z" fill="${hair}"/><path d="M24 52 l-3 22 h7 z M76 52 l3 22 h-7 z" fill="${hair}"/>`;
  } else {
    if (f.hair === 0) hairSvg = `<path d="M24 48 q2 -24 26 -24 q24 0 26 24 q-8 -10 -26 -10 q-18 0 -26 10 z" fill="${hair}"/>`;
    else if (f.hair === 1) hairSvg = `<path d="M24 46 q4 -22 28 -22 q22 0 24 22 l-6 -8 q-16 -2 -30 0 z" fill="${hair}"/>`;
    else if (f.hair === 2) hairSvg = `<path d="M23 50 q0 -28 27 -28 q27 0 27 28 q-6 -6 -10 -16 q-17 4 -34 0 q-4 10 -10 16 z" fill="${hair}"/>`;
    else hairSvg = `<path d="M30 30 q20 -14 40 0 q-20 -4 -40 0 z" fill="${hair}"/><path d="M27 33 h46 v6 h-46 z" fill="#2f4f6f"/><path d="M27 33 q23 -16 46 0" fill="#3d6a8f"/>`;
  }
  const beard = f.beard ? `<path d="M30 64 q4 22 20 22 q16 0 20 -22 q-6 8 -20 8 q-14 0 -20 -8 z" fill="${hair}" opacity=".9"/>` : '';
  const glasses = f.glasses ? `<g stroke="#2a2622" stroke-width="1.6" fill="#ffffff22"><circle cx="42" cy="53" r="7"/><circle cx="58" cy="53" r="7"/><path d="M49 53 h2"/></g>` : '';
  const wrinkles = f.age === 2 ? `<path d="M33 60 q3 2 0 4 M67 60 q-3 2 0 4" stroke="#00000030" stroke-width="1.2" fill="none"/>` : '';
  return svg(`<svg class="face ${extraClass}" viewBox="0 0 100 100" width="${size}" height="${size}" aria-hidden="true">${ears}${head}${hairSvg}${brows}${eyes}${nose}${mouth}${mole}${wrinkles}${beard}${glasses}</svg>`);
}

/** Stylised banknote — deliberately not a copy of any real note. */
export function noteEl(d: number, usd = false, cls = ''): HTMLElement {
  const color = usd ? '#5f7f5a' : (DENOM_COLOR[d as Denom] ?? '#777');
  const el = h(`div.note${cls ? `.${cls}` : ''}` as 'div', { style: `--nc:${color}` }, h('span.note-v', {}, usd ? `${d} $` : fmt(d)), h('span.note-c', {}, usd ? 'USD' : 'сум'));
  return el;
}

export function glassesIcon(size = 22): HTMLSpanElement {
  return svg(`<svg viewBox="0 0 32 20" width="${size}" height="${Math.round(size * 0.62)}" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2.2"><rect x="2" y="4" width="11" height="10" rx="4"/><rect x="19" y="4" width="11" height="10" rx="4"/><path d="M13 8 q3 -2 6 0"/></g></svg>`);
}

export function starRow(n: number, max = 5): HTMLElement {
  const wrap = h('span.stars', { 'aria-label': `${n} из ${max}` });
  for (let i = 1; i <= max; i++) {
    const full = n >= i;
    const half = !full && n >= i - 0.5;
    wrap.append(h(`span.star${full ? '.on' : half ? '.half' : ''}` as 'span', {}, '★'));
  }
  return wrap;
}
