import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as THREE from 'three/webgpu';
import { createScene3DElement } from '@ograf-editor/scene-model';
import {
  clearGltfTemplateCache,
  cloneGltfScene,
  computeCameraForBounds,
  extractGltfExternalUris,
  loadGltfTemplate,
  normalizeRelativeUri,
  parseGltfArrayBuffer,
} from './gltfLoader';

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const gltfAssetsRoot = path.join(repoRoot, 'assets', 'gltf');

const origFetch = globalThis.fetch;
const origCreateImageBitmap = (globalThis as { createImageBitmap?: unknown }).createImageBitmap;
const origProgressEvent = (globalThis as { ProgressEvent?: unknown }).ProgressEvent;
const origSelf = (globalThis as { self?: unknown }).self;

const virtualFiles = new Map<string, Uint8Array>();

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function registerDiskDirectory(relDir: string, virtualPrefix: string): void {
  const fullDir = path.join(gltfAssetsRoot, relDir);
  for (const entry of fs.readdirSync(fullDir, { withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const diskPath = path.join(fullDir, entry.name);
    const virtualPath = `${virtualPrefix}/${entry.name}`.replace(/\/+/g, '/');
    virtualFiles.set(virtualPath, new Uint8Array(fs.readFileSync(diskPath)));
  }
}

beforeAll(() => {
  if (typeof (globalThis as { self?: unknown }).self === 'undefined') {
    (globalThis as { self?: unknown }).self = globalThis;
  }
  if (typeof (globalThis as { ProgressEvent?: unknown }).ProgressEvent === 'undefined') {
    (globalThis as { ProgressEvent?: unknown }).ProgressEvent = class ProgressEvent extends Event {
      constructor(type: string, init?: Record<string, unknown>) {
        super(type);
        if (init) Object.assign(this, init);
      }
    };
  }
  (globalThis as { createImageBitmap?: unknown }).createImageBitmap = async () => ({
    width: 2,
    height: 2,
    close() {},
  });
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.startsWith('http://virtual.gltf/')) {
      const key = decodeURIComponent(url.slice('http://virtual.gltf/'.length));
      const data = virtualFiles.get(key);
      if (!data) return new Response('Not Found', { status: 404 });
      return new Response(toArrayBuffer(data), { status: 200 });
    }
    return origFetch(input, init);
  }) as typeof fetch;
});

afterAll(() => {
  clearGltfTemplateCache();
  globalThis.fetch = origFetch;
  (globalThis as { createImageBitmap?: unknown }).createImageBitmap = origCreateImageBitmap;
  (globalThis as { ProgressEvent?: unknown }).ProgressEvent = origProgressEvent;
  if (origSelf === undefined) {
    delete (globalThis as { self?: unknown }).self;
  } else {
    (globalThis as { self?: unknown }).self = origSelf;
  }
});

describe('gltfLoader path & URI utilities', () => {
  it('normalizes relative glTF companion URIs with dot segments without corrupting data/blob/http URIs', () => {
    expect(normalizeRelativeUri('models/Sponza/', 'Sponza.bin')).toBe('models/Sponza/Sponza.bin');
    expect(normalizeRelativeUri('models/Sponza/glTF/', '../textures/wood.png')).toBe(
      'models/Sponza/textures/wood.png',
    );
    expect(normalizeRelativeUri('models/', './nested/a.bin')).toBe('models/nested/a.bin');
    expect(normalizeRelativeUri('models/', 'data:image/png;base64,AAAA')).toBe(
      'data:image/png;base64,AAAA',
    );
    expect(normalizeRelativeUri('models/', 'blob:http://localhost/123')).toBe(
      'blob:http://localhost/123',
    );
    expect(normalizeRelativeUri('https://cdn.example/models/', 'mesh.bin')).toBe(
      'https://cdn.example/models/mesh.bin',
    );
  });

  it('extracts external buffer and image URIs while skipping embedded data URIs', () => {
    const manifest = JSON.stringify({
      buffers: [{ uri: 'mesh.bin' }, { uri: 'data:application/octet-stream;base64,AA==' }],
      images: [
        { uri: 'textures/albedo.png' },
        { uri: 'data:image/png;base64,AAAA' },
        { uri: 'https://example.com/env.png' },
      ],
    });
    expect(extractGltfExternalUris(manifest)).toEqual(['mesh.bin', 'textures/albedo.png']);
  });

  it('rejects accidental HTML responses with a clear error message', async () => {
    const html = new TextEncoder().encode('<!doctype html><html><body>SPA</body></html>');
    await expect(parseGltfArrayBuffer(toArrayBuffer(html))).rejects.toThrow(/HTML page/i);
  });
});

