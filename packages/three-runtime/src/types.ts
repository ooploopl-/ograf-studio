import type {
  Camera3D,
  Material3D,
  Scene3DElement,
  Transform3D,
  Vec3,
} from '@ograf-editor/scene-model';

export type Scene3DBackendKind = 'webgpu' | 'webgl2';

export type Scene3DAssetResolver = (reference: string) => string;
export type Scene3DAssetBasePathResolver = (reference: string) => string;

export interface Scene3DRendererOptions {
  width: number;
  height: number;
  scope?: object | null;
  resolveAssetUrl?: Scene3DAssetResolver;
  /**
   * Optional resolver returning the logical/folder base directory (e.g. `models/Sponza/`)
   * for a model reference whose `resolveAssetUrl` returns an opaque `blob:` URL.
   * Used by `GLTFLoader` to resolve sibling `.bin` buffers and external textures.
   */
  resolveAssetBasePath?: Scene3DAssetBasePathResolver;
  onBackendReady?: (backend: Scene3DBackendKind) => void;
  onModelInspected?: (reference: string, inspection: GltfInspectionResult) => void;
  onError?: (error: Error) => void;
}

export interface Scene3DInteractiveHandle {
  /** Underlying Three.js objects typed opaquely at the boundary so callers stay decoupled. */
  scene: unknown;
  camera: unknown;
  rendererCanvas: HTMLCanvasElement;
  getNodeObject(nodeId: string): unknown | null;
  getLightObject(lightId: string): unknown | null;
  getNodeIdForObject(object: unknown): string | null;
  setEditorCameraOverride(camera: Camera3D | null): void;
  setShowHelpers(visible: boolean): void;
  renderNow(): void;
}

export interface Scene3DRendererInstance {
  readonly canvas: HTMLCanvasElement;
  readonly backend: Scene3DBackendKind | null;
  ready(): Promise<void>;
  update(element: Scene3DElement, width: number, height: number): void;
  renderAt(elapsedMs: number): void;
  waitForGpuComplete(): Promise<void>;
  getInteractiveHandle(): Scene3DInteractiveHandle | null;
  dispose(): void;
}

export interface GltfInspectionResult {
  meshes: string[];
  materialSlots: string[];
  clips: Array<{ name: string; duration: number }>;
  morphTargets: string[];
  triangleCount: number;
  bounds: { min: Vec3; max: Vec3 };
  extensionsUsed?: string[];
  hasInstancing?: boolean;
  hasSkinning?: boolean;
  hasMorphTargets?: boolean;
  textureCount?: number;
}

export interface MaterialPreviewController {
  ready(): Promise<void>;
  updateMaterial(material: Material3D): void;
  setShape(shape: 'sphere' | 'box' | 'torus'): void;
  setTime(elapsedSec: number): void;
  setOrbit(azimuthRad: number, polarRad: number, distance?: number): void;
  readonly backend: Scene3DBackendKind | null;
  dispose(): void;
}

export interface ViewportGizmoCallbacks {
  onSelectNode(nodeId: string | null): void;
  onPreviewNodeTransform(nodeId: string, transform: Transform3D): void;
  onCommitNodeTransform(nodeId: string, transform: Transform3D): void;
  onPreviewCamera(camera: Camera3D): void;
  onCommitCamera(camera: Camera3D): void;
}

export interface ViewportGizmoController {
  setSelectedNode(nodeId: string | null): void;
  setMode(mode: 'translate' | 'rotate' | 'scale'): void;
  setSpace(space: 'world' | 'local'): void;
  setCameraMode(mode: 'authored' | 'editor'): void;
  setSnap(enabled: boolean): void;
  syncFromElement(element: Scene3DElement): void;
  captureCamera(): Camera3D;
  frameSelected(): void;
  dispose(): void;
}

export interface ThreeRuntimeBridge {
  createScene3DRenderer(
    host: HTMLElement,
    element: Scene3DElement,
    options: Scene3DRendererOptions,
  ): Scene3DRendererInstance;
}
