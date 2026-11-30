import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { RGBELoader } from 'three/addons/loaders/RGBELoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import type { BuildingTypeId } from '../types/game';
export {
  detectGraphicsCapabilities,
  getQualityProfile,
  type GraphicsCapabilities,
  type QualityProfile,
} from './graphicsConfig';

export interface LocalAssetManifest {
  buildings: Partial<Record<BuildingTypeId, string>>;
  vehicles: Record<string, string>;
  characters: Record<string, string>;
  vegetation: Record<string, string>;
  urban: Record<string, string>;
  environmentHdr: string | null;
}

/**
 * Local verified GLB/GLTF/HDR manifest.
 * Register files placed under public/assets/... here so the loader only requests
 * assets that exist locally (zero 404s; procedural PBR models serve as active fallback).
 */
export const LOCAL_ASSET_MANIFEST: LocalAssetManifest = {
  buildings: {
    casa_popular: '/assets/models/buildings/casa_popular.glb',
    casa_media: '/assets/models/buildings/casa_media.glb',
    condominio: '/assets/models/buildings/condominio.glb',
    padaria: '/assets/models/buildings/padaria.glb',
    mercado: '/assets/models/buildings/mercado.glb',
    escola: '/assets/models/buildings/escola.glb',
    prefeitura: '/assets/models/buildings/prefeitura.glb',
    praca: '/assets/models/buildings/praca.glb',
  },
  vehicles: {
    hatch: '/assets/models/vehicles/hatchback.glb',
    sedan: '/assets/models/vehicles/sedan.glb',
    bus: '/assets/models/vehicles/city_bus.glb',
    truck: '/assets/models/vehicles/cargo_truck.glb',
  },
  characters: {
    adult: '/assets/models/characters/citizen_adult_rigged.glb',
    elder: '/assets/models/characters/citizen_elder_rigged.glb',
    youth: '/assets/models/characters/citizen_youth_rigged.glb',
  },
  vegetation: {
    ipe: '/assets/models/vegetation/ipe_tree.glb',
    palm: '/assets/models/vegetation/palm_tree.glb',
  },
  urban: {
    bench: '/assets/models/urban/park_bench.glb',
    lamp: '/assets/models/urban/street_lamp.glb',
  },
  environmentHdr: null,
};

/**
 * Recommended open-license asset drop-in slots (PolyHaven HDRIs, Kenney / Mixamo GLBs).
 * Kept out of LOCAL_ASSET_MANIFEST until files are placed under public/assets/ to prevent 404s.
 */
export const EXTERNAL_ASSET_RECOMMENDATIONS = {
  environmentHdr: '/assets/hdri/sunlit_suburb_1k.hdr',
  characters: {
    adultRigged: '/assets/models/characters/citizen_adult_rigged.glb',
    elderRigged: '/assets/models/characters/citizen_elder_rigged.glb',
    youthRigged: '/assets/models/characters/citizen_youth_rigged.glb',
  },
  vehicles: {
    hatch: '/assets/models/vehicles/hatchback.glb',
    sedan: '/assets/models/vehicles/sedan.glb',
    bus: '/assets/models/vehicles/city_bus.glb',
    truck: '/assets/models/vehicles/cargo_truck.glb',
  },
} as const;

export interface LoadedGltfAsset {
  scene: THREE.Group;
  animations: THREE.AnimationClip[];
}

export interface AssetNormalizeOptions {
  maxWidth?: number;
  maxHeight?: number;
  maxDepth?: number;
  targetHeight?: number;
  groundY?: number;
}

/**
 * Normalizes a loaded GLTF scene so its base sits flush at groundY and its footprint fits metric bounds.
 */
