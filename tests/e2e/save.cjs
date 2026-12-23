// A hand-made save of the morning of a given day, in the game's own format (see src/game/state.ts).
const KEY = 'bank-teller-save-v1';

/** Runs in the page before the game starts; a save that is already there is left alone. */
function put([key, day, seed]) {
  if (localStorage.getItem(key)) return;
  const body = JSON.stringify({ version: 1, seed, day, stars: 3, fund: 900000, xp: 0, level: 2, rank: 'intern', terminalFixed: day > 2, passwordChanged: true, visorFound: true, followUps: [], outcomes: [], rulesSeen: [], examScore: null, history: [], muted: true, calm: false, closedDay: day - 1 });
  let h = 0;
  for (let i = 0; i < body.length; i++) h = (Math.imul(h, 31) + body.charCodeAt(i)) | 0;
  localStorage.setItem(key, JSON.stringify({ v: 1, c: h, body }));
}

const startAt = (ctx, day, seed) => ctx.addInitScript(put, [KEY, day, seed]);
module.exports = { startAt, put, KEY };
