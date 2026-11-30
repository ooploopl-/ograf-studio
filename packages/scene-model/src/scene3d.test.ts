import { describe, expect, it } from 'vitest';
import {
  applyScene3DAnimationValues,
  assetIdFromReference,
  assetReference,
  createAsset,
  createDefaultScene3DElement,
  createLayerOfKind,
  createMaterial3D,
  createModelNode3D,
  getScene3DAnimatableProperties,
  getScene3DAnimationValue,
  parseScene3DAnimationProperty,
  PBR_MATERIAL_PRESETS,
  resolveAssetValue,
  resolveElementAssetReferences,
  scene3dAssetReferences,
  TSL_GRAPH_TEMPLATES,
  validateScene3DElement,
  validateTslShaderGraph,
  type TSLShaderGraph,
} from './index';

describe('scene3d model, PBR presets, TSL shader graphs, and folder-referenced assets', () => {
  it('validates all built-in PBR presets and TSL graph templates', () => {
    expect(PBR_MATERIAL_PRESETS.length).toBeGreaterThan(0);
    for (const preset of PBR_MATERIAL_PRESETS) {
      const mat = createMaterial3D({ name: preset.name, kind: 'pbr', pbr: preset.pbr });
      expect(mat.pbr.metalness).toBeGreaterThanOrEqual(0);
      expect(mat.pbr.metalness).toBeLessThanOrEqual(1);
      expect(mat.pbr.roughness).toBeGreaterThanOrEqual(0);
      expect(mat.pbr.roughness).toBeLessThanOrEqual(1);
    }

    expect(TSL_GRAPH_TEMPLATES.length).toBeGreaterThan(0);
    for (const tpl of TSL_GRAPH_TEMPLATES) {
      const { graph } = tpl.create();
      expect(validateTslShaderGraph(graph)).toEqual([]);
    }
  });

  it('rejects cyclic and malformed TSL shader graphs', () => {
    const cyclic: TSLShaderGraph = {
      version: 1,
      parameters: [],
      nodes: [
        { id: 'a', kind: 'math-add', x: 0, y: 0 },
        { id: 'b', kind: 'math-mul', x: 100, y: 0 },
        { id: 'out', kind: 'output-pbr', x: 200, y: 0 },
      ],
      edges: [
        { id: 'e1', fromNodeId: 'a', fromSocket: 'out', toNodeId: 'b', toSocket: 'a' },
        { id: 'e2', fromNodeId: 'b', fromSocket: 'out', toNodeId: 'a', toSocket: 'a' },
        { id: 'e3', fromNodeId: 'b', fromSocket: 'out', toNodeId: 'out', toSocket: 'roughness' },
      ],
    };
    const cycleErrors = validateTslShaderGraph(cyclic);
    expect(cycleErrors.some((msg) => /cycle/i.test(msg))).toBe(true);

    const missingOutput: TSLShaderGraph = {
      version: 1,
      parameters: [],
      nodes: [{ id: 'c', kind: 'input-constant', x: 0, y: 0, config: { value: 1 } }],
      edges: [],
    };
    const outputErrors = validateTslShaderGraph(missingOutput);
    expect(outputErrors.length).toBeGreaterThan(0);

    const unknownSocket: TSLShaderGraph = {
      version: 1,
      parameters: [],
      nodes: [
        { id: 'c', kind: 'input-constant', x: 0, y: 0, config: { value: 1 } },
        { id: 'out', kind: 'output-pbr', x: 200, y: 0 },
      ],
      edges: [
        {
          id: 'e1',
          fromNodeId: 'c',
          fromSocket: 'nonexistent',
          toNodeId: 'out',
          toSocket: 'roughness',
        },
      ],
    };
    expect(validateTslShaderGraph(unknownSocket).length).toBeGreaterThan(0);
  });

  it('parses, reads, and applies 3D animation properties across camera, nodes, lights, and materials', () => {
    const graphTpl =
      TSL_GRAPH_TEMPLATES.find((t) => t.id === 'animated-energy') ?? TSL_GRAPH_TEMPLATES[0]!;
    const { graph } = graphTpl.create();
    const floatParam = graph.parameters.find((p) => p.valueType === 'float');
    const scene = createDefaultScene3DElement();
    const tslMat = createMaterial3D({
      id: 'mat-tsl',
      name: 'TSL Shader',
      kind: 'tsl-graph',
      graph,
    });
    scene.materials.push(tslMat);

    expect(validateScene3DElement(scene)).toEqual([]);

    const props = getScene3DAnimatableProperties(scene);
    expect(props).toContain('camera.fov');
    expect(props).toContain('camera.position.x');
    const firstNode = scene.nodes[0]!;
    const firstLight = scene.lights[0]!;
    expect(props).toContain(`nodes.${firstNode.id}.rotation.y`);
    expect(props).toContain(`lights.${firstLight.id}.intensity`);
    expect(props).toContain('materials.mat-default.pbr.metalness');
    expect(floatParam).toBeDefined();
    if (floatParam) {
      expect(props).toContain(`materials.mat-tsl.params.${floatParam.name}`);
    }

    expect(parseScene3DAnimationProperty('camera.fov')).toEqual({ domain: 'camera', field: 'fov' });
    expect(parseScene3DAnimationProperty(`nodes.${firstNode.id}.rotation.y`)).toEqual({
      domain: 'node',
      nodeId: firstNode.id,
      field: 'rotation',
      axis: 'y',
    });

    const overrides: Record<string, number> = {
      'camera.fov': 60,
      'camera.position.z': 8,
      [`nodes.${firstNode.id}.rotation.y`]: 45,
      [`lights.${firstLight.id}.intensity`]: 3.5,
      'materials.mat-default.pbr.metalness': 0.95,
    };
    if (floatParam) {
      overrides[`materials.mat-tsl.params.${floatParam.name}`] = 2.25;
    }

    const updated = applyScene3DAnimationValues(scene, overrides);
    expect(getScene3DAnimationValue(updated, 'camera.fov')).toBe(60);
    expect(getScene3DAnimationValue(updated, 'camera.position.z')).toBe(8);
    expect(getScene3DAnimationValue(updated, `nodes.${firstNode.id}.rotation.y`)).toBe(45);
    expect(getScene3DAnimationValue(updated, `lights.${firstLight.id}.intensity`)).toBe(3.5);
    expect(getScene3DAnimationValue(updated, 'materials.mat-default.pbr.metalness')).toBe(0.95);
    if (floatParam) {
      expect(
        getScene3DAnimationValue(updated, `materials.mat-tsl.params.${floatParam.name}`),
      ).toBeCloseTo(2.25);
    }
  });

  it('resolves folder-referenced model3d assets with empty dataUri', () => {
    const modelAsset = createAsset({
      id: 'asset-trophy',
      name: 'trophy.glb',
      kind: 'model3d',
      mimeType: 'model/gltf-binary',
      dataUri: '',
      sourcePath: 'models/trophy.glb',
      packagePath: 'models/trophy.glb',
      byteSize: 128000,
    });

    const ref = assetReference(modelAsset.id);
    expect(assetIdFromReference(ref)).toBe('asset-trophy');
    expect(resolveAssetValue(ref, [modelAsset])).toBe('models/trophy.glb');

    const layer = createLayerOfKind('scene3d');
    if (layer.element.type !== 'scene3d') throw new Error('Expected scene3d layer');
    layer.element.nodes.push(createModelNode3D('Trophy', ref));

    expect(scene3dAssetReferences(layer.element)).toContain(ref);
    const resolved = resolveElementAssetReferences(layer.element, [modelAsset]);
    expect(resolved.type).toBe('scene3d');
    if (resolved.type === 'scene3d') {
      const modelNode = resolved.nodes.find((n) => n.kind === 'model');
      expect(modelNode?.kind === 'model' && modelNode.src).toBe('models/trophy.glb');
    }
  });
});
