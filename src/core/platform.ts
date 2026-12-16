import { detectTouchDevice } from './Input';

/**
 * The host the game runs in: a plain browser tab by default, a messenger's embedded web view or
 * another shell when a platform module replaces the service (`ctx.services.platform`).
 *
 * A platform module lives in its own folder and wires itself from a plugin:
 *
 *   // src/platform/my-host.plugin.ts
 *   export default {
 *     id: 'my-host',
 *     order: -100,                               // before the modules that read the platform
 *     install(ctx) {
 *       if (!insideMyHost(window)) return;       // elsewhere: do nothing, load nothing
 *       ctx.services.provide('platform', new MyHostPlatform(ctx));
 *     },
 *     async prepare(ctx) {                       // before the first screen (see GamePlugin.prepare)
 *       const cloud = await readCloudCopy();
 *       if (cloud) ctx.game.adoptSave(cloud);
 *     },
 *   } satisfies GamePlugin;
 *
 * What the game does with it:
 *   - `ready()` is called once, right after the first screen is on (Game.boot);
 *   - `safeArea` is turned into the CSS variables `--ft-inset-top/right/bottom/left` on the UI root
 *     (at UI start and on every `safeAreaChanged` event) - HUD and screens pad themselves with them;
 *   - `haptic()` is called for hits taken and landed, knock-outs, cleared floors and button presses,
 *     and `setHapticsEnabled()` follows the `haptics` setting;
 *   - `displayName` is the suggested name of the leaderboard (`leaderboard.suggestedName`);
 *   - `isTouchPrimary` makes touch the starting input device.
 * What a platform does with the game: `ctx.game.setAppActive(false)` when the host hides or
 * deactivates the app (the game pauses itself), `ctx.game.back()` for the host's back button,
 * `ctx.save.addMirror()` / `ctx.game.adoptSave()` for a cloud copy of the save.
 */
export interface SafeAreaInsets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export const HAPTIC_KINDS = ['select', 'light', 'medium', 'heavy', 'success', 'warning', 'error'] as const;
/** 'select': a UI tick; 'light' | 'medium' | 'heavy': impacts; 'success' | 'warning' | 'error': notifications. */
export type HapticKind = (typeof HAPTIC_KINDS)[number];

export interface IPlatform {
  /** 'web' for the default; a platform module names itself ('telegram', ...). */
  readonly id: string;
  /** The player's name on this platform, or null when the host does not tell. */
  readonly displayName: string | null;
  /** True when a finger is the main pointer (phones, tablets). */
  readonly isTouchPrimary: boolean;
  /** Parts of the viewport covered by the host or the device (CSS pixels). Publish `safeAreaChanged` when they change. */
  readonly safeArea: Readonly<SafeAreaInsets>;
  /** The first screen is on: tell the host the app is ready (called once by the game). */
  ready(): void;
  /** A short vibration. Must be silent while haptics are disabled and where the device cannot vibrate. */
  haptic(kind: HapticKind): void;
  /** Follows the `haptics` setting (the game calls it at boot and whenever the setting changes). */
  setHapticsEnabled(enabled: boolean): void;
  dispose?(): void;
}

/** Vibration lengths of the plain-web implementation, milliseconds. */
const VIBRATION_MS: Readonly<Record<HapticKind, number | number[]>> = {
  select: 8,
  light: 12,
  medium: 22,
  heavy: 38,
  success: [14, 50, 22],
  warning: [22, 60, 22],
  error: [34, 50, 34, 50, 34],
};

type ActivationNavigator = Navigator & { userActivation?: { hasBeenActive: boolean } };

/**
 * The default platform: a browser tab (and, with `win` null, a headless game where every member is
 * a harmless no-op). No name, no insets beyond what CSS `env(safe-area-inset-*)` reports, and the
 * Vibration API for haptics - only on touch devices and only once the player has touched the page
 * (before that a browser refuses the call and reports it).
 */
export class WebPlatform implements IPlatform {
  readonly id: string = 'web';
  readonly displayName: string | null = null;
  readonly isTouchPrimary: boolean;
  readonly safeArea: Readonly<SafeAreaInsets> = { top: 0, right: 0, bottom: 0, left: 0 };
  private hapticsEnabled = true;

  constructor(private readonly win: (Window & typeof globalThis) | null = null) {
    this.isTouchPrimary = detectTouchDevice(win);
  }

  ready(): void {
    /* a browser tab needs no signal */
  }

  haptic(kind: HapticKind): void {
    if (!this.hapticsEnabled || !this.isTouchPrimary || !this.win) return;
    try {
      const nav = this.win.navigator as ActivationNavigator;
      if (typeof nav.vibrate !== 'function') return;
      if (nav.userActivation && !nav.userActivation.hasBeenActive) return;
      nav.vibrate(VIBRATION_MS[kind]);
    } catch {
      /* vibration is a nicety */
    }
  }

  setHapticsEnabled(enabled: boolean): void {
    this.hapticsEnabled = enabled;
  }
}
