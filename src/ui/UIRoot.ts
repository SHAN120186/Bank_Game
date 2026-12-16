import type { GameContext } from '../core/GameContext';
import type { GameState } from '../core/GameStateManager';
import { isTextEntry } from '../core/input/KeyboardMouseSource';
import type { LocParams } from '../core/Loc';
import type { SafeAreaInsets } from '../core/platform';
import type { RegistryEntry } from '../core/Registry';
import type { Disposer } from '../core/types';

/**
 * DOM overlay above the game canvas. Two registries feed it:
 *
 *   screens      src/ui/screens/*.ts   full-screen pages and overlays (menu, pause, summary, ...)
 *   HUD widgets  src/ui/hud/*.ts       small in-game elements placed in anchor slots
 *
 * Everything is created lazily, lives in the DOM while hidden (the `hidden` attribute) and is
 * told when the language changes. All user-facing text goes through `ui.text()` / `ctx.loc.t()`.
 */

/** 'screen': a full page; 'overlay': stacks above the pages (dialogs, toasts, tutorials). */
export type UILayer = 'screen' | 'overlay';

export interface UIScreen {
  /** Root element of the screen. UIRoot adds it to the right layer and toggles `hidden`. */
  readonly element: HTMLElement;
  /** Shown (payload: the gameStateChanged payload or the argument of ui.show). */
  onShow?(payload?: unknown): void;
  onHide?(): void;
  /** Once per rendered frame while visible (real seconds). */
  update?(frameDt: number): void;
  /** Texts bound with ui.text() update themselves; implement this only for hand-made text. */
  onLanguageChanged?(): void;
  /** The cancel action (Esc / B) was pressed while this screen is on top. */
  onCancel?(): void;
  dispose?(): void;
}

export interface UIScreenDefinition extends RegistryEntry {
  /** Unique id. A later file may replace a built-in placeholder by reusing its id (priority 0 beats the placeholders' -100). */
  readonly id: string;
  /**
   * Game states in which the screen is shown automatically (and hidden when leaving them).
   * Omit for screens opened by hand with `ctx.ui.show(id)`.
   */
  readonly states?: readonly GameState[];
  /** Default 'screen'. */
  readonly layer?: UILayer;
  create(ctx: GameContext, ui: UIRoot): UIScreen;
}

/** 'routine' = BankRoutine, 'action' = ActionMode. */
export type HudMode = 'routine' | 'action';

export const HUD_ANCHORS = [
  'top-left',
  'top',
  'top-right',
  'left',
  'center',
  'right',
  'bottom-left',
  'bottom',
  'bottom-right',
  'full',
] as const;
/** Where a widget sits. 'full' covers the whole viewport (AR overlays, touch controls). */
export type HudAnchor = (typeof HUD_ANCHORS)[number];

export interface HudWidget {
  readonly element: HTMLElement;
  /** Once per rendered frame while visible (real seconds). Keep it allocation-free. */
  update?(frameDt: number): void;
  onShow?(): void;
  onHide?(): void;
  onLanguageChanged?(): void;
  dispose?(): void;
}

export interface HudWidgetDefinition extends RegistryEntry {
  readonly id: string;
  /** Modes in which the widget is shown. Default: both. */
  readonly modes?: readonly HudMode[];
  readonly anchor: HudAnchor;
  /** True: only visible while the AR visor is on. */
  readonly visorOnly?: boolean;
  /** Extra condition evaluated every frame (e.g. "touch device"). */
  readonly visibleWhen?: (ctx: GameContext) => boolean;
  create(ctx: GameContext, ui: UIRoot): HudWidget;
}

interface ScreenEntry {
  def: UIScreenDefinition;
  screen: UIScreen | null;
  open: boolean;
  /** Opened by a game state (as opposed to ui.show). */
  byState: boolean;
}

interface WidgetEntry {
  def: HudWidgetDefinition;
  widget: HudWidget | null;
  visible: boolean;
  failed: boolean;
}

