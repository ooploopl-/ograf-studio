import { createId } from './id';
import {
  createMaterial3D,
  material3dAssetReferences,
  resolveMaterial3dAssetReferences,
  validateTslShaderGraph,
  type Material3D,
  type TSLGraphParameter,
} from './material3d';

export type Vec3 = [number, number, number];

export interface Transform3D {
  position: Vec3;
  /** Euler XYZ rotation in degrees. */
  rotation: Vec3;
  scale: Vec3;
}

export interface Camera3D {
  projection: 'perspective' | 'orthographic';
  position: Vec3;
  target: Vec3;
  up?: Vec3;
  fov: number;
  near: number;
  far: number;
  zoom?: number;
}

export type Environment3DPreset = 'studio' | 'softbox' | 'dramatic' | 'none';

export interface Environment3D {
  preset: Environment3DPreset;
  intensity: number;
  /** Environment rotation around Y axis in degrees. */
  rotationY: number;
}

export type Light3DKind = 'directional' | 'point' | 'spot' | 'hemisphere' | 'ambient';

export interface Light3D {
  id: string;
  name: string;
  kind: Light3DKind;
  enabled: boolean;
  color: string;
  groundColor?: string;
  intensity: number;
  position: Vec3;
  target?: Vec3;
  distance?: number;
  decay?: number;
  /** Spot cone half-angle in degrees. */
  angle?: number;
  penumbra?: number;
  castShadow?: boolean;
}

export type PrimitiveGeometry3D =
  | { kind: 'box'; width: number; height: number; depth: number; segments?: number }
  | { kind: 'sphere'; radius: number; widthSegments?: number; heightSegments?: number }
  | {
      kind: 'cylinder';
      radiusTop: number;
      radiusBottom: number;
      height: number;
      radialSegments?: number;
    }
  | { kind: 'cone'; radius: number; height: number; radialSegments?: number }
  | {
      kind: 'torus';
      radius: number;
      tube: number;
      radialSegments?: number;
      tubularSegments?: number;
    }
  | {
      kind: 'plane';
      width: number;
      height: number;
      widthSegments?: number;
      heightSegments?: number;
    };

export interface Scene3DNodeBase {
  id: string;
  name: string;
  parentId?: string | null;
  visible: boolean;
  transform: Transform3D;
}

export interface Scene3DGroupNode extends Scene3DNodeBase {
  kind: 'group';
}

export interface Scene3DPrimitiveNode extends Scene3DNodeBase {
  kind: 'primitive';
  geometry: PrimitiveGeometry3D;
  materialId?: string | null;
  castShadow: boolean;
  receiveShadow: boolean;
}

export interface Scene3DModelAnimation {
  clipName: string | null;
  speed: number;
  loop: boolean;
  timeOffsetSec: number;
}

export interface Scene3DModelNode extends Scene3DNodeBase {
  kind: 'model';
  /** Folder-relative path (e.g. `models/trophy.glb`) or `asset:<id>` reference. */
  src: string | null;
  /** Maps glTF mesh or material slot name -> Material3D.id. */
  materialOverrides?: Record<string, string>;
  animation?: Scene3DModelAnimation;
  morphWeights?: Record<string, number>;
  castShadow: boolean;
  receiveShadow: boolean;
}

export type Scene3DNode = Scene3DGroupNode | Scene3DPrimitiveNode | Scene3DModelNode;

export type ToneMapping3D = 'aces' | 'agx' | 'neutral' | 'none';

export interface Scene3DRenderSettings {
  toneMapping: ToneMapping3D;
  exposure: number;
  shadows: boolean;
  antialias: boolean;
  resolutionScale: number;
  forceWebGLFallback?: boolean;
}

export interface Scene3DElement {
  type: 'scene3d';
  camera: Camera3D;
  environment: Environment3D;
  lights: Light3D[];
  nodes: Scene3DNode[];
  materials: Material3D[];
  renderSettings: Scene3DRenderSettings;
}

