import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { createAsset } from '@ograf-editor/scene-model';
import {
  collectExternalExportFiles,
  findMissingGltfCompanions,
  hydrateExternalAssetFromLinkedFolder,
  loadExternalGltfBundle,
  resolveEditorScene3DAssetBasePath,
  resolveEditorScene3DAssetUrl,
  useExternalAssetStore,
  type DirectoryHandleLike,
} from './externalAssetStore';

const repoRoot = fileURLToPath(new URL('../../../..', import.meta.url));
const simpleTextureDir = path.join(repoRoot, 'assets', 'gltf', 'SimpleTexture', 'glTF');

function makeFile(filePath: string): File {
  const bytes = fs.readFileSync(filePath);
  const name = path.basename(filePath);
  return new File([bytes], name);
}

function makeDiskDirectoryHandle(rootDir: string): DirectoryHandleLike {
  const wrapDir = (dirPath: string): DirectoryHandleLike => ({
    name: path.basename(dirPath),
    kind: 'directory',
    async getDirectoryHandle(name: string) {
      const next = path.join(dirPath, name);
      if (!fs.existsSync(next) || !fs.statSync(next).isDirectory()) {
        throw new Error(`Directory not found: ${name}`);
      }
      return wrapDir(next);
    },
    async getFileHandle(name: string) {
      const next = path.join(dirPath, name);
      if (!fs.existsSync(next) || !fs.statSync(next).isFile()) {
        throw new Error(`File not found: ${name}`);
      }
      return {
        kind: 'file',
        name,
        async getFile() {
          return makeFile(next);
        },
      };
    },
  });
  return wrapDir(rootDir);
}

afterEach(() => {
  useExternalAssetStore.getState().clear();
});

describe('externalAssetStore glTF bundle & linked folder companion resolution', () => {
  it('registers split .gltf + .bin + texture bundle in session memory with matching relative base path', async () => {
    const gltfFile = makeFile(path.join(simpleTextureDir, 'SimpleTexture.gltf'));
    const binFile = makeFile(path.join(simpleTextureDir, 'SimpleTexture.bin'));
    const pngFile = makeFile(path.join(simpleTextureDir, 'testTexture.png'));

    const result = await loadExternalGltfBundle([gltfFile, binFile, pngFile]);
    expect(result.models).toHaveLength(1);
    expect(result.companionCount).toBe(2);
    expect(result.missingCompanions).toEqual([]);

    const model = result.models[0]!;
    expect(model.sourcePath).toBe('models/SimpleTexture/SimpleTexture.gltf');

    const asset = createAsset({
      id: 'asset-gltf-tex',
      name: model.fileName,
      kind: 'model3d',
      dataUri: '',
      sourcePath: model.sourcePath,
      packagePath: model.sourcePath,
      mimeType: model.mimeType,
      byteSize: model.byteSize,
    });
    useExternalAssetStore.getState().bindAssetIdToPath(asset.id, model.sourcePath);

    // Base path resolver must return logical folder even when resolveUrl returns a blob: URL
    expect(resolveEditorScene3DAssetBasePath(`asset:${asset.id}`, [asset])).toBe(
      'models/SimpleTexture/',
    );
    expect(resolveEditorScene3DAssetUrl('models/SimpleTexture/SimpleTexture.bin')).toBeTruthy();
    expect(resolveEditorScene3DAssetUrl('models/SimpleTexture/testTexture.png')).toBeTruthy();

    // Export collector includes the glTF AND both companion files
    const exportFiles = collectExternalExportFiles();
    expect(exportFiles.has('models/SimpleTexture/SimpleTexture.gltf')).toBe(true);
    expect(exportFiles.has('models/SimpleTexture/SimpleTexture.bin')).toBe(true);
    expect(exportFiles.has('models/SimpleTexture/testTexture.png')).toBe(true);
  });

  it('reports missing companions when a split .gltf is imported without its .bin and texture', async () => {
    const gltfFile = makeFile(path.join(simpleTextureDir, 'SimpleTexture.gltf'));
    const result = await loadExternalGltfBundle([gltfFile]);
    expect(result.models).toHaveLength(1);
    expect(result.missingCompanions).toHaveLength(1);
    expect(result.missingCompanions[0]!.missing).toEqual(['SimpleTexture.bin', 'testTexture.png']);
    expect(findMissingGltfCompanions(result.models[0]!.sourcePath)).toEqual([
      'SimpleTexture.bin',
      'testTexture.png',
    ]);
  });

  it('hydrates a split .gltf AND all its companion .bin & texture files from a linked folder handle', async () => {
    const handle = makeDiskDirectoryHandle(path.join(repoRoot, 'assets', 'gltf'));
    useExternalAssetStore
      .getState()
      .setLinkedFolder(handle, ['SimpleTexture/glTF/SimpleTexture.gltf']);

    const entry = await hydrateExternalAssetFromLinkedFolder(
      'SimpleTexture/glTF/SimpleTexture.gltf',
      'asset-linked-1',
    );
    expect(entry).not.toBeNull();
    expect(findMissingGltfCompanions('SimpleTexture/glTF/SimpleTexture.gltf')).toEqual([]);
    expect(
      useExternalAssetStore.getState().getBySourcePath('SimpleTexture/glTF/SimpleTexture.bin'),
    ).toBeDefined();
    expect(
      useExternalAssetStore.getState().getBySourcePath('SimpleTexture/glTF/testTexture.png'),
    ).toBeDefined();
  });
});
