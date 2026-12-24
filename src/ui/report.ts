// Playtest dialogs: the tester's report (copy / download / clear) and a quick "what's unclear" note.
import { summarize, type PlayLog } from '../game/playlog';
import { button, confirmButton, h } from './dom';

export function modalOpen(): boolean {
  return !!document.querySelector('.modal');
}

/** A double tap on the button that opens or closes a dialog: its second half presses nothing. */
const DOUBLE_TAP_MS = 400;

interface ModalOpts {
  /** at the top of the screen, where the phone's keyboard does not cover it */
  high?: boolean;
  /** a tap beside the box and Escape close it only while this says yes */
  mayClose?: () => boolean;
}

function modal(o: ModalOpts, ...children: HTMLElement[]): { close: () => void } {
  const app = document.getElementById('app');
  const box = h('div.modal-box', { role: 'dialog', 'aria-modal': 'true', tabindex: '-1' }, ...children);
  const veil = h(`div.modal${o.high ? '.high' : ''}` as 'div', {}, box);
  const close = (): void => {
    // the empty veil stays for a moment: the finger that closes the dialog must not press the game under it
    veil.className = 'modal-gone';
    veil.replaceChildren();
    window.setTimeout(() => {
      veil.remove();
      window.scrollTo(0, 0); // the phone's keyboard has gone by now, and may have left the page shifted
    }, DOUBLE_TAP_MS);
    app?.removeAttribute('inert');
    window.removeEventListener('keydown', keys, true);
  };
  const leave = (): void => {
    if (o.mayClose?.() ?? true) close();
  };
  const keys = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      leave();
    }
    // keep game hotkeys (digits, Enter, V) away from the text field
    else if (e.target instanceof HTMLTextAreaElement) e.stopPropagation();
  };
  const openedAt = performance.now();
  let downAt = -Infinity;
  for (const type of ['pointerdown', 'pointerup', 'click'] as const) {
    veil.addEventListener(
      type,
      (e) => {
        if (!e.isTrusted || (type === 'click' && (e as MouseEvent).detail === 0)) return; // a script or a key
        if (type === 'pointerdown') downAt = performance.now();
        if (downAt - openedAt >= DOUBLE_TAP_MS) return;
        e.stopImmediatePropagation();
        if (type === 'click') e.preventDefault();
      },
      true,
    );
  }
  // text selected with the mouse may end outside the box: only a press that began beside it closes the dialog
  let beside = false;
  veil.addEventListener('pointerdown', (e) => (beside = e.target === veil));
  veil.addEventListener('click', (e) => {
    if (e.target === veil && beside) leave();
  });
  window.addEventListener('keydown', keys, true);
  app?.setAttribute('inert', ''); // the game behind hears neither taps nor Tab
  document.body.append(veil);
  box.focus();
  return { close };
}

async function copyText(text: string, area: HTMLTextAreaElement): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    area.focus();
    area.select();
    try {
      return document.execCommand('copy');
    } catch {
      return false;
    }
  }
}

export function openReport(log: PlayLog, onClear: () => void): void {
  if (modalOpen()) return;
  const text = summarize(log);
  const area = h('textarea.report-text', { readonly: true, 'data-test': 'report-text' }) as HTMLTextAreaElement;
  area.value = text;
  const status = h('p.muted', {}, 'Здесь ход игры, время по шагам и твои заметки. Имени игра не спрашивает и сама ничего не отправляет.');
  // two taps instead of window.confirm: confirm() is blocked when the game runs inside a sandboxed frame
  const clearBtn = confirmButton('Новый игрок: стереть отчёт и сохранение', 'Точно стереть? Отчёт уже отправлен? Нажми ещё раз', () => {
    close();
    onClear();
  }, 'ghosty', { 'data-test': 'report-clear' });
  const { close } = modal(
    {},
    h('div.kicker', {}, 'Для разработчиков'),
    h('h2', {}, 'Отчёт о прохождении'),
    h('p', {}, 'Скопируй текст или скачай файл и пришли тому, кто дал игру.'),
    area,
    status,
    h(
      'div.actions.col',
      {},
      button('Скопировать текст', () => {
        void copyText(text, area).then((ok) => status.replaceChildren(ok ? 'Скопировано — вставь в чат.' : 'Не получилось — выдели текст вручную и скопируй.'));
      }, 'primary', { 'data-test': 'report-copy' }),
      button('Скачать файлом', () => {
        // not a text type: a phone would offer to open the report in place of the game. The mark in front tells every editor how to read Russian letters
        const a = h('a', { href: URL.createObjectURL(new Blob(['\ufeff', text], { type: 'application/octet-stream' })), download: 'kassa-otchet.txt' });
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000); // an iPhone asks first, and the file must still be there after the answer
        status.replaceChildren('Если файл не появился — нажми «Скопировать текст».');
      }, '', { 'data-test': 'report-download' }),
      button('Закрыть', () => close(), 'ghosty', { 'data-test': 'report-close' }),
      clearBtn,
    ),
  );
}

export function openNote(where: string, onSave: (text: string) => void, onReport: () => void): void {
  if (modalOpen()) return;
  const area = h('textarea.note-text', { rows: 3, maxlength: 500, placeholder: 'Например: не понимаю, что нажимать', 'data-test': 'note-text' }) as HTMLTextAreaElement;
  const written = (): string => area.value.trim();
  const { close } = modal(
    { high: true, mayClose: () => !written() },
    h('div.kicker', {}, `Заметка · ${where}`),
    h('h2', {}, 'Что здесь непонятно или мешает?'),
    area,
    h(
      'div.actions',
      {},
      button('Отмена', () => close(), 'ghosty', { 'data-test': 'note-cancel' }),
      button('Сохранить', () => {
        if (written()) onSave(written());
        close();
      }, 'primary', { 'data-test': 'note-save' }),
    ),
    h('p.muted', {}, 'Пиши как есть, одной фразой. Заметка попадёт в отчёт вместе с моментом игры. Пока окно открыто, игра на паузе.'),
    button('Открыть отчёт о прохождении', () => {
      if (written()) onSave(written());
      close();
      onReport();
    }, 'small ghosty', { 'data-test': 'note-report' }),
  );
  area.focus(); // inside the tap itself: an iPhone brings up its keyboard only then
}