export type Scene3DAnimationProperty =
  | `camera.position.${'x' | 'y' | 'z'}`
  | `camera.target.${'x' | 'y' | 'z'}`
  | 'camera.fov'
  | `nodes.${string}.position.${'x' | 'y' | 'z'}`
  | `nodes.${string}.rotation.${'x' | 'y' | 'z'}`
  | `nodes.${string}.scale.${'x' | 'y' | 'z'}`
  | `nodes.${string}.clipTime`
  | `nodes.${string}.morph.${string}`
  | `lights.${string}.intensity`
  | `lights.${string}.position.${'x' | 'y' | 'z'}`
  | `materials.${string}.pbr.${'metalness' | 'roughness' | 'opacity' | 'emissiveIntensity' | 'clearcoat' | 'transmission' | 'ior'}`
  | `materials.${string}.params.${string}`;

export function createDefaultTransform3D(overrides: Partial<Transform3D> = {}): Transform3D {
  return {
    position: overrides.position ? [...overrides.position] : [0, 0, 0],
    rotation: overrides.rotation ? [...overrides.rotation] : [0, 0, 0],
    scale: overrides.scale ? [...overrides.scale] : [1, 1, 1],
  };
}

export function createDefaultScene3DElement(
  overrides: Partial<Scene3DElement> = {},
): Scene3DElement {
  const defaultMat = createMaterial3D({
    id: 'mat-default',
    name: 'Studio Metal',
    kind: 'pbr',
    pbr: {
      baseColor: '#38bdf8',
      metalness: 0.72,
      roughness: 0.24,
      clearcoat: 0.35,
      clearcoatRoughness: 0.08,
    },
  });
  return {
    type: 'scene3d',
    camera: overrides.camera ?? {
      projection: 'perspective',
      position: [0, 1.4, 4.2],
      target: [0, 0, 0],
      fov: 40,
      near: 0.1,
      far: 200,
    },
    environment: overrides.environment ?? {
      preset: 'studio',
      intensity: 1,
      rotationY: 0,
    },
    lights: overrides.lights ?? [
      {
        id: 'light-key',
        name: 'Key Light',
        kind: 'directional',
        enabled: true,
        color: '#ffffff',
        intensity: 2.2,
        position: [3.5, 5, 4],
        target: [0, 0, 0],
        castShadow: true,
      },
      {
        id: 'light-rim',
        name: 'Rim Light',
        kind: 'directional',
        enabled: true,
        color: '#38bdf8',
        intensity: 1.1,
        position: [-4, 2.5, -3],
        target: [0, 0, 0],
        castShadow: false,
      },
      {
        id: 'light-fill',
        name: 'Ambient Fill',
        kind: 'hemisphere',
        enabled: true,
        color: '#e2e8f0',
        groundColor: '#1e293b',
        intensity: 0.55,
        position: [0, 4, 0],
      },
    ],
    nodes: overrides.nodes ?? [
      {
        id: 'node-hero',
        name: 'Hero Sphere',
        kind: 'primitive',
        visible: true,
        transform: createDefaultTransform3D(),
        geometry: { kind: 'sphere', radius: 1, widthSegments: 48, heightSegments: 32 },
        materialId: defaultMat.id,
        castShadow: true,
        receiveShadow: true,
      },
    ],
    materials: overrides.materials ?? [defaultMat],
    renderSettings: overrides.renderSettings ?? {
      toneMapping: 'aces',
      exposure: 1,
      shadows: true,
      antialias: true,
      resolutionScale: 1,
    },
  };
}

