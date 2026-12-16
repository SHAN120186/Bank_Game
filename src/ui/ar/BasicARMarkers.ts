import * as THREE from 'three';
import type { GameContext } from '../../core/GameContext';
import type { ARMarkerHandle, ARMarkerSpec, ARMarkerState, IARMarkers } from '../../core/services';
import type { Disposer, Vec3 } from '../../core/types';
import type { UIRoot } from '../UIRoot';

interface Marker extends ARMarkerState {
  id: number;
  spec: ARMarkerSpec;
  /** What the owner asked for with setVisible(). */
  shown: boolean;
  /** On screen this frame. */
  visible: boolean;
  position: Vec3;
  el: HTMLElement | null;
  label: HTMLElement | null;
  level: HTMLElement | null;
  bar: HTMLElement | null;
  barFill: HTMLElement | null;
  dirty: boolean;
  lastTransform: string;
}

/**
 * Plain AR marker layer: DOM labels projected over the 3D view. For enemies it shows the name,
 * the level ("Lv 3") and a health bar; for everything else a diamond and the label. arOnly
 * markers are visible only while the visor is on (setVisorActive, driven by the visor system).
 *
 * This is the placeholder for the real AR layer: a later module replaces it with
 * ctx.services.provide('arMarkers', ...). Elements are created the first time a marker is
 * actually on screen, and a marker's DOM is only touched when something it shows changed.
 */
export class BasicARMarkers implements IARMarkers {
  private readonly layer: HTMLElement;
  private readonly markers = new Map<number, Marker>();
  private cache: Marker[] | null = null;
  private nextId = 1;
  private visorActive = false;
  private width = 0;
  private height = 0;
  private readonly v = new THREE.Vector3();
  private readonly disposers: Disposer[] = [];

  constructor(
    private readonly ctx: GameContext,
    private readonly ui: UIRoot,
  ) {
    this.layer = ui.el('div', 'ft-ar-layer');
    this.layer.setAttribute('aria-hidden', 'true');
    // Under the HUD widgets, above the canvas.
    ui.hudLayer.prepend(this.layer);
    this.visorActive = ctx.player.stats.isVisorActive;
    this.disposers.push(
      ctx.events.on('viewportResized', () => {
        this.width = 0;
      }),
      ctx.events.on('languageChanged', () => {
        for (const m of this.markers.values()) m.dirty = true;
      }),
    );
  }

  add(spec: ARMarkerSpec): ARMarkerHandle {
    const id = this.nextId++;
    const marker: Marker = {
      id,
      spec: { ...spec },
      shown: true,
      visible: false,
      position: { x: 0, y: 0, z: 0 },
      el: null,
      label: null,
      level: null,
      bar: null,
      barFill: null,
      dirty: true,
      lastTransform: '',
    };
    this.markers.set(id, marker);
    this.cache = null;
    this.resolve(marker);
    return {
      id,
      update: (patch) => {
        Object.assign(marker.spec, patch);
        marker.dirty = true;
      },
      setVisible: (visible) => {
        marker.shown = visible;
      },
      remove: () => this.remove(id),
    };
  }

  remove(id: number): void {
    const m = this.markers.get(id);
    if (!m) return;
    m.el?.remove();
    this.markers.delete(id);
    this.cache = null;
  }

  clear(): void {
    for (const m of this.markers.values()) m.el?.remove();
    this.markers.clear();
    this.cache = null;
  }

  setVisorActive(active: boolean): void {
    this.visorActive = active;
    this.layer.classList.toggle('ft-ar-on', active);
  }

  list(): readonly ARMarkerState[] {
    if (!this.cache) this.cache = [...this.markers.values()];
    return this.cache;
  }

