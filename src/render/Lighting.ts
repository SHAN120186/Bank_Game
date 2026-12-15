import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { FloorBounds, FloorEnvironment, LightDef } from '../configs/FloorDefinition';
import type { QualitySettings } from './Renderer';

/**
 * Scene lighting: hemisphere + ambient fill, a shadow-casting sun, an optional image-based
 * environment for reflections, and the budgeted point/spot lights of the current floor.
 * LevelBuilder calls applyEnvironment()/setFloorLights(); the quality preset decides shadows,
 * reflections and how many real lights are switched on.
 */
export class LightRig {
  readonly hemisphere: THREE.HemisphereLight;
  readonly ambient: THREE.AmbientLight;
  readonly sun: THREE.DirectionalLight;
  private readonly floorLights: Array<{ light: THREE.PointLight | THREE.SpotLight; priority: number }> = [];
  private readonly floorGroup = new THREE.Group();
  private envTexture: THREE.Texture | null = null;
  private envTarget: THREE.WebGLRenderTarget | null = null;
  private quality: QualitySettings | null = null;
  private env: FloorEnvironment | null = null;
  private bounds: FloorBounds | null = null;
  private ceilingHeight = 6;

  constructor(
    private readonly scene: THREE.Scene,
    private readonly renderer: THREE.WebGLRenderer | null,
  ) {
    this.hemisphere = new THREE.HemisphereLight(0xffffff, 0x8a7a66, 1);
    this.ambient = new THREE.AmbientLight(0xffffff, 0);
    this.sun = new THREE.DirectionalLight(0xffffff, 0);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.floorGroup.name = 'floor-lights';
    scene.add(this.hemisphere, this.ambient, this.sun, this.sun.target, this.floorGroup);
  }

  /** Applies a floor's environment. Call again after setQuality (done automatically). */
  applyEnvironment(env: FloorEnvironment, bounds: FloorBounds, ceilingHeight: number): void {
    this.env = env;
    this.bounds = bounds;
    this.ceilingHeight = ceilingHeight;
    const scene = this.scene;
    scene.background = new THREE.Color(env.background);
    scene.fog = env.fog ? new THREE.Fog(env.fog.color, env.fog.near, env.fog.far) : null;

    this.hemisphere.color.set(env.hemisphere.sky);
    this.hemisphere.groundColor.set(env.hemisphere.ground);
    this.hemisphere.intensity = env.hemisphere.intensity;
    this.ambient.color.set(env.ambient?.color ?? 0xffffff);
    this.ambient.intensity = env.ambient?.intensity ?? 0;

    const cx = (bounds.minX + bounds.maxX) / 2;
    const cz = (bounds.minZ + bounds.maxZ) / 2;
    if (env.sun) {
      const d = new THREE.Vector3(env.sun.direction.x, env.sun.direction.y, env.sun.direction.z).normalize();
      const reach = Math.hypot(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) / 2 + ceilingHeight + 6;
      this.sun.color.set(env.sun.color);
      this.sun.intensity = env.sun.intensity;
      this.sun.position.set(cx + d.x * reach * 1.6, d.y * reach * 1.6, cz + d.z * reach * 1.6);
      this.sun.target.position.set(cx, 0, cz);
      this.sun.target.updateMatrixWorld();
      const cam = this.sun.shadow.camera;
      cam.left = -reach;
      cam.right = reach;
      cam.top = reach;
      cam.bottom = -reach;
      cam.near = 1;
      cam.far = reach * 3.4;
      cam.updateProjectionMatrix();
      this.sun.visible = true;
    } else {
      this.sun.intensity = 0;
      this.sun.visible = false;
    }
    if (this.renderer) this.renderer.toneMappingExposure = env.exposure ?? 1;
    this.applyQualityDependent();
  }