export function createPrimitiveNode3D(
  geometryKind: PrimitiveGeometry3D['kind'],
  materialId?: string | null,
): Scene3DPrimitiveNode {
  const geometryByKind: Record<PrimitiveGeometry3D['kind'], PrimitiveGeometry3D> = {
    box: { kind: 'box', width: 1.4, height: 1.4, depth: 1.4, segments: 1 },
    sphere: { kind: 'sphere', radius: 0.9, widthSegments: 48, heightSegments: 32 },
    cylinder: {
      kind: 'cylinder',
      radiusTop: 0.7,
      radiusBottom: 0.7,
      height: 1.6,
      radialSegments: 40,
    },
    cone: { kind: 'cone', radius: 0.8, height: 1.6, radialSegments: 40 },
    torus: { kind: 'torus', radius: 0.85, tube: 0.28, radialSegments: 24, tubularSegments: 64 },
    plane: { kind: 'plane', width: 3, height: 3, widthSegments: 1, heightSegments: 1 },
  };
  const label = geometryKind.charAt(0).toUpperCase() + geometryKind.slice(1);
  return {
    id: createId('node3d'),
    name: label,
    kind: 'primitive',
    visible: true,
    transform: createDefaultTransform3D(),
    geometry: geometryByKind[geometryKind],
    materialId: materialId ?? null,
    castShadow: true,
    receiveShadow: true,
  };
}

export function createModelNode3D(name: string, src: string | null): Scene3DModelNode {
  return {
    id: createId('node3d'),
    name,
    kind: 'model',
    visible: true,
    transform: createDefaultTransform3D(),
    src,
    materialOverrides: {},
    animation: { clipName: null, speed: 1, loop: true, timeOffsetSec: 0 },
    morphWeights: {},
    castShadow: true,
    receiveShadow: true,
  };
}

export function createLight3D(kind: Light3DKind): Light3D {
  const labels: Record<Light3DKind, string> = {
    directional: 'Directional Light',
    point: 'Point Light',
    spot: 'Spot Light',
    hemisphere: 'Hemisphere Light',
    ambient: 'Ambient Light',
  };
  return {
    id: createId('light3d'),
    name: labels[kind],
    kind,
    enabled: true,
    color: '#ffffff',
    ...(kind === 'hemisphere' ? { groundColor: '#1e293b' } : {}),
    intensity: kind === 'ambient' ? 0.5 : 1.8,
    position: [2.5, 3.5, 3],
    ...(kind === 'directional' || kind === 'spot' ? { target: [0, 0, 0] as Vec3 } : {}),
    ...(kind === 'point' || kind === 'spot' ? { distance: 0, decay: 2 } : {}),
    ...(kind === 'spot' ? { angle: 32, penumbra: 0.35 } : {}),
    castShadow: kind === 'directional' || kind === 'spot',
  };
}

export function scene3dAssetReferences(element: Scene3DElement): string[] {
  const refs: string[] = [];
  for (const node of element.nodes) {
    if (node.kind === 'model' && typeof node.src === 'string' && node.src.length > 0) {
      refs.push(node.src);
    }
  }
  for (const material of element.materials) {
    refs.push(...material3dAssetReferences(material));
  }
  return refs;
}

export function resolveScene3dAssetReferences(
  element: Scene3DElement,
  resolve: (value: string) => string,
): Scene3DElement {
  return {
    ...element,
    nodes: element.nodes.map((node) =>
      node.kind === 'model' && typeof node.src === 'string' && node.src.length > 0
        ? { ...node, src: resolve(node.src) }
        : node,
    ),
    materials: element.materials.map((material) =>
      resolveMaterial3dAssetReferences(material, resolve),
    ),
  };
}

const AXIS_INDEX: Record<'x' | 'y' | 'z', 0 | 1 | 2> = { x: 0, y: 1, z: 2 };
const PBR_SCALAR_KEYS = new Set([
  'metalness',
  'roughness',
  'opacity',
  'emissiveIntensity',
  'clearcoat',
  'transmission',
  'ior',
]);

export type ParsedScene3DProperty =
  | { domain: 'camera'; field: 'position' | 'target'; axis: 'x' | 'y' | 'z' }
  | { domain: 'camera'; field: 'fov' }
  | {
      domain: 'node';
      nodeId: string;
      field: 'position' | 'rotation' | 'scale';
      axis: 'x' | 'y' | 'z';
    }
  | { domain: 'node'; nodeId: string; field: 'clipTime' }
  | { domain: 'node'; nodeId: string; field: 'morph'; targetName: string }
  | { domain: 'light'; lightId: string; field: 'intensity' }
  | { domain: 'light'; lightId: string; field: 'position'; axis: 'x' | 'y' | 'z' }
  | {
      domain: 'material';
      materialId: string;
      field: 'pbr';
      key:
        | 'metalness'
        | 'roughness'
        | 'opacity'
        | 'emissiveIntensity'
        | 'clearcoat'
        | 'transmission'
        | 'ior';
    }
  | {
      domain: 'material';
      materialId: string;
      field: 'param';
      paramName: string;
      component?: 'x' | 'y' | 'z' | 'w' | 'r' | 'g' | 'b' | 'a';
    };

