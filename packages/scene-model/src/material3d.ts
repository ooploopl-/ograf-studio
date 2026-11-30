import { createId } from './id';

export type TSLValueType =
  'float' | 'int' | 'bool' | 'vec2' | 'vec3' | 'vec4' | 'color' | 'texture';
export type TSLParameterValueType = Exclude<TSLValueType, 'texture'>;
export type TSLParameterControl = 'slider' | 'color' | 'toggle' | 'vector2';
export type TSLParameterValue = number | boolean | number[] | string;

export interface PbrMaterialSettings {
  baseColor: string;
  baseColorMap?: string | null;
  metalness: number;
  metalnessMap?: string | null;
  roughness: number;
  roughnessMap?: string | null;
  normalMap?: string | null;
  normalScale: number;
  aoMap?: string | null;
  aoMapIntensity: number;
  emissiveColor: string;
  emissiveIntensity: number;
  emissiveMap?: string | null;
  opacity: number;
  clearcoat: number;
  clearcoatRoughness: number;
  sheen: number;
  sheenColor: string;
  sheenRoughness: number;
  iridescence: number;
  iridescenceIOR: number;
  transmission: number;
  ior: number;
  thickness: number;
}

export type TSLNodeKind =
  | 'input-uv'
  | 'input-position'
  | 'input-normal'
  | 'input-view-dir'
  | 'input-time'
  | 'input-constant'
  | 'input-parameter'
  | 'input-texture'
  | 'math-add'
  | 'math-sub'
  | 'math-mul'
  | 'math-div'
  | 'math-mix'
  | 'math-clamp'
  | 'math-smoothstep'
  | 'math-step'
  | 'math-sin'
  | 'math-cos'
  | 'math-pow'
  | 'math-abs'
  | 'math-fract'
  | 'math-dot'
  | 'math-normalize'
  | 'math-length'
  | 'vec-combine'
  | 'vec-split'
  | 'proc-fresnel'
  | 'proc-gradient'
  | 'proc-checker'
  | 'proc-noise'
  | 'proc-voronoi'
  | 'proc-scanlines'
  | 'color-ramp'
  | 'color-hsv'
  | 'color-invert'
  | 'color-luminance'
  | 'output-pbr';

export interface TSLSocketSpec {
  id: string;
  label: string;
  type: TSLValueType;
  defaultValue?: TSLParameterValue;
}

export interface TSLNodeDefinition {
  kind: TSLNodeKind;
  label: string;
  category: 'Input' | 'Math' | 'Vector' | 'Procedural' | 'Color' | 'Output';
  inputs: readonly TSLSocketSpec[];
  outputs: readonly TSLSocketSpec[];
  defaultConfig?: Record<string, unknown>;
}

export interface TSLGraphNode {
  id: string;
  kind: TSLNodeKind;
  label?: string;
  x: number;
  y: number;
  config?: Record<string, unknown>;
}

export interface TSLGraphEdge {
  id: string;
  fromNodeId: string;
  fromSocket: string;
  toNodeId: string;
  toSocket: string;
}

export interface TSLGraphParameter {
  id: string;
  name: string;
  valueType: TSLParameterValueType;
  control: TSLParameterControl;
  defaultValue: TSLParameterValue;
  value?: TSLParameterValue;
  min?: number;
  max?: number;
  step?: number;
  exposeToOgraf: boolean;
}

export interface TSLShaderGraph {
  version: 1;
  nodes: TSLGraphNode[];
  edges: TSLGraphEdge[];
  parameters: TSLGraphParameter[];
}

export type Material3DAlphaMode = 'opaque' | 'blend' | 'mask';

export interface Material3D {
  id: string;
  name: string;
  kind: 'pbr' | 'tsl-graph';
  pbr: PbrMaterialSettings;
  graph?: TSLShaderGraph;
  doubleSided: boolean;
  alphaMode: Material3DAlphaMode;
  alphaCutoff: number;
}

/** Authoring-only reusable 3D material library item; applying creates an inline copy. */
export interface Material3DResource {
  id: string;
  material: Material3D;
}

