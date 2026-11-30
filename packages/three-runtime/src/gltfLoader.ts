import * as THREE from 'three/webgpu';
import type { Camera3D, Vec3 } from '@ograf-editor/scene-model';
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/examples/jsm/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/examples/jsm/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/examples/jsm/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { GltfInspectionResult, Scene3DAssetResolver } from './types';

export interface LoadedGltfTemplate {
  scene: THREE.Object3D;
  animations: THREE.AnimationClip[];
  inspection: GltfInspectionResult;
}

export interface GltfDecoderConfig {
  dracoDecoderPath?: string;
  ktx2TranscoderPath?: string;
}

export interface GltfLoadOptions {
  /** Logical directory path (e.g. `models/Sponza/`) used to resolve sibling `.bin` & texture URIs. */
  resourceBasePath?: string;
  /** Maps logical/relative companion paths (`models/Sponza/Sponza.bin`) to fetchable URLs (`blob:...` or HTTP). */
  resolveAssetUrl?: Scene3DAssetResolver;
  /** Optional active WebGPURenderer used to initialize KTX2 GPU format support when loading `KHR_texture_basisu`. */
  renderer?: THREE.WebGPURenderer | null;
  /** Optional explicit cache key (defaults to `${resolvedUrl}::${resourceBasePath}`). */
  cacheKey?: string;
}

const templateCache = new Map<string, Promise<LoadedGltfTemplate>>();

let decoderConfig: Required<GltfDecoderConfig> = {
  dracoDecoderPath: '/three-decoders/draco/',
  ktx2TranscoderPath: '/three-decoders/basis/',
};

let sharedDracoLoader: DRACOLoader | null = null;
const ktx2LoaderByRenderer = new WeakMap<object, KTX2Loader>();
let fallbackKtx2Loader: KTX2Loader | null = null;

export function configureGltfDecoders(config: GltfDecoderConfig): void {
  const nextDraco = config.dracoDecoderPath ?? decoderConfig.dracoDecoderPath;
  const nextKtx2 = config.ktx2TranscoderPath ?? decoderConfig.ktx2TranscoderPath;
  if (nextDraco !== decoderConfig.dracoDecoderPath && sharedDracoLoader) {
    sharedDracoLoader.setDecoderPath(nextDraco);
  }
  if (nextKtx2 !== decoderConfig.ktx2TranscoderPath && fallbackKtx2Loader) {
    fallbackKtx2Loader.setTranscoderPath(nextKtx2);
  }
  decoderConfig = {
    dracoDecoderPath: nextDraco,
    ktx2TranscoderPath: nextKtx2,
  };
}

export function clearGltfTemplateCache(): void {
  templateCache.clear();
}

export function isAbsoluteOrDataUri(uri: string): boolean {
  return /^(data:|blob:|https?:\/\/|file:\/\/)/i.test(uri.trim());
}