export function parseScene3DAnimationProperty(property: string): ParsedScene3DProperty | null {
  if (property === 'camera.fov') return { domain: 'camera', field: 'fov' };
  const camVec = /^camera\.(position|target)\.(x|y|z)$/.exec(property);
  if (camVec) {
    return {
      domain: 'camera',
      field: camVec[1] as 'position' | 'target',
      axis: camVec[2] as 'x' | 'y' | 'z',
    };
  }
  const nodeVec = /^nodes\.([^.]+)\.(position|rotation|scale)\.(x|y|z)$/.exec(property);
  if (nodeVec) {
    return {
      domain: 'node',
      nodeId: nodeVec[1]!,
      field: nodeVec[2] as 'position' | 'rotation' | 'scale',
      axis: nodeVec[3] as 'x' | 'y' | 'z',
    };
  }
  const nodeClip = /^nodes\.([^.]+)\.clipTime$/.exec(property);
  if (nodeClip) return { domain: 'node', nodeId: nodeClip[1]!, field: 'clipTime' };
  const nodeMorph = /^nodes\.([^.]+)\.morph\.(.+)$/.exec(property);
  if (nodeMorph) {
    return { domain: 'node', nodeId: nodeMorph[1]!, field: 'morph', targetName: nodeMorph[2]! };
  }
  const lightIntensity = /^lights\.([^.]+)\.intensity$/.exec(property);
  if (lightIntensity) return { domain: 'light', lightId: lightIntensity[1]!, field: 'intensity' };
  const lightPos = /^lights\.([^.]+)\.position\.(x|y|z)$/.exec(property);
  if (lightPos) {
    return {
      domain: 'light',
      lightId: lightPos[1]!,
      field: 'position',
      axis: lightPos[2] as 'x' | 'y' | 'z',
    };
  }
  const matPbr = /^materials\.([^.]+)\.pbr\.([^.]+)$/.exec(property);
  if (matPbr && PBR_SCALAR_KEYS.has(matPbr[2]!)) {
    return {
      domain: 'material',
      materialId: matPbr[1]!,
      field: 'pbr',
      key: matPbr[2] as
        | 'metalness'
        | 'roughness'
        | 'opacity'
        | 'emissiveIntensity'
        | 'clearcoat'
        | 'transmission'
        | 'ior',
    };
  }
  const matParam =
    /^materials\.([^.]+)\.params\.([a-zA-Z_][a-zA-Z0-9_]*)(?:\.(x|y|z|w|r|g|b|a))?$/.exec(property);
  if (matParam) {
    return {
      domain: 'material',
      materialId: matParam[1]!,
      field: 'param',
      paramName: matParam[2]!,
      ...(matParam[3]
        ? { component: matParam[3] as 'x' | 'y' | 'z' | 'w' | 'r' | 'g' | 'b' | 'a' }
        : {}),
    };
  }
  return null;
}

export interface Scene3DAnimationPropertySpec {
  property: Scene3DAnimationProperty;
  label: string;
  group: 'camera' | 'node' | 'light' | 'material';
  min?: number;
  max?: number;
  step?: number;
}

function hexToRgbChannels(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  if (clean.length === 6) {
    return [
      parseInt(clean.slice(0, 2), 16) / 255,
      parseInt(clean.slice(2, 4), 16) / 255,
      parseInt(clean.slice(4, 6), 16) / 255,
    ];
  }
  return [1, 1, 1];
}

function rgbChannelsToHex(r: number, g: number, b: number): string {
  const clampByte = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  return (
    '#' +
    [clampByte(r), clampByte(g), clampByte(b)].map((c) => c.toString(16).padStart(2, '0')).join('')
  );
}

