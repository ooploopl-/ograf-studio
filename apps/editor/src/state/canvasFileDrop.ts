import {
  createAsset,
  createMediaPaint,
  createModelNode3D,
  getElementMediaPaint,
  parseLottieJson,
  type Camera3D,
  type Layer,
  type Vec3,
} from '@ograf-editor/scene-model';
import { prepareAssetImport } from './assetImport';
import {
  isGltfModelFile,
  loadExternalGltfBundle,
  useExternalAssetStore,
  type BundleFileInput,
} from './externalAssetStore';
import { mediaFileImportError } from '../panels/mediaFileImport';
import { getActiveComposition, useProjectStore } from './projectStore';
import { runDiscreteHistoryStep } from './historyStore';
import { useSelectionStore } from './selectionStore';
import { useScene3DEditStore } from './scene3DEditStore';

export type CanvasDropKind = 'image' | 'video' | 'font' | 'lottie' | 'model3d' | 'unsupported';
export function canvasDropKind(file: Pick<File, 'name' | 'type'>): CanvasDropKind {
  const extension = file.name.split('.').at(-1)?.toLowerCase() ?? '';
  if (
    ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'svg'].includes(extension) ||
    file.type.startsWith('image/')
  )
    return 'image';
  if (['mp4', 'webm'].includes(extension) || ['video/mp4', 'video/webm'].includes(file.type))
    return 'video';
  if (['woff', 'woff2', 'otf', 'ttf'].includes(extension)) return 'font';
  if (
    extension === 'glb' ||
    extension === 'gltf' ||
    file.type === 'model/gltf-binary' ||
    file.type === 'model/gltf+json'
  )
    return 'model3d';
  if (extension === 'json' || file.type === 'application/json') return 'lottie';
  return 'unsupported';
}

export function canvasDropPlacement(
  width: number,
  height: number,
  canvas: { width: number; height: number },
  point: { x: number; y: number },
) {
  const scale = Math.min(1, (canvas.width * 0.8) / width, (canvas.height * 0.8) / height);
  const w = width * scale,
    h = height * scale;
  return { x: point.x - w / 2, y: point.y - h / 2, width: w, height: h };
}

