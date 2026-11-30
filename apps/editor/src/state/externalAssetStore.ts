import { create } from 'zustand';
import type { GltfInspectionResult } from '@ograf-editor/three-runtime';
import type { Asset, Project } from '@ograf-editor/scene-model';
import { assetIdFromReference } from '@ograf-editor/scene-model';

/**
 * Session-only, in-memory registry for folder-referenced external files (3D glTF/GLB models,
 * split `.bin` buffers, external PBR texture maps, etc.).
 *
 * IMPORTANT: Nothing stored here is ever serialized into `.ogs` project JSON. `.ogs` files only
 * keep clean relative folder paths (`Asset.sourcePath`, e.g. `models/Sponza/Sponza.gltf`) with
 * empty `dataUri`, matching image-folder references without bloating `.ogs` files.
 */
export interface ExternalAssetEntry {
  sourcePath: string;
  assetId?: string;
  fileName: string;
  mimeType: string;
  byteSize: number;
  bytes: Uint8Array;
  objectUrl: string;
  inspection?: GltfInspectionResult;
  /** External companion relative URIs declared inside a `.gltf` JSON manifest, if any. */
  declaredCompanions?: string[];
}

export interface DirectoryHandleLike {
  name: string;
  kind?: 'directory';
  getDirectoryHandle(name: string): Promise<DirectoryHandleLike>;
  getFileHandle(name: string): Promise<{ kind?: 'file'; name?: string; getFile(): Promise<File> }>;
  values?: () => AsyncIterable<
    DirectoryHandleLike | { kind?: 'file'; name: string; getFile(): Promise<File> }
  >;
}

export interface BundleFileInput {
  file: File;
  relativePath?: string;
}

export interface LoadedExternalModelInfo {
  fileName: string;
  sourcePath: string;
  mimeType: string;
  byteSize: number;
  inspection?: GltfInspectionResult;
  missingCompanions: string[];
}

interface ExternalAssetState {
  entriesByPath: Record<string, ExternalAssetEntry>;
  pathByAssetId: Record<string, string>;
  /** Inspection metadata keyed by raw reference (`asset:<id>` or relative path) for live-loaded models. */
  inspectionsByRef: Record<string, GltfInspectionResult>;
  linkedFolderName: string | null;
  /** Relative paths of `.gltf`/`.glb` files discovered inside the currently linked local folder. */
  discoveredFolderModels: string[];
  revision: number;
  registerExternalFile: (options: {
    sourcePath: string;
    assetId?: string;
    fileName: string;
    mimeType: string;
    bytes: Uint8Array;
    inspection?: GltfInspectionResult;
    declaredCompanions?: string[];
  }) => ExternalAssetEntry;
  bindAssetIdToPath: (assetId: string, sourcePath: string) => void;
  setInspection: (sourcePath: string, inspection: GltfInspectionResult) => void;
  setInspectionForReference: (
    reference: string,
    inspection: GltfInspectionResult,
    assetsLookup?: readonly Asset[],
  ) => void;
  getBySourcePath: (sourcePath: string) => ExternalAssetEntry | undefined;
  getByAssetId: (assetId: string) => ExternalAssetEntry | undefined;
  setLinkedFolder: (handle: DirectoryHandleLike | null, discoveredModels?: string[]) => void;
  setDiscoveredFolderModels: (models: string[]) => void;
  clear: () => void;
}

let linkedDirectoryHandle: DirectoryHandleLike | null = null;
const pendingFolderReads = new Map<string, Promise<ExternalAssetEntry | null>>();

export function normalizeExternalSourcePath(raw: string): string {
  const cleaned = raw.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const out: string[] = [];
  for (const segment of cleaned.split('/')) {
    if (!segment || segment === '.') continue;
    if (segment === '..') {
      if (out.length > 0) out.pop();
    } else {
      out.push(segment);
    }
  }
  return out.join('/');
}