function parameterScalarValue(
  param: TSLGraphParameter,
  component?: 'x' | 'y' | 'z' | 'w' | 'r' | 'g' | 'b' | 'a',
): number {
  const raw = param.value ?? param.defaultValue;
  if (typeof raw === 'number') return raw;
  if (typeof raw === 'boolean') return raw ? 1 : 0;
  if (typeof raw === 'string' && raw.startsWith('#')) {
    const [r, g, b] = hexToRgbChannels(raw);
    if (component === 'r') return r;
    if (component === 'g') return g;
    if (component === 'b') return b;
    return r;
  }
  if (Array.isArray(raw)) {
    const idx =
      component === 'y' || component === 'g'
        ? 1
        : component === 'z' || component === 'b'
          ? 2
          : component === 'w' || component === 'a'
            ? 3
            : 0;
    return typeof raw[idx] === 'number' ? raw[idx]! : 0;
  }
  return 0;
}

export function scene3dAnimationPropertySpec(
  element: Scene3DElement,
  property: string,
): Scene3DAnimationPropertySpec | undefined {
  const parsed = parseScene3DAnimationProperty(property);
  if (!parsed) return undefined;
  const typed = property as Scene3DAnimationProperty;
  if (parsed.domain === 'camera') {
    if (parsed.field === 'fov') {
      return {
        property: typed,
        label: 'Camera · FOV',
        group: 'camera',
        min: 10,
        max: 120,
        step: 0.5,
      };
    }
    const label = parsed.field === 'position' ? 'Position' : 'Target';
    return {
      property: typed,
      label: `Camera · ${label} ${parsed.axis.toUpperCase()}`,
      group: 'camera',
      step: 0.05,
    };
  }
  if (parsed.domain === 'node') {
    const node = element.nodes.find((n) => n.id === parsed.nodeId);
    if (!node) return undefined;
    if (parsed.field === 'clipTime') {
      if (node.kind !== 'model') return undefined;
      return {
        property: typed,
        label: `${node.name} · Clip Time`,
        group: 'node',
        min: 0,
        step: 0.01,
      };
    }
    if (parsed.field === 'morph') {
      if (node.kind !== 'model') return undefined;
      return {
        property: typed,
        label: `${node.name} · Morph ${parsed.targetName}`,
        group: 'node',
        min: 0,
        max: 1,
        step: 0.01,
      };
    }
    const label =
      parsed.field === 'position' ? 'Pos' : parsed.field === 'rotation' ? 'Rot' : 'Scale';
    return {
      property: typed,
      label: `${node.name} · ${label} ${parsed.axis.toUpperCase()}`,
      group: 'node',
      step: parsed.field === 'rotation' ? 1 : 0.05,
    };
  }
  if (parsed.domain === 'light') {
    const light = element.lights.find((l) => l.id === parsed.lightId);
    if (!light) return undefined;
    if (parsed.field === 'intensity') {
      return {
        property: typed,
        label: `${light.name} · Intensity`,
        group: 'light',
        min: 0,
        max: 20,
        step: 0.05,
      };
    }
    return {
      property: typed,
      label: `${light.name} · Pos ${parsed.axis.toUpperCase()}`,
      group: 'light',
      step: 0.05,
    };
  }
  const mat = element.materials.find((m) => m.id === parsed.materialId);
  if (!mat) return undefined;
  if (parsed.field === 'pbr') {
    const max = parsed.key === 'emissiveIntensity' ? 10 : parsed.key === 'ior' ? 2.5 : 1;
    const min = parsed.key === 'ior' ? 1 : 0;
    return {
      property: typed,
      label: `${mat.name} · ${parsed.key}`,
      group: 'material',
      min,
      max,
      step: 0.01,
    };
  }
  const param = mat.graph?.parameters.find((p) => p.name === parsed.paramName);
  if (!param) return undefined;
  const suffix = parsed.component ? `.${parsed.component.toUpperCase()}` : '';
  return {
    property: typed,
    label: `${mat.name} · ${param.name}${suffix}`,
    group: 'material',
    ...(param.min !== undefined ? { min: param.min } : {}),
    ...(param.max !== undefined ? { max: param.max } : {}),
    step: param.step ?? 0.01,
  };
}

