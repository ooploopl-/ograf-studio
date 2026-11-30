import * as THREE from 'three/webgpu';
import {
  abs,
  add,
  clamp,
  color,
  cos,
  div,
  dot,
  float,
  floor,
  fract,
  length,
  mix,
  mul,
  normalLocal,
  normalWorld,
  normalize,
  positionLocal,
  positionViewDirection,
  positionWorld,
  pow,
  sin,
  smoothstep,
  step,
  sub,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
} from 'three/tsl';
import type {
  Material3D,
  TSLGraphNode,
  TSLGraphParameter,
  TSLParameterValue,
  TSLShaderGraph,
} from '@ograf-editor/scene-model';
import type { Scene3DAssetResolver } from './types';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyNode = any;

export interface CompiledMaterial3D {
  material: THREE.MeshPhysicalNodeMaterial;
  setTime(elapsedSec: number): void;
  updateParameter(name: string, value: TSLParameterValue): void;
  updateFromMaterial(next: Material3D): void;
  dispose(): void;
}

function parseColorHex(value: unknown, fallback = '#ffffff'): THREE.Color {
  try {
    return new THREE.Color(typeof value === 'string' && value ? value : fallback);
  } catch {
    return new THREE.Color(fallback);
  }
}

function coerceNodeValue(node: AnyNode, target: 'float' | 'vec2' | 'vec3' | 'color'): AnyNode {
  if (!node) {
    if (target === 'vec2') return vec2(0, 0);
    if (target === 'vec3' || target === 'color') return vec3(0, 0, 0);
    return float(0);
  }
  return node;
}

function loadTextureSafe(
  src: string | null | undefined,
  srgb: boolean,
  resolveAssetUrl: Scene3DAssetResolver,
  ownedTextures: THREE.Texture[],
  onLoad?: () => void,
): THREE.Texture | null {
  if (!src) return null;
  const resolved = resolveAssetUrl(src);
  if (!resolved) return null;
  const loader = new THREE.TextureLoader();
  const tex = loader.load(
    resolved,
    () => onLoad?.(),
    undefined,
    () => {
      // Missing external texture fails gracefully on preview without crashing compiler
    },
  );
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  ownedTextures.push(tex);
  return tex;
}

function createParameterUniform(param: TSLGraphParameter): AnyNode {
  const val = param.value ?? param.defaultValue;
  if (param.valueType === 'color') {
    return uniform(parseColorHex(val, '#ffffff'));
  }
  if (param.valueType === 'vec2') {
    const arr = Array.isArray(val) ? val : [0, 0];
    return uniform(new THREE.Vector2(arr[0] ?? 0, arr[1] ?? 0));
  }
  if (param.valueType === 'vec3') {
    const arr = Array.isArray(val) ? val : [0, 0, 0];
    return uniform(new THREE.Vector3(arr[0] ?? 0, arr[1] ?? 0, arr[2] ?? 0));
  }
  if (param.valueType === 'vec4') {
    const arr = Array.isArray(val) ? val : [0, 0, 0, 1];
    return uniform(new THREE.Vector4(arr[0] ?? 0, arr[1] ?? 0, arr[2] ?? 0, arr[3] ?? 1));
  }
  if (param.valueType === 'bool') {
    return uniform(val ? 1 : 0);
  }
  return uniform(typeof val === 'number' && Number.isFinite(val) ? val : 0);
}

function applyUniformValue(uni: AnyNode, param: TSLGraphParameter, value: TSLParameterValue): void {
  if (param.valueType === 'color') {
    uni.value = parseColorHex(value, '#ffffff');
    return;
  }
  if (param.valueType === 'vec2' && Array.isArray(value)) {
    (uni.value as THREE.Vector2).set(value[0] ?? 0, value[1] ?? 0);
    return;
  }
  if (param.valueType === 'vec3' && Array.isArray(value)) {
    (uni.value as THREE.Vector3).set(value[0] ?? 0, value[1] ?? 0, value[2] ?? 0);
    return;
  }
  if (param.valueType === 'vec4' && Array.isArray(value)) {
    (uni.value as THREE.Vector4).set(value[0] ?? 0, value[1] ?? 0, value[2] ?? 0, value[3] ?? 1);
    return;
  }
  if (param.valueType === 'bool') {
    uni.value = value ? 1 : 0;
    return;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    uni.value = param.valueType === 'int' ? Math.round(value) : value;
  }
}