export const TSL_NODE_CATALOG: Record<TSLNodeKind, TSLNodeDefinition> = {
  'input-uv': {
    kind: 'input-uv',
    label: 'UV Coords',
    category: 'Input',
    inputs: [],
    outputs: [{ id: 'uv', label: 'UV', type: 'vec2' }],
  },
  'input-position': {
    kind: 'input-position',
    label: 'Position',
    category: 'Input',
    inputs: [],
    outputs: [{ id: 'value', label: 'XYZ', type: 'vec3' }],
    defaultConfig: { space: 'local' },
  },
  'input-normal': {
    kind: 'input-normal',
    label: 'Normal',
    category: 'Input',
    inputs: [],
    outputs: [{ id: 'value', label: 'Normal', type: 'vec3' }],
    defaultConfig: { space: 'world' },
  },
  'input-view-dir': {
    kind: 'input-view-dir',
    label: 'View Direction',
    category: 'Input',
    inputs: [],
    outputs: [{ id: 'value', label: 'Dir', type: 'vec3' }],
  },
  'input-time': {
    kind: 'input-time',
    label: 'OGraf Time',
    category: 'Input',
    inputs: [],
    outputs: [{ id: 'seconds', label: 'Seconds', type: 'float' }],
    defaultConfig: { speed: 1 },
  },
  'input-constant': {
    kind: 'input-constant',
    label: 'Constant',
    category: 'Input',
    inputs: [],
    outputs: [{ id: 'value', label: 'Value', type: 'float' }],
    defaultConfig: { valueType: 'float', value: 0.5 },
  },
  'input-parameter': {
    kind: 'input-parameter',
    label: 'Parameter',
    category: 'Input',
    inputs: [],
    outputs: [{ id: 'value', label: 'Value', type: 'float' }],
    defaultConfig: { parameterId: '' },
  },
  'input-texture': {
    kind: 'input-texture',
    label: 'Texture 2D',
    category: 'Input',
    inputs: [{ id: 'uv', label: 'UV', type: 'vec2' }],
    outputs: [
      { id: 'color', label: 'RGB', type: 'color' },
      { id: 'alpha', label: 'Alpha', type: 'float' },
    ],
    defaultConfig: { src: '', repeatX: 1, repeatY: 1 },
  },
  'math-add': {
    kind: 'math-add',
    label: 'Add',
    category: 'Math',
    inputs: [
      { id: 'a', label: 'A', type: 'float', defaultValue: 0 },
      { id: 'b', label: 'B', type: 'float', defaultValue: 0 },
    ],
    outputs: [{ id: 'out', label: 'Out', type: 'float' }],
  },
  'math-sub': {
    kind: 'math-sub',
    label: 'Subtract',
    category: 'Math',
    inputs: [
      { id: 'a', label: 'A', type: 'float', defaultValue: 0 },
      { id: 'b', label: 'B', type: 'float', defaultValue: 0 },
    ],
    outputs: [{ id: 'out', label: 'Out', type: 'float' }],
  },
  'math-mul': {
    kind: 'math-mul',
    label: 'Multiply',
    category: 'Math',
    inputs: [
      { id: 'a', label: 'A', type: 'float', defaultValue: 1 },
      { id: 'b', label: 'B', type: 'float', defaultValue: 1 },
    ],
    outputs: [{ id: 'out', label: 'Out', type: 'float' }],
  },
  'math-div': {
    kind: 'math-div',
    label: 'Divide',
    category: 'Math',
    inputs: [
      { id: 'a', label: 'A', type: 'float', defaultValue: 1 },
      { id: 'b', label: 'B', type: 'float', defaultValue: 1 },
    ],
    outputs: [{ id: 'out', label: 'Out', type: 'float' }],
  },
  'math-mix': {
    kind: 'math-mix',
    label: 'Mix (Lerp)',
    category: 'Math',
    inputs: [
      { id: 'a', label: 'A', type: 'color', defaultValue: '#1e3a8a' },
      { id: 'b', label: 'B', type: 'color', defaultValue: '#38bdf8' },
      { id: 't', label: 'Factor', type: 'float', defaultValue: 0.5 },
    ],
    outputs: [{ id: 'out', label: 'Out', type: 'color' }],
  },
  'math-clamp': {
    kind: 'math-clamp',
    label: 'Clamp',
    category: 'Math',
    inputs: [
      { id: 'x', label: 'Value', type: 'float', defaultValue: 0.5 },
      { id: 'min', label: 'Min', type: 'float', defaultValue: 0 },
      { id: 'max', label: 'Max', type: 'float', defaultValue: 1 },
    ],
    outputs: [{ id: 'out', label: 'Out', type: 'float' }],
  },
  'math-smoothstep': {
    kind: 'math-smoothstep',
    label: 'Smoothstep',
    category: 'Math',
    inputs: [
      { id: 'edge0', label: 'Edge 0', type: 'float', defaultValue: 0 },
      { id: 'edge1', label: 'Edge 1', type: 'float', defaultValue: 1 },
      { id: 'x', label: 'X', type: 'float', defaultValue: 0.5 },
    ],
    outputs: [{ id: 'out', label: 'Out', type: 'float' }],
  },
  'math-step': {
    kind: 'math-step',
    label: 'Step',
    category: 'Math',
    inputs: [
      { id: 'edge', label: 'Edge', type: 'float', defaultValue: 0.5 },
      { id: 'x', label: 'X', type: 'float', defaultValue: 0.5 },
    ],
    outputs: [{ id: 'out', label: 'Out', type: 'float' }],
  },
  'math-sin': {
    kind: 'math-sin',
    label: 'Sine',
    category: 'Math',
    inputs: [{ id: 'x', label: 'X', type: 'float', defaultValue: 0 }],
    outputs: [{ id: 'out', label: 'Out', type: 'float' }],
  },
  'math-cos': {
    kind: 'math-cos',
    label: 'Cosine',
    category: 'Math',
    inputs: [{ id: 'x', label: 'X', type: 'float', defaultValue: 0 }],
    outputs: [{ id: 'out', label: 'Out', type: 'float' }],
  },
  'math-pow': {
    kind: 'math-pow',
    label: 'Power',
    category: 'Math',
    inputs: [
      { id: 'base', label: 'Base', type: 'float', defaultValue: 0.5 },
      { id: 'exp', label: 'Exp', type: 'float', defaultValue: 2 },
    ],
    outputs: [{ id: 'out', label: 'Out', type: 'float' }],
  },
  'math-abs': {
    kind: 'math-abs',
    label: 'Abs',
    category: 'Math',
    inputs: [{ id: 'x', label: 'X', type: 'float', defaultValue: 0 }],
    outputs: [{ id: 'out', label: 'Out', type: 'float' }],
  },
  'math-fract': {
    kind: 'math-fract',
    label: 'Fract',
    category: 'Math',
    inputs: [{ id: 'x', label: 'X', type: 'float', defaultValue: 0 }],
    outputs: [{ id: 'out', label: 'Out', type: 'float' }],
  },
  'math-dot': {
    kind: 'math-dot',
    label: 'Dot Product',
    category: 'Math',
    inputs: [
      { id: 'a', label: 'A', type: 'vec3', defaultValue: [0, 1, 0] },
      { id: 'b', label: 'B', type: 'vec3', defaultValue: [0, 1, 0] },
    ],
    outputs: [{ id: 'out', label: 'Out', type: 'float' }],
  },
  'math-normalize': {
    kind: 'math-normalize',
    label: 'Normalize',
    category: 'Math',
    inputs: [{ id: 'v', label: 'Vec', type: 'vec3', defaultValue: [0, 1, 0] }],
    outputs: [{ id: 'out', label: 'Out', type: 'vec3' }],
  },
  'math-length': {
    kind: 'math-length',
    label: 'Length',
    category: 'Math',
    inputs: [{ id: 'v', label: 'Vec', type: 'vec3', defaultValue: [0, 0, 0] }],
    outputs: [{ id: 'out', label: 'Out', type: 'float' }],
  },
  'vec-combine': {
    kind: 'vec-combine',
    label: 'Combine Vec3',
    category: 'Vector',
    inputs: [
      { id: 'x', label: 'X', type: 'float', defaultValue: 0 },
      { id: 'y', label: 'Y', type: 'float', defaultValue: 0 },
      { id: 'z', label: 'Z', type: 'float', defaultValue: 0 },
    ],
    outputs: [
      { id: 'vec3', label: 'XYZ', type: 'vec3' },
      { id: 'vec2', label: 'XY', type: 'vec2' },
    ],
  },
  'vec-split': {
    kind: 'vec-split',
    label: 'Split Vector',
    category: 'Vector',
    inputs: [{ id: 'v', label: 'Vec', type: 'vec3', defaultValue: [0, 0, 0] }],
    outputs: [
      { id: 'x', label: 'X', type: 'float' },
      { id: 'y', label: 'Y', type: 'float' },
      { id: 'z', label: 'Z', type: 'float' },
    ],
  },
  'proc-fresnel': {
    kind: 'proc-fresnel',
    label: 'Fresnel Rim',
    category: 'Procedural',
    inputs: [
      { id: 'power', label: 'Power', type: 'float', defaultValue: 3 },
      { id: 'bias', label: 'Bias', type: 'float', defaultValue: 0.05 },
    ],
    outputs: [{ id: 'out', label: 'Rim', type: 'float' }],
  },
  'proc-gradient': {
    kind: 'proc-gradient',
    label: 'Linear Gradient',
    category: 'Procedural',
    inputs: [
      { id: 'uv', label: 'UV', type: 'vec2' },
      { id: 'angle', label: 'Angle', type: 'float', defaultValue: 0 },
      { id: 'colorA', label: 'Color A', type: 'color', defaultValue: '#0f172a' },
      { id: 'colorB', label: 'Color B', type: 'color', defaultValue: '#38bdf8' },
    ],
    outputs: [
      { id: 'color', label: 'Color', type: 'color' },
      { id: 'factor', label: 'Factor', type: 'float' },
    ],
  },
  'proc-checker': {
    kind: 'proc-checker',
    label: 'Checkerboard',
    category: 'Procedural',
    inputs: [
      { id: 'uv', label: 'UV', type: 'vec2' },
      { id: 'scale', label: 'Scale', type: 'float', defaultValue: 8 },
    ],
    outputs: [{ id: 'out', label: 'Mask', type: 'float' }],
  },
  'proc-noise': {
    kind: 'proc-noise',
    label: 'Procedural Noise',
    category: 'Procedural',
    inputs: [
      { id: 'uv', label: 'UV', type: 'vec2' },
      { id: 'scale', label: 'Scale', type: 'float', defaultValue: 6 },
      { id: 'time', label: 'Time', type: 'float', defaultValue: 0 },
    ],
    outputs: [{ id: 'out', label: 'Noise', type: 'float' }],
  },
  'proc-voronoi': {
    kind: 'proc-voronoi',
    label: 'Cellular / Voronoi',
    category: 'Procedural',
    inputs: [
      { id: 'uv', label: 'UV', type: 'vec2' },
      { id: 'scale', label: 'Scale', type: 'float', defaultValue: 5 },
      { id: 'time', label: 'Time', type: 'float', defaultValue: 0 },
    ],
    outputs: [{ id: 'out', label: 'Cells', type: 'float' }],
  },
  'proc-scanlines': {
    kind: 'proc-scanlines',
    label: 'Broadcast Scanlines',
    category: 'Procedural',
    inputs: [
      { id: 'uv', label: 'UV', type: 'vec2' },
      { id: 'density', label: 'Density', type: 'float', defaultValue: 40 },
      { id: 'time', label: 'Time', type: 'float', defaultValue: 0 },
    ],
    outputs: [{ id: 'out', label: 'Lines', type: 'float' }],
  },
  'color-ramp': {
    kind: 'color-ramp',
    label: 'Color Ramp',
    category: 'Color',
    inputs: [
      { id: 't', label: 'Factor', type: 'float', defaultValue: 0.5 },
      { id: 'low', label: 'Low', type: 'color', defaultValue: '#0ea5e9' },
      { id: 'mid', label: 'Mid', type: 'color', defaultValue: '#6366f1' },
      { id: 'high', label: 'High', type: 'color', defaultValue: '#f43f5e' },
    ],
    outputs: [{ id: 'color', label: 'Color', type: 'color' }],
  },
  'color-hsv': {
    kind: 'color-hsv',
    label: 'Color Adjust',
    category: 'Color',
    inputs: [
      { id: 'color', label: 'Color', type: 'color', defaultValue: '#ffffff' },
      { id: 'saturation', label: 'Saturation', type: 'float', defaultValue: 1 },
      { id: 'brightness', label: 'Brightness', type: 'float', defaultValue: 1 },
    ],
    outputs: [{ id: 'color', label: 'Color', type: 'color' }],
  },
  'color-invert': {
    kind: 'color-invert',
    label: 'Invert Color',
    category: 'Color',
    inputs: [{ id: 'color', label: 'Color', type: 'color', defaultValue: '#ffffff' }],
    outputs: [{ id: 'color', label: 'Color', type: 'color' }],
  },
  'color-luminance': {
    kind: 'color-luminance',
    label: 'Luminance',
    category: 'Color',
    inputs: [{ id: 'color', label: 'Color', type: 'color', defaultValue: '#ffffff' }],
    outputs: [{ id: 'out', label: 'Luma', type: 'float' }],
  },
  'output-pbr': {
    kind: 'output-pbr',
    label: 'PBR Surface Output',
    category: 'Output',
    inputs: [
      { id: 'color', label: 'Base Color', type: 'color' },
      { id: 'metalness', label: 'Metalness', type: 'float' },
      { id: 'roughness', label: 'Roughness', type: 'float' },
      { id: 'emissive', label: 'Emissive', type: 'color' },
      { id: 'opacity', label: 'Opacity', type: 'float' },
      { id: 'clearcoat', label: 'Clearcoat', type: 'float' },
      { id: 'clearcoatRoughness', label: 'Coat Roughness', type: 'float' },
      { id: 'positionOffset', label: 'Vertex Offset', type: 'vec3' },
    ],
    outputs: [],
  },
};