export function getScene3DAnimatableProperties(
  element: Scene3DElement,
): Scene3DAnimationProperty[] {
  const props: Scene3DAnimationProperty[] = [
    'camera.position.x',
    'camera.position.y',
    'camera.position.z',
    'camera.target.x',
    'camera.target.y',
    'camera.target.z',
    'camera.fov',
  ];
  for (const node of element.nodes) {
    props.push(
      `nodes.${node.id}.position.x`,
      `nodes.${node.id}.position.y`,
      `nodes.${node.id}.position.z`,
      `nodes.${node.id}.rotation.x`,
      `nodes.${node.id}.rotation.y`,
      `nodes.${node.id}.rotation.z`,
      `nodes.${node.id}.scale.x`,
      `nodes.${node.id}.scale.y`,
      `nodes.${node.id}.scale.z`,
    );
    if (node.kind === 'model') {
      props.push(`nodes.${node.id}.clipTime`);
      for (const morphName of Object.keys(node.morphWeights ?? {})) {
        props.push(`nodes.${node.id}.morph.${morphName}`);
      }
    }
  }
  for (const light of element.lights) {
    props.push(
      `lights.${light.id}.intensity`,
      `lights.${light.id}.position.x`,
      `lights.${light.id}.position.y`,
      `lights.${light.id}.position.z`,
    );
  }
  for (const mat of element.materials) {
    props.push(
      `materials.${mat.id}.pbr.metalness`,
      `materials.${mat.id}.pbr.roughness`,
      `materials.${mat.id}.pbr.opacity`,
      `materials.${mat.id}.pbr.emissiveIntensity`,
      `materials.${mat.id}.pbr.clearcoat`,
      `materials.${mat.id}.pbr.transmission`,
      `materials.${mat.id}.pbr.ior`,
    );
    for (const param of mat.graph?.parameters ?? []) {
      if (param.valueType === 'float' || param.valueType === 'int' || param.valueType === 'bool') {
        props.push(`materials.${mat.id}.params.${param.name}`);
      } else if (param.valueType === 'vec2') {
        props.push(
          `materials.${mat.id}.params.${param.name}.x`,
          `materials.${mat.id}.params.${param.name}.y`,
        );
      } else if (param.valueType === 'color' || param.valueType === 'vec3') {
        const axes = param.valueType === 'color' ? ['r', 'g', 'b'] : ['x', 'y', 'z'];
        for (const a of axes) props.push(`materials.${mat.id}.params.${param.name}.${a}`);
      } else if (param.valueType === 'vec4') {
        for (const a of ['x', 'y', 'z', 'w'])
          props.push(`materials.${mat.id}.params.${param.name}.${a}`);
      }
    }
  }
  return props;
}

export function getScene3DAnimationValue(element: Scene3DElement, property: string): number {
  const parsed = parseScene3DAnimationProperty(property);
  if (!parsed) return 0;
  if (parsed.domain === 'camera') {
    if (parsed.field === 'fov') return element.camera.fov;
    return element.camera[parsed.field][AXIS_INDEX[parsed.axis]];
  }
  if (parsed.domain === 'node') {
    const node = element.nodes.find((n) => n.id === parsed.nodeId);
    if (!node) return 0;
    if (parsed.field === 'clipTime') {
      return node.kind === 'model' ? (node.animation?.timeOffsetSec ?? 0) : 0;
    }
    if (parsed.field === 'morph') {
      return node.kind === 'model' ? (node.morphWeights?.[parsed.targetName] ?? 0) : 0;
    }
    return node.transform[parsed.field][AXIS_INDEX[parsed.axis]];
  }
  if (parsed.domain === 'light') {
    const light = element.lights.find((l) => l.id === parsed.lightId);
    if (!light) return 0;
    if (parsed.field === 'intensity') return light.intensity;
    return light.position[AXIS_INDEX[parsed.axis]];
  }
  const mat = element.materials.find((m) => m.id === parsed.materialId);
  if (!mat) return 0;
  if (parsed.field === 'pbr') return mat.pbr[parsed.key];
  const param = mat.graph?.parameters.find((p) => p.name === parsed.paramName);
  return param ? parameterScalarValue(param, parsed.component) : 0;
}