  /** Installs the point/spot lights of a floor (replacing the previous floor's). */
  setFloorLights(defs: readonly LightDef[]): void {
    this.clearFloorLights();
    for (const def of defs) {
      let light: THREE.PointLight | THREE.SpotLight;
      if (def.type === 'spot') {
        const spot = new THREE.SpotLight(def.color, def.intensity, def.distance ?? 0, def.angle ?? 0.6, def.penumbra ?? 0.5, def.decay ?? 2);
        if (def.target) spot.target.position.set(def.target.x, def.target.y, def.target.z);
        this.floorGroup.add(spot.target);
        light = spot;
      } else {
        light = new THREE.PointLight(def.color, def.intensity, def.distance ?? 0, def.decay ?? 2);
      }
      light.position.set(def.x, def.y, def.z);
      light.castShadow = false;
      this.floorGroup.add(light);
      this.floorLights.push({ light, priority: def.priority ?? 0 });
    }
    this.floorLights.sort((a, b) => b.priority - a.priority);
    this.applyQualityDependent();
  }

  clearFloorLights(): void {
    for (const { light } of this.floorLights) {
      this.floorGroup.remove(light);
      if ((light as THREE.SpotLight).isSpotLight) this.floorGroup.remove((light as THREE.SpotLight).target);
      light.dispose();
    }
    this.floorLights.length = 0;
  }

  setQuality(quality: QualitySettings): void {
    this.quality = quality;
    this.applyQualityDependent();
  }

  /** Number of real floor lights currently switched on. */
  get activeFloorLightCount(): number {
    let n = 0;
    for (const f of this.floorLights) if (f.light.visible) n++;
    return n;
  }

  dispose(): void {
    this.clearFloorLights();
    this.scene.remove(this.hemisphere, this.ambient, this.sun, this.sun.target, this.floorGroup);
    this.sun.shadow.map?.dispose();
    this.sun.dispose();
    this.hemisphere.dispose();
    this.ambient.dispose();
    this.disposeEnvMap();
    this.scene.environment = null;
  }

  private applyQualityDependent(): void {
    const q = this.quality;
    const shadows = !!q?.shadows && !!this.env?.sun && this.env.sun.castShadow !== false;
    this.sun.castShadow = shadows;
    if (shadows && q) {
      if (this.sun.shadow.mapSize.x !== q.shadowMapSize) {
        this.sun.shadow.mapSize.set(q.shadowMapSize, q.shadowMapSize);
        this.sun.shadow.map?.dispose();
        this.sun.shadow.map = null;
      }
    }
    // Without shadow maps the sun would pour through walls and the ceiling: tone it down and let
    // the hemisphere carry the room instead.
    if (this.env?.sun) {
      this.sun.intensity = shadows ? this.env.sun.intensity : this.env.sun.intensity * 0.28;
      this.hemisphere.intensity = shadows ? this.env.hemisphere.intensity : this.env.hemisphere.intensity * 1.25;
    }
    const maxLights = q?.maxPointLights ?? 0;
    this.floorLights.forEach((f, i) => {
      f.light.visible = i < maxLights;
    });
    if (q?.envMap) this.ensureEnvMap();
    else {
      this.scene.environment = null;
    }
    this.scene.environmentIntensity = this.env?.envMapIntensity ?? 0.6;
  }

  private ensureEnvMap(): void {
    if (!this.renderer) return;
    if (!this.envTexture) {
      const pmrem = new THREE.PMREMGenerator(this.renderer);
      const room = new RoomEnvironment();
      this.envTarget = pmrem.fromScene(room, 0.04);
      this.envTexture = this.envTarget.texture;
      room.dispose();
      pmrem.dispose();
    }
    this.scene.environment = this.envTexture;
  }

  private disposeEnvMap(): void {
    this.envTarget?.dispose();
    this.envTarget = null;
    this.envTexture = null;
  }

  /** Bounds of the floor the rig is currently set up for (null before the first floor). */
  get currentBounds(): FloorBounds | null {
    return this.bounds;
  }

  get currentCeilingHeight(): number {
    return this.ceilingHeight;
  }
}