interface TextBinding {
  el: HTMLElement;
  key: string;
  params: LocParams | undefined;
  attr: string | null;
  wasConnected: boolean;
}

const FOCUSABLE = 'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

export class UIRoot {
  /** Layers, bottom to top. */
  readonly hudLayer: HTMLElement;
  readonly screenLayer: HTMLElement;
  readonly overlayLayer: HTMLElement;
  private readonly slots = new Map<HudAnchor, HTMLElement>();
  private readonly screens = new Map<string, ScreenEntry>();
  private readonly widgets = new Map<string, WidgetEntry>();
  private readonly bindings = new Set<TextBinding>();
  private readonly disposers: Disposer[] = [];
  private openOrder: string[] = [];
  private hudForcedHidden = false;
  private started = false;
  private navLatch = 0;
  /** The top screen still waits for its initial focus (held back inside a frame, see mayFocus). */
  private pendingFocus = false;
  private sawInput = false;

  constructor(
    /** The overlay container (`#ui-root`). */
    readonly root: HTMLElement,
    private readonly ctx: GameContext,
  ) {
    root.classList.add('ft-ui');
    this.hudLayer = this.el('div', 'ft-hud');
    this.screenLayer = this.el('div', 'ft-layer ft-screens');
    this.overlayLayer = this.el('div', 'ft-layer ft-overlays');
    for (const anchor of HUD_ANCHORS) {
      const slot = this.el('div', `ft-hud-slot ft-hud-${anchor}`);
      this.slots.set(anchor, slot);
      this.hudLayer.append(slot);
    }
    root.append(this.hudLayer, this.screenLayer, this.overlayLayer);
  }

  // ---- lifecycle ---------------------------------------------------------------------------------

  /** Reads the registries and starts following game state, language and visor. */
  start(): void {
    if (this.started) return;
    this.started = true;
    const ctx = this.ctx;
    for (const def of ctx.registries.screens.all()) this.registerScreen(def);
    for (const def of ctx.registries.hudWidgets.all()) this.registerHudWidget(def);
    this.root.lang = ctx.loc.lang;
    this.applySafeArea(ctx.services.platform.safeArea);
    // For stylesheets: the device in the player's hands, the game state, the visor and the host,
    // as attributes of the UI root - `.ft-ui[data-device='touch'] .my-widget { ... }`.
    const data = this.root.dataset;
    data.device = ctx.input.lastDevice;
    data.platform = ctx.services.platform.id;
    data.visor = ctx.player.stats.isVisorActive ? 'on' : 'off';
    if (ctx.state.started) data.state = ctx.state.current;
    this.disposers.push(
      ctx.events.on('gameStateChanged', ({ to, payload }) => {
        data.state = to;
        this.applyState(to, payload);
      }),
      ctx.events.on('languageChanged', ({ lang }) => this.onLanguageChanged(lang)),
      ctx.events.on('safeAreaChanged', (insets) => this.applySafeArea(insets)),
      ctx.events.on('inputDeviceChanged', ({ device }) => {
        data.device = device;
      }),
      ctx.events.on('visorToggled', ({ active }) => {
        data.visor = active ? 'on' : 'off';
      }),
    );
    const onKey = (e: KeyboardEvent): void => this.onKeyDown(e);
    this.root.addEventListener('keydown', onKey);
    this.disposers.push(() => this.root.removeEventListener('keydown', onKey));
    // A held-back initial focus is given on the first key or pointer input anywhere on the page.
    const doc = this.root.ownerDocument;
    const onFirstInput = (): void => {
      this.sawInput = true;
      this.focusPending();
    };
    doc.addEventListener('keydown', onFirstInput, true);
    doc.addEventListener('pointerdown', onFirstInput, true);
    this.disposers.push(() => {
      doc.removeEventListener('keydown', onFirstInput, true);
      doc.removeEventListener('pointerdown', onFirstInput, true);
    });
    if (ctx.state.started) this.applyState(ctx.state.current, undefined);
  }