export function dirnameExternalPath(sourcePath: string): string {
  const normalized = normalizeExternalSourcePath(sourcePath);
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(0, idx + 1) : '';
}

export function resolveRelativeExternalPath(baseDir: string, relativeUri: string): string {
  const trimmed = relativeUri.split(/[?#]/)[0]?.trim() ?? '';
  if (!trimmed || /^(data:|blob:|https?:\/\/)/i.test(trimmed)) return '';
  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    // Keep raw path if not valid percent-encoding.
  }
  return normalizeExternalSourcePath(`${baseDir}${decoded.replace(/\\/g, '/')}`);
}

export function sanitizeExternalFileName(name: string): string {
  const cleaned = name
    .trim()
    .replace(/[/\\?%*:|"<>]/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
  return cleaned || 'asset.bin';
}

export function defaultModelSourcePath(fileName: string): string {
  return `models/${sanitizeExternalFileName(fileName)}`;
}

export function mimeTypeForExternalFile(fileName: string, fallbackType?: string): string {
  const ext = fileName.split('.').at(-1)?.toLowerCase() ?? '';
  switch (ext) {
    case 'glb':
      return 'model/gltf-binary';
    case 'gltf':
      return 'model/gltf+json';
    case 'bin':
      return 'application/octet-stream';
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'webp':
      return 'image/webp';
    case 'avif':
      return 'image/avif';
    case 'ktx2':
      return 'image/ktx2';
    case 'hdr':
    case 'exr':
      return 'application/octet-stream';
    default:
      return fallbackType || 'application/octet-stream';
  }
}

export function isGltfModelFile(file: Pick<File, 'name' | 'type'>): boolean {
  const ext = file.name.split('.').at(-1)?.toLowerCase() ?? '';
  return (
    ext === 'glb' ||
    ext === 'gltf' ||
    file.type === 'model/gltf-binary' ||
    file.type === 'model/gltf+json'
  );
}

export function isGltfCompanionFile(file: Pick<File, 'name' | 'type'>): boolean {
  const ext = file.name.split('.').at(-1)?.toLowerCase() ?? '';
  return ['bin', 'png', 'jpg', 'jpeg', 'webp', 'avif', 'ktx2', 'hdr', 'exr'].includes(ext);
}

/**
 * Extracts all external relative URIs (`buffers[].uri`, `images[].uri`) declared in a `.gltf`
 * JSON manifest, ignoring embedded `data:` URIs and absolute `http(s):` / `blob:` URLs.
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
      if (!trimmed || /^(data:|blob:|https?:\/\/)/i.test(trimmed)) return;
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

function lookupEntryByPath(
  entriesByPath: Record<string, ExternalAssetEntry>,
  rawPath: string,
): ExternalAssetEntry | undefined {
  const normalized = normalizeExternalSourcePath(rawPath);
  if (entriesByPath[normalized]) return entriesByPath[normalized];
  try {
    const decoded = normalizeExternalSourcePath(decodeURIComponent(rawPath));
    if (decoded !== normalized && entriesByPath[decoded]) return entriesByPath[decoded];
  } catch {
    // Ignore malformed URI sequences.
  }
  return undefined;
}

/** Returns any external `.bin` or texture companion paths declared by a `.gltf` that are not yet loaded. */
export function findMissingGltfCompanions(
  sourcePath: string,
  entriesByPath: Record<string, ExternalAssetEntry> = useExternalAssetStore.getState()
    .entriesByPath,
): string[] {
  const entry = lookupEntryByPath(entriesByPath, sourcePath);
  if (!entry?.declaredCompanions?.length) return [];
  const baseDir = dirnameExternalPath(entry.sourcePath);
  const missing: string[] = [];
  for (const uri of entry.declaredCompanions) {
    const resolvedPath = resolveRelativeExternalPath(baseDir, uri);
    if (resolvedPath && !lookupEntryByPath(entriesByPath, resolvedPath)) {
      missing.push(uri);
    }
  }
  return missing;
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export const useExternalAssetStore = create<ExternalAssetState>((set, get) => ({
  entriesByPath: {},
  pathByAssetId: {},
  inspectionsByRef: {},
  linkedFolderName: null,
  discoveredFolderModels: [],
  revision: 0,

  registerExternalFile({
    sourcePath,
    assetId,
    fileName,
    mimeType,
    bytes,
    inspection,
    declaredCompanions,
  }) {
    const normalized = normalizeExternalSourcePath(sourcePath);
    const prev = get().entriesByPath[normalized];
    if (prev?.objectUrl) {
      try {
        URL.revokeObjectURL(prev.objectUrl);
      } catch {
        // Ignore in non-browser test environments.
      }
    }
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: mimeType || 'application/octet-stream' });
    const objectUrl =
      typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
        ? URL.createObjectURL(blob)
        : normalized;
    const entry: ExternalAssetEntry = {
      sourcePath: normalized,
      ...(assetId ? { assetId } : prev?.assetId ? { assetId: prev.assetId } : {}),
      fileName,
      mimeType,
      byteSize: copy.byteLength,
      bytes: copy,
      objectUrl,
      ...(inspection ? { inspection } : prev?.inspection ? { inspection: prev.inspection } : {}),
      ...(declaredCompanions !== undefined
        ? { declaredCompanions }
        : prev?.declaredCompanions !== undefined
          ? { declaredCompanions: prev.declaredCompanions }
          : {}),
    };
    set((state) => ({
      entriesByPath: { ...state.entriesByPath, [normalized]: entry },
      pathByAssetId: entry.assetId
        ? { ...state.pathByAssetId, [entry.assetId]: normalized }
        : state.pathByAssetId,
      inspectionsByRef: entry.inspection
        ? {
            ...state.inspectionsByRef,
            [normalized]: entry.inspection,
            ...(entry.assetId ? { [`asset:${entry.assetId}`]: entry.inspection } : {}),
          }
        : state.inspectionsByRef,
      revision: state.revision + 1,
    }));
    return entry;
  },

  bindAssetIdToPath(assetId, sourcePath) {
    const normalized = normalizeExternalSourcePath(sourcePath);
    set((state) => {
      const existing = state.entriesByPath[normalized];
      return {
        pathByAssetId: { ...state.pathByAssetId, [assetId]: normalized },
        ...(existing
          ? {
              entriesByPath: {
                ...state.entriesByPath,
                [normalized]: { ...existing, assetId },
              },
              ...(existing.inspection
                ? {
                    inspectionsByRef: {
                      ...state.inspectionsByRef,
                      [`asset:${assetId}`]: existing.inspection,
                    },
                  }
                : {}),
            }
          : {}),
        revision: state.revision + 1,
      };
    });
  },

  setInspection(sourcePath, inspection) {
    const normalized = normalizeExternalSourcePath(sourcePath);
    set((state) => {
      const existing = state.entriesByPath[normalized];
      return {
        ...(existing
          ? {
              entriesByPath: {
                ...state.entriesByPath,
                [normalized]: { ...existing, inspection },
              },
            }
          : {}),
        inspectionsByRef: {
          ...state.inspectionsByRef,
          [normalized]: inspection,
          ...(existing?.assetId ? { [`asset:${existing.assetId}`]: inspection } : {}),
        },
        revision: state.revision + 1,
      };
    });
  },

  setInspectionForReference(reference, inspection, assetsLookup) {
    const trimmed = reference.trim();
    if (!trimmed) return;
    const id = assetIdFromReference(trimmed);
    const state = get();
    const resolvedPath = id
      ? (state.pathByAssetId[id] ?? assetsLookup?.find((a) => a.id === id)?.sourcePath)
      : normalizeExternalSourcePath(trimmed);
    const normalizedPath = resolvedPath ? normalizeExternalSourcePath(resolvedPath) : '';
    set((prev) => {
      const existingEntry = normalizedPath ? prev.entriesByPath[normalizedPath] : undefined;
      return {
        ...(existingEntry
          ? {
              entriesByPath: {
                ...prev.entriesByPath,
                [normalizedPath]: { ...existingEntry, inspection },
              },
            }
          : {}),
        inspectionsByRef: {
          ...prev.inspectionsByRef,
          [trimmed]: inspection,
          ...(normalizedPath ? { [normalizedPath]: inspection } : {}),
        },
      };
    });
  },

  getBySourcePath(sourcePath) {
    return lookupEntryByPath(get().entriesByPath, sourcePath);
  },

  getByAssetId(assetId) {
    const state = get();
    const path = state.pathByAssetId[assetId];
    return path ? state.entriesByPath[path] : undefined;
  },

  setLinkedFolder(handle, discoveredModels = []) {
    linkedDirectoryHandle = handle;
    set((state) => ({
      linkedFolderName: handle?.name ?? null,
      discoveredFolderModels: discoveredModels,
      revision: state.revision + 1,
    }));
  },

  setDiscoveredFolderModels(models) {
    set((state) => ({
      discoveredFolderModels: models,
      revision: state.revision + 1,
    }));
  },

  clear() {
    const entries = Object.values(get().entriesByPath);
    for (const entry of entries) {
      try {
        URL.revokeObjectURL(entry.objectUrl);
      } catch {
        // Ignore.
      }
    }
    linkedDirectoryHandle = null;
    pendingFolderReads.clear();
    set({
      entriesByPath: {},
      pathByAssetId: {},
      inspectionsByRef: {},
      linkedFolderName: null,
      discoveredFolderModels: [],
      revision: 0,
    });
  },
}));

async function tryInspectModelBuffer(
  buffer: ArrayBuffer,
  sourcePath: string,
): Promise<GltfInspectionResult | undefined> {
  try {
    const { inspectGltfBuffer } = await import('@ograf-editor/three-runtime');
    const resourceBasePath = dirnameExternalPath(sourcePath);
    return await inspectGltfBuffer(buffer, {
      resourceBasePath,
      resolveAssetUrl: (ref) => resolveEditorScene3DAssetUrl(ref),
    });
  } catch {
    return undefined;
  }
}

/**
 * Loads a single `.glb`/`.gltf` File into session memory ONLY (no base64 in `.ogs`), inspects its
 * meshes and animation clips (resolving any already-registered companions), and returns metadata.
 */
export async function loadExternalModelFile(
  file: File,
  preferredSourcePath?: string,
): Promise<LoadedExternalModelInfo> {
  const mimeType = mimeTypeForExternalFile(file.name, file.type);
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const sourcePath = normalizeExternalSourcePath(
    preferredSourcePath || defaultModelSourcePath(file.name),
  );
  const declaredCompanions =
    mimeType === 'model/gltf+json' ? extractGltfExternalUris(new TextDecoder().decode(bytes)) : [];

  useExternalAssetStore.getState().registerExternalFile({
    sourcePath,
    fileName: file.name,
    mimeType,
    bytes,
    declaredCompanions,
  });

  const inspection = await tryInspectModelBuffer(buffer, sourcePath);
  if (inspection) {
    useExternalAssetStore.getState().setInspection(sourcePath, inspection);
  }
  const missingCompanions = findMissingGltfCompanions(sourcePath);
  return {
    fileName: file.name,
    sourcePath,
    mimeType,
    byteSize: bytes.byteLength,
    ...(inspection ? { inspection } : {}),
    missingCompanions,
  };
}

/**
 * Loads a multi-file glTF bundle or entire dropped/picked folder (`.gltf` + `.bin` + textures,
 * or `.glb` files) into session memory ONLY, preserving directory layout so relative URIs inside
 * `.gltf` manifests resolve 1-to-1 with zero base64 embedded into `.ogs`.
 */
export async function loadExternalGltfBundle(
  inputs: ReadonlyArray<File | BundleFileInput>,
  options: { rootPrefix?: string } = {},
): Promise<{
  models: LoadedExternalModelInfo[];
  companionCount: number;
  missingCompanions: Array<{ modelPath: string; missing: string[] }>;
}> {
  const normalizedInputs = inputs.map((item) => {
    const file = item instanceof File ? item : item.file;
    const rawRel =
      item instanceof File
        ? ((item as File & { webkitRelativePath?: string }).webkitRelativePath ?? '')
        : (item.relativePath ??
          (item.file as File & { webkitRelativePath?: string }).webkitRelativePath ??
          '');
    return {
      file,
      relativePath: normalizeExternalSourcePath(rawRel),
    };
  });

  const modelInputs = normalizedInputs.filter((item) => isGltfModelFile(item.file));
  const companionInputs = normalizedInputs.filter(
    (item) => !isGltfModelFile(item.file) && isGltfCompanionFile(item.file),
  );

  const hasSubfolders = normalizedInputs.some((item) => item.relativePath.includes('/'));
  const rootPrefix = normalizeExternalSourcePath(options.rootPrefix ?? 'models');
  // When user multi-selects flat files (e.g. SimpleTexture.gltf + SimpleTexture.bin + testTexture.png),
  // place them together inside `models/<stem>/` so sibling URIs match cleanly without colliding across models.
  const flatBundleDir =
    !hasSubfolders && companionInputs.length > 0 && modelInputs.length > 0
      ? sanitizeExternalFileName(modelInputs[0]!.file.name.replace(/\.[^.]+$/, '') || 'model')
      : '';

  const pathFor = (item: { file: File; relativePath: string }): string => {
    if (item.relativePath) {
      return rootPrefix
        ? normalizeExternalSourcePath(`${rootPrefix}/${item.relativePath}`)
        : item.relativePath;
    }
    if (flatBundleDir) {
      return normalizeExternalSourcePath(`${rootPrefix}/${flatBundleDir}/${item.file.name}`);
    }
    return normalizeExternalSourcePath(`${rootPrefix}/${item.file.name}`);
  };

  // 1. Register all companion `.bin` & texture files FIRST so glTF inspection & loading resolve them immediately.
  const store = useExternalAssetStore.getState();
  for (const item of companionInputs) {
    const buffer = await item.file.arrayBuffer();
    const bytes = new Uint8Array(buffer);
    store.registerExternalFile({
      sourcePath: pathFor(item),
      fileName: item.file.name,
      mimeType: mimeTypeForExternalFile(item.file.name, item.file.type),
      bytes,
    });
  }

  // 2. Register and inspect all `.gltf` / `.glb` model files.
  const models: LoadedExternalModelInfo[] = [];
  const missingCompanions: Array<{ modelPath: string; missing: string[] }> = [];

  for (const item of modelInputs) {
    const sourcePath = pathFor(item);
    const loaded = await loadExternalModelFile(item.file, sourcePath);
    models.push(loaded);
    if (loaded.missingCompanions.length > 0) {
      missingCompanions.push({ modelPath: sourcePath, missing: loaded.missingCompanions });
    }
  }

  return {
    models,
    companionCount: companionInputs.length,
    missingCompanions,
  };
}

async function scanDirectoryForGltfModels(
  dir: DirectoryHandleLike,
  prefix = '',
  depth = 0,
  results: string[] = [],
): Promise<string[]> {
  if (depth > 8 || typeof dir.values !== 'function') return results;
  const skipped = new Set(['node_modules', '.git', 'dist', '.cache']);
  try {
    for await (const entry of dir.values()) {
      const name = entry.name;
      if (!name) continue;
      if (entry.kind === 'directory' || 'getDirectoryHandle' in entry) {
        if (skipped.has(name)) continue;
        const nextPrefix = prefix ? `${prefix}/${name}` : name;
        await scanDirectoryForGltfModels(
          entry as DirectoryHandleLike,
          nextPrefix,
          depth + 1,
          results,
        );
      } else {
        const lower = name.toLowerCase();
        if (lower.endsWith('.gltf') || lower.endsWith('.glb')) {
          results.push(prefix ? `${prefix}/${name}` : name);
        }
      }
    }
  } catch {
    // Ignore permission or unreadable subdirectory errors.
  }
  return results;
}

/** Opens the browser File System Access folder picker to link a local project assets folder. */
export async function pickAndLinkProjectAssetsFolder(): Promise<string | null> {
  const picker = (
    window as unknown as {
      showDirectoryPicker?: (options?: {
        mode?: 'read' | 'readwrite';
      }) => Promise<DirectoryHandleLike>;
    }
  ).showDirectoryPicker;
  if (typeof picker !== 'function') {
    throw new Error(
      'Linking a local folder requires a Chromium-based browser with File System Access API support. You can still use Import glTF Folder or drag-and-drop a folder onto the canvas.',
    );
  }
  const handle = await picker({ mode: 'read' });
  const discovered = (await scanDirectoryForGltfModels(handle)).sort((a, b) => a.localeCompare(b));
  useExternalAssetStore.getState().setLinkedFolder(handle, discovered);
  return handle.name;
}

async function readFileFromDirectoryHandle(
  rootDir: DirectoryHandleLike,
  normalizedPath: string,
): Promise<File | null> {
  const candidatePaths = [normalizedPath];
  // If the user linked e.g. `assets/gltf` and a path is `assets/gltf/Sponza/glTF/Sponza.gltf`,
  // also try stripping leading segments up to the linked folder name.
  const folderName = rootDir.name;
  const segments = normalizedPath.split('/').filter(Boolean);
  const folderIdx = segments.findIndex((seg) => seg.toLowerCase() === folderName.toLowerCase());
  if (folderIdx >= 0 && folderIdx + 1 < segments.length) {
    candidatePaths.push(segments.slice(folderIdx + 1).join('/'));
  }

  for (const candidate of candidatePaths) {
    const parts = candidate.split('/').filter(Boolean);
    if (parts.length === 0) continue;
    try {
      let dir = rootDir;
      for (let i = 0; i < parts.length - 1; i += 1) {
        dir = await dir.getDirectoryHandle(parts[i]!);
      }
      const fileHandle = await dir.getFileHandle(parts[parts.length - 1]!);
      return await fileHandle.getFile();
    } catch {
      // Try next candidate path.
    }
  }
  return null;
}

async function hydrateCompanionFileFromLinkedFolder(
  sourcePath: string,
): Promise<ExternalAssetEntry | null> {
  const normalized = normalizeExternalSourcePath(sourcePath);
  const existing = lookupEntryByPath(useExternalAssetStore.getState().entriesByPath, normalized);
  if (existing) return existing;
  if (!linkedDirectoryHandle) return null;

  const inflight = pendingFolderReads.get(normalized);
  if (inflight) return inflight;

  const task = (async () => {
    try {
      const file = await readFileFromDirectoryHandle(linkedDirectoryHandle!, normalized);
      if (!file) return null;
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      return useExternalAssetStore.getState().registerExternalFile({
        sourcePath: normalized,
        fileName: file.name,
        mimeType: mimeTypeForExternalFile(file.name, file.type),
        bytes,
      });
    } catch {
      return null;
    } finally {
      pendingFolderReads.delete(normalized);
    }
  })();

  pendingFolderReads.set(normalized, task);
  return task;
}

/**
 * Attempts to hydrate a relative path (`models/trophy.glb` or `Sponza/glTF/Sponza.gltf`)
 * from the linked local folder handle. For split `.gltf` files, automatically hydrates all
 * referenced `.bin` buffers and external texture images BEFORE registering & inspecting the model.
 */
export async function hydrateExternalAssetFromLinkedFolder(
  sourcePath: string,
  assetId?: string,
): Promise<ExternalAssetEntry | null> {
  const normalized = normalizeExternalSourcePath(sourcePath);
  const existing = lookupEntryByPath(useExternalAssetStore.getState().entriesByPath, normalized);
  if (existing) {
    if (assetId && existing.assetId !== assetId) {
      useExternalAssetStore.getState().bindAssetIdToPath(assetId, existing.sourcePath);
    }
    return existing;
  }
  if (!linkedDirectoryHandle) return null;
  const inflight = pendingFolderReads.get(normalized);
  if (inflight) return inflight;

  const task = (async () => {
    try {
      const file = await readFileFromDirectoryHandle(linkedDirectoryHandle!, normalized);
      if (!file) return null;
      const buffer = await file.arrayBuffer();
      const bytes = new Uint8Array(buffer);
      const mimeType = mimeTypeForExternalFile(file.name, file.type);

      let declaredCompanions: string[] = [];
      if (mimeType === 'model/gltf+json') {
        const text = new TextDecoder().decode(bytes);
        declaredCompanions = extractGltfExternalUris(text);
        const baseDir = dirnameExternalPath(normalized);
        // Hydrate all companion `.bin` & texture files in parallel BEFORE registering/inspecting the `.gltf`.
        await Promise.all(
          declaredCompanions.map((uri) => {
            const companionPath = resolveRelativeExternalPath(baseDir, uri);
            return companionPath ? hydrateCompanionFileFromLinkedFolder(companionPath) : null;
          }),
        );
      }

      const entry = useExternalAssetStore.getState().registerExternalFile({
        sourcePath: normalized,
        ...(assetId ? { assetId } : {}),
        fileName: file.name,
        mimeType,
        bytes,
        declaredCompanions,
      });

      if (mimeType === 'model/gltf+json' || mimeType === 'model/gltf-binary') {
        const inspection = await tryInspectModelBuffer(buffer, normalized);
        if (inspection) {
          useExternalAssetStore.getState().setInspection(normalized, inspection);
          return useExternalAssetStore.getState().getBySourcePath(normalized) ?? entry;
        }
      }
      return entry;
    } catch {
      return null;
    } finally {
      pendingFolderReads.delete(normalized);
    }
  })();

  pendingFolderReads.set(normalized, task);
  return task;
}

/** Hydrates all folder-referenced assets of a project from the currently linked directory handle. */
export async function hydrateProjectExternalAssets(assets: readonly Asset[]): Promise<number> {
  let loaded = 0;
  for (const asset of assets) {
    if (!asset.sourcePath) continue;
    const entry = await hydrateExternalAssetFromLinkedFolder(asset.sourcePath, asset.id);
    if (entry) loaded += 1;
  }
  return loaded;
}

/**
 * Returns the logical directory prefix (e.g. `models/Sponza/` or `assets/gltf/Sponza/glTF/`)
 * for a `scene3d` asset reference so `GLTFLoader` can resolve relative `.bin` & texture URIs
 * even when `resolveEditorScene3DAssetUrl` returns an opaque `blob:` URL.
 */
export function resolveEditorScene3DAssetBasePath(
  reference: string,
  assetsLookup?: readonly Asset[],
): string {
  const trimmed = reference.trim();
  if (!trimmed || /^(data:|blob:)/i.test(trimmed)) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    const idx = trimmed.lastIndexOf('/');
    return idx >= 0 ? trimmed.slice(0, idx + 1) : '';
  }

  const store = useExternalAssetStore.getState();
  const assetId = assetIdFromReference(trimmed);
  if (assetId) {
    const mappedPath = store.pathByAssetId[assetId];
    if (mappedPath) return dirnameExternalPath(mappedPath);
    const asset = assetsLookup?.find((item) => item.id === assetId);
    if (asset?.sourcePath) return dirnameExternalPath(asset.sourcePath);
    return '';
  }

  return dirnameExternalPath(trimmed);
}

/** Resolves a `scene3d` asset reference (`asset:<id>` or relative `models/foo.gltf`) to a fetchable URL. */
export function resolveEditorScene3DAssetUrl(
  reference: string,
  assetsLookup?: readonly Asset[],
): string {
  const trimmed = reference.trim();
  if (!trimmed) return '';
  if (/^(data:|blob:|https?:\/\/)/i.test(trimmed)) return trimmed;

  const store = useExternalAssetStore.getState();
  const assetId = assetIdFromReference(trimmed);
  if (assetId) {
    const byId = store.getByAssetId(assetId);
    if (byId) return byId.objectUrl;
    const asset = assetsLookup?.find((item) => item.id === assetId);
    if (asset) {
      if (asset.dataUri) return asset.dataUri;
      if (asset.sourcePath) {
        const byPath = lookupEntryByPath(store.entriesByPath, asset.sourcePath);
        if (byPath) return byPath.objectUrl;
        void hydrateExternalAssetFromLinkedFolder(asset.sourcePath, asset.id);
        const normalized = normalizeExternalSourcePath(asset.sourcePath);
        return normalized.startsWith('assets/') ? `/${normalized}` : asset.sourcePath;
      }
    }
    return '';
  }

  const normalized = normalizeExternalSourcePath(trimmed);
  const byPath = lookupEntryByPath(store.entriesByPath, normalized);
  if (byPath) return byPath.objectUrl;
  void hydrateExternalAssetFromLinkedFolder(normalized);
  return normalized.startsWith('assets/') ? `/${normalized}` : trimmed;
}

/**
 * Collects external binary files currently in memory so OGraf `.ograf.zip` / HTML exports can
 * package folder-referenced models, split `.gltf` `.bin` buffers, & external textures into their
 * exported folder without ever embedding them into `.ogs` files.
 */
export function collectExternalExportFiles(
  project?: Project,
): Map<string, { data: string; base64: boolean; mimeType?: string }> {
  const store = useExternalAssetStore.getState();
  const files = new Map<string, { data: string; base64: boolean; mimeType?: string }>();
  const addEntry = (path: string, entry: ExternalAssetEntry) => {
    const isText = entry.mimeType === 'model/gltf+json' || entry.mimeType.startsWith('text/');
    files.set(normalizeExternalSourcePath(path), {
      data: isText ? new TextDecoder().decode(entry.bytes) : uint8ToBase64(entry.bytes),
      base64: !isText,
      mimeType: entry.mimeType,
    });
  };
  for (const [path, entry] of Object.entries(store.entriesByPath)) {
    addEntry(path, entry);
  }
  if (project) {
    for (const comp of project.compositions) {
      for (const asset of comp.assets) {
        if (!asset.sourcePath) continue;
        const entry = store.getByAssetId(asset.id) ?? store.getBySourcePath(asset.sourcePath);
        if (entry) {
          addEntry(asset.sourcePath, entry);
          if (asset.packagePath) addEntry(asset.packagePath, entry);
          if (entry.declaredCompanions?.length) {
            const srcDir = dirnameExternalPath(entry.sourcePath);
            const pkgDir = asset.packagePath ? dirnameExternalPath(asset.packagePath) : srcDir;
            for (const uri of entry.declaredCompanions) {
              const srcCompanionPath = resolveRelativeExternalPath(srcDir, uri);
              const companionEntry = srcCompanionPath
                ? store.getBySourcePath(srcCompanionPath)
                : undefined;
              if (companionEntry) {
                addEntry(srcCompanionPath, companionEntry);
                const pkgCompanionPath = resolveRelativeExternalPath(pkgDir, uri);
                if (pkgCompanionPath) addEntry(pkgCompanionPath, companionEntry);
              }
            }
          }
        }
      }
    }
  }
  return files;
}