/** Pure framing camera calculation for a bounding box (kept dependency-free for Node tests). */
export function fitCameraToBounds3D(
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

interface FileSystemEntryLike {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath?: string;
  file?: (success: (file: File) => void, error?: (err: unknown) => void) => void;
  createReader?: () => {
    readEntries: (
      success: (entries: FileSystemEntryLike[]) => void,
      error?: (err: unknown) => void,
    ) => void;
  };
}

async function readAllDirectoryEntries(entry: FileSystemEntryLike): Promise<FileSystemEntryLike[]> {
  if (!entry.createReader) return [];
  const reader = entry.createReader();
  const collected: FileSystemEntryLike[] = [];
  while (true) {
    const batch = await new Promise<FileSystemEntryLike[]>((resolve, reject) => {
      reader.readEntries(resolve, reject);
    });
    if (!batch.length) break;
    collected.push(...batch);
  }
  return collected;
}

async function collectEntriesRecursive(
  entry: FileSystemEntryLike,
  prefix = '',
  out: BundleFileInput[] = [],
): Promise<BundleFileInput[]> {
  if (entry.isFile && entry.file) {
    const file = await new Promise<File>((resolve, reject) => {
      entry.file!(resolve, reject);
    });
    const rel = prefix ? `${prefix}/${file.name}` : file.name;
    out.push({ file, relativePath: rel });
    return out;
  }
  if (entry.isDirectory) {
    const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
    const children = await readAllDirectoryEntries(entry);
    for (const child of children) {
      await collectEntriesRecursive(child, nextPrefix, out);
    }
  }
  return out;
}

/**
 * Extracts dropped files (including recursively traversing dropped directories via
 * `webkitGetAsEntry()` so dragging a glTF folder onto the canvas preserves companion `.bin` & textures).
 */
export async function readDroppedFilesWithPaths(
  dataTransfer: DataTransfer,
): Promise<BundleFileInput[]> {
  const items = [...(dataTransfer.items ?? [])];
  const entries: FileSystemEntryLike[] = [];
  for (const item of items) {
    const rawFn = (item as unknown as { webkitGetAsEntry?: () => FileSystemEntryLike | null })
      .webkitGetAsEntry;
    const entry = typeof rawFn === 'function' ? rawFn.call(item) : null;
    if (entry) entries.push(entry);
  }

  if (entries.some((entry) => entry.isDirectory)) {
    const collected: BundleFileInput[] = [];
    for (const entry of entries) {
      await collectEntriesRecursive(entry, '', collected);
    }
    return collected;
  }

  return [...dataTransfer.files].map((file) => {
    const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath;
    return rel ? { file, relativePath: rel } : { file };
  });
}

export function isGltfBundleDrop(entries: ReadonlyArray<File | BundleFileInput>): boolean {
  const files = entries.map((e) => (e instanceof File ? e : e.file));
  return files.some((file) => isGltfModelFile(file));
}

export function applyCanvasBrandColor(
  reference: { tokenId: string; projectId: string; compositionId: string },
  targetId: string,
): void {
  const state = useProjectStore.getState();
  if (
    state.project.id !== reference.projectId ||
    state.activeCompositionId !== reference.compositionId
  )
    throw new Error('This Brand Kit color belongs to a different document.');
  const composition = getActiveComposition(state.project, state.activeCompositionId);
  const token = composition.designSystem.tokens.find(
    (item) => item.id === reference.tokenId && item.type === 'color',
  );
  const layer = composition.layers.find((item) => item.id === targetId);
  if (!token) throw new Error('This color is not available in the active template.');
  if (!layer || layer.isLocked) throw new Error('Drop the color on an unlocked object.');
  const element = layer.element;
  if (!['text', 'rectangle', 'ellipse', 'path', 'pattern'].includes(element.type))
    throw new Error('This object does not have an editable color fill.');
  const property = element.type === 'text' && !element.fill ? 'color' : 'fill';
  runDiscreteHistoryStep(
    () => state.bindDesignToken(layer.id, token.id, property),
    'Apply Brand Kit color',
  );
}

function sameLayer(before: Layer | undefined, after: Layer | undefined): boolean {
  return (
    !!before &&
    !!after &&
    !after.isLocked &&
    JSON.stringify(before.element) === JSON.stringify(after.element)
  );
}

/**
 * Places one or more glTF/GLB models (along with any companion `.bin` & external textures dropped
 * together or inside a dropped folder) onto the canvas without bundling bytes into `.ogs`.
 */
export async function placeCanvasModelBundle(
  entries: ReadonlyArray<File | BundleFileInput>,
  point: { x: number; y: number },
  targetId?: string,
): Promise<{ layerId: string | null; warning?: string }> {
  const initial = useProjectStore.getState();
  const projectId = initial.project.id;
  const initialComposition = getActiveComposition(initial.project, initial.activeCompositionId);

  const bundle = await loadExternalGltfBundle(entries);
  if (bundle.models.length === 0) {
    throw new Error('No .glb or .gltf model files were found in the dropped selection.');
  }

  const current = useProjectStore.getState();
  if (current.project.id !== projectId || current.activeCompositionId !== initialComposition.id) {
    throw new Error('The document changed while importing. Drop the files again.');
  }
  const composition = getActiveComposition(current.project, current.activeCompositionId);
  const nextTarget = composition.layers.find((layer) => layer.id === targetId);

  let selected: string | null = null;
  let firstAddedNodeId: string | null = null;

  runDiscreteHistoryStep(() => {
    const store = useProjectStore.getState();
    const createdNodes = bundle.models.map((model) => {
      const asset = createAsset({
        name: model.fileName,
        kind: 'model3d',
        dataUri: '',
        sourcePath: model.sourcePath,
        packagePath: model.sourcePath,
        mimeType: model.mimeType,
        originalFileName: model.fileName,
        byteSize: model.byteSize,
      });
      const assetId = store.addPreparedAsset(asset);
      useExternalAssetStore.getState().bindAssetIdToPath(assetId, model.sourcePath);
      const firstClip = model.inspection?.clips[0]?.name ?? null;
      const modelNode = createModelNode3D(
        model.fileName.replace(/\.[^.]+$/, '') || '3D Model',
        `asset:${assetId}`,
      );
      if (firstClip && modelNode.animation) {
        modelNode.animation.clipName = firstClip;
      }
      return { node: modelNode, bounds: model.inspection?.bounds };
    });

    firstAddedNodeId = createdNodes[0]?.node.id ?? null;

    if (nextTarget && !nextTarget.isLocked && nextTarget.element.type === 'scene3d') {
      store.updateLayerElement(nextTarget.id, {
        nodes: [...nextTarget.element.nodes, ...createdNodes.map((c) => c.node)],
      });
      selected = nextTarget.id;
      return;
    }

    const id = store.addLayer('scene3d', canvasDropPlacement(800, 450, composition, point));
    const createdLayer = getActiveComposition(
      useProjectStore.getState().project,
      initialComposition.id,
    ).layers.find((candidate) => candidate.id === id);
    if (createdLayer && createdLayer.element.type === 'scene3d') {
      const firstBounds = createdNodes.find((c) => c.bounds)?.bounds;
      const nextCamera =
        firstBounds &&
        (firstBounds.min[0] !== firstBounds.max[0] ||
          firstBounds.min[1] !== firstBounds.max[1] ||
          firstBounds.min[2] !== firstBounds.max[2])
          ? fitCameraToBounds3D(firstBounds, createdLayer.element.camera)
          : createdLayer.element.camera;
      store.updateLayerElement(id, {
        nodes: createdNodes.map((c) => c.node),
        camera: nextCamera,
      });
    }
    const label = bundle.models[0]!.fileName.replace(/\.[^.]+$/, '') || '3D Scene';
    store.renameLayer(id, label);
    selected = id;
  }, 'Import 3D model');

  if (selected) {
    useSelectionStore.getState().select(selected);
    if (firstAddedNodeId) useScene3DEditStore.getState().selectNode(firstAddedNodeId);
  }

  const warning =
    bundle.missingCompanions.length > 0
      ? `Missing companion files for ${bundle.missingCompanions[0]!.modelPath}: ${bundle.missingCompanions[0]!.missing.slice(0, 3).join(', ')}. Drop the whole glTF folder or use Link Folder…`
      : undefined;

  return { layerId: selected, ...(warning ? { warning } : {}) };
}

/** Decode first, then publish asset and layer changes together as one history step. */
export async function placeCanvasNonImage(
  file: File,
  point: { x: number; y: number },
  targetId?: string,
  replace = false,
): Promise<string | null> {
  const kind = canvasDropKind(file);
  if (kind === 'model3d') {
    if (replace) throw new Error('Alt-drop replaces an image or video source.');
    if (file.size <= 0) throw new Error(`${file.name} is empty.`);
    const result = await placeCanvasModelBundle([file], point, targetId);
    return result.layerId;
  }

  const initial = useProjectStore.getState();
  const projectId = initial.project.id;
  const initialComposition = getActiveComposition(initial.project, initial.activeCompositionId);
  const target = initialComposition.layers.find((layer) => layer.id === targetId);
  if (kind !== 'video' && kind !== 'font' && kind !== 'lottie')
    throw new Error(
      `${file.name}: unsupported file. Use an image, SVG, MP4, WebM, Lottie JSON, GLB/glTF 3D model, or font.`,
    );
  if (file.size <= 0) throw new Error(`${file.name} is empty.`);
  if (replace && kind !== 'video') throw new Error('Alt-drop replaces an image or video source.');
  if (replace && (!target || target.isLocked || !getElementMediaPaint(target.element)))
    throw new Error('Alt-drop a video onto an unlocked video-filled object.');
  if (kind === 'font' && target && (target.isLocked || target.element.type !== 'text'))
    throw new Error('Drop a font onto an unlocked text object, or onto empty canvas to import it.');
  if (kind === 'video') {
    const error = mediaFileImportError(file);
    if (error) throw new Error(error);
  }
  const lottie = kind === 'lottie' ? parseLottieJson(await file.text()) : undefined;
  const prepared = kind === 'lottie' ? undefined : await prepareAssetImport(file);
  const current = useProjectStore.getState();
  if (current.project.id !== projectId || current.activeCompositionId !== initialComposition.id)
    throw new Error('The document changed while importing. Drop the file again.');
  const composition = getActiveComposition(current.project, current.activeCompositionId);
  const nextTarget = composition.layers.find((layer) => layer.id === targetId);
  if ((replace || (kind === 'font' && target)) && !sameLayer(target, nextTarget))
    throw new Error('The target changed while importing. Drop the file again.');
  if (kind === 'video' && (!prepared?.width || !prepared.height))
    throw new Error(`${file.name}: the browser could not read its video dimensions.`);
  let selected: string | null = null;
  runDiscreteHistoryStep(
    () => {
      const store = useProjectStore.getState();
      const assetId = prepared ? store.addPreparedAsset(prepared.asset) : undefined;
      if (kind === 'font') {
        if (nextTarget && assetId && prepared?.asset.fontFamily) {
          const actualFont = getActiveComposition(
            useProjectStore.getState().project,
            initialComposition.id,
          ).assets.find((item) => item.id === assetId);
          store.updateLayerElement(nextTarget.id, {
            fontFamily: actualFont?.fontFamily ?? prepared.asset.fontFamily,
          });
          selected = nextTarget.id;
        }
        return;
      }
      if (kind === 'video' && replace && nextTarget && assetId) {
        store.updateLayerElement(nextTarget.id, {
          fill: {
            ...getElementMediaPaint(nextTarget.element)!,
            source: { kind: 'clip', src: `asset:${assetId}` },
          },
        });
        selected = nextTarget.id;
        return;
      }
      const width = kind === 'lottie' ? Number(lottie?.w) : prepared!.width!;
      const height = kind === 'lottie' ? Number(lottie?.h) : prepared!.height!;
      const safeWidth = Number.isFinite(width) && width > 0 ? width : 640;
      const safeHeight = Number.isFinite(height) && height > 0 ? height : 360;
      const id = store.addLayer(
        kind === 'lottie' ? 'lottie' : 'rectangle',
        canvasDropPlacement(safeWidth, safeHeight, composition, point),
      );
      if (kind === 'lottie') store.updateLayerElement(id, { animationData: lottie });
      else
        store.updateLayerElement(id, {
          fill: createMediaPaint({ source: { kind: 'clip', src: `asset:${assetId}` } }),
        });
      store.renameLayer(id, file.name.replace(/\.[^.]+$/, '') || 'Imported');
      selected = id;
    },
    kind === 'font'
      ? 'Import font'
      : replace
        ? 'Replace video'
        : kind === 'lottie'
          ? 'Import Lottie'
          : 'Import video',
  );
  if (selected) {
    useSelectionStore.getState().select(selected);
  }
  return selected;
}
