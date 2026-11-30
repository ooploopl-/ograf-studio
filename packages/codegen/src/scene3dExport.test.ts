import { describe, expect, it } from 'vitest';
import {
  assetReference,
  createAsset,
  createLayerKeyframe,
  createLayerOfKind,
  createModelNode3D,
  createProject,
  defaultTransformFor,
} from '@ograf-editor/scene-model';
import { buildExportArtifactsWithRuntime } from './buildExportArtifacts';
import { THREE_RUNTIME_LICENSE_PATH } from './runtimeLicenses';

const STUB_GRAPHIC_RUNTIME =
  'class GraphicElement { load(p){return p;} updateAction(p){return p;} }';
const STUB_THREE_RUNTIME = '/* stub three-runtime */ export const bridge = {};';

function createKeyedLayer(kind: 'rectangle' | 'scene3d', name: string) {
  const layer = createLayerOfKind(kind);
  layer.name = name;
  layer.keyframes = [createLayerKeyframe(0, defaultTransformFor(kind))];
  return layer;
}

describe('scene3d conditional runtime and folder-referenced model export', () => {
  it('omits Three.js runtime and license on 2D-only exports even when threeRuntimeSource is provided', () => {
    const project = createProject({ id: 'only-2d' });
    const comp = project.compositions[0]!;
    comp.layers.push(createKeyedLayer('rectangle', 'Banner'));

    const artifacts = buildExportArtifactsWithRuntime(
      project,
      comp,
      STUB_GRAPHIC_RUNTIME,
      undefined,
      {
        threeRuntimeSource: STUB_THREE_RUNTIME,
      },
    );

    expect(artifacts.errors).toEqual([]);
    expect(artifacts.valid).toBe(true);
    expect(artifacts.descriptor?.threeRuntimeUrl).toBeUndefined();
    expect(artifacts.resources.some((r) => r.path === 'runtime/three-runtime.js')).toBe(false);
    expect(artifacts.resources.some((r) => r.path === THREE_RUNTIME_LICENSE_PATH)).toBe(false);
  });

  it('emits three-runtime.js, MIT license, and packages folder-referenced GLB models without base64 in .ogs', () => {
    const project = createProject({ id: 'has-3d' });
    const comp = project.compositions[0]!;
    const modelAsset = createAsset({
      id: 'asset-glb-1',
      name: 'trophy.glb',
      kind: 'model3d',
      mimeType: 'model/gltf-binary',
      dataUri: '',
      sourcePath: 'models/trophy.glb',
      packagePath: 'models/trophy.glb',
      byteSize: 12,
    });
    comp.assets.push(modelAsset);

    const layer = createKeyedLayer('scene3d', 'Trophy Stage');
    if (layer.element.type !== 'scene3d') throw new Error('Expected scene3d');
    layer.element.nodes.push(createModelNode3D('Trophy', assetReference(modelAsset.id)));
    comp.layers.push(layer);

    // Ensure serialized .ogs project contains zero base64 payload for the model
    const serializedProject = JSON.stringify(project);
    expect(serializedProject).not.toContain('data:model/gltf-binary');
    expect(serializedProject).toContain('models/trophy.glb');

    const externalAssetFiles = new Map([
      [
        'models/trophy.glb',
        {
          data: 'Z2xURg==', // "glTF"
          base64: true,
          mimeType: 'model/gltf-binary',
        },
      ],
    ]);

    const artifacts = buildExportArtifactsWithRuntime(
      project,
      comp,
      STUB_GRAPHIC_RUNTIME,
      undefined,
      {
        threeRuntimeSource: STUB_THREE_RUNTIME,
        externalAssetFiles,
      },
    );

    expect(artifacts.errors).toEqual([]);
    expect(artifacts.valid).toBe(true);
    expect(artifacts.descriptor?.threeRuntimeUrl).toBe('runtime/three-runtime.js');
    expect(artifacts.resources.some((r) => r.path === 'runtime/three-runtime.js')).toBe(true);
    expect(artifacts.resources.some((r) => r.path === THREE_RUNTIME_LICENSE_PATH)).toBe(true);
    expect(
      artifacts.resources.some(
        (r) => r.path === 'models/trophy.glb' && r.base64 && r.data === 'Z2xURg==',
      ),
    ).toBe(true);

    const exportedLayer = artifacts.descriptor?.layers.find((l) => l.element.type === 'scene3d');
    expect(exportedLayer?.element.type).toBe('scene3d');
    if (exportedLayer?.element.type === 'scene3d') {
      const modelNode = exportedLayer.element.nodes.find((n) => n.kind === 'model');
      expect(modelNode?.kind === 'model' && modelNode.src).toBe('models/trophy.glb');
    }
  });

  it('packages split .gltf companion .bin buffers and external textures into exported resources without embedding them in .ogs', () => {
    const project = createProject({ id: 'has-split-gltf' });
    const comp = project.compositions[0]!;
    const modelAsset = createAsset({
      id: 'asset-gltf-split',
      name: 'SimpleTexture.gltf',
      kind: 'model3d',
      mimeType: 'model/gltf+json',
      dataUri: '',
      sourcePath: 'models/SimpleTexture/SimpleTexture.gltf',
      packagePath: 'models/SimpleTexture/SimpleTexture.gltf',
      byteSize: 120,
    });
    comp.assets.push(modelAsset);

    const layer = createKeyedLayer('scene3d', 'Split glTF Stage');
    if (layer.element.type !== 'scene3d') throw new Error('Expected scene3d');
    layer.element.nodes.push(createModelNode3D('TexturedQuad', assetReference(modelAsset.id)));
    comp.layers.push(layer);

    const gltfManifest = JSON.stringify({
      asset: { version: '2.0' },
      buffers: [{ uri: 'SimpleTexture.bin', byteLength: 4 }],
      images: [{ uri: 'textures/testTexture.png' }],
    });

    const externalAssetFiles = new Map([
      [
        'models/SimpleTexture/SimpleTexture.gltf',
        { data: gltfManifest, base64: false, mimeType: 'model/gltf+json' },
      ],
      [
        'models/SimpleTexture/SimpleTexture.bin',
        { data: 'AAAAAA==', base64: true, mimeType: 'application/octet-stream' },
      ],
      [
        'models/SimpleTexture/textures/testTexture.png',
        { data: 'iVBORw==', base64: true, mimeType: 'image/png' },
      ],
    ]);

    const artifacts = buildExportArtifactsWithRuntime(
      project,
      comp,
      STUB_GRAPHIC_RUNTIME,
      undefined,
      {
        threeRuntimeSource: STUB_THREE_RUNTIME,
        externalAssetFiles,
      },
    );

    expect(artifacts.errors).toEqual([]);
    expect(artifacts.valid).toBe(true);
    expect(
      artifacts.resources.some((r) => r.path === 'models/SimpleTexture/SimpleTexture.gltf'),
    ).toBe(true);
    expect(
      artifacts.resources.some(
        (r) => r.path === 'models/SimpleTexture/SimpleTexture.bin' && r.base64,
      ),
    ).toBe(true);
    expect(
      artifacts.resources.some(
        (r) => r.path === 'models/SimpleTexture/textures/testTexture.png' && r.base64,
      ),
    ).toBe(true);
  });
});
