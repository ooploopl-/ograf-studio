import {
  applyScene3DAnimationValues,
  getTrackValueAtFrame,
  parseScene3DAnimationProperty,
  type LayerAnimationTracks,
  type Scene3DElement,
} from '@ograf-editor/scene-model';

export interface RuntimeScene3DInteractiveHandle {
  scene: unknown;
  camera: unknown;
  rendererCanvas: HTMLCanvasElement;
  getNodeObject(nodeId: string): unknown | null;
  getLightObject(lightId: string): unknown | null;
  getNodeIdForObject(object: unknown): string | null;
  setEditorCameraOverride(camera: Scene3DElement['camera'] | null): void;
  setShowHelpers(visible: boolean): void;
  renderNow(): void;
}

export interface RuntimeScene3DInstance {
  readonly canvas: HTMLCanvasElement;
  readonly backend: 'webgpu' | 'webgl2' | null;
  ready(): Promise<void>;
  update(element: Scene3DElement, width: number, height: number): void;
  renderAt(elapsedMs: number): void;
  waitForGpuComplete(): Promise<void>;
  getInteractiveHandle(): RuntimeScene3DInteractiveHandle | null;
  dispose(): void;
}

export interface RuntimeThreeBridge {
  createScene3DRenderer(
    host: HTMLElement,
    element: Scene3DElement,
    options: {
      width: number;
      height: number;
      scope?: object | null;
      resolveAssetUrl?: (reference: string) => string;
      resolveAssetBasePath?: (reference: string) => string;
      onBackendReady?: (backend: 'webgpu' | 'webgl2') => void;
      onModelInspected?: (reference: string, inspection: unknown) => void;
      onError?: (error: Error) => void;
    },
  ): RuntimeScene3DInstance;
}

interface MountedScene3D {
  container: HTMLElement;
  baseElement: Scene3DElement;
  currentElement: Scene3DElement;
  width: number;
  height: number;
  elapsedMs: number;
  instance: RuntimeScene3DInstance | null;
  backend: 'webgpu' | 'webgl2' | null;
  error: Error | null;
  disposed: boolean;
  readyPromise: Promise<void>;
  observer?: ResizeObserver;
}

let registeredBridge: RuntimeThreeBridge | null = null;
let registeredAssetResolver: ((reference: string) => string) | null = null;
let registeredAssetBasePathResolver: ((reference: string) => string) | null = null;
let registeredModelInspectedListener: ((reference: string, inspection: unknown) => void) | null =
  null;
let configuredThreeRuntimeUrl: string | null = null;
const loadedBridgeByUrl = new Map<string, Promise<RuntimeThreeBridge>>();

const mountedScenes = new WeakMap<HTMLElement, MountedScene3D>();

/** Called by the Studio editor to inject the workspace Three.js WebGPU runtime directly. */
export function registerThreeRuntimeBridge(bridge: RuntimeThreeBridge): void {
  registeredBridge = bridge;
}

/**
 * Called by the Studio editor to resolve folder-referenced 3D models/textures from session memory
 * or local folders. Optional `basePathResolver` returns the logical directory (e.g. `models/Sponza/`)
 * for resolving split `.gltf` companion `.bin` & texture URIs when `resolver` returns a `blob:` URL.
 */
export function registerScene3DAssetResolver(
  resolver: ((reference: string) => string) | null,
  basePathResolver?: ((reference: string) => string) | null,
  onModelInspected?: ((reference: string, inspection: unknown) => void) | null,
): void {
  registeredAssetResolver = resolver;
  registeredAssetBasePathResolver = basePathResolver ?? null;
  registeredModelInspectedListener = onModelInspected ?? null;
}

/** Configured by exported graphics that include the optional `runtime/three-runtime.js` resource. */
export function configureThreeRuntimeUrl(url: string | null | undefined): void {
  if (url) configuredThreeRuntimeUrl = url;
}

async function resolveThreeBridge(explicitUrl?: string): Promise<RuntimeThreeBridge> {
  if (registeredBridge) return registeredBridge;
  const url = explicitUrl || configuredThreeRuntimeUrl;
  if (!url) {
    throw new Error(
      'Three.js WebGPU 3D runtime is not available. Ensure three-runtime.js is packaged or registered.',
    );
  }
  let pending = loadedBridgeByUrl.get(url);
  if (!pending) {
    pending = import(/* @vite-ignore */ url).then(
      (mod: {
        default?: RuntimeThreeBridge;
        createScene3DRenderer?: RuntimeThreeBridge['createScene3DRenderer'];
      }) => {
        const bridge =
          mod.default ??
          (mod.createScene3DRenderer ? { createScene3DRenderer: mod.createScene3DRenderer } : null);
        if (!bridge || typeof bridge.createScene3DRenderer !== 'function') {
          throw new Error('Invalid Three.js 3D runtime bundle: missing createScene3DRenderer.');
        }
        return bridge;
      },
    );
    pending.catch(() => {
      if (loadedBridgeByUrl.get(url) === pending) loadedBridgeByUrl.delete(url);
    });
    loadedBridgeByUrl.set(url, pending);
  }
  return pending;
}

function measureLocalSize(
  container: HTMLElement,
  explicit?: { width: number; height: number },
): {
  width: number;
  height: number;
} {
  if (explicit && explicit.width > 0 && explicit.height > 0) {
    return { width: Math.max(1, explicit.width), height: Math.max(1, explicit.height) };
  }
  const width = container.offsetWidth || parseFloat(container.style.width) || 640;
  const height = container.offsetHeight || parseFloat(container.style.height) || 360;
  return { width: Math.max(1, width), height: Math.max(1, height) };
}

