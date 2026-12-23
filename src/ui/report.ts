// Playtest dialogs: the tester's report (copy / download / clear) and a quick "what's unclear" note.
import { summarize, type PlayLog } from '../game/playlog';
import { button, h } from './dom';

function modal(...children: HTMLElement[]): { close: () => void; box: HTMLElement } {
  const box = h('div.modal-box', { role: 'dialog', 'aria-modal': 'true' }, ...children);
  const veil = h('div.modal', {}, box);
  const close = (): void => {
    veil.remove();
    window.removeEventListener('keydown', esc, true);
  };
  const esc = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
    // keep game hotkeys (digits, Enter, V) away from the text field
    else if (e.target instanceof HTMLTextAreaElement) e.stopPropagation();
  };
  veil.addEventListener('click', (e) => {
    if (e.target === veil) close();
  });
  window.addEventListener('keydown', esc, true);
  document.body.append(veil);
  return { close, box };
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
  const text = summarize(log);
  const area = h('textarea.report-text', { readonly: true, rows: 12, 'data-test': 'report-text' }) as HTMLTextAreaElement;
  area.value = text;
  const status = h('p.muted', {}, 'Только игровые факты и время: имён и личных данных здесь нет. Ничего не отправляется само.');
  // two taps instead of window.confirm: confirm() is blocked when the game runs inside a sandboxed frame
  let armed = false;
  const clearBtn = button('Новый игрок: стереть отчёт и сохранение', () => {
    if (!armed) {
      armed = true;
      clearBtn.textContent = 'Точно стереть? Отчёт уже прислан? Нажми ещё раз';
      clearBtn.classList.add('danger');
      setTimeout(() => {
        armed = false;
        clearBtn.textContent = 'Новый игрок: стереть отчёт и сохранение';
        clearBtn.classList.remove('danger');
      }, 4000);
      return;
    }
    close();
    onClear();
  }, 'ghosty', { 'data-test': 'report-clear' });
  const { close } = modal(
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
        const a = h('a', { href: URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' })), download: 'kassa-otchet.txt' });
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        status.replaceChildren('Если файл не появился (так бывает, когда игра открыта по ссылке) — нажми «Скопировать текст».');
      }, '', { 'data-test': 'report-download' }),
      clearBtn,
      button('Закрыть', () => close(), 'ghosty', { 'data-test': 'report-close' }),
    ),
  );
}

export function openNote(where: string, onSave: (text: string) => void): void {
  const area = h('textarea.note-text', { rows: 4, maxlength: 500, placeholder: 'Например: не понял, где на паспорте срок действия', 'data-test': 'note-text' }) as HTMLTextAreaElement;
  const { close } = modal(
    h('div.kicker', {}, `Заметка · ${where}`),
    h('h2', {}, 'Что здесь непонятно или мешает?'),
    h('p.muted', {}, 'Пиши как есть, одной фразой. Заметка попадёт в отчёт вместе с моментом игры. Пока окно открыто, игра на паузе.'),
    area,
    h(
      'div.actions',
      {},
      button('Сохранить', () => {
        const t = area.value.trim();
        if (t) onSave(t.slice(0, 500));
        close();
      }, 'primary', { 'data-test': 'note-save' }),
      button('Отмена', () => close(), 'ghosty'),
    ),
  );
  setTimeout(() => area.focus(), 30);
}
