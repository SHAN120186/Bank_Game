// What is wrong with the layout of the screen that is shown now. Runs inside the page.
function audit() {
  const bad = [];
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const panel = document.querySelector('.panel');
  const pr = panel.getBoundingClientRect();
  const name = (el) => (el.getAttribute('data-test') || el.className || el.tagName).toString().slice(0, 40);
  if (document.documentElement.scrollWidth > vw + 1) bad.push('page scrolls sideways');
  if (panel.scrollWidth > panel.clientWidth + 1) bad.push('panel scrolls sideways');
  const main = panel.querySelector('.btn.primary');
  if (main) {
    const r = main.getBoundingClientRect();
    if (r.bottom > Math.min(vh, pr.bottom) + 1 || r.top < pr.top - 1) bad.push(`main button out of sight: ${name(main)}`);
  }
  const spills = (el) => {
    const frame = getComputedStyle(el, '::after');
    if (frame.position !== 'absolute' || frame.content !== '""') return el.scrollWidth > el.clientWidth + 2;
    // a key with the empty frame that catches fingers in the gap: the frame sticks out on purpose, the words must not
    const words = document.createRange();
    words.selectNodeContents(el);
    const [w, r] = [words.getBoundingClientRect(), el.getBoundingClientRect()];
    return w.right > r.right + 1 || w.left < r.left - 1;
  };
  for (const el of panel.querySelectorAll('button, .bubble, .val, .rule, .source, .field, td, .toast')) {
    const r = el.getBoundingClientRect();
    if (!r.width) continue;
    if (r.right > vw + 1 || r.left < -1) bad.push(`sticks out: ${name(el)}`);
    if (el.tagName !== 'SPAN' && spills(el)) bad.push(`text does not fit: ${name(el)}`);
  }
  for (const el of panel.querySelectorAll('button:not([disabled]):not(.tray-item)')) {
    const r = el.getBoundingClientRect();
    if (!r.width) continue; // hidden
    if (r.width < 40 || r.height < 36) bad.push(`small target ${Math.round(r.width)}x${Math.round(r.height)}: ${name(el)}`);
  }
  // the bar at the bottom floats over the list: what matters must not hide behind it
  const dock = panel.querySelector('.actions.dock');
  const floor = Math.min(vh, pr.bottom, dock ? dock.getBoundingClientRect().top : Infinity);
  const first = dock && dock.classList.contains('ask') ? null : panel.querySelector('.cat');
  if (first && first.getBoundingClientRect().bottom > floor + 1) bad.push('the first row of the shop hides behind the button');
  const replay = panel.querySelector('.replay');
  if (replay) {
    const r = replay.getBoundingClientRect();
    if (r.bottom > floor + 1 || r.top < pr.top - 1) bad.push(`the replay is out of sight (${Math.round(r.top)}..${Math.round(r.bottom)} of ${Math.round(floor)})`);
  }
  const client = panel.querySelector('.client');
  if (client) for (const el of client.querySelectorAll('.ticket, .bubble, .btn')) {
    const r = el.getBoundingClientRect();
    if (r.width && r.right > client.getBoundingClientRect().right + 1) bad.push(`sticks out of the client's column: ${name(el)}`);
  }
  if (client && (client.getBoundingClientRect().top < pr.top - 1 || client.getBoundingClientRect().bottom > pr.bottom + 1)) bad.push('the client is out of sight');
  // no word, sum or date is cut between two letters at the end of a line
  const texts = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
  for (let t = texts.nextNode(); t; t = texts.nextNode()) {
    if (!t.parentElement.getClientRects().length) continue;
    for (const m of t.data.matchAll(/[^\s\u00ad\u2010\u2011—–/-]+/g)) {
      if (m[0].length < 3) continue;
      const range = document.createRange();
      range.setStart(t, m.index + (t.data[m.index - 1] === '\u00ad' ? 1 : 0)); // Chrome counts the hyphen itself to the second half
      range.setEnd(t, m.index + m[0].length);
      if (new Set([...range.getClientRects()].filter((r) => r.width > 1).map((r) => Math.round(r.top / 6))).size > 1) bad.push(`the word is cut: ${m[0]}`);
    }
  }
  const top = document.querySelector('.topbar').getBoundingClientRect();
  if (top.height > 62) bad.push(`top bar is ${Math.round(top.height)} px high`);
  return { bad: [...new Set(bad)], scroll: Math.max(0, panel.scrollHeight - panel.clientHeight), hall: Math.round(document.querySelector('.hall-wrap').getBoundingClientRect().height) };
}

module.exports = { audit };