export function applyScene3DAnimationValues(
  element: Scene3DElement,
  values: Readonly<Record<string, number>>,
): Scene3DElement {
  const entries = Object.entries(values);
  if (entries.length === 0) return element;

  const camera: Camera3D = {
    ...element.camera,
    position: [...element.camera.position],
    target: [...element.camera.target],
  };
  const nodes: Scene3DNode[] = element.nodes.map((node) => ({
    ...node,
    transform: {
      position: [...node.transform.position],
      rotation: [...node.transform.rotation],
      scale: [...node.transform.scale],
    },
    ...(node.kind === 'model' && node.morphWeights
      ? { morphWeights: { ...node.morphWeights } }
      : {}),
    ...(node.kind === 'model' && node.animation ? { animation: { ...node.animation } } : {}),
  }));
  const lights: Light3D[] = element.lights.map((light) => ({
    ...light,
    position: [...light.position],
  }));
  const materials: Material3D[] = element.materials.map((mat) => ({
    ...mat,
    pbr: { ...mat.pbr },
    ...(mat.graph
      ? {
          graph: {
            ...mat.graph,
            parameters: mat.graph.parameters.map((p) => ({
              ...p,
              value: Array.isArray(p.value)
                ? [...p.value]
                : (p.value ??
                  (Array.isArray(p.defaultValue) ? [...p.defaultValue] : p.defaultValue)),
            })),
          },
        }
      : {}),
  }));

  for (const [property, value] of entries) {
    if (!Number.isFinite(value)) continue;
    const parsed = parseScene3DAnimationProperty(property);
    if (!parsed) continue;
    if (parsed.domain === 'camera') {
      if (parsed.field === 'fov') camera.fov = Math.max(5, Math.min(150, value));
      else camera[parsed.field][AXIS_INDEX[parsed.axis]] = value;
      continue;
    }
    if (parsed.domain === 'node') {
      const node = nodes.find((n) => n.id === parsed.nodeId);
      if (!node) continue;
      if (parsed.field === 'clipTime' && node.kind === 'model') {
        node.animation = {
          clipName: node.animation?.clipName ?? null,
          speed: node.animation?.speed ?? 1,
          loop: node.animation?.loop ?? true,
          timeOffsetSec: Math.max(0, value),
        };
      } else if (parsed.field === 'morph' && node.kind === 'model') {
        node.morphWeights = {
          ...(node.morphWeights ?? {}),
          [parsed.targetName]: Math.max(0, Math.min(1, value)),
        };
      } else if (
        parsed.field === 'position' ||
        parsed.field === 'rotation' ||
        parsed.field === 'scale'
      ) {
        node.transform[parsed.field][AXIS_INDEX[parsed.axis]] = value;
      }
      continue;
    }
    if (parsed.domain === 'light') {
      const light = lights.find((l) => l.id === parsed.lightId);
      if (!light) continue;
      if (parsed.field === 'intensity') light.intensity = Math.max(0, value);
      else light.position[AXIS_INDEX[parsed.axis]] = value;
      continue;
    }
    const mat = materials.find((m) => m.id === parsed.materialId);
    if (!mat) continue;
    if (parsed.field === 'pbr') {
      mat.pbr[parsed.key] = value;
      continue;
    }
    const param = mat.graph?.parameters.find((p) => p.name === parsed.paramName);
    if (!param) continue;
    if (!parsed.component) {
      param.value =
        param.valueType === 'bool'
          ? value >= 0.5
          : param.valueType === 'int'
            ? Math.round(value)
            : value;
    } else if (param.valueType === 'color') {
      const current = typeof param.value === 'string' ? param.value : String(param.defaultValue);
      const [r, g, b] = hexToRgbChannels(current);
      const nr = parsed.component === 'r' ? value : r;
      const ng = parsed.component === 'g' ? value : g;
      const nb = parsed.component === 'b' ? value : b;
      param.value = rgbChannelsToHex(nr, ng, nb);
    } else {
      const len = param.valueType === 'vec2' ? 2 : param.valueType === 'vec3' ? 3 : 4;
      const arr = Array.isArray(param.value)
        ? [...param.value]
        : Array.isArray(param.defaultValue)
          ? [...param.defaultValue]
          : new Array<number>(len).fill(0);
      const idx =
        parsed.component === 'y' || parsed.component === 'g'
          ? 1
          : parsed.component === 'z' || parsed.component === 'b'
            ? 2
            : parsed.component === 'w' || parsed.component === 'a'
              ? 3
              : 0;
      arr[idx] = value;
      param.value = arr;
    }
  }

  return { ...element, camera, nodes, lights, materials };
}