function hash2D(p: AnyNode): AnyNode {
  return fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453123));
}

function proceduralValueNoise(p: AnyNode): AnyNode {
  const i = floor(p);
  const f = fract(p);
  const u = f.mul(f).mul(sub(3, f.mul(2)));
  const a = hash2D(i);
  const b = hash2D(add(i, vec2(1, 0)));
  const c = hash2D(add(i, vec2(0, 1)));
  const d = hash2D(add(i, vec2(1, 1)));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

function topologicalOrder(graph: TSLShaderGraph): TSLGraphNode[] {
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const inDegree = new Map<string, number>();
  const adj = new Map<string, string[]>();
  for (const node of graph.nodes) {
    inDegree.set(node.id, 0);
    adj.set(node.id, []);
  }
  for (const edge of graph.edges) {
    if (!nodeById.has(edge.fromNodeId) || !nodeById.has(edge.toNodeId)) continue;
    adj.get(edge.fromNodeId)!.push(edge.toNodeId);
    inDegree.set(edge.toNodeId, (inDegree.get(edge.toNodeId) ?? 0) + 1);
  }
  const queue: string[] = [];
  for (const [id, deg] of inDegree) if (deg === 0) queue.push(id);
  const ordered: TSLGraphNode[] = [];
  while (queue.length > 0) {
    const id = queue.shift()!;
    ordered.push(nodeById.get(id)!);
    for (const next of adj.get(id) ?? []) {
      const deg = (inDegree.get(next) ?? 0) - 1;
      inDegree.set(next, deg);
      if (deg === 0) queue.push(next);
    }
  }
  return ordered;
}

function applyScalarPbrSettings(material: THREE.MeshPhysicalNodeMaterial, spec: Material3D): void {
  const pbr = spec.pbr;
  material.color.set(parseColorHex(pbr.baseColor, '#cbd5e1'));
  material.metalness = pbr.metalness;
  material.roughness = pbr.roughness;
  material.emissive.set(parseColorHex(pbr.emissiveColor, '#000000'));
  material.emissiveIntensity = pbr.emissiveIntensity;
  material.opacity = pbr.opacity;
  material.clearcoat = pbr.clearcoat;
  material.clearcoatRoughness = pbr.clearcoatRoughness;
  material.sheen = pbr.sheen;
  material.sheenColor.set(parseColorHex(pbr.sheenColor, '#ffffff'));
  material.sheenRoughness = pbr.sheenRoughness;
  material.iridescence = pbr.iridescence;
  material.iridescenceIOR = pbr.iridescenceIOR;
  material.transmission = pbr.transmission;
  material.ior = pbr.ior;
  material.thickness = pbr.thickness;
  material.aoMapIntensity = pbr.aoMapIntensity;
  material.normalScale.set(pbr.normalScale, pbr.normalScale);
  material.side = spec.doubleSided ? THREE.DoubleSide : THREE.FrontSide;
  material.transparent = spec.alphaMode === 'blend' || pbr.opacity < 1 || pbr.transmission > 0;
  material.alphaTest = spec.alphaMode === 'mask' ? spec.alphaCutoff : 0;
}

export function compileMaterial3D(
  spec: Material3D,
  resolveAssetUrl: Scene3DAssetResolver = (s) => s,
  onTextureLoaded?: () => void,
): CompiledMaterial3D {
  const ownedTextures: THREE.Texture[] = [];
  const material = new THREE.MeshPhysicalNodeMaterial();
  applyScalarPbrSettings(material, spec);

  // Bind PBR texture maps
  material.map = loadTextureSafe(
    spec.pbr.baseColorMap,
    true,
    resolveAssetUrl,
    ownedTextures,
    onTextureLoaded,
  );
  material.metalnessMap = loadTextureSafe(
    spec.pbr.metalnessMap,
    false,
    resolveAssetUrl,
    ownedTextures,
    onTextureLoaded,
  );
  material.roughnessMap = loadTextureSafe(
    spec.pbr.roughnessMap,
    false,
    resolveAssetUrl,
    ownedTextures,
    onTextureLoaded,
  );
  material.normalMap = loadTextureSafe(
    spec.pbr.normalMap,
    false,
    resolveAssetUrl,
    ownedTextures,
    onTextureLoaded,
  );
  material.aoMap = loadTextureSafe(
    spec.pbr.aoMap,
    false,
    resolveAssetUrl,
    ownedTextures,
    onTextureLoaded,
  );
  material.emissiveMap = loadTextureSafe(
    spec.pbr.emissiveMap,
    true,
    resolveAssetUrl,
    ownedTextures,
    onTextureLoaded,
  );

  const uTime = uniform(0);
  const paramUniforms = new Map<string, { uniform: AnyNode; param: TSLGraphParameter }>();

  if (spec.kind === 'tsl-graph' && spec.graph) {
    const graph = spec.graph;
    const paramById = new Map<string, TSLGraphParameter>();
    for (const param of graph.parameters) {
      paramById.set(param.id, param);
      const uni = createParameterUniform(param);
      paramUniforms.set(param.name, { uniform: uni, param });
    }

    const incoming = new Map<string, { fromNodeId: string; fromSocket: string }>();
    for (const edge of graph.edges) {
      incoming.set(`${edge.toNodeId}:${edge.toSocket}`, {
        fromNodeId: edge.fromNodeId,
        fromSocket: edge.fromSocket,
      });
    }

    const outputs = new Map<string, Record<string, AnyNode>>();
    const readInput = (nodeId: string, socketId: string, fallback: AnyNode): AnyNode => {
      const link = incoming.get(`${nodeId}:${socketId}`);
      if (!link) return fallback;
      return outputs.get(link.fromNodeId)?.[link.fromSocket] ?? fallback;
    };

    for (const node of topologicalOrder(graph)) {
      const cfg = node.config ?? {};
      switch (node.kind) {
        case 'input-uv':
          outputs.set(node.id, { uv: uv() });
          break;
        case 'input-position':
          outputs.set(node.id, {
            value: cfg.space === 'world' ? positionWorld : positionLocal,
          });
          break;
        case 'input-normal':
          outputs.set(node.id, {
            value: cfg.space === 'local' ? normalLocal : normalWorld,
          });
          break;
        case 'input-view-dir':
          outputs.set(node.id, { value: positionViewDirection });
          break;
        case 'input-time': {
          const speed = typeof cfg.speed === 'number' && Number.isFinite(cfg.speed) ? cfg.speed : 1;
          outputs.set(node.id, { seconds: mul(uTime, float(speed)) });
          break;
        }
        case 'input-constant': {
          const vt = cfg.valueType;
          const val = cfg.value;
          if (vt === 'color') {
            outputs.set(node.id, { value: color(parseColorHex(val, '#ffffff')) });
          } else if (vt === 'vec2' && Array.isArray(val)) {
            outputs.set(node.id, { value: vec2(val[0] ?? 0, val[1] ?? 0) });
          } else if (vt === 'vec3' && Array.isArray(val)) {
            outputs.set(node.id, { value: vec3(val[0] ?? 0, val[1] ?? 0, val[2] ?? 0) });
          } else {
            outputs.set(node.id, { value: float(typeof val === 'number' ? val : 0.5) });
          }
          break;
        }
        case 'input-parameter': {
          const pid = typeof cfg.parameterId === 'string' ? cfg.parameterId : '';
          const param = paramById.get(pid);
          const entry = param ? paramUniforms.get(param.name) : undefined;
          outputs.set(node.id, { value: entry?.uniform ?? float(0) });
          break;
        }
        case 'input-texture': {
          const src = typeof cfg.src === 'string' ? cfg.src : '';
          const rx = typeof cfg.repeatX === 'number' ? cfg.repeatX : 1;
          const ry = typeof cfg.repeatY === 'number' ? cfg.repeatY : 1;
          const uvIn = readInput(node.id, 'uv', uv()).mul(vec2(rx, ry));
          const tex = loadTextureSafe(src, true, resolveAssetUrl, ownedTextures, onTextureLoaded);
          if (tex) {
            const sample = texture(tex, uvIn);
            outputs.set(node.id, { color: sample.rgb, alpha: sample.a });
          } else {
            outputs.set(node.id, { color: color(0xffffff), alpha: float(1) });
          }
          break;
        }
        case 'math-add':
          outputs.set(node.id, {
            out: add(readInput(node.id, 'a', float(0)), readInput(node.id, 'b', float(0))),
          });
          break;
        case 'math-sub':
          outputs.set(node.id, {
            out: sub(readInput(node.id, 'a', float(0)), readInput(node.id, 'b', float(0))),
          });
          break;
        case 'math-mul':
          outputs.set(node.id, {
            out: mul(readInput(node.id, 'a', float(1)), readInput(node.id, 'b', float(1))),
          });
          break;
        case 'math-div':
          outputs.set(node.id, {
            out: div(readInput(node.id, 'a', float(1)), readInput(node.id, 'b', float(1))),
          });
          break;
        case 'math-mix':
          outputs.set(node.id, {
            out: mix(
              readInput(node.id, 'a', color(0x1e3a8a)),
              readInput(node.id, 'b', color(0x38bdf8)),
              clamp(readInput(node.id, 't', float(0.5)), float(0), float(1)),
            ),
          });
          break;
        case 'math-clamp':
          outputs.set(node.id, {
            out: clamp(
              readInput(node.id, 'x', float(0.5)),
              readInput(node.id, 'min', float(0)),
              readInput(node.id, 'max', float(1)),
            ),
          });
          break;
        case 'math-smoothstep':
          outputs.set(node.id, {
            out: smoothstep(
              readInput(node.id, 'edge0', float(0)),
              readInput(node.id, 'edge1', float(1)),
              readInput(node.id, 'x', float(0.5)),
            ),
          });
          break;
        case 'math-step':
          outputs.set(node.id, {
            out: step(readInput(node.id, 'edge', float(0.5)), readInput(node.id, 'x', float(0.5))),
          });
          break;
        case 'math-sin':
          outputs.set(node.id, { out: sin(readInput(node.id, 'x', float(0))) });
          break;
        case 'math-cos':
          outputs.set(node.id, { out: cos(readInput(node.id, 'x', float(0))) });
          break;
        case 'math-pow':
          outputs.set(node.id, {
            out: pow(
              abs(readInput(node.id, 'base', float(0.5))).add(float(0.0001)),
              readInput(node.id, 'exp', float(2)),
            ),
          });
          break;
        case 'math-abs':
          outputs.set(node.id, { out: abs(readInput(node.id, 'x', float(0))) });
          break;
        case 'math-fract':
          outputs.set(node.id, { out: fract(readInput(node.id, 'x', float(0))) });
          break;
        case 'math-dot':
          outputs.set(node.id, {
            out: dot(
              readInput(node.id, 'a', vec3(0, 1, 0)),
              readInput(node.id, 'b', vec3(0, 1, 0)),
            ),
          });
          break;
        case 'math-normalize':
          outputs.set(node.id, { out: normalize(readInput(node.id, 'v', vec3(0, 1, 0))) });
          break;
        case 'math-length':
          outputs.set(node.id, { out: length(readInput(node.id, 'v', vec3(0, 0, 0))) });
          break;
        case 'vec-combine': {
          const x = readInput(node.id, 'x', float(0));
          const y = readInput(node.id, 'y', float(0));
          const z = readInput(node.id, 'z', float(0));
          outputs.set(node.id, { vec3: vec3(x, y, z), vec2: vec2(x, y) });
          break;
        }
        case 'vec-split': {
          const v = readInput(node.id, 'v', vec3(0, 0, 0));
          outputs.set(node.id, { x: v.x, y: v.y, z: v.z });
          break;
        }
        case 'proc-fresnel': {
          const power = readInput(node.id, 'power', float(3));
          const bias = readInput(node.id, 'bias', float(0.05));
          const ndotv = clamp(
            abs(dot(normalize(normalWorld), normalize(positionViewDirection))),
            float(0),
            float(1),
          );
          const rim = clamp(add(bias, pow(sub(float(1), ndotv), power)), float(0), float(1));
          outputs.set(node.id, { out: rim });
          break;
        }
        case 'proc-gradient': {
          const uvIn = readInput(node.id, 'uv', uv());
          const ang = readInput(node.id, 'angle', float(0));
          const cA = readInput(node.id, 'colorA', color(0x0f172a));
          const cB = readInput(node.id, 'colorB', color(0x38bdf8));
          const centered = sub(uvIn, vec2(0.5, 0.5));
          const dir = vec2(cos(ang), sin(ang));
          const factor = clamp(add(dot(centered, dir), float(0.5)), float(0), float(1));
          outputs.set(node.id, { color: mix(cA, cB, factor), factor });
          break;
        }
        case 'proc-checker': {
          const uvIn = readInput(node.id, 'uv', uv());
          const scale = readInput(node.id, 'scale', float(8));
          const grid = floor(mul(uvIn, scale));
          const sum = add(grid.x, grid.y);
          const parity = step(float(0.5), fract(mul(sum, float(0.5))));
          outputs.set(node.id, { out: parity });
          break;
        }
        case 'proc-noise': {
          const uvIn = readInput(node.id, 'uv', uv());
          const scale = readInput(node.id, 'scale', float(6));
          const t = readInput(node.id, 'time', float(0));
          const p = add(mul(uvIn, scale), vec2(t, mul(t, float(0.6))));
          const n1 = proceduralValueNoise(p);
          const n2 = proceduralValueNoise(mul(p, float(2.03)));
          outputs.set(node.id, { out: add(mul(n1, float(0.65)), mul(n2, float(0.35))) });
          break;
        }
        case 'proc-voronoi': {
          const uvIn = readInput(node.id, 'uv', uv());
          const scale = readInput(node.id, 'scale', float(5));
          const t = readInput(node.id, 'time', float(0));
          const p = mul(uvIn, scale);
          const cell = floor(p);
          const f = fract(p);
          const jitter = vec2(
            add(float(0.5), mul(sin(add(mul(hash2D(cell), float(6.283)), t)), float(0.42))),
            add(
              float(0.5),
              mul(cos(add(mul(hash2D(add(cell, vec2(17, 31))), float(6.283)), t)), float(0.42)),
            ),
          );
          const dist = clamp(length(sub(f, jitter)), float(0), float(1));
          outputs.set(node.id, { out: dist });
          break;
        }
        case 'proc-scanlines': {
          const uvIn = readInput(node.id, 'uv', uv());
          const density = readInput(node.id, 'density', float(40));
          const t = readInput(node.id, 'time', float(0));
          const wave = add(
            mul(sin(add(mul(uvIn.y, density), mul(t, float(4)))), float(0.5)),
            float(0.5),
          );
          outputs.set(node.id, { out: smoothstep(float(0.25), float(0.85), wave) });
          break;
        }
        case 'color-ramp': {
          const t = clamp(readInput(node.id, 't', float(0.5)), float(0), float(1));
          const low = readInput(node.id, 'low', color(0x0ea5e9));
          const mid = readInput(node.id, 'mid', color(0x6366f1));
          const high = readInput(node.id, 'high', color(0xf43f5e));
          const firstHalf = mix(low, mid, clamp(mul(t, float(2)), float(0), float(1)));
          const secondHalf = mix(
            mid,
            high,
            clamp(mul(sub(t, float(0.5)), float(2)), float(0), float(1)),
          );
          outputs.set(node.id, { color: mix(firstHalf, secondHalf, step(float(0.5), t)) });
          break;
        }
        case 'color-hsv': {
          const c = readInput(node.id, 'color', color(0xffffff));
          const sat = readInput(node.id, 'saturation', float(1));
          const bright = readInput(node.id, 'brightness', float(1));
          const luma = dot(c, vec3(0.2126, 0.7152, 0.0722));
          const adjusted = mul(mix(vec3(luma, luma, luma), c, sat), bright);
          outputs.set(node.id, { color: adjusted });
          break;
        }
        case 'color-invert': {
          const c = readInput(node.id, 'color', color(0xffffff));
          outputs.set(node.id, { color: sub(vec3(1, 1, 1), c) });
          break;
        }
        case 'color-luminance': {
          const c = readInput(node.id, 'color', color(0xffffff));
          outputs.set(node.id, { out: dot(c, vec3(0.2126, 0.7152, 0.0722)) });
          break;
        }
        case 'output-pbr': {
          const hasLink = (socket: string) => incoming.has(`${node.id}:${socket}`);
          if (hasLink('color')) {
            material.colorNode = coerceNodeValue(
              readInput(node.id, 'color', color(0xffffff)),
              'color',
            );
          }
          if (hasLink('metalness')) {
            material.metalnessNode = clamp(
              readInput(node.id, 'metalness', float(spec.pbr.metalness)),
              float(0),
              float(1),
            );
          }
          if (hasLink('roughness')) {
            material.roughnessNode = clamp(
              readInput(node.id, 'roughness', float(spec.pbr.roughness)),
              float(0.04),
              float(1),
            );
          }
          if (hasLink('emissive')) {
            material.emissiveNode = coerceNodeValue(
              readInput(node.id, 'emissive', color(0x000000)),
              'color',
            );
          }
          if (hasLink('opacity')) {
            material.opacityNode = clamp(
              readInput(node.id, 'opacity', float(spec.pbr.opacity)),
              float(0),
              float(1),
            );
            material.transparent = true;
          }
          if (hasLink('clearcoat')) {
            material.clearcoatNode = clamp(
              readInput(node.id, 'clearcoat', float(spec.pbr.clearcoat)),
              float(0),
              float(1),
            );
          }
          if (hasLink('clearcoatRoughness')) {
            material.clearcoatRoughnessNode = clamp(
              readInput(node.id, 'clearcoatRoughness', float(spec.pbr.clearcoatRoughness)),
              float(0.04),
              float(1),
            );
          }
          if (hasLink('positionOffset')) {
            material.positionNode = add(
              positionLocal,
              coerceNodeValue(readInput(node.id, 'positionOffset', vec3(0, 0, 0)), 'vec3'),
            );
          }
          break;
        }
      }
    }
  }

  return {
    material,
    setTime(elapsedSec: number) {
      uTime.value = Number.isFinite(elapsedSec) ? elapsedSec : 0;
    },
    updateParameter(name: string, value: TSLParameterValue) {
      const entry = paramUniforms.get(name);
      if (entry) applyUniformValue(entry.uniform, entry.param, value);
    },
    updateFromMaterial(next: Material3D) {
      applyScalarPbrSettings(material, next);
      for (const param of next.graph?.parameters ?? []) {
        const entry = paramUniforms.get(param.name);
        if (entry) applyUniformValue(entry.uniform, param, param.value ?? param.defaultValue);
      }
    },
    dispose() {
      for (const tex of ownedTextures) tex.dispose();
      ownedTextures.length = 0;
      material.dispose();
    },
  };
}