export const DEFAULT_PBR_SETTINGS: PbrMaterialSettings = {
  baseColor: '#cbd5e1',
  baseColorMap: null,
  metalness: 0.25,
  metalnessMap: null,
  roughness: 0.35,
  roughnessMap: null,
  normalMap: null,
  normalScale: 1,
  aoMap: null,
  aoMapIntensity: 1,
  emissiveColor: '#000000',
  emissiveIntensity: 0,
  emissiveMap: null,
  opacity: 1,
  clearcoat: 0,
  clearcoatRoughness: 0.1,
  sheen: 0,
  sheenColor: '#ffffff',
  sheenRoughness: 0.5,
  iridescence: 0,
  iridescenceIOR: 1.3,
  transmission: 0,
  ior: 1.5,
  thickness: 0.5,
};

export function createDefaultPbrSettings(
  overrides: Partial<PbrMaterialSettings> = {},
): PbrMaterialSettings {
  return { ...DEFAULT_PBR_SETTINGS, ...overrides };
}

export function createDefaultTslGraph(): TSLShaderGraph {
  return {
    version: 1,
    parameters: [
      {
        id: 'param-primary',
        name: 'primaryColor',
        valueType: 'color',
        control: 'color',
        defaultValue: '#1d4ed8',
        value: '#1d4ed8',
        exposeToOgraf: true,
      },
      {
        id: 'param-accent',
        name: 'accentColor',
        valueType: 'color',
        control: 'color',
        defaultValue: '#38bdf8',
        value: '#38bdf8',
        exposeToOgraf: true,
      },
      {
        id: 'param-rim',
        name: 'rimPower',
        valueType: 'float',
        control: 'slider',
        defaultValue: 2.8,
        value: 2.8,
        min: 0.5,
        max: 8,
        step: 0.1,
        exposeToOgraf: true,
      },
    ],
    nodes: [
      {
        id: 'n-p1',
        kind: 'input-parameter',
        x: 60,
        y: 60,
        config: { parameterId: 'param-primary' },
      },
      {
        id: 'n-p2',
        kind: 'input-parameter',
        x: 60,
        y: 170,
        config: { parameterId: 'param-accent' },
      },
      { id: 'n-p3', kind: 'input-parameter', x: 60, y: 290, config: { parameterId: 'param-rim' } },
      { id: 'n-fresnel', kind: 'proc-fresnel', x: 300, y: 260 },
      { id: 'n-mix', kind: 'math-mix', x: 540, y: 120 },
      { id: 'n-out', kind: 'output-pbr', x: 800, y: 140 },
    ],
    edges: [
      {
        id: 'e-1',
        fromNodeId: 'n-p3',
        fromSocket: 'value',
        toNodeId: 'n-fresnel',
        toSocket: 'power',
      },
      { id: 'e-2', fromNodeId: 'n-p1', fromSocket: 'value', toNodeId: 'n-mix', toSocket: 'a' },
      { id: 'e-3', fromNodeId: 'n-p2', fromSocket: 'value', toNodeId: 'n-mix', toSocket: 'b' },
      { id: 'e-4', fromNodeId: 'n-fresnel', fromSocket: 'out', toNodeId: 'n-mix', toSocket: 't' },
      { id: 'e-5', fromNodeId: 'n-mix', fromSocket: 'out', toNodeId: 'n-out', toSocket: 'color' },
    ],
  };
}