  /** Adds a screen at runtime (the registry is read automatically at start). */
  registerScreen(def: UIScreenDefinition): void {
    const old = this.screens.get(def.id);
    if (old) {
      if (old.open) this.hide(def.id);
      old.screen?.dispose?.();
      old.screen?.element.remove();
    }
    this.screens.set(def.id, { def, screen: null, open: false, byState: false });
  }

  /** Adds a HUD widget at runtime (the registry is read automatically at start). */
  registerHudWidget(def: HudWidgetDefinition): void {
    const old = this.widgets.get(def.id);
    if (old?.widget) {
      old.widget.dispose?.();
      old.widget.element.remove();
    }
    this.widgets.set(def.id, { def, widget: null, visible: false, failed: false });
  }

  // ---- screens -----------------------------------------------------------------------------------

  /** Opens a screen by id and returns it (null for an unknown id or a failing create()). */
  show(id: string, payload?: unknown): UIScreen | null {
    return this.open(id, payload, false);
  }

  hide(id: string): void {
    const entry = this.screens.get(id);
    if (!entry || !entry.open || !entry.screen) return;
    entry.open = false;
    entry.byState = false;
    entry.screen.element.hidden = true;
    this.openOrder = this.openOrder.filter((x) => x !== id);
    try {
      entry.screen.onHide?.();
    } catch (error) {
      console.error(`[UI] screen "${id}".onHide threw`, error);
    }
  }

  isOpen(id: string): boolean {
    return this.screens.get(id)?.open ?? false;
  }

  /** The live screen object (null until it has been shown once). */
  getScreen<T extends UIScreen = UIScreen>(id: string): T | null {
    return (this.screens.get(id)?.screen as T | undefined) ?? null;
  }

  /** Ids of the open screens, bottom to top. */
  get openScreens(): readonly string[] {
    return this.openOrder;
  }

  /**
   * True while a screen opened by hand (ui.show) is open - a settings page over the pause screen,
   * a dialog. While it is, the cancel key belongs to that screen and does not resume the game.
   */
  hasManualScreen(): boolean {
    for (let i = 0; i < this.openOrder.length; i++) {
      const entry = this.screens.get(this.openOrder[i] as string);
      if (entry && entry.open && !entry.byState) return true;
    }
    return false;
  }

  /** The topmost open screen id, or null. */
  get topScreen(): string | null {
    return this.openOrder[this.openOrder.length - 1] ?? null;
  }

  // ---- HUD ---------------------------------------------------------------------------------------

  /** HUD mode for the current game state; null when the HUD is hidden. */
  get hudMode(): HudMode | null {
    if (this.hudForcedHidden) return null;
    const state = this.ctx.state;
    const s = state.isPaused ? state.pausedFrom : state.current;
    if (s === 'ActionMode') return 'action';
    if (s === 'BankRoutine') return 'routine';
    return null;
  }

  /** Hides the whole HUD regardless of state (cut-scenes, photo mode). */
  setHudHidden(hidden: boolean): void {
    this.hudForcedHidden = hidden;
  }

  getHudWidget<T extends HudWidget = HudWidget>(id: string): T | null {
    return (this.widgets.get(id)?.widget as T | undefined) ?? null;
  }

  /** The element of an anchor slot (for code that wants to place something by hand). */
  slot(anchor: HudAnchor): HTMLElement {
    return this.slots.get(anchor) as HTMLElement;
  }

  // ---- per frame ---------------------------------------------------------------------------------