/** Returns the directory prefix (ending with `/`) of a URL or relative path, or `""`. */
export function dirnamePath(rawPath: string): string {
  const clean = rawPath.split(/[?#]/)[0] ?? '';
  const normalized = clean.replace(/\\/g, '/');
  const lastSlash = normalized.lastIndexOf('/');
  return lastSlash >= 0 ? normalized.slice(0, lastSlash + 1) : '';
}

/**
 * Joins a base directory and a relative glTF companion URI, resolving `.` and `..` segments
 * while keeping absolute/data/blob URLs untouched.
 */
export function normalizeRelativeUri(baseDir: string, rawUri: string): string {
  const trimmed = rawUri.trim();
  if (!trimmed || isAbsoluteOrDataUri(trimmed)) return trimmed;
  if (/^\/\//.test(trimmed)) return trimmed;

  const [pathPart = '', suffix = ''] = trimmed.split(/(?=[?#])/);
  if (/^https?:\/\//i.test(baseDir)) {
    try {
      return new URL(trimmed, baseDir).href;
    } catch {
      return `${baseDir}${trimmed}`;
    }
  }

  const leadingSlash = pathPart.startsWith('/') || baseDir.startsWith('/');
  const combined = pathPart.startsWith('/')
    ? pathPart.replace(/\\/g, '/')
    : `${baseDir.replace(/\\/g, '/')}${pathPart.replace(/\\/g, '/')}`;
  const segments = combined.split('/');
  const resolved: string[] = [];
  for (const segment of segments) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (resolved.length > 0 && resolved[resolved.length - 1] !== '..') {
        resolved.pop();
      } else if (!leadingSlash) {
        resolved.push('..');
      }
    } else {
      resolved.push(segment);
    }
  }
  const joined = `${leadingSlash ? '/' : ''}${resolved.join('/')}`;
  return suffix ? `${joined}${suffix}` : joined;
}

/**
 * Extracts all external relative companion URIs (`buffers[].uri` and `images[].uri`)
 * referenced by a `.gltf` JSON document (ignoring embedded `data:` and absolute HTTP(S)/blob URIs).
 */
export function extractGltfExternalUris(gltfJsonText: string): string[] {
  try {
    const parsed = JSON.parse(gltfJsonText) as {
      buffers?: Array<{ uri?: unknown }>;
      images?: Array<{ uri?: unknown }>;
    };
    const uris = new Set<string>();
    const collect = (uri: unknown) => {
      if (typeof uri !== 'string') return;
      const trimmed = uri.trim();
      if (!trimmed || isAbsoluteOrDataUri(trimmed)) return;
      uris.add(trimmed);
    };
    if (Array.isArray(parsed.buffers)) {
      for (const buffer of parsed.buffers) collect(buffer?.uri);
    }
    if (Array.isArray(parsed.images)) {
      for (const image of parsed.images) collect(image?.uri);
    }
    return [...uris];
  } catch {
    return [];
  }
}

/** Computes a clean framing camera for an inspected model bounding box. */
export function computeCameraForBounds(
  bounds: { min: Vec3; max: Vec3 },
  currentCamera: Camera3D,
): Camera3D {
  const cx = (bounds.min[0] + bounds.max[0]) * 0.5;
  const cy = (bounds.min[1] + bounds.max[1]) * 0.5;
  const cz = (bounds.min[2] + bounds.max[2]) * 0.5;
  const sx = Math.abs(bounds.max[0] - bounds.min[0]);
  const sy = Math.abs(bounds.max[1] - bounds.min[1]);
  const sz = Math.abs(bounds.max[2] - bounds.min[2]);
  const radius = Math.max(0.25, Math.hypot(sx, sy, sz) * 0.5);

  const fovRad = ((currentCamera.fov || 45) * Math.PI) / 180;
  const fitDistance = (radius / Math.max(0.15, Math.sin(fovRad * 0.5))) * 1.25;

  // Preserve current viewing direction if valid, otherwise default to slight 3/4 elevation.
  let dx = currentCamera.position[0] - currentCamera.target[0];
  let dy = currentCamera.position[1] - currentCamera.target[1];
  let dz = currentCamera.position[2] - currentCamera.target[2];
  const len = Math.hypot(dx, dy, dz);
  if (len > 1e-4) {
    dx /= len;
    dy /= len;
    dz /= len;
  } else {
    dx = 0.28;
    dy = 0.28;
    dz = 0.92;
  }

  const round3 = (n: number) => Math.round(n * 1000) / 1000;
  return {
    ...currentCamera,
    target: [round3(cx), round3(cy), round3(cz)],
    position: [
      round3(cx + dx * fitDistance),
      round3(cy + dy * fitDistance),
      round3(cz + dz * fitDistance),
    ],
    near: Math.max(0.01, Math.min(currentCamera.near || 0.1, round3(radius * 0.005))),
    far: Math.max(currentCamera.far || 100, Math.ceil(fitDistance * 12 + radius * 4)),
  };
}

function getOrCreateDracoLoader(): DRACOLoader | null {
  if (typeof Worker === 'undefined') return null;
  if (!sharedDracoLoader) {
    sharedDracoLoader = new DRACOLoader();
    sharedDracoLoader.setDecoderPath(decoderConfig.dracoDecoderPath);
  }
  return sharedDracoLoader;
}

function getOrCreateKtx2Loader(renderer?: THREE.WebGPURenderer | null): KTX2Loader | null {
  if (typeof Worker === 'undefined') return null;
  if (renderer) {
    const existing = ktx2LoaderByRenderer.get(renderer);
    if (existing) return existing;
    const loader = new KTX2Loader();
    loader.setTranscoderPath(decoderConfig.ktx2TranscoderPath);
    try {
      loader.detectSupport(renderer);
    } catch {
      // Ignore support detection failures in headless/mock environments.
    }
    ktx2LoaderByRenderer.set(renderer, loader);
    return loader;
  }
  if (!fallbackKtx2Loader) {
    fallbackKtx2Loader = new KTX2Loader();
    fallbackKtx2Loader.setTranscoderPath(decoderConfig.ktx2TranscoderPath);
  }
  return fallbackKtx2Loader;
}

/**
 * glTF 2.0 allows nodes without a `name` property. Three.js `GLTFLoader` binds animation tracks
 * to unnamed nodes using their `node.uuid`, which breaks after `SkeletonUtils.clone()` assigns
 * fresh UUIDs to cloned nodes. Assigning deterministic names to UUID-targeted nodes and rewriting
 * track targets keeps cloned skeletal, morph, and TRS animations working identically.
 */
function ensureAnimatableNodeNames(
  sceneRoot: THREE.Object3D,
  animations: readonly THREE.AnimationClip[],
): void {
  if (animations.length === 0) return;
  const uuidToNode = new Map<string, THREE.Object3D>();
  const usedNames = new Set<string>();
  sceneRoot.traverse((obj) => {
    uuidToNode.set(obj.uuid, obj);
    if (obj.name) usedNames.add(obj.name);
  });

  let autoIndex = 0;
  for (const clip of animations) {
    for (const track of clip.tracks) {
      const dotIdx = track.name.indexOf('.');
      if (dotIdx <= 0) continue;
      const targetKey = track.name.slice(0, dotIdx);
      const targetNode = uuidToNode.get(targetKey);
      if (!targetNode) continue;
      if (!targetNode.name) {
        let candidate = `__gltf_node_${autoIndex++}`;
        while (usedNames.has(candidate)) {
          candidate = `__gltf_node_${autoIndex++}`;
        }
        targetNode.name = candidate;
        usedNames.add(candidate);
      }
      track.name = `${targetNode.name}${track.name.slice(dotIdx)}`;
    }
  }
}

function normalizeGltfAnimationClips(
  animations: readonly THREE.AnimationClip[],
): THREE.AnimationClip[] {
  const usedNames = new Set<string>();
  return animations.map((clip, index) => {
    const baseName = clip.name?.trim() || (index === 0 ? 'Animation' : `Animation ${index + 1}`);
    let uniqueName = baseName;
    let suffix = 2;
    while (usedNames.has(uniqueName)) {
      uniqueName = `${baseName} (${suffix})`;
      suffix += 1;
    }
    usedNames.add(uniqueName);
    clip.name = uniqueName;
    return clip;
  });
}

function createConfiguredGltfLoader(options: GltfLoadOptions): {
  loader: GLTFLoader;
  effectiveResourceBase: string;
} {
  const manager = new THREE.LoadingManager();
  const baseDir = options.resourceBasePath ?? '';
  const resolveAssetUrl = options.resolveAssetUrl;

  if (resolveAssetUrl) {
    manager.setURLModifier((url: string) => {
      if (!url || isAbsoluteOrDataUri(url)) return url;
      const normalized = normalizeRelativeUri('', url);
      const resolved = resolveAssetUrl(normalized);
      if (resolved && resolved !== normalized) return resolved;
      // Retry with percent-decoded path for filenames containing spaces or special characters.
      try {
        const decoded = decodeURIComponent(normalized);
        if (decoded !== normalized) {
          const decodedResolved = resolveAssetUrl(decoded);
          if (decodedResolved && decodedResolved !== decoded) return decodedResolved;
        }
      } catch {
        // Ignore malformed URI sequences.
      }
      return resolved || url;
    });
  }

  const loader = new GLTFLoader(manager);
  loader.setMeshoptDecoder(MeshoptDecoder);

  const draco = getOrCreateDracoLoader();
  if (draco) loader.setDRACOLoader(draco);

  const ktx2 = getOrCreateKtx2Loader(options.renderer);
  if (ktx2) loader.setKTX2Loader(ktx2);

  // Never pass an opaque `blob:` or `data:` prefix as `options.path` to GLTFLoader,
  // because `LoaderUtils.resolveURL('foo.bin', 'blob:http://...')` produces a broken `blob:` URL.
  const effectiveResourceBase = baseDir && !/^(blob:|data:)/i.test(baseDir) ? baseDir : '';

  return { loader, effectiveResourceBase };
}

function isLikelyHtmlPayload(buffer: ArrayBuffer): boolean {
  const bytes = new Uint8Array(buffer, 0, Math.min(256, buffer.byteLength));
  // GLB magic bytes are `glTF` (0x67 0x6C 0x54 0x46)
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x67 &&
    bytes[1] === 0x6c &&
    bytes[2] === 0x54 &&
    bytes[3] === 0x46
  ) {
    return false;
  }
  const head = new TextDecoder().decode(bytes).trimStart().toLowerCase();
  return head.startsWith('<!doctype html') || head.startsWith('<html');
}

export function inspectThreeGltf(gltf: GLTF): GltfInspectionResult {
  const meshes: string[] = [];
  const materialSlots = new Set<string>();
  const morphTargets = new Set<string>();
  const textures = new Set<THREE.Texture>();
  let triangleCount = 0;
  let hasInstancing = false;
  let hasSkinning = false;
  let hasMorphTargets = false;

  const sceneRoot = gltf.scene ?? gltf.scenes?.[0] ?? new THREE.Group();
  sceneRoot.updateMatrixWorld(true);

  sceneRoot.traverse((obj) => {
    const instanced = obj as THREE.InstancedMesh;
    if (instanced.isInstancedMesh) {
      hasInstancing = true;
      instanced.computeBoundingBox();
      instanced.computeBoundingSphere();
    }
    const skinned = obj as THREE.SkinnedMesh;
    if (skinned.isSkinnedMesh) {
      hasSkinning = true;
    }

    const mesh = obj as THREE.Mesh;
    const isRenderable =
      Boolean(mesh.isMesh) ||
      Boolean((obj as THREE.Points).isPoints) ||
      Boolean((obj as THREE.Line).isLine);
    if (!isRenderable) return;

    const meshName = obj.name || `Mesh_${meshes.length + 1}`;
    meshes.push(meshName);

    const rawMat = (obj as THREE.Mesh).material;
    const mats = Array.isArray(rawMat) ? rawMat : rawMat ? [rawMat] : [];
    for (const mat of mats) {
      if (mat?.name) materialSlots.add(mat.name);
      const pbr = mat as THREE.MeshStandardMaterial;
      for (const tex of [
        pbr.map,
        pbr.normalMap,
        pbr.roughnessMap,
        pbr.metalnessMap,
        pbr.aoMap,
        pbr.emissiveMap,
        (mat as THREE.MeshPhysicalMaterial).clearcoatMap,
        (mat as THREE.MeshPhysicalMaterial).sheenColorMap,
        (mat as THREE.MeshPhysicalMaterial).transmissionMap,
        (mat as THREE.MeshPhysicalMaterial).specularColorMap,
        (mat as THREE.MeshPhysicalMaterial).iridescenceMap,
      ]) {
        if (tex) textures.add(tex);
      }
    }
    materialSlots.add(meshName);

    if (mesh.morphTargetDictionary) {
      const targetNames = Object.keys(mesh.morphTargetDictionary);
      if (targetNames.length > 0) hasMorphTargets = true;
      for (const name of targetNames) {
        morphTargets.add(name);
      }
    } else if (mesh.morphTargetInfluences && mesh.morphTargetInfluences.length > 0) {
      hasMorphTargets = true;
      for (let i = 0; i < mesh.morphTargetInfluences.length; i += 1) {
        morphTargets.add(String(i));
      }
    }

    const geo = (obj as THREE.Mesh).geometry;
    if (geo && mesh.isMesh) {
      const instanceCount = instanced.isInstancedMesh ? Math.max(1, instanced.count) : 1;
      if (geo.index) triangleCount += Math.floor(geo.index.count / 3) * instanceCount;
      else if (geo.attributes.position) {
        triangleCount += Math.floor(geo.attributes.position.count / 3) * instanceCount;
      }
    }
  });

  const box = new THREE.Box3();
  box.setFromObject(sceneRoot);

  const min = box.isEmpty()
    ? ([0, 0, 0] as [number, number, number])
    : ([box.min.x, box.min.y, box.min.z] as [number, number, number]);
  const max = box.isEmpty()
    ? ([0, 0, 0] as [number, number, number])
    : ([box.max.x, box.max.y, box.max.z] as [number, number, number]);

  const normalizedAnimations = normalizeGltfAnimationClips(gltf.animations ?? []);
  const parserJson = (gltf.parser as { json?: { extensionsUsed?: string[] } } | undefined)?.json;
  const extensionsUsed = Array.isArray(parserJson?.extensionsUsed)
    ? [...parserJson.extensionsUsed]
    : undefined;

  return {
    meshes,
    materialSlots: [...materialSlots],
    clips: normalizedAnimations.map((clip) => ({
      name: clip.name,
      duration: clip.duration,
    })),
    morphTargets: [...morphTargets],
    triangleCount,
    bounds: { min, max },
    ...(extensionsUsed?.length ? { extensionsUsed } : {}),
    hasInstancing,
    hasSkinning,
    hasMorphTargets,
    textureCount: textures.size,
  };
}

export function parseGltfArrayBuffer(
  buffer: ArrayBuffer,
  options: GltfLoadOptions = {},
): Promise<LoadedGltfTemplate> {
  if (isLikelyHtmlPayload(buffer)) {
    return Promise.reject(
      new Error(
        '3D model path resolved to an HTML page instead of a glTF/GLB file. Verify the relative path or import/link the model folder.',
      ),
    );
  }
  return new Promise((resolve, reject) => {
    const { loader, effectiveResourceBase } = createConfiguredGltfLoader(options);
    loader.parse(
      buffer,
      effectiveResourceBase,
      (gltf) => {
        const sceneRoot = gltf.scene ?? gltf.scenes?.[0] ?? new THREE.Group();
        ensureAnimatableNodeNames(sceneRoot, gltf.animations ?? []);
        const inspection = inspectThreeGltf(gltf);
        resolve({
          scene: sceneRoot,
          animations: gltf.animations ?? [],
          inspection,
        });
      },
      (err) => reject(err instanceof Error ? err : new Error(String(err))),
    );
  });
}

export async function inspectGltfBuffer(
  buffer: ArrayBuffer,
  options: GltfLoadOptions = {},
): Promise<GltfInspectionResult> {
  const loaded = await parseGltfArrayBuffer(buffer, options);
  return loaded.inspection;
}

export function loadGltfTemplate(
  resolvedUrl: string,
  options: GltfLoadOptions = {},
): Promise<LoadedGltfTemplate> {
  const resourceBasePath =
    options.resourceBasePath !== undefined
      ? options.resourceBasePath
      : !/^(blob:|data:)/i.test(resolvedUrl)
        ? dirnamePath(resolvedUrl)
        : '';
  const cacheKey = options.cacheKey ?? `${resolvedUrl}::${resourceBasePath}`;
  const existing = templateCache.get(cacheKey);
  if (existing) return existing;

  const promise = (async () => {
    const response = await fetch(resolvedUrl);
    if (!response.ok) {
      throw new Error(`Failed to load 3D model "${resolvedUrl}" (HTTP ${response.status}).`);
    }
    const contentType = response.headers?.get?.('content-type') ?? '';
    const buffer = await response.arrayBuffer();
    if (contentType.includes('text/html') || isLikelyHtmlPayload(buffer)) {
      throw new Error(
        `3D model "${resolvedUrl}" returned HTML instead of a glTF/GLB file. Check that the folder path exists or link/import the glTF folder.`,
      );
    }
    return parseGltfArrayBuffer(buffer, {
      ...options,
      resourceBasePath,
    });
  })();

  promise.catch(() => {
    if (templateCache.get(cacheKey) === promise) {
      templateCache.delete(cacheKey);
    }
  });

  templateCache.set(cacheKey, promise);
  return promise;
}

export function cloneGltfScene(template: LoadedGltfTemplate): THREE.Object3D {
  const cloned = SkeletonUtils.clone(template.scene);
  // Ensure InstancedMesh bounding boxes/spheres and morphTargetInfluences are independent per instance.
  cloned.traverse((obj) => {
    const instanced = obj as THREE.InstancedMesh;
    if (instanced.isInstancedMesh) {
      instanced.computeBoundingBox();
      instanced.computeBoundingSphere();
    }
    const mesh = obj as THREE.Mesh;
    if (mesh.isMesh && Array.isArray(mesh.morphTargetInfluences)) {
      mesh.morphTargetInfluences = [...mesh.morphTargetInfluences];
    }
  });
  return cloned;
}
