import * as THREE from 'three';
import type { EventBus } from '../core/EventBus';
import type { QualityPreset } from '../core/SaveSystem';

/** What each quality preset switches on. */
export interface QualitySettings {
  readonly preset: QualityPreset;
  /** Sun shadow map on/off and its resolution. */
  readonly shadows: boolean;
  readonly shadowMapSize: number;
  /** Upper bound for devicePixelRatio. */
  readonly pixelRatioCap: number;
  /** Post-processing (visor FX) allowed. Implementations must provide a cheaper look when false. */
  readonly postFx: boolean;
  /** How many real point lights a floor may switch on (the rest stay emissive-only). */
  readonly maxPointLights: number;
  /** Image-based reflections on polished surfaces. */
  readonly envMap: boolean;
  /** Fake volumetric window shafts and light pools. */
  readonly lightShafts: boolean;
  readonly anisotropy: number;
}

export const QUALITY_PRESETS: Readonly<Record<QualityPreset, QualitySettings>> = {
  low: {
    preset: 'low',
    shadows: false,
    shadowMapSize: 0,
    // Above 1 so that a phone screen (device pixel ratio 2-3) does not look blocky; the
    // cheap preset has no shadows or post pass to pay for, so the extra pixels are affordable.
    pixelRatioCap: 1.25,
    postFx: false,
    maxPointLights: 0,
    // Kept on: without it brass and steel (metalness 1) render black.
    envMap: true,
    lightShafts: true,
    anisotropy: 1,
  },
  medium: {
    preset: 'medium',
    shadows: true,
    shadowMapSize: 1024,
    pixelRatioCap: 1.5,
    postFx: true,
    maxPointLights: 4,
    envMap: true,
    lightShafts: true,
    anisotropy: 4,
  },
  high: {
    preset: 'high',
    shadows: true,
    shadowMapSize: 2048,
    pixelRatioCap: 2,
    postFx: true,
    maxPointLights: 8,
    envMap: true,
    lightShafts: true,
    anisotropy: 8,
  },
};

/**
 * Replaces the plain `renderer.render(scene, camera)` call. The visor post-processing installs one
 * with RenderSystem.setPipeline(); passing null restores direct rendering.
 */
export interface IRenderPipeline {
  render(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, frameDt: number): void;
  /** Drawing-buffer size changed (CSS pixels and pixel ratio). */
  setSize(width: number, height: number, pixelRatio: number): void;
  dispose(): void;
}

export interface RenderSystemOptions {
  canvas: HTMLCanvasElement;
  events: EventBus;
  preset: QualityPreset;
}

/** Renderer bootstrap: WebGL context, quality presets, resize handling, optional post pipeline. */
export class RenderSystem {
  readonly renderer: THREE.WebGLRenderer;
  readonly canvas: HTMLCanvasElement;
  private readonly events: EventBus;
  private _quality: QualitySettings;
  private pipeline: IRenderPipeline | null = null;
  private width = 1;
  private height = 1;
  private pixelRatio = 1;
  private resizeObserver: ResizeObserver | null = null;
  private readonly onWindowResize = (): void => this.resize();
  private needsResize = true;
  /** True when the GPU is a software rasteriser (tests, very old machines). */
  readonly softwareRenderer: boolean;
  readonly gpuName: string;

