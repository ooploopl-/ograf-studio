import * as THREE from 'three/webgpu';
import type { Material3D } from '@ograf-editor/scene-model';
import {
  acquireWebGPURenderer,
  getPoolEnvironmentTexture,
  releaseWebGPURenderer,
} from './rendererPool';
import { compileMaterial3D, type CompiledMaterial3D } from './tslCompiler';
import type { MaterialPreviewController, Scene3DAssetResolver, Scene3DBackendKind } from './types';

export function createMaterialPreviewRenderer(
  canvas: HTMLCanvasElement,
  initialMaterial: Material3D,
  resolveAssetUrl: Scene3DAssetResolver = (s) => s,
): MaterialPreviewController {
  const scope = {};
  const pool = acquireWebGPURenderer(scope, false);
  const ctx2d = canvas.getContext('2d');

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, 1, 0.1, 100);
  let azimuth = 0.55;
  let polar = 1.15;
  let distance = 3.1;

  const updateCameraPos = () => {
    camera.position.set(
      distance * Math.sin(polar) * Math.sin(azimuth),
      distance * Math.cos(polar),
      distance * Math.sin(polar) * Math.cos(azimuth),
    );
    camera.lookAt(0, 0, 0);
  };
  updateCameraPos();

  const keyLight = new THREE.DirectionalLight(0xffffff, 2.2);
  keyLight.position.set(3, 4, 4);
  const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.0);
  rimLight.position.set(-4, 2, -3);
  const fillLight = new THREE.HemisphereLight(0xe2e8f0, 0x1e293b, 0.5);
  scene.add(keyLight, rimLight, fillLight);

  let currentShape: 'sphere' | 'box' | 'torus' = 'sphere';
  const createGeom = (shape: 'sphere' | 'box' | 'torus'): THREE.BufferGeometry => {
    if (shape === 'box') return new THREE.BoxGeometry(1.45, 1.45, 1.45, 16, 16, 16);
    if (shape === 'torus') return new THREE.TorusGeometry(0.82, 0.3, 32, 72);
    return new THREE.SphereGeometry(1.0, 64, 48);
  };

  let compiled: CompiledMaterial3D = compileMaterial3D(initialMaterial, resolveAssetUrl, () => {
    if (!disposed && isReady) render();
  });
  const mesh = new THREE.Mesh(createGeom(currentShape), compiled.material);
  scene.add(mesh);

  let isReady = false;
  let disposed = false;
  let lastTime = 0;

  const render = () => {
    if (disposed || !isReady) return;
    const width = Math.max(64, canvas.clientWidth || canvas.width || 256);
    const height = Math.max(64, canvas.clientHeight || canvas.height || 256);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    if (pool.canvas.width !== width || pool.canvas.height !== height) {
      pool.renderer.setSize(width, height, false);
    }
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
    scene.environment = getPoolEnvironmentTexture(pool, 'studio');
    scene.environmentIntensity = 1.0;
    pool.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    pool.renderer.toneMappingExposure = 1.0;
    pool.renderer.setClearColor(0x000000, 0);
    compiled.setTime(lastTime);
    pool.renderer.render(scene, camera);
    if (ctx2d) {
      ctx2d.clearRect(0, 0, width, height);
      ctx2d.drawImage(pool.canvas, 0, 0, width, height);
    }
  };

  const readyPromise = pool.initPromise.then(() => {
    if (disposed) return;
    isReady = true;
    render();
  });

  return {
    get backend(): Scene3DBackendKind | null {
      return pool.backend;
    },
    async ready() {
      await readyPromise;
    },
    updateMaterial(next: Material3D) {
      if (disposed) return;
      compiled.dispose();
      compiled = compileMaterial3D(next, resolveAssetUrl, () => {
        if (!disposed && isReady) render();
      });
      mesh.material = compiled.material;
      if (isReady) render();
    },
    setShape(shape) {
      if (disposed || shape === currentShape) return;
      currentShape = shape;
      mesh.geometry.dispose();
      mesh.geometry = createGeom(shape);
      if (isReady) render();
    },
    setTime(elapsedSec: number) {
      lastTime = elapsedSec;
      if (isReady) render();
    },
    setOrbit(az: number, pol: number, dist?: number) {
      azimuth = az;
      polar = Math.max(0.15, Math.min(Math.PI - 0.15, pol));
      if (typeof dist === 'number' && Number.isFinite(dist)) {
        distance = Math.max(1.5, Math.min(8, dist));
      }
      updateCameraPos();
      if (isReady) render();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      compiled.dispose();
      mesh.geometry.dispose();
      keyLight.dispose();
      rimLight.dispose();
      fillLight.dispose();
      releaseWebGPURenderer(pool);
    },
  };
}