  update(_frameDt: number, camera: THREE.Camera): void {
    if (this.markers.size === 0) return;
    if (this.width === 0) {
      this.width = this.layer.clientWidth;
      this.height = this.layer.clientHeight;
    }
    const w = this.width;
    const h = this.height;
    // The camera rig moved this frame; the renderer would only refresh these matrices later.
    camera.updateMatrixWorld();
    const cam = camera.position;
    const v = this.v;
    for (const m of this.markers.values()) {
      this.resolve(m);
      const spec = m.spec;
      let visible = m.shown && w > 0 && (this.visorActive || spec.arOnly === false);
      let scale = 1;
      if (visible) {
        const p = m.position;
        const dist = Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z);
        if (spec.maxDistance !== undefined && dist > spec.maxDistance) visible = false;
        else {
          v.set(p.x, p.y, p.z).project(camera);
          if (v.z < -1 || v.z > 1 || Math.abs(v.x) > 1.15 || Math.abs(v.y) > 1.15) visible = false;
          else scale = Math.max(0.62, Math.min(1.05, 9 / Math.max(1, dist)));
        }
      }
      if (visible !== m.visible) {
        m.visible = visible;
        if (m.el) m.el.hidden = !visible;
      }
      if (!visible) continue;
      const el = m.el ?? this.build(m);
      if (m.dirty) this.render(m);
      const x = Math.round((v.x * 0.5 + 0.5) * w * 2) / 2;
      const y = Math.round((-v.y * 0.5 + 0.5) * h * 2) / 2;
      const transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -100%) scale(${scale.toFixed(2)})`;
      if (transform !== m.lastTransform) {
        m.lastTransform = transform;
        el.style.transform = transform;
      }
    }
  }

  dispose(): void {
    for (const d of this.disposers) d();
    this.disposers.length = 0;
    this.clear();
    this.layer.remove();
  }

  // ---- internals -------------------------------------------------------------------------------------

  private resolve(m: Marker): void {
    const anchor = m.spec.anchor as THREE.Object3D & Vec3;
    const off = m.spec.offsetY ?? 0;
    if ((anchor as THREE.Object3D).isObject3D) {
      (anchor as THREE.Object3D).getWorldPosition(this.v);
      m.position.x = this.v.x;
      m.position.y = this.v.y + off;
      m.position.z = this.v.z;
    } else {
      m.position.x = anchor.x;
      m.position.y = anchor.y + off;
      m.position.z = anchor.z;
    }
  }

  private build(m: Marker): HTMLElement {
    const ui = this.ui;
    const el = ui.el('div', `ft-ar-marker ft-ar-${m.spec.kind}`);
    el.dataset.kind = m.spec.kind;
    el.dataset.marker = String(m.id);
    const head = ui.el('div', 'ft-ar-head');
    if (m.spec.kind !== 'enemy') head.append(ui.el('i', 'ft-ar-icon'));
    m.level = ui.el('span', 'ft-ar-level');
    m.label = ui.el('span', 'ft-ar-label');
    head.append(m.level, m.label);
    m.bar = ui.el('div', 'ft-ar-bar');
    m.barFill = ui.el('i');
    m.bar.append(m.barFill);
    el.append(head, m.bar);
    m.el = el;
    m.dirty = true;
    this.layer.append(el);
    return el;
  }

  private render(m: Marker): void {
    m.dirty = false;
    const spec = m.spec;
    if (m.label) {
      m.label.textContent = spec.label ?? '';
      m.label.hidden = !spec.label;
    }
    if (m.level) {
      m.level.hidden = spec.level === undefined;
      if (spec.level !== undefined) m.level.textContent = this.ctx.loc.t('enemies.level', { level: spec.level });
    }
    if (m.bar && m.barFill) {
      m.bar.hidden = spec.bar === undefined;
      if (spec.bar !== undefined) {
        const ratio = Math.max(0, Math.min(1, spec.bar));
        m.barFill.style.transform = `scaleX(${ratio.toFixed(3)})`;
        // The bar also says how hurt the enemy is in words for assistive tech and tests.
        m.el?.setAttribute('data-bar', ratio.toFixed(2));
      }
    }
    if (m.el && spec.color !== undefined) m.el.style.setProperty('--ft-ar-color', `#${spec.color.toString(16).padStart(6, '0')}`);
  }
}