export function validateScene3DElement(element: Scene3DElement): string[] {
  const errors: string[] = [];
  if (
    !Number.isFinite(element.camera.fov) ||
    element.camera.fov <= 0 ||
    element.camera.fov >= 180
  ) {
    errors.push('3D camera FOV must be between 0 and 180 degrees.');
  }
  if (!Number.isFinite(element.camera.near) || element.camera.near <= 0) {
    errors.push('3D camera near plane must be positive.');
  }
  if (!Number.isFinite(element.camera.far) || element.camera.far <= element.camera.near) {
    errors.push('3D camera far plane must be greater than near plane.');
  }
  if (
    !Number.isFinite(element.renderSettings.resolutionScale) ||
    element.renderSettings.resolutionScale < 0.25 ||
    element.renderSettings.resolutionScale > 2
  ) {
    errors.push('3D renderSettings.resolutionScale must be between 0.25 and 2.');
  }

  const materialIds = new Set<string>();
  for (const mat of element.materials) {
    if (!mat.id) errors.push('3D material id is required.');
    else if (materialIds.has(mat.id)) errors.push(`Duplicate 3D material id "${mat.id}".`);
    else materialIds.add(mat.id);
    if (mat.graph) {
      for (const graphErr of validateTslShaderGraph(mat.graph)) {
        errors.push(`Material "${mat.name}": ${graphErr}`);
      }
    }
  }

  const lightIds = new Set<string>();
  for (const light of element.lights) {
    if (!light.id) errors.push('3D light id is required.');
    else if (lightIds.has(light.id)) errors.push(`Duplicate 3D light id "${light.id}".`);
    else lightIds.add(light.id);
  }

  const nodeIds = new Set<string>();
  for (const node of element.nodes) {
    if (!node.id) errors.push('3D node id is required.');
    else if (nodeIds.has(node.id)) errors.push(`Duplicate 3D node id "${node.id}".`);
    else nodeIds.add(node.id);
  }

  for (const node of element.nodes) {
    if (node.parentId) {
      if (!nodeIds.has(node.parentId)) {
        errors.push(`3D node "${node.name}" references unknown parent "${node.parentId}".`);
      } else {
        // Cycle detection
        const seen = new Set<string>([node.id]);
        let cursor: string | null | undefined = node.parentId;
        while (cursor) {
          if (seen.has(cursor)) {
            errors.push(`3D node "${node.name}" is part of a parent cycle.`);
            break;
          }
          seen.add(cursor);
          cursor = element.nodes.find((n) => n.id === cursor)?.parentId;
        }
      }
    }
    if (node.kind === 'primitive' && node.materialId && !materialIds.has(node.materialId)) {
      errors.push(`3D node "${node.name}" references unknown material "${node.materialId}".`);
    }
    if (node.kind === 'model' && node.materialOverrides) {
      for (const [slot, matId] of Object.entries(node.materialOverrides)) {
        if (matId && !materialIds.has(matId)) {
          errors.push(
            `3D model "${node.name}" slot "${slot}" references unknown material "${matId}".`,
          );
        }
      }
    }
  }
  return errors;
}