export function createMaterial3D(
  overrides: Omit<Partial<Material3D>, 'pbr'> & { pbr?: Partial<PbrMaterialSettings> } = {},
): Material3D {
  return {
    id: overrides.id ?? createId('mat3d'),
    name: overrides.name ?? 'Studio PBR',
    kind: overrides.kind ?? 'pbr',
    pbr: createDefaultPbrSettings(overrides.pbr),
    ...(overrides.graph ? { graph: overrides.graph } : {}),
    doubleSided: overrides.doubleSided ?? false,
    alphaMode: overrides.alphaMode ?? 'opaque',
    alphaCutoff: overrides.alphaCutoff ?? 0.5,
  };
}

export interface PbrMaterialPreset {
  id: string;
  name: string;
  description: string;
  pbr: Partial<PbrMaterialSettings>;
  alphaMode?: Material3DAlphaMode;
  doubleSided?: boolean;
}

export const PBR_MATERIAL_PRESETS: readonly PbrMaterialPreset[] = [
  {
    id: 'studio-metal',
    name: 'Brushed Metal',
    description: 'Anodized broadcast aluminum',
    pbr: { baseColor: '#cbd5e1', metalness: 0.88, roughness: 0.28, clearcoat: 0.15 },
  },
  {
    id: 'polished-chrome',
    name: 'Polished Chrome',
    description: 'Mirror-finish chrome metal',
    pbr: { baseColor: '#f8fafc', metalness: 1, roughness: 0.06 },
  },
  {
    id: 'broadcast-acrylic',
    name: 'Broadcast Acrylic',
    description: 'Glossy clearcoated studio plastic',
    pbr: {
      baseColor: '#2563eb',
      metalness: 0.05,
      roughness: 0.18,
      clearcoat: 1,
      clearcoatRoughness: 0.06,
    },
  },
  {
    id: 'frosted-glass',
    name: 'Frosted Glass',
    description: 'Transmissive frosted broadcast glass',
    pbr: {
      baseColor: '#e0f2fe',
      metalness: 0,
      roughness: 0.16,
      transmission: 0.88,
      ior: 1.48,
      thickness: 0.6,
      opacity: 1,
    },
    alphaMode: 'blend',
  },
  {
    id: 'matte-carbon',
    name: 'Matte Carbon',
    description: 'Low-sheen broadcast graphite',
    pbr: {
      baseColor: '#1f2937',
      metalness: 0.18,
      roughness: 0.68,
      sheen: 0.25,
      sheenRoughness: 0.6,
    },
  },
  {
    id: 'emissive-neon',
    name: 'Emissive Accent',
    description: 'Self-lit studio accent bar',
    pbr: {
      baseColor: '#0ea5e9',
      metalness: 0.1,
      roughness: 0.2,
      emissiveColor: '#38bdf8',
      emissiveIntensity: 2.2,
    },
  },
  {
    id: 'gold-award',
    name: 'Studio Gold',
    description: 'Warm brushed gold trophy finish',
    pbr: { baseColor: '#f5b942', metalness: 0.96, roughness: 0.22, clearcoat: 0.25 },
  },
  {
    id: 'iridescent-pearl',
    name: 'Iridescent Pearl',
    description: 'Thin-film pearlescent coat',
    pbr: {
      baseColor: '#e2e8f0',
      metalness: 0.2,
      roughness: 0.2,
      iridescence: 0.9,
      iridescenceIOR: 1.4,
      clearcoat: 0.8,
    },
  },
];