  constructor(options: RenderSystemOptions) {
    this.canvas = options.canvas;
    this.events = options.events;
    this._quality = QUALITY_PRESETS[options.preset];
    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: options.preset !== 'low',
      alpha: false,
      stencil: false,
      powerPreference: 'high-performance',
    });
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.setClearColor(0x0d0f12, 1);
    this.renderer.info.autoReset = true;
    this.gpuName = RenderSystem.readGpuName(this.renderer.getContext());
    this.softwareRenderer = /swiftshader|llvmpipe|software/i.test(this.gpuName);
    this.applyQuality();

    const win = this.canvas.ownerDocument.defaultView;
    win?.addEventListener('resize', this.onWindowResize);
    win?.addEventListener('orientationchange', this.onWindowResize);
    if (typeof ResizeObserver !== 'undefined' && this.canvas.parentElement) {
      this.resizeObserver = new ResizeObserver(() => {
        this.needsResize = true;
      });
      this.resizeObserver.observe(this.canvas.parentElement);
    }
    this.resize();
  }

  /** Picks a preset for the 'auto' setting: software GL gets low, phones medium, the rest high-ish. */
  static detectPreset(canvas?: HTMLCanvasElement): QualityPreset {
    try {
      const probe = canvas ?? document.createElement('canvas');
      const gl = (probe.getContext('webgl2') ?? probe.getContext('webgl')) as WebGLRenderingContext | null;
      if (!gl) return 'low';
      const name = RenderSystem.readGpuName(gl);
      if (/swiftshader|llvmpipe|software/i.test(name)) return 'low';
      const coarse = typeof matchMedia === 'function' && matchMedia('(pointer: coarse)').matches;
      if (coarse) return 'medium';
      if (/intel|iris|uhd|hd graphics|mali|adreno|powervr/i.test(name)) return 'medium';
      return 'high';
    } catch {
      return 'medium';
    }
  }

  private static readGpuName(gl: WebGLRenderingContext | WebGL2RenderingContext): string {
    try {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) return String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
      return String(gl.getParameter(gl.RENDERER));
    } catch {
      return 'unknown';
    }
  }

  get quality(): QualitySettings {
    return this._quality;
  }

  get size(): { width: number; height: number; pixelRatio: number } {
    return { width: this.width, height: this.height, pixelRatio: this.pixelRatio };
  }

  get aspect(): number {
    return this.width / Math.max(1, this.height);
  }

  /** Switches preset at runtime (antialiasing is fixed at context creation). Publishes `qualityChanged`. */
  setQuality(preset: QualityPreset): void {
    if (this._quality.preset === preset) return;
    this._quality = QUALITY_PRESETS[preset];
    this.applyQuality();
    this.resize();
    this.events.emit('qualityChanged', { preset, quality: this._quality });
  }

  setPipeline(pipeline: IRenderPipeline | null): void {
    if (this.pipeline === pipeline) return;
    this.pipeline?.dispose();
    this.pipeline = pipeline;
    pipeline?.setSize(this.width, this.height, this.pixelRatio);
  }

  getPipeline(): IRenderPipeline | null {
    return this.pipeline;
  }

  /** Re-reads the canvas CSS size and updates the drawing buffer. Publishes `viewportResized`. */
  resize(): void {
    this.needsResize = false;
    const parent = this.canvas.parentElement;
    const win = this.canvas.ownerDocument.defaultView;
    const w = Math.max(1, Math.floor(parent?.clientWidth || win?.innerWidth || 1));
    const h = Math.max(1, Math.floor(parent?.clientHeight || win?.innerHeight || 1));
    const pr = Math.min(win?.devicePixelRatio || 1, this._quality.pixelRatioCap);
    if (w === this.width && h === this.height && pr === this.pixelRatio) return;
    this.width = w;
    this.height = h;
    this.pixelRatio = pr;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.pipeline?.setSize(w, h, pr);
    this.events.emit('viewportResized', { width: w, height: h, pixelRatio: pr });
  }

  /**
   * Compiles the shaders of everything under `object` now, so that the first time it comes into
   * view costs no hitch. Call it when content is added outside a floor load (an enemy body, an
   * effect pool); floors are warmed by the game. `scene` supplies the lights and fog the shaders
   * are built for. Never throws.
   */
  prewarm(object: THREE.Object3D, camera: THREE.Camera, scene?: THREE.Scene): void {
    try {
      if (scene && object !== scene) this.renderer.compile(object, camera, scene);
      else this.renderer.compile(object, camera);
    } catch (error) {
      console.warn('[Render] shader pre-warm failed; shaders compile on first use', error);
    }
  }

  render(scene: THREE.Scene, camera: THREE.Camera, frameDt: number): void {
    if (this.needsResize) this.resize();
    if (this.pipeline) this.pipeline.render(this.renderer, scene, camera, frameDt);
    else this.renderer.render(scene, camera);
  }

  dispose(): void {
    const win = this.canvas.ownerDocument.defaultView;
    win?.removeEventListener('resize', this.onWindowResize);
    win?.removeEventListener('orientationchange', this.onWindowResize);
    this.resizeObserver?.disconnect();
    this.pipeline?.dispose();
    this.pipeline = null;
    this.renderer.setAnimationLoop(null);
    this.renderer.dispose();
  }

  private applyQuality(): void {
    const q = this._quality;
    this.renderer.shadowMap.enabled = q.shadows;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.shadowMap.needsUpdate = true;
  }
}