export function mountScene3D(
  container: HTMLElement,
  element: Scene3DElement,
  options: {
    backingSize?: { width: number; height: number };
    threeRuntimeUrl?: string;
  } = {},
): void {
  const size = measureLocalSize(container, options.backingSize);
  const existing = mountedScenes.get(container);
  if (existing && !existing.disposed) {
    existing.baseElement = element;
    existing.currentElement = element;
    existing.width = size.width;
    existing.height = size.height;
    // Clear stale transient load errors when the scene or external asset registry updates.
    existing.error = null;
    existing.instance?.update(element, size.width, size.height);
    return;
  }

  container.dataset.ografScene3dHost = 'true';
  const state: MountedScene3D = {
    container,
    baseElement: element,
    currentElement: element,
    width: size.width,
    height: size.height,
    elapsedMs: 0,
    instance: null,
    backend: null,
    error: null,
    disposed: false,
    readyPromise: Promise.resolve(),
  };
  mountedScenes.set(container, state);

  if (typeof ResizeObserver !== 'undefined') {
    state.observer = new ResizeObserver(() => {
      if (state.disposed) return;
      const nextSize = measureLocalSize(container);
      if (
        Math.abs(nextSize.width - state.width) >= 1 ||
        Math.abs(nextSize.height - state.height) >= 1
      ) {
        state.width = nextSize.width;
        state.height = nextSize.height;
        state.instance?.update(state.currentElement, state.width, state.height);
      }
    });
    state.observer.observe(container);
  }

  state.readyPromise = resolveThreeBridge(options.threeRuntimeUrl)
    .then(async (bridge) => {
      if (state.disposed) return;
      const instance = bridge.createScene3DRenderer(container, state.currentElement, {
        width: state.width,
        height: state.height,
        resolveAssetUrl: (ref) => (registeredAssetResolver ? registeredAssetResolver(ref) : ref),
        resolveAssetBasePath: (ref) =>
          registeredAssetBasePathResolver ? registeredAssetBasePathResolver(ref) : '',
        onBackendReady: (backend) => {
          state.backend = backend;
          container.dataset.ografScene3dBackend = backend;
        },
        onModelInspected: (reference, inspection) => {
          state.error = null;
          registeredModelInspectedListener?.(reference, inspection);
        },
        onError: (err) => {
          state.error = err;
        },
      });
      state.instance = instance;
      await instance.ready();
      if (state.disposed) {
        instance.dispose();
        return;
      }
      state.backend = instance.backend;
      if (state.backend) container.dataset.ografScene3dBackend = state.backend;
      instance.renderAt(state.elapsedMs);
    })
    .catch((err) => {
      state.error = err instanceof Error ? err : new Error(String(err));
      throw state.error;
    });
}

export function renderScene3DAtTime(container: HTMLElement, elapsedMs: number): boolean {
  const state = mountedScenes.get(container);
  if (!state || state.disposed) return false;
  state.elapsedMs = elapsedMs;
  state.instance?.renderAt(elapsedMs);
  return true;
}

export function applyScene3DTracks(
  container: HTMLElement,
  tracks: LayerAnimationTracks,
  frame: number,
): boolean {
  const state = mountedScenes.get(container);
  if (!state || state.disposed) return false;
  const sampled: Record<string, number> = {};
  let has3DTrack = false;
  for (const [property, keyframes] of Object.entries(tracks)) {
    if (!keyframes?.length || !parseScene3DAnimationProperty(property)) continue;
    has3DTrack = true;
    sampled[property] = getTrackValueAtFrame(keyframes, frame, 0);
  }
  const nextElement = has3DTrack
    ? applyScene3DAnimationValues(state.baseElement, sampled)
    : state.baseElement;
  state.currentElement = nextElement;
  state.instance?.update(nextElement, state.width, state.height);
  return true;
}

export function getScene3DInteractiveInfo(container: HTMLElement): {
  handle: RuntimeScene3DInteractiveHandle | null;
  backend: 'webgpu' | 'webgl2' | null;
  readyPromise: Promise<void>;
} | null {
  const state = mountedScenes.get(container);
  if (!state || state.disposed) return null;
  return {
    handle: state.instance?.getInteractiveHandle() ?? null,
    backend: state.backend ?? state.instance?.backend ?? null,
    readyPromise: state.readyPromise,
  };
}

function mountedScenesWithin(root: ParentNode): MountedScene3D[] {
  const results: MountedScene3D[] = [];
  if (root instanceof HTMLElement) {
    const own = mountedScenes.get(root);
    if (own && !own.disposed) results.push(own);
  }
  for (const host of root.querySelectorAll<HTMLElement>('[data-ograf-scene3d-host="true"]')) {
    const state = mountedScenes.get(host);
    if (state && !state.disposed) results.push(state);
  }
  return results;
}

export async function waitForScene3DReady(
  root: ParentNode,
  gpuWork: 'submitted' | 'completed' = 'completed',
): Promise<void> {
  const entries = mountedScenesWithin(root);
  if (entries.length === 0) return;
  await Promise.all(
    entries.map(async (entry) => {
      await entry.readyPromise;
      if (entry.error) throw entry.error;
      if (gpuWork === 'completed' && entry.instance && !entry.disposed) {
        await entry.instance.waitForGpuComplete();
      }
    }),
  );
}

export function disposeScene3D(container: HTMLElement): void {
  const state = mountedScenes.get(container);
  if (!state) return;
  state.disposed = true;
  state.observer?.disconnect();
  state.instance?.dispose();
  state.instance = null;
  mountedScenes.delete(container);
  delete container.dataset.ografScene3dHost;
  delete container.dataset.ografScene3dBackend;
}