export function normalizeLoadedAsset(
  root: THREE.Object3D,
  opts: AssetNormalizeOptions = {},
): THREE.Object3D {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root);
  if (box.isEmpty()) return root;

  const size = new THREE.Vector3();
  const center = new THREE.Vector3();
  box.getSize(size);
  box.getCenter(center);

  let scale = 1;
  if (opts.targetHeight && size.y > 0.0001) {
    scale = opts.targetHeight / size.y;
  } else {
    const factors: number[] = [];
    if (opts.maxWidth && size.x > opts.maxWidth) factors.push(opts.maxWidth / size.x);
    if (opts.maxHeight && size.y > opts.maxHeight) factors.push(opts.maxHeight / size.y);
    if (opts.maxDepth && size.z > opts.maxDepth) factors.push(opts.maxDepth / size.z);
    if (factors.length > 0) scale = Math.min(...factors);
  }

  if (Math.abs(scale - 1) > 0.001) {
    root.scale.multiplyScalar(scale);
    root.updateMatrixWorld(true);
    box.setFromObject(root);
    box.getCenter(center);
  }

  const groundY = opts.groundY ?? 0;
  root.position.x -= center.x;
  root.position.z -= center.z;
  root.position.y += groundY - box.min.y;
  return root;
}

export interface GpuResourceTrackerStats {
  activeGeometries: number;
  activeMaterials: number;
  activeTextures: number;
  totalRetains: number;
  totalReleases: number;
  totalDisposes: number;
}

type TrackedResourceKind = 'geometry' | 'material' | 'texture';

interface TrackedResourceEntry {
  kind: TrackedResourceKind;
  count: number;
  dispose: () => void;
}

const TEXTURE_SLOTS = [
  'map',
  'normalMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'bumpMap',
  'alphaMap',
  'lightMap',
  'envMap',
] as const;

function collectMaterialTextures(material: THREE.Material): THREE.Texture[] {
  const textures: THREE.Texture[] = [];
  const rec = material as unknown as Record<string, unknown>;
  for (const key of TEXTURE_SLOTS) {
    const val = rec[key];
    if (val && typeof (val as THREE.Texture).dispose === 'function') {
      textures.push(val as THREE.Texture);
    }
  }
  return textures;
}

/**
 * Explicit GPU resource ownership & reference counter.
 * Shared prototype geometries, materials, and textures are retained per active instance
 * and disposed ONLY when their reference count reaches zero.
 */
export class GpuResourceTracker {
  private readonly entries = new Map<object, TrackedResourceEntry>();
  private readonly trackedRoots = new WeakSet<THREE.Object3D>();
  private totalRetains = 0;
  private totalReleases = 0;
  private totalDisposes = 0;

  retainResource(
    resource: { dispose?: () => void } | null | undefined,
    kind: TrackedResourceKind,
  ): void {
    if (!resource || typeof resource.dispose !== 'function') return;
    const existing = this.entries.get(resource);
    if (existing) {
      existing.count += 1;
    } else {
      this.entries.set(resource, {
        kind,
        count: 1,
        dispose: () => resource.dispose?.(),
      });
    }
    this.totalRetains += 1;
  }

  releaseResource(resource: object | null | undefined): boolean {
    if (!resource) return false;
    const existing = this.entries.get(resource);
    if (!existing) return false;
    existing.count -= 1;
    this.totalReleases += 1;
    if (existing.count <= 0) {
      this.entries.delete(resource);
      existing.dispose();
      this.totalDisposes += 1;
      return true;
    }
    return false;
  }

  retainMaterial(material: THREE.Material | null | undefined): void {
    if (!material) return;
    this.retainResource(material, 'material');
    for (const tex of collectMaterialTextures(material)) {
      this.retainResource(tex, 'texture');
    }
  }

  releaseMaterial(material: THREE.Material | null | undefined): void {
    if (!material) return;
    for (const tex of collectMaterialTextures(material)) {
      this.releaseResource(tex);
    }
    this.releaseResource(material);
  }