export interface TslGraphTemplate {
  id: string;
  name: string;
  description: string;
  create: () => {
    pbr: Partial<PbrMaterialSettings>;
    alphaMode: Material3DAlphaMode;
    graph: TSLShaderGraph;
  };
}

export const TSL_GRAPH_TEMPLATES: readonly TslGraphTemplate[] = [
  {
    id: 'fresnel-rim',
    name: 'Broadcast Fresnel Rim',
    description: 'Edge-lit studio material with exposed primary and rim colors',
    create: () => ({
      pbr: { metalness: 0.35, roughness: 0.25, clearcoat: 0.5 },
      alphaMode: 'opaque',
      graph: createDefaultTslGraph(),
    }),
  },
  {
    id: 'hologram-scan',
    name: 'Hologram Scanlines',
    description: 'Animated emissive scanlines with Fresnel edge opacity',
    create: () => ({
      pbr: { baseColor: '#0284c7', metalness: 0.1, roughness: 0.2, opacity: 0.85 },
      alphaMode: 'blend',
      graph: {
        version: 1,
        parameters: [
          {
            id: 'param-holo-color',
            name: 'holoColor',
            valueType: 'color',
            control: 'color',
            defaultValue: '#38bdf8',
            value: '#38bdf8',
            exposeToOgraf: true,
          },
          {
            id: 'param-scan-density',
            name: 'scanDensity',
            valueType: 'float',
            control: 'slider',
            defaultValue: 48,
            value: 48,
            min: 4,
            max: 140,
            step: 1,
            exposeToOgraf: true,
          },
        ],
        nodes: [
          { id: 'n-uv', kind: 'input-uv', x: 40, y: 60 },
          { id: 'n-time', kind: 'input-time', x: 40, y: 150, config: { speed: 1.5 } },
          {
            id: 'n-density',
            kind: 'input-parameter',
            x: 40,
            y: 240,
            config: { parameterId: 'param-scan-density' },
          },
          {
            id: 'n-color',
            kind: 'input-parameter',
            x: 40,
            y: 340,
            config: { parameterId: 'param-holo-color' },
          },
          { id: 'n-scan', kind: 'proc-scanlines', x: 300, y: 120 },
          { id: 'n-fresnel', kind: 'proc-fresnel', x: 300, y: 270 },
          { id: 'n-mul-emissive', kind: 'math-mul', x: 560, y: 200 },
          { id: 'n-add-alpha', kind: 'math-add', x: 560, y: 320 },
          { id: 'n-out', kind: 'output-pbr', x: 820, y: 180 },
        ],
        edges: [
          { id: 'e-1', fromNodeId: 'n-uv', fromSocket: 'uv', toNodeId: 'n-scan', toSocket: 'uv' },
          {
            id: 'e-2',
            fromNodeId: 'n-density',
            fromSocket: 'value',
            toNodeId: 'n-scan',
            toSocket: 'density',
          },
          {
            id: 'e-3',
            fromNodeId: 'n-time',
            fromSocket: 'seconds',
            toNodeId: 'n-scan',
            toSocket: 'time',
          },
          {
            id: 'e-4',
            fromNodeId: 'n-color',
            fromSocket: 'value',
            toNodeId: 'n-mul-emissive',
            toSocket: 'a',
          },
          {
            id: 'e-5',
            fromNodeId: 'n-scan',
            fromSocket: 'out',
            toNodeId: 'n-mul-emissive',
            toSocket: 'b',
          },
          {
            id: 'e-6',
            fromNodeId: 'n-scan',
            fromSocket: 'out',
            toNodeId: 'n-add-alpha',
            toSocket: 'a',
          },
          {
            id: 'e-7',
            fromNodeId: 'n-fresnel',
            fromSocket: 'out',
            toNodeId: 'n-add-alpha',
            toSocket: 'b',
          },
          {
            id: 'e-8',
            fromNodeId: 'n-color',
            fromSocket: 'value',
            toNodeId: 'n-out',
            toSocket: 'color',
          },
          {
            id: 'e-9',
            fromNodeId: 'n-mul-emissive',
            fromSocket: 'out',
            toNodeId: 'n-out',
            toSocket: 'emissive',
          },
          {
            id: 'e-10',
            fromNodeId: 'n-add-alpha',
            fromSocket: 'out',
            toNodeId: 'n-out',
            toSocket: 'opacity',
          },
        ],
      },
    }),
  },
  {
    id: 'animated-energy',
    name: 'Animated Energy Wave',
    description: 'Procedural animated noise driving color ramp and roughness',
    create: () => ({
      pbr: { metalness: 0.25, roughness: 0.3, clearcoat: 0.4 },
      alphaMode: 'opaque',
      graph: {
        version: 1,
        parameters: [
          {
            id: 'param-scale',
            name: 'noiseScale',
            valueType: 'float',
            control: 'slider',
            defaultValue: 6,
            value: 6,
            min: 1,
            max: 24,
            step: 0.25,
            exposeToOgraf: true,
          },
          {
            id: 'param-low',
            name: 'lowColor',
            valueType: 'color',
            control: 'color',
            defaultValue: '#0f172a',
            value: '#0f172a',
            exposeToOgraf: true,
          },
          {
            id: 'param-high',
            name: 'highColor',
            valueType: 'color',
            control: 'color',
            defaultValue: '#38bdf8',
            value: '#38bdf8',
            exposeToOgraf: true,
          },
        ],
        nodes: [
          { id: 'n-uv', kind: 'input-uv', x: 40, y: 60 },
          {
            id: 'n-scale',
            kind: 'input-parameter',
            x: 40,
            y: 150,
            config: { parameterId: 'param-scale' },
          },
          { id: 'n-time', kind: 'input-time', x: 40, y: 240, config: { speed: 0.6 } },
          {
            id: 'n-low',
            kind: 'input-parameter',
            x: 40,
            y: 340,
            config: { parameterId: 'param-low' },
          },
          {
            id: 'n-high',
            kind: 'input-parameter',
            x: 40,
            y: 440,
            config: { parameterId: 'param-high' },
          },
          { id: 'n-noise', kind: 'proc-noise', x: 300, y: 140 },
          { id: 'n-mix', kind: 'math-mix', x: 560, y: 240 },
          { id: 'n-out', kind: 'output-pbr', x: 820, y: 200 },
        ],
        edges: [
          { id: 'e-1', fromNodeId: 'n-uv', fromSocket: 'uv', toNodeId: 'n-noise', toSocket: 'uv' },
          {
            id: 'e-2',
            fromNodeId: 'n-scale',
            fromSocket: 'value',
            toNodeId: 'n-noise',
            toSocket: 'scale',
          },
          {
            id: 'e-3',
            fromNodeId: 'n-time',
            fromSocket: 'seconds',
            toNodeId: 'n-noise',
            toSocket: 'time',
          },
          { id: 'e-4', fromNodeId: 'n-low', fromSocket: 'value', toNodeId: 'n-mix', toSocket: 'a' },
          {
            id: 'e-5',
            fromNodeId: 'n-high',
            fromSocket: 'value',
            toNodeId: 'n-mix',
            toSocket: 'b',
          },
          { id: 'e-6', fromNodeId: 'n-noise', fromSocket: 'out', toNodeId: 'n-mix', toSocket: 't' },
          {
            id: 'e-7',
            fromNodeId: 'n-mix',
            fromSocket: 'out',
            toNodeId: 'n-out',
            toSocket: 'color',
          },
          {
            id: 'e-8',
            fromNodeId: 'n-noise',
            fromSocket: 'out',
            toNodeId: 'n-out',
            toSocket: 'roughness',
          },
        ],
      },
    }),
  },
];

