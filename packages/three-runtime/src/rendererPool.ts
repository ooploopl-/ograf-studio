import * as THREE from 'three/webgpu';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Environment3DPreset } from '@ograf-editor/scene-model';
import type { Scene3DBackendKind } from './types';

export const MAX_3D_BACKING_AXIS = 4096;
export const MAX_3D_BACKING_PIXELS = 8_388_608;

export interface SharedWebGPURendererEntry {
  renderer: THREE.WebGPURenderer;
  canvas: HTMLCanvasElement;
  backend: Scene3DBackendKind | null;
  initPromise: Promise<void>;
  users: number;
  disposed: boolean;
  envTextures: Map<Environment3DPreset, THREE.Texture | null>;
  pmrem: THREE.PMREMGenerator | null;
  scopeKey: object | null;
  forceWebGL: boolean;
}

const sharedPoolsWebGPU = new WeakMap<object, SharedWebGPURendererEntry>();
const sharedPoolsWebGL = new WeakMap<object, SharedWebGPURendererEntry>();
const defaultScopeKey = {};

export function clamp3DBackingSize(
  width: number,
  height: number,
  resolutionScale = 1,
): { width: number; height: number } {
  const scale = Math.max(0.25, Math.min(2, Number.isFinite(resolutionScale) ? resolutionScale : 1));
  let w = Math.max(1, Math.round(Math.max(1, width) * scale));
  let h = Math.max(1, Math.round(Math.max(1, height) * scale));
  const maxAxis = Math.max(w, h);
  if (maxAxis > MAX_3D_BACKING_AXIS) {
    const ratio = MAX_3D_BACKING_AXIS / maxAxis;
    w = Math.max(1, Math.round(w * ratio));
    h = Math.max(1, Math.round(h * ratio));
  }
  const pixels = w * h;
  if (pixels > MAX_3D_BACKING_PIXELS) {
    const ratio = Math.sqrt(MAX_3D_BACKING_PIXELS / pixels);
    w = Math.max(1, Math.round(w * ratio));
    h = Math.max(1, Math.round(h * ratio));
  }
  return { width: w, height: h };
}

function createEnvironmentScene(preset: Environment3DPreset): THREE.Scene {
  if (preset === 'studio') {
    return new RoomEnvironment();
  }
  const scene = new THREE.Scene();
  const makePanel = (
    color: number,
    intensity: number,
    pos: [number, number, number],
    scale: [number, number, number],
  ) => {
    const mat = new THREE.MeshBasicMaterial({ color });
    mat.color.multiplyScalar(intensity);
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), mat);
    mesh.position.set(...pos);
    mesh.scale.set(...scale);
    scene.add(mesh);
  };
  if (preset === 'softbox') {
    scene.background = new THREE.Color(0x1e293b);
    makePanel(0xffffff, 4.5, [0, 6, 2], [8, 0.2, 6]);
    makePanel(0xe0f2fe, 3.0, [-6, 2, 2], [0.2, 5, 6]);
    makePanel(0xfef3c7, 2.5, [6, 2, 2], [0.2, 5, 6]);
    makePanel(0x94a3b8, 1.2, [0, -5, 0], [10, 0.2, 10]);
  } else {
    // dramatic broadcast studio
    scene.background = new THREE.Color(0x090d16);
    makePanel(0x38bdf8, 6.0, [-5, 3, -3], [0.3, 6, 4]);
    makePanel(0xf8fafc, 5.0, [4, 5, 4], [5, 0.2, 3]);
    makePanel(0xf97316, 3.2, [5, 1, -4], [0.3, 4, 4]);
  }
  return scene;
}