  retainObject3D(root: THREE.Object3D): void {
    if (!root || this.trackedRoots.has(root)) return;
    this.trackedRoots.add(root);
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (mesh.geometry) {
        this.retainResource(mesh.geometry, 'geometry');
      }
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach((m) => this.retainMaterial(m));
      } else if (mesh.material) {
        this.retainMaterial(mesh.material);
      }
    });
  }

  releaseObject3D(root: THREE.Object3D): void {
    if (!root) return;
    const wasTracked = this.trackedRoots.has(root);
    if (wasTracked) {
      this.trackedRoots.delete(root);
    }
    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      if (wasTracked) {
        if (Array.isArray(mesh.material)) {
          mesh.material.forEach((m) => this.releaseMaterial(m));
        } else if (mesh.material) {
          this.releaseMaterial(mesh.material);
        }
        if (mesh.geometry) {
          this.releaseResource(mesh.geometry);
        }
      } else {
        // Untracked pure-procedural subtree: only dispose resources NOT tracked/shared elsewhere
        const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const mat of materials) {
          if (!mat) continue;
          if (!this.entries.has(mat)) {
            mat.dispose();
          }
        }
        if (mesh.geometry && !this.entries.has(mesh.geometry)) {
          mesh.geometry.dispose();
        }
      }
    });
  }

  isTracked(resource: object | null | undefined): boolean {
    return Boolean(resource && this.entries.has(resource));
  }

  getRefCount(resource: object | null | undefined): number {
    if (!resource) return 0;
    return this.entries.get(resource)?.count ?? 0;
  }

  getStats(): GpuResourceTrackerStats {
    let activeGeometries = 0;
    let activeMaterials = 0;
    let activeTextures = 0;
    this.entries.forEach((entry) => {
      if (entry.kind === 'geometry') activeGeometries += 1;
      else if (entry.kind === 'material') activeMaterials += 1;
      else activeTextures += 1;
    });
    return {
      activeGeometries,
      activeMaterials,
      activeTextures,
      totalRetains: this.totalRetains,
      totalReleases: this.totalReleases,
      totalDisposes: this.totalDisposes,
    };
  }
}

/**
 * Safely disposes cloned or procedural geometries/materials in detached scene subtrees.
 * Respects an optional GpuResourceTracker so shared assets are never freed prematurely.
 */
export function disposeObject3D(
  root: THREE.Object3D,
  disposeGeometries = false,
  tracker?: GpuResourceTracker,
): void {
  if (tracker) {
    tracker.releaseObject3D(root);
    return;
  }
  root.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      if (disposeGeometries) mesh.geometry?.dispose();
      if (Array.isArray(mesh.material)) {
        mesh.material.forEach((m) => m?.dispose());
      } else {
        mesh.material?.dispose();
      }
    }
  });
}

export interface CloneGltfOptions {
  cloneMaterials?: boolean;
  tracker?: GpuResourceTracker;
}

/**
 * Safely clones a loaded GLTF scene including SkinnedMesh skeletons and bone bindings.
 * Optionally clones mesh materials so instance-specific tinting never mutates shared prototypes.
 */
export function cloneGltfAsset(
  asset: LoadedGltfAsset,
  opts: CloneGltfOptions = {},
): LoadedGltfAsset {
  const clonedScene = SkeletonUtils.clone(asset.scene) as THREE.Group;
  clonedScene.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      if (opts.cloneMaterials && mesh.material) {
        if (Array.isArray(mesh.material)) {
          mesh.material = mesh.material.map((m) => m.clone());
        } else {
          mesh.material = mesh.material.clone();
        }
      }
    }
  });
  opts.tracker?.retainObject3D(clonedScene);
  return {
    scene: clonedScene,
    animations: asset.animations,
  };
}

/**
 * Asynchronous 3D asset loader (GLB/GLTF + Draco + KTX2 + HDR) with caching,
 * explicit GPU ownership tracking, reference counting, and safe disposal.
 */
export class CityAssetManager {
  private readonly manager = new THREE.LoadingManager();
  private readonly gltfLoader: GLTFLoader;
  private readonly dracoLoader: DRACOLoader;
  private readonly ktx2Loader: KTX2Loader;
  private readonly rgbeLoader: RGBELoader;
  private readonly models = new Map<string, LoadedGltfAsset>();
  private readonly hdrTextures = new Map<string, THREE.Texture>();
  private readonly pendingLoads = new Map<string, Promise<LoadedGltfAsset | null>>();
  public readonly resourceTracker = new GpuResourceTracker();
  private disposed = false;

  constructor(renderer?: THREE.WebGLRenderer) {
    this.dracoLoader = new DRACOLoader(this.manager);
    this.dracoLoader.setDecoderPath('/assets/decoders/draco/');

    this.ktx2Loader = new KTX2Loader(this.manager);
    this.ktx2Loader.setTranscoderPath('/assets/decoders/basis/');
    if (renderer) {
      try {
        this.ktx2Loader.detectSupport(renderer);
      } catch {
        // KTX2 optional when transcoder assets aren't present
      }
    }

    this.gltfLoader = new GLTFLoader(this.manager);
    this.gltfLoader.setDRACOLoader(this.dracoLoader);
    this.gltfLoader.setKTX2Loader(this.ktx2Loader);

    this.rgbeLoader = new RGBELoader(this.manager);
  }