export const MAX_TSL_GRAPH_NODES = 128;
export const MAX_TSL_GRAPH_EDGES = 256;
export const MAX_TSL_GRAPH_PARAMETERS = 32;

const PARAM_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;

export function validateTslShaderGraph(graph: TSLShaderGraph): string[] {
  const errors: string[] = [];
  if (graph.version !== 1) errors.push('TSL shader graph version must be 1.');
  if (graph.nodes.length > MAX_TSL_GRAPH_NODES) {
    errors.push(`TSL shader graph exceeds ${MAX_TSL_GRAPH_NODES} nodes.`);
  }
  if (graph.edges.length > MAX_TSL_GRAPH_EDGES) {
    errors.push(`TSL shader graph exceeds ${MAX_TSL_GRAPH_EDGES} edges.`);
  }
  if (graph.parameters.length > MAX_TSL_GRAPH_PARAMETERS) {
    errors.push(`TSL shader graph exceeds ${MAX_TSL_GRAPH_PARAMETERS} parameters.`);
  }

  const paramIds = new Set<string>();
  const paramNames = new Set<string>();
  for (const param of graph.parameters) {
    if (!param.id) errors.push('TSL parameter id is required.');
    else if (paramIds.has(param.id)) errors.push(`Duplicate TSL parameter id "${param.id}".`);
    else paramIds.add(param.id);
    if (!PARAM_NAME_PATTERN.test(param.name)) {
      errors.push(`Invalid TSL parameter name "${param.name}".`);
    } else if (paramNames.has(param.name)) {
      errors.push(`Duplicate TSL parameter name "${param.name}".`);
    } else {
      paramNames.add(param.name);
    }
  }

  const nodeById = new Map<string, TSLGraphNode>();
  let outputCount = 0;
  for (const node of graph.nodes) {
    if (!node.id) {
      errors.push('TSL node id is required.');
      continue;
    }
    if (nodeById.has(node.id)) {
      errors.push(`Duplicate TSL node id "${node.id}".`);
      continue;
    }
    if (!(node.kind in TSL_NODE_CATALOG)) {
      errors.push(`Unknown TSL node kind "${node.kind}".`);
      continue;
    }
    if (node.kind === 'output-pbr') outputCount++;
    if (node.kind === 'input-parameter') {
      const pid = typeof node.config?.parameterId === 'string' ? node.config.parameterId : '';
      if (pid && !paramIds.has(pid)) {
        errors.push(`TSL parameter node "${node.id}" references unknown parameter "${pid}".`);
      }
    }
    nodeById.set(node.id, node);
  }
  if (outputCount === 0) errors.push('TSL shader graph must contain an output-pbr node.');
  if (outputCount > 1) errors.push('TSL shader graph can contain at most one output-pbr node.');

  const inDegree = new Map<string, number>();
  const adjacency = new Map<string, string[]>();
  for (const id of nodeById.keys()) {
    inDegree.set(id, 0);
    adjacency.set(id, []);
  }

  const edgeIds = new Set<string>();
  const targetSockets = new Set<string>();
  for (const edge of graph.edges) {
    if (edgeIds.has(edge.id)) errors.push(`Duplicate TSL edge id "${edge.id}".`);
    edgeIds.add(edge.id);
    const fromNode = nodeById.get(edge.fromNodeId);
    const toNode = nodeById.get(edge.toNodeId);
    if (!fromNode || !toNode) {
      errors.push(`TSL edge "${edge.id}" references a missing node.`);
      continue;
    }
    const fromDef = TSL_NODE_CATALOG[fromNode.kind];
    const toDef = TSL_NODE_CATALOG[toNode.kind];
    if (!fromDef.outputs.some((s) => s.id === edge.fromSocket)) {
      errors.push(`TSL edge "${edge.id}" references unknown output socket "${edge.fromSocket}".`);
    }
    if (!toDef.inputs.some((s) => s.id === edge.toSocket)) {
      errors.push(`TSL edge "${edge.id}" references unknown input socket "${edge.toSocket}".`);
    }
    const targetKey = `${edge.toNodeId}:${edge.toSocket}`;
    if (targetSockets.has(targetKey)) {
      errors.push(`Multiple TSL edges target the same input socket "${targetKey}".`);
    }
    targetSockets.add(targetKey);
    adjacency.get(edge.fromNodeId)!.push(edge.toNodeId);
    inDegree.set(edge.toNodeId, (inDegree.get(edge.toNodeId) ?? 0) + 1);
  }

  // Kahn's topological sort to detect cycles
  const queue: string[] = [];
  for (const [id, deg] of inDegree) if (deg === 0) queue.push(id);
  let visited = 0;
  while (queue.length > 0) {
    const current = queue.shift()!;
    visited++;
    for (const next of adjacency.get(current) ?? []) {
      const nextDeg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, nextDeg);
      if (nextDeg === 0) queue.push(next);
    }
  }
  if (visited !== nodeById.size) {
    errors.push('TSL shader graph contains a cycle.');
  }
  return errors;
}