  update(frameDt: number): void {
    const ctx = this.ctx;
    const mode = this.hudMode;
    this.hudLayer.hidden = mode === null;
    this.hudLayer.classList.toggle('ft-hud-paused', ctx.state.isPaused);
    const visorOn = ctx.player.stats.isVisorActive;
    for (const entry of this.widgets.values()) {
      const def = entry.def;
      const want =
        mode !== null &&
        !entry.failed &&
        (def.modes === undefined || def.modes.includes(mode)) &&
        (!def.visorOnly || visorOn) &&
        (def.visibleWhen === undefined || def.visibleWhen(ctx));
      if (want !== entry.visible) this.setWidgetVisible(entry, want);
      if (entry.visible && entry.widget?.update) {
        try {
          entry.widget.update(frameDt);
        } catch (error) {
          entry.failed = true;
          console.error(`[UI] HUD widget "${def.id}".update threw; widget disabled`, error);
        }
      }
    }
    for (let i = 0; i < this.openOrder.length; i++) {
      const entry = this.screens.get(this.openOrder[i] as string);
      if (!entry?.screen?.update) continue;
      try {
        entry.screen.update(frameDt);
      } catch (error) {
        console.error(`[UI] screen "${entry.def.id}".update threw`, error);
      }
    }
    this.updateMenuNavigation();
  }

  // ---- DOM helpers -------------------------------------------------------------------------------

  /** Shorthand for ctx.loc.t(). */
  t(key: string, params?: LocParams): string {
    return this.ctx.loc.t(key, params);
  }