  hasRegisteredAsset(url: string | undefined | null): url is string {
    return typeof url === 'string' && url.trim().length > 0;
  }

  registerPrototypeAsset(key: string, asset: LoadedGltfAsset): void {
    if (this.disposed) return;
    const prev = this.models.get(key);
    if (prev) {
      this.resourceTracker.releaseObject3D(prev.scene);
    }
    this.resourceTracker.retainObject3D(asset.scene);
    this.models.set(key, asset);
  }

  cloneCachedAsset(key: string, opts: Omit<CloneGltfOptions, 'tracker'> = {}): LoadedGltfAsset | null {
    if (this.disposed) return null;
    const cached = this.models.get(key);
    if (!cached) return null;
    return cloneGltfAsset(cached, { ...opts, tracker: this.resourceTracker });
  }

  async loadGltf(
    key: string,
    url: string,
    opts: Omit<CloneGltfOptions, 'tracker'> = {},
  ): Promise<LoadedGltfAsset | null> {
    if (this.disposed || !this.hasRegisteredAsset(url)) return null;
    const cached = this.models.get(key);
    if (cached) {
      return cloneGltfAsset(cached, { ...opts, tracker: this.resourceTracker });
    }

    const existingPromise = this.pendingLoads.get(key);
    if (existingPromise) {
      const res = await existingPromise;
      return res ? cloneGltfAsset(res, { ...opts, tracker: this.resourceTracker }) : null;
    }

    const promise = new Promise<LoadedGltfAsset | null>((resolve) => {
      this.gltfLoader.load(
        url,
        (gltf: GLTF) => {
          const root = gltf.scene;
          root.traverse((obj) => {
            if ((obj as THREE.Mesh).isMesh) {
              const mesh = obj as THREE.Mesh;
              mesh.castShadow = true;
              mesh.receiveShadow = true;
            }
          });
          const asset: LoadedGltfAsset = {
            scene: root,
            animations: gltf.animations || [],
          };
          this.registerPrototypeAsset(key, asset);
          resolve(asset);
        },
        undefined,
        () => {
          resolve(null);
        },
      );
    }).finally(() => {
      this.pendingLoads.delete(key);
    });

    this.pendingLoads.set(key, promise);
    const loaded = await promise;
    return loaded ? cloneGltfAsset(loaded, { ...opts, tracker: this.resourceTracker }) : null;
  }

  retainInstance(root: THREE.Object3D): void {
    this.resourceTracker.retainObject3D(root);
  }

  releaseInstance(root: THREE.Object3D): void {
    this.resourceTracker.releaseObject3D(root);
  }

  getResourceTrackerStats(): GpuResourceTrackerStats {
    return this.resourceTracker.getStats();
  }

  async loadEnvironmentHdr(
    url: string | null,
    renderer: THREE.WebGLRenderer,
  ): Promise<THREE.Texture | null> {
    if (this.disposed || !this.hasRegisteredAsset(url)) return null;
    const cached = this.hdrTextures.get(url);
    if (cached) return cached;

    return new Promise<THREE.Texture | null>((resolve) => {
      this.rgbeLoader.load(
        url,
        (rawTex) => {
          if (this.disposed) {
            rawTex.dispose();
            resolve(null);
            return;
          }
          const pmrem = new THREE.PMREMGenerator(renderer);
          pmrem.compileEquirectangularShader();
          const env = pmrem.fromEquirectangular(rawTex).texture;
          rawTex.dispose();
          pmrem.dispose();
          this.hdrTextures.set(url, env);
          resolve(env);
        },
        undefined,
        () => resolve(null),
      );
    });
  }

  dispose(): void {
    this.disposed = true;
    this.models.forEach((asset) => {
      this.resourceTracker.releaseObject3D(asset.scene);
    });
    this.models.clear();
    this.hdrTextures.forEach((tex) => tex.dispose());
    this.hdrTextures.clear();
    this.dracoLoader.dispose();
    this.ktx2Loader.dispose();
  }
}