export function getPoolEnvironmentTexture(
  entry: SharedWebGPURendererEntry,
  preset: Environment3DPreset,
): THREE.Texture | null {
  if (preset === 'none') return null;
  if (entry.envTextures.has(preset)) {
    return entry.envTextures.get(preset) ?? null;
  }
  try {
    if (!entry.pmrem) {
      entry.pmrem = new THREE.PMREMGenerator(entry.renderer);
    }
    const envScene = createEnvironmentScene(preset);
    const rt = entry.pmrem.fromScene(envScene, 0.04);
    envScene.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.geometry?.dispose();
        if (Array.isArray(mesh.material)) mesh.material.forEach((m) => m.dispose());
        else mesh.material?.dispose();
      }
    });
    entry.envTextures.set(preset, rt.texture);
    return rt.texture;
  } catch {
    entry.envTextures.set(preset, null);
    return null;
  }
}

export function acquireWebGPURenderer(
  scope: object | null | undefined,
  forceWebGL = false,
): SharedWebGPURendererEntry {
  const key = scope ?? defaultScopeKey;
  const map = forceWebGL ? sharedPoolsWebGL : sharedPoolsWebGPU;
  const existing = map.get(key);
  if (existing && !existing.disposed) {
    existing.users++;
    return existing;
  }

  const canvas = document.createElement('canvas');
  canvas.width = 2;
  canvas.height = 2;
  const renderer = new THREE.WebGPURenderer({
    canvas,
    alpha: true,
    antialias: true,
    powerPreference: 'high-performance',
    forceWebGL,
  });
  renderer.setPixelRatio(1);
  renderer.setSize(2, 2, false);
  renderer.setClearColor(0x000000, 0);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;

  const entry: SharedWebGPURendererEntry = {
    renderer,
    canvas,
    backend: null,
    initPromise: Promise.resolve(),
    users: 1,
    disposed: false,
    envTextures: new Map(),
    pmrem: null,
    scopeKey: key,
    forceWebGL,
  };

  entry.initPromise = renderer.init().then(() => {
    const backendObj = renderer.backend as { isWebGPUBackend?: boolean } | undefined;
    entry.backend = backendObj?.isWebGPUBackend ? 'webgpu' : 'webgl2';
  });

  map.set(key, entry);
  return entry;
}

export function releaseWebGPURenderer(entry: SharedWebGPURendererEntry): void {
  if (entry.disposed) return;
  entry.users = Math.max(0, entry.users - 1);
  if (entry.users > 0) return;
  entry.disposed = true;
  if (entry.scopeKey) {
    const map = entry.forceWebGL ? sharedPoolsWebGL : sharedPoolsWebGPU;
    if (map.get(entry.scopeKey) === entry) map.delete(entry.scopeKey);
  }
  for (const tex of entry.envTextures.values()) {
    tex?.dispose();
  }
  entry.envTextures.clear();
  entry.pmrem?.dispose();
  entry.pmrem = null;
  try {
    entry.renderer.dispose();
  } catch {
    // Ignore teardown errors during context/device loss
  }
}

export async function waitForPoolGpuComplete(entry: SharedWebGPURendererEntry): Promise<void> {
  await entry.initPromise;
  if (entry.disposed) return;
  const backend = entry.renderer.backend as {
    isWebGPUBackend?: boolean;
    device?: { queue?: { onSubmittedWorkDone?: () => Promise<void> } };
    gl?: WebGL2RenderingContext;
  };
  if (backend?.isWebGPUBackend && backend.device?.queue?.onSubmittedWorkDone) {
    await backend.device.queue.onSubmittedWorkDone();
    return;
  }
  const gl = backend?.gl;
  if (gl && typeof gl.fenceSync === 'function') {
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!sync) return;
    gl.flush();
    await new Promise<void>((resolve) => {
      const deadline = Date.now() + 15_000;
      const poll = () => {
        if (entry.disposed || Date.now() > deadline) {
          try {
            gl.deleteSync(sync);
          } catch {
            // ignore
          }
          resolve();
          return;
        }
        const status = gl.clientWaitSync(sync, 0, 0);
        if (
          status === gl.ALREADY_SIGNALED ||
          status === gl.CONDITION_SATISFIED ||
          status === gl.WAIT_FAILED
        ) {
          gl.deleteSync(sync);
          resolve();
          return;
        }
        setTimeout(poll, 0);
      };
      poll();
    });
  }
}