describe('gltfLoader full glTF 2.0 spec support on sample assets/gltf models', () => {
  const resolveVirtualUrl = (ref: string) => {
    if (/^(data:|blob:|https?:)/i.test(ref)) return ref;
    const normalized = ref.replace(/^\/+/, '');
    if (virtualFiles.has(normalized)) {
      return `http://virtual.gltf/${encodeURIComponent(normalized)}`;
    }
    return ref;
  };

  it('loads SimpleInstancing (both split .gltf and .glb) with EXT_mesh_gpu_instancing and preserves matrices on clone', async () => {
    registerDiskDirectory('SimpleInstancing/glTF', 'models/SimpleInstancing/glTF');
    registerDiskDirectory('SimpleInstancing/glTF-Binary', 'models/SimpleInstancing/glTF-Binary');

    const splitTemplate = await loadGltfTemplate(
      resolveVirtualUrl('models/SimpleInstancing/glTF/SimpleInstancing.gltf'),
      {
        resourceBasePath: 'models/SimpleInstancing/glTF/',
        resolveAssetUrl: resolveVirtualUrl,
      },
    );
    const glbTemplate = await loadGltfTemplate(
      resolveVirtualUrl('models/SimpleInstancing/glTF-Binary/SimpleInstancing.glb'),
      {
        resourceBasePath: 'models/SimpleInstancing/glTF-Binary/',
        resolveAssetUrl: resolveVirtualUrl,
      },
    );

    for (const template of [splitTemplate, glbTemplate]) {
      expect(template.inspection.hasInstancing).toBe(true);
      expect(template.inspection.extensionsUsed).toContain('EXT_mesh_gpu_instancing');
      expect(template.inspection.meshes.length).toBeGreaterThan(0);
      expect(template.inspection.bounds.max[0]).toBeGreaterThan(10);

      const cloned = cloneGltfScene(template);
      let foundInstanced = null as THREE.InstancedMesh | null;
      cloned.traverse((obj) => {
        if ((obj as THREE.InstancedMesh).isInstancedMesh) {
          foundInstanced = obj as THREE.InstancedMesh;
        }
      });
      expect(foundInstanced).not.toBeNull();
      expect(foundInstanced!.count).toBeGreaterThan(1);

      const framedCam = computeCameraForBounds(
        template.inspection.bounds,
        createScene3DElement().camera,
      );
      expect(framedCam.target[0]).toBeGreaterThan(4);
      expect(framedCam.far).toBeGreaterThan(100);
    }
  });

  it('loads SimpleMorph (split .gltf + embedded .gltf), normalizes animations, and drives morphTargetInfluences deterministically', async () => {
    registerDiskDirectory('SimpleMorph/glTF', 'models/SimpleMorph/glTF');
    registerDiskDirectory('SimpleMorph/glTF-Embedded', 'models/SimpleMorph/glTF-Embedded');

    for (const relPath of [
      'models/SimpleMorph/glTF/SimpleMorph.gltf',
      'models/SimpleMorph/glTF-Embedded/SimpleMorph.gltf',
    ]) {
      const template = await loadGltfTemplate(resolveVirtualUrl(relPath), {
        resourceBasePath: `${relPath.slice(0, relPath.lastIndexOf('/') + 1)}`,
        resolveAssetUrl: resolveVirtualUrl,
      });
      expect(template.inspection.hasMorphTargets).toBe(true);
      expect(template.inspection.morphTargets.length).toBeGreaterThanOrEqual(2);
      expect(template.inspection.clips.length).toBe(1);
      expect(template.inspection.clips[0]!.name).toBeTruthy();
      expect(template.inspection.clips[0]!.duration).toBeGreaterThan(0);

      const cloneA = cloneGltfScene(template);
      const cloneB = cloneGltfScene(template);
      const mixerA = new THREE.AnimationMixer(cloneA);
      const actionA = mixerA.clipAction(template.animations[0]!);
      actionA.play();
      let meshA = null as THREE.Mesh | null;
      let meshB = null as THREE.Mesh | null;
      cloneA.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) meshA = o as THREE.Mesh;
      });
      cloneB.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) meshB = o as THREE.Mesh;
      });
      mixerA.setTime(1.0);
      expect(meshA?.morphTargetInfluences?.[0]).toBeCloseTo(0, 3);
      expect(meshA?.morphTargetInfluences?.[1]).toBeCloseTo(1, 3);
      mixerA.setTime(2.0);
      expect(meshA?.morphTargetInfluences?.[0]).toBeCloseTo(1, 3);
      expect(meshA?.morphTargetInfluences?.[1]).toBeCloseTo(1, 3);
      // Clone B must keep glTF's authored default weights [0.5, 0.5] independently of Clone A
      expect(meshB?.morphTargetInfluences?.[0]).toBeCloseTo(0.5, 3);
      expect(meshB?.morphTargetInfluences?.[1]).toBeCloseTo(0.5, 3);
    }
  });

  it('loads SimpleSkin (split .gltf + embedded .gltf) and rebinds cloned SkinnedMesh skeletons cleanly', async () => {
    registerDiskDirectory('SimpleSkin/glTF', 'models/SimpleSkin/glTF');
    registerDiskDirectory('SimpleSkin/glTF-Embedded', 'models/SimpleSkin/glTF-Embedded');

    for (const relPath of [
      'models/SimpleSkin/glTF/SimpleSkin.gltf',
      'models/SimpleSkin/glTF-Embedded/SimpleSkin.gltf',
    ]) {
      const template = await loadGltfTemplate(resolveVirtualUrl(relPath), {
        resourceBasePath: `${relPath.slice(0, relPath.lastIndexOf('/') + 1)}`,
        resolveAssetUrl: resolveVirtualUrl,
      });
      expect(template.inspection.hasSkinning).toBe(true);
      expect(template.inspection.clips.length).toBe(1);
      expect(template.inspection.clips[0]!.duration).toBeGreaterThan(0);

      const cloned = cloneGltfScene(template);
      let templateSkinned = null as THREE.SkinnedMesh | null;
      let clonedSkinned = null as THREE.SkinnedMesh | null;
      template.scene.traverse((o) => {
        if ((o as THREE.SkinnedMesh).isSkinnedMesh) templateSkinned = o as THREE.SkinnedMesh;
      });
      cloned.traverse((o) => {
        if ((o as THREE.SkinnedMesh).isSkinnedMesh) clonedSkinned = o as THREE.SkinnedMesh;
      });
      expect(clonedSkinned).not.toBeNull();
      expect(clonedSkinned!.skeleton.bones.length).toBeGreaterThan(0);
      expect(clonedSkinned!.skeleton.bones[0]).not.toBe(templateSkinned!.skeleton.bones[0]);

      const mixer = new THREE.AnimationMixer(cloned);
      mixer.clipAction(template.animations[0]!).play();
      mixer.setTime(1.5);
      expect(clonedSkinned!.skeleton.bones.some((b) => Math.abs(b.rotation.z) > 0.01)).toBe(true);
    }
  });

  it('loads SimpleTexture (split .gltf + embedded .gltf) and resolves external .bin & PNG via URL modifier', async () => {
    registerDiskDirectory('SimpleTexture/glTF', 'models/SimpleTexture/glTF');
    registerDiskDirectory('SimpleTexture/glTF-Embedded', 'models/SimpleTexture/glTF-Embedded');

    for (const relPath of [
      'models/SimpleTexture/glTF/SimpleTexture.gltf',
      'models/SimpleTexture/glTF-Embedded/SimpleTexture.gltf',
    ]) {
      const template = await loadGltfTemplate(resolveVirtualUrl(relPath), {
        resourceBasePath: `${relPath.slice(0, relPath.lastIndexOf('/') + 1)}`,
        resolveAssetUrl: resolveVirtualUrl,
      });
      expect(template.inspection.meshes.length).toBe(1);
      expect(template.inspection.textureCount).toBe(1);
      expect(template.inspection.triangleCount).toBe(2);
    }
  });

  it('loads Sponza split .gltf with 9.5MB .bin and 65 external textures cleanly', async () => {
    registerDiskDirectory('Sponza/glTF', 'models/Sponza/glTF');

    const template = await loadGltfTemplate(resolveVirtualUrl('models/Sponza/glTF/Sponza.gltf'), {
      resourceBasePath: 'models/Sponza/glTF/',
      resolveAssetUrl: resolveVirtualUrl,
    });

    expect(template.inspection.meshes.length).toBe(103);
    expect(template.inspection.textureCount).toBeGreaterThanOrEqual(40);
    expect(template.inspection.triangleCount).toBeGreaterThan(100_000);
    expect(template.inspection.bounds.max[0] - template.inspection.bounds.min[0]).toBeGreaterThan(
      25,
    );

    const framed = computeCameraForBounds(
      template.inspection.bounds,
      createScene3DElement().camera,
    );
    expect(framed.far).toBeGreaterThan(200);
  });
});
