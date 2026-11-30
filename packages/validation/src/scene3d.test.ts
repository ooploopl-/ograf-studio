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
import { validateProject } from './validateProject';

function createKeyedLayer(kind: 'rectangle' | 'scene3d', name: string) {
  const layer = createLayerOfKind(kind);
  layer.name = name;
  layer.keyframes = [createLayerKeyframe(0, defaultTransformFor(kind))];
  return layer;
}

describe('scene3d and folder-referenced asset validation', () => {
  it('accepts a valid scene3d layer with a folder-referenced model3d asset (no embedded base64)', () => {
    const project = createProject({ id: 'scene3d-valid' });
    const comp = project.compositions[0]!;
    const modelAsset = createAsset({
      id: 'model-1',
      name: 'trophy.glb',
      kind: 'model3d',
      mimeType: 'model/gltf-binary',
      dataUri: '',
      sourcePath: 'models/trophy.glb',
      packagePath: 'models/trophy.glb',
      byteSize: 64000,
    });
    comp.assets.push(modelAsset);

    const layer = createKeyedLayer('scene3d', 'Broadcast 3D');
    if (layer.element.type !== 'scene3d') throw new Error('Expected scene3d');
    layer.element.nodes.push(createModelNode3D('Trophy', assetReference(modelAsset.id)));
    comp.layers.push(layer);

    const result = validateProject(project);
    expect(result.errors).toEqual([]);
    expect(result.valid).toBe(true);
  });

  it('rejects unsafe traversal sourcePath on folder-referenced assets', () => {
    const project = createProject({ id: 'scene3d-unsafe-path' });
    const comp = project.compositions[0]!;
    comp.assets.push(
      createAsset({
        id: 'model-bad',
        name: 'evil.glb',
        kind: 'model3d',
        mimeType: 'model/gltf-binary',
        dataUri: '',
        sourcePath: '../outside/evil.glb',
        byteSize: 1024,
      }),
    );

    const result = validateProject(project);
    expect(result.valid).toBe(false);
    expect(result.errors.some((err) => /source path|path|safe/i.test(err))).toBe(true);
  });

  it('rejects missing model3d asset references and invalid scene3d camera values', () => {
    const project = createProject({ id: 'scene3d-invalid-scene' });
    const comp = project.compositions[0]!;
    const layer = createKeyedLayer('scene3d', 'Broken 3D');
    if (layer.element.type !== 'scene3d') throw new Error('Expected scene3d');
    layer.element.camera.fov = 250;
    layer.element.nodes.push(createModelNode3D('Missing Model', 'asset:does-not-exist'));
    comp.layers.push(layer);

    const result = validateProject(project);
    expect(result.valid).toBe(false);
    expect(result.errors.some((err) => /fov/i.test(err))).toBe(true);
    expect(result.errors.some((err) => /does-not-exist|unknown asset/i.test(err))).toBe(true);
  });
});