  /** Creates an element. `text` is plain text, never HTML. */
  el<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string, text?: string): HTMLElementTagNameMap[K] {
    const e = this.root.ownerDocument.createElement(tag);
    if (className) e.className = className;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  /**
   * Binds an element's text (or an attribute such as 'aria-label' / 'title') to a loc key. The text
   * follows language switches automatically. Call again to change the key or the params.
   */
  text<T extends HTMLElement>(el: T, key: string, params?: LocParams, attr: string | null = null): T {
    for (const b of this.bindings) {
      if (b.el === el && b.attr === attr) {
        b.key = key;
        b.params = params;
        this.applyBinding(b);
        return el;
      }
    }
    const binding: TextBinding = { el, key, params, attr, wasConnected: el.isConnected };
    this.bindings.add(binding);
    this.applyBinding(binding);
    return el;
  }

  /**
   * A localised button. Every click first unlocks audio (a click is a user gesture) and plays
   * 'ui.click'; hovering plays 'ui.hover'. The handler runs inside the click, so it may request
   * pointer lock or fullscreen (and must catch a refusal).
   */
  button(labelKey: string, onClick: (event: MouseEvent) => void, className = 'ft-btn'): HTMLButtonElement {
    const b = this.el('button', className);
    b.type = 'button';
    this.text(b, labelKey);
    b.addEventListener('click', (event) => {
      this.ctx.services.audio.unlock();
      this.sound('ui.click');
      this.ctx.services.platform.haptic('select');
      try {
        onClick(event);
      } catch (error) {
        console.error(`[UI] click handler of "${labelKey}" threw`, error);
      }
    });
    b.addEventListener('pointerenter', () => this.sound('ui.hover'));
    return b;
  }

  /** Plays a UI sound through the audio service ('ui.click', 'ui.hover', 'ui.back', 'ui.denied', ...). */
  sound(id: string): void {
    this.ctx.services.audio.play(id);
  }

  dispose(): void {
    for (const d of this.disposers) d();
    this.disposers.length = 0;
    for (const e of this.screens.values()) {
      e.screen?.dispose?.();
      e.screen?.element.remove();
    }
    for (const e of this.widgets.values()) {
      e.widget?.dispose?.();
      e.widget?.element.remove();
    }
    this.screens.clear();
    this.widgets.clear();
    this.bindings.clear();
    this.openOrder = [];
    this.hudLayer.remove();
    this.screenLayer.remove();
    this.overlayLayer.remove();
    this.started = false;
  }

  // ---- internals ---------------------------------------------------------------------------------

  private open(id: string, payload: unknown, byState: boolean): UIScreen | null {
    const entry = this.screens.get(id);
    if (!entry) {
      console.warn(`[UI] unknown screen "${id}"`);
      return null;
    }
    if (!entry.screen) {
      try {
        entry.screen = entry.def.create(this.ctx, this);
      } catch (error) {
        console.error(`[UI] screen "${id}".create threw`, error);
        return null;
      }
      entry.screen.element.hidden = true;
      entry.screen.element.dataset.screen = id;
      (entry.def.layer === 'overlay' ? this.overlayLayer : this.screenLayer).append(entry.screen.element);
    }
    const screen = entry.screen;
    entry.byState = byState;
    this.openOrder = this.openOrder.filter((x) => x !== id);
    this.openOrder.push(id);
    const wasOpen = entry.open;
    entry.open = true;
    screen.element.hidden = false;
    try {
      screen.onShow?.(payload);
    } catch (error) {
      console.error(`[UI] screen "${id}".onShow threw`, error);
    }
    if (!wasOpen) this.focusFirst(screen.element);
    return screen;
  }

  private applyState(to: GameState, payload: unknown): void {
    const simulating = this.ctx.state.isSimulating;
    for (const [id, entry] of this.screens) {
      const wanted = entry.def.states?.includes(to) ?? false;
      if (wanted && !entry.open) this.open(id, payload, true);
      else if (!wanted && entry.open && entry.byState) this.hide(id);
      // A full page opened by hand over a menu (settings) must not stay over the running game.
      // Overlays (tutorial hints, toasts) are meant to be shown during play and stay.
      else if (simulating && entry.open && !entry.byState && (entry.def.layer ?? 'screen') === 'screen') this.hide(id);
    }
    // Leaving the menus: give the keyboard back to the game.
    if (simulating) {
      const active = this.root.ownerDocument.activeElement as HTMLElement | null;
      if (active && this.root.contains(active)) active.blur();
    }
  }

  private setWidgetVisible(entry: WidgetEntry, visible: boolean): void {
    if (visible && !entry.widget) {
      try {
        entry.widget = entry.def.create(this.ctx, this);
      } catch (error) {
        entry.failed = true;
        console.error(`[UI] HUD widget "${entry.def.id}".create threw; widget disabled`, error);
        return;
      }
      entry.widget.element.dataset.widget = entry.def.id;
      (this.slots.get(entry.def.anchor) ?? this.slot('full')).append(entry.widget.element);
    }
    entry.visible = visible;
    const widget = entry.widget;
    if (!widget) return;
    widget.element.hidden = !visible;
    try {
      if (visible) widget.onShow?.();
      else widget.onHide?.();
    } catch (error) {
      console.error(`[UI] HUD widget "${entry.def.id}" show/hide hook threw`, error);
    }
  }

  private onLanguageChanged(lang: string): void {
    this.root.lang = lang;
    for (const b of this.bindings) {
      if (b.el.isConnected) b.wasConnected = true;
      else if (b.wasConnected) {
        this.bindings.delete(b); // the element was removed from the page for good
        continue;
      }
      this.applyBinding(b);
    }
    for (const e of this.screens.values()) e.screen?.onLanguageChanged?.();
    for (const e of this.widgets.values()) e.widget?.onLanguageChanged?.();
  }

  /**
   * Platform insets (a host's header, a notch) as CSS variables on the UI root; base.css adds
   * them to the padding of the HUD and of every screen (`--ft-pad-top` and friends).
   */
  private applySafeArea(insets: Readonly<SafeAreaInsets>): void {
    const px = (v: number): string => `${Number.isFinite(v) && v > 0 ? Math.round(v) : 0}px`;
    const style = this.root.style;
    style.setProperty('--ft-inset-top', px(insets.top));
    style.setProperty('--ft-inset-right', px(insets.right));
    style.setProperty('--ft-inset-bottom', px(insets.bottom));
    style.setProperty('--ft-inset-left', px(insets.left));
  }

  private applyBinding(b: TextBinding): void {
    const value = this.ctx.loc.t(b.key, b.params);
    if (b.attr) b.el.setAttribute(b.attr, value);
    else b.el.textContent = value;
  }

  private topElement(): HTMLElement | null {
    const id = this.topScreen;
    return id ? (this.screens.get(id)?.screen?.element ?? null) : null;
  }

  private focusFirst(container: HTMLElement): void {
    const target = container.querySelector<HTMLElement>('[data-autofocus]') ?? container.querySelector<HTMLElement>(FOCUSABLE);
    if (!this.mayFocus()) {
      // Focus later, on the first key or gamepad input (see updateMenuNavigation / onKeyDown).
      this.pendingFocus = true;
      return;
    }
    this.pendingFocus = false;
    try {
      target?.focus({ preventScroll: true });
    } catch {
      /* focus is a nicety */
    }
  }

  /**
   * Inside a cross-origin frame a browser may log an error (it does not throw) when a script moves
   * the focus before the user has interacted with the frame. There the first focus waits for input.
   */
  private mayFocus(): boolean {
    const win = this.root.ownerDocument.defaultView;
    if (!win) return true;
    let framed = false;
    try {
      framed = win.top !== win.self;
    } catch {
      framed = true;
    }
    if (!framed) return true;
    const activation = (win.navigator as Navigator & { userActivation?: { hasBeenActive: boolean } }).userActivation;
    return activation ? activation.hasBeenActive : this.sawInput;
  }

  /** Gives the top screen its initial focus if it was held back by mayFocus(). */
  private focusPending(): void {
    if (!this.pendingFocus) return;
    const top = this.topElement();
    if (!top) {
      this.pendingFocus = false;
      return;
    }
    const active = this.root.ownerDocument.activeElement as HTMLElement | null;
    if (active && top.contains(active)) {
      this.pendingFocus = false;
      return;
    }
    this.focusFirst(top);
  }

  private moveFocus(step: number): void {
    const top = this.topElement();
    if (!top) return;
    const items = Array.from(top.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((e) => e.offsetParent !== null || e === top.ownerDocument.activeElement);
    if (items.length === 0) return;
    const current = items.indexOf(top.ownerDocument.activeElement as HTMLElement);
    const next = current < 0 ? (step > 0 ? 0 : items.length - 1) : (current + step + items.length) % items.length;
    items[next]?.focus({ preventScroll: true });
  }

  /** Arrow keys move the focus inside the top screen (Enter/Space activate natively). */
  private onKeyDown(e: KeyboardEvent): void {
    if (!this.topElement()) return;
    // Sliders, selects and text fields keep their own arrow keys.
    if (isTextEntry(e.target)) return;
    if (e.code === 'ArrowDown' || e.code === 'ArrowRight') {
      this.moveFocus(1);
      e.preventDefault();
    } else if (e.code === 'ArrowUp' || e.code === 'ArrowLeft') {
      this.moveFocus(-1);
      e.preventDefault();
    }
  }

  /** Gamepad: stick moves the focus, confirm clicks, cancel goes to the screen's onCancel. */
  private updateMenuNavigation(): void {
    const top = this.topScreen;
    if (!top || this.ctx.state.isSimulating) return;
    const input = this.ctx.input;
    const screen = this.screens.get(top)?.screen;
    if (input.consumePress('cancel', 0)) {
      if (screen?.onCancel) this.sound('ui.back');
      try {
        screen?.onCancel?.();
      } catch (error) {
        console.error(`[UI] screen "${top}".onCancel threw`, error);
      }
    }
    if (input.lastDevice !== 'gamepad') return;
    if (this.pendingFocus) {
      this.sawInput = true;
      this.focusPending();
    }
    const m = input.move;
    const dir = m.y > 0.6 || m.x < -0.6 ? -1 : m.y < -0.6 || m.x > 0.6 ? 1 : 0;
    if (dir !== this.navLatch) {
      this.navLatch = dir;
      if (dir !== 0) this.moveFocus(dir);
    }
    if (input.consumePress('confirm', 0)) {
      const active = this.root.ownerDocument.activeElement as HTMLElement | null;
      if (active && this.root.contains(active)) active.click();
    }
  }
}