export function material3dAssetReferences(material: Material3D): string[] {
  const refs: string[] = [];
  const maps = [
    material.pbr.baseColorMap,
    material.pbr.metalnessMap,
    material.pbr.roughnessMap,
    material.pbr.normalMap,
    material.pbr.aoMap,
    material.pbr.emissiveMap,
  ];
  for (const map of maps) {
    if (typeof map === 'string' && map.length > 0) refs.push(map);
  }
  for (const node of material.graph?.nodes ?? []) {
    if (node.kind === 'input-texture' && typeof node.config?.src === 'string' && node.config.src) {
      refs.push(node.config.src);
    }
  }
  return refs;
}

export function resolveMaterial3dAssetReferences(
  material: Material3D,
  resolve: (value: string) => string,
): Material3D {
  const resolveOpt = (value: string | null | undefined): string | null =>
    typeof value === 'string' && value.length > 0 ? resolve(value) : (value ?? null);
  const pbr: PbrMaterialSettings = {
    ...material.pbr,
    baseColorMap: resolveOpt(material.pbr.baseColorMap),
    metalnessMap: resolveOpt(material.pbr.metalnessMap),
    roughnessMap: resolveOpt(material.pbr.roughnessMap),
    normalMap: resolveOpt(material.pbr.normalMap),
    aoMap: resolveOpt(material.pbr.aoMap),
    emissiveMap: resolveOpt(material.pbr.emissiveMap),
  };
  const graph = material.graph
    ? {
        ...material.graph,
        nodes: material.graph.nodes.map((node) =>
          node.kind === 'input-texture' && typeof node.config?.src === 'string' && node.config.src
            ? { ...node, config: { ...node.config, src: resolve(node.config.src) } }
            : node,
        ),
      }
    : undefined;
  return { ...material, pbr, ...(graph ? { graph } : {}) };
}
