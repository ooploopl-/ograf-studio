import type { Composition } from '@ograf-editor/scene-model';

export interface ExternalAssetFilePayload {
  data: string;
  base64: boolean;
  mimeType?: string;
}

export interface PackagedExportResource {
  path: string;
  data: string;
  base64: boolean;
  mimeType?: string;
}

function normalizeRelPath(raw: string): string {
  return raw.trim().replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

function dirnameRelPath(raw: string): string {
  const normalized = normalizeRelPath(raw);
  const idx = normalized.lastIndexOf('/');
  return idx >= 0 ? normalized.slice(0, idx + 1) : '';
}

function joinRelativeUri(baseDir: string, uri: string): string {
  const clean = uri.split(/[?#]/)[0]?.trim() ?? '';
  if (!clean || /^(data:|blob:|https?:\/\/|\/)/i.test(clean)) return '';
  const combined = `${baseDir}${clean.replace(/\\/g, '/')}`;
  const out: string[] = [];
  for (const part of combined.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (out.length > 0) out.pop();
    } else {
      out.push(part);
    }
  }
  return out.join('/');
}

function extractExternalGltfCompanionUris(gltfJsonText: string): string[] {
  try {
    const parsed = JSON.parse(gltfJsonText) as {
      buffers?: Array<{ uri?: unknown }>;
      images?: Array<{ uri?: unknown }>;
    };
    const uris = new Set<string>();
    const add = (uri: unknown) => {
      if (typeof uri !== 'string') return;
      const trimmed = uri.trim();
      if (!trimmed || /^(data:|blob:|https?:\/\/)/i.test(trimmed)) return;
      uris.add(trimmed);
    };
    if (Array.isArray(parsed.buffers)) {
      for (const b of parsed.buffers) add(b?.uri);
    }
    if (Array.isArray(parsed.images)) {
      for (const img of parsed.images) add(img?.uri);
    }
    return [...uris];
  } catch {
    return [];
  }
}

function decodeGltfPayloadText(payload: ExternalAssetFilePayload): string {
  if (!payload.base64) return payload.data;
  try {
    if (typeof atob === 'function') {
      const binary = atob(payload.data);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      return new TextDecoder().decode(bytes);
    }
  } catch {
    // Ignore invalid base64
  }
  return '';
}

/**
 * Appends folder-referenced external assets (such as `.glb` / `.gltf` 3D models) AND any split
 * `.gltf` companion `.bin` buffers & external texture images from `externalAssetFiles` into
 * `targetResources` without ever embedding them in `.ogs` files.
 */
export function appendExternalAssetResources(
  composition: Composition,
  externalAssetFiles: ReadonlyMap<string, ExternalAssetFilePayload>,
  targetResources: PackagedExportResource[],
): void {
  const pushUnique = (path: string, payload: ExternalAssetFilePayload) => {
    const normalized = normalizeRelPath(path);
    if (!normalized || targetResources.some((r) => r.path === normalized)) return;
    targetResources.push({
      path: normalized,
      data: payload.data,
      base64: payload.base64,
      ...(payload.mimeType ? { mimeType: payload.mimeType } : {}),
    });
  };

  const lookupPayload = (path: string): ExternalAssetFilePayload | undefined => {
    const normalized = normalizeRelPath(path);
    const direct = externalAssetFiles.get(normalized);
    if (direct) return direct;
    try {
      const decoded = decodeURIComponent(normalized);
      if (decoded !== normalized) return externalAssetFiles.get(decoded);
    } catch {
      // Ignore malformed URI escape
    }
    return undefined;
  };

  const packageGltfAndCompanions = (
    sourcePath: string,
    targetPath: string,
    payload: ExternalAssetFilePayload,
  ) => {
    pushUnique(targetPath, payload);
    const lowerTarget = targetPath.toLowerCase();
    if (!lowerTarget.endsWith('.gltf') && payload.mimeType !== 'model/gltf+json') return;

    const jsonText = decodeGltfPayloadText(payload);
    if (!jsonText) return;
    const sourceDir = dirnameRelPath(sourcePath);
    const targetDir = dirnameRelPath(targetPath);
    const companionUris = extractExternalGltfCompanionUris(jsonText);

    for (const uri of companionUris) {
      const sourceCompanionPath = joinRelativeUri(sourceDir, uri);
      const targetCompanionPath = joinRelativeUri(targetDir, uri);
      if (!targetCompanionPath) continue;
      const companionPayload =
        (sourceCompanionPath ? lookupPayload(sourceCompanionPath) : undefined) ??
        lookupPayload(targetCompanionPath);
      if (companionPayload) {
        pushUnique(targetCompanionPath, companionPayload);
      }
    }
  };

  // 1. Package folder-referenced composition assets (e.g. model3d with `sourcePath` and empty `dataUri`)
  for (const asset of composition.assets) {
    if (asset.dataUri || !asset.sourcePath) continue;
    const sourcePath = normalizeRelPath(asset.sourcePath);
    const targetPath = normalizeRelPath(asset.packagePath?.trim() || sourcePath);
    const payload =
      externalAssetFiles.get(asset.id) ?? lookupPayload(sourcePath) ?? lookupPayload(targetPath);
    if (payload) {
      packageGltfAndCompanions(sourcePath, targetPath, payload);
    }
  }

  // 2. Also package direct relative model paths referenced on scene3d layers (not using `asset:`)
  for (const layer of composition.layers) {
    if (layer.element.type !== 'scene3d') continue;
    for (const node of layer.element.nodes) {
      if (node.kind !== 'model' || !node.src) continue;
      if (/^(asset:|data:|blob:|https?:\/\/)/i.test(node.src.trim())) continue;
      const relPath = normalizeRelPath(node.src);
      const payload = lookupPayload(relPath);
      if (payload) {
        packageGltfAndCompanions(relPath, relPath, payload);
      }
    }
  }
}
