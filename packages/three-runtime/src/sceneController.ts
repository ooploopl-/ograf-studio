import * as THREE from 'three/webgpu';
import type {
  Camera3D,
  Material3D,
  PrimitiveGeometry3D,
  Scene3DElement,
  Scene3DNode,
  ToneMapping3D,
} from '@ograf-editor/scene-model';
import {
  acquireWebGPURenderer,
  clamp3DBackingSize,
  getPoolEnvironmentTexture,
  releaseWebGPURenderer,
  waitForPoolGpuComplete,
  type SharedWebGPURendererEntry,
} from './rendererPool';
import { compileMaterial3D, type CompiledMaterial3D } from './tslCompiler';
import {
  cloneGltfScene,
  dirnamePath,
  loadGltfTemplate,
  type LoadedGltfTemplate,
} from './gltfLoader';
import type {
  Scene3DAssetBasePathResolver,
  Scene3DAssetResolver,
  Scene3DBackendKind,
  Scene3DInteractiveHandle,
  Scene3DRendererInstance,
  Scene3DRendererOptions,
} from './types';

const DEG_TO_RAD = Math.PI / 180;

function toneMappingMode(mode: ToneMapping3D): THREE.ToneMapping {
  switch (mode) {
    case 'aces':
      return THREE.ACESFilmicToneMapping;
    case 'agx':
      return THREE.AgXToneMapping;
    case 'neutral':
      return THREE.NeutralToneMapping;
    case 'none':
      return THREE.NoToneMapping;
  }
}

function buildPrimitiveGeometry(spec: PrimitiveGeometry3D): THREE.BufferGeometry {
  switch (spec.kind) {
    case 'box': {
      const seg = Math.max(1, Math.min(64, Math.round(spec.segments ?? 1)));
      return new THREE.BoxGeometry(spec.width, spec.height, spec.depth, seg, seg, seg);
    }
    case 'sphere':
      return new THREE.SphereGeometry(
        spec.radius,
        Math.max(8, Math.min(128, Math.round(spec.widthSegments ?? 48))),
        Math.max(6, Math.min(96, Math.round(spec.heightSegments ?? 32))),
      );
    case 'cylinder':
      return new THREE.CylinderGeometry(
        spec.radiusTop,
        spec.radiusBottom,
        spec.height,
        Math.max(8, Math.min(128, Math.round(spec.radialSegments ?? 40))),
      );
    case 'cone':
      return new THREE.ConeGeometry(
        spec.radius,
        spec.height,
        Math.max(8, Math.min(128, Math.round(spec.radialSegments ?? 40))),
      );
    case 'torus':
      return new THREE.TorusGeometry(
        spec.radius,
        spec.tube,
        Math.max(8, Math.min(96, Math.round(spec.radialSegments ?? 24))),
        Math.max(12, Math.min(160, Math.round(spec.tubularSegments ?? 64))),
      );
    case 'plane':
      return new THREE.PlaneGeometry(
        spec.width,
        spec.height,
        Math.max(1, Math.min(64, Math.round(spec.widthSegments ?? 1))),
        Math.max(1, Math.min(64, Math.round(spec.heightSegments ?? 1))),
      );
  }
}

function applyTransform3D(target: THREE.Object3D, node: Scene3DNode): void {
  target.visible = node.visible;
  target.position.set(
    node.transform.position[0],
    node.transform.position[1],
    node.transform.position[2],
  );
  target.rotation.set(
    node.transform.rotation[0] * DEG_TO_RAD,
    node.transform.rotation[1] * DEG_TO_RAD,
    node.transform.rotation[2] * DEG_TO_RAD,
    'XYZ',
  );
  target.scale.set(node.transform.scale[0], node.transform.scale[1], node.transform.scale[2]);
}

function applyCameraSettings(
  camera: THREE.PerspectiveCamera | THREE.OrthographicCamera,
  spec: Camera3D,
  aspect: number,
): void {
  camera.position.set(spec.position[0], spec.position[1], spec.position[2]);
  if (spec.up) camera.up.set(spec.up[0], spec.up[1], spec.up[2]);
  else camera.up.set(0, 1, 0);
  camera.near = Math.max(0.001, spec.near);
  camera.far = Math.max(camera.near + 0.1, spec.far);
  if ((camera as THREE.PerspectiveCamera).isPerspectiveCamera) {
    const persp = camera as THREE.PerspectiveCamera;
    persp.fov = spec.fov;
    persp.aspect = Math.max(0.01, aspect);
  } else {
    const ortho = camera as THREE.OrthographicCamera;
    const halfH = 3 / Math.max(0.05, spec.zoom ?? 1);
    const halfW = halfH * Math.max(0.01, aspect);
    ortho.left = -halfW;
    ortho.right = halfW;
    ortho.top = halfH;
    ortho.bottom = -halfH;
  }
  camera.lookAt(spec.target[0], spec.target[1], spec.target[2]);
  camera.updateProjectionMatrix();
}

function materialStructureKey(mat: Material3D): string {
  return JSON.stringify({
    kind: mat.kind,
    maps: [
      mat.pbr.baseColorMap,
      mat.pbr.metalnessMap,
      mat.pbr.roughnessMap,
      mat.pbr.normalMap,
      mat.pbr.aoMap,
      mat.pbr.emissiveMap,
    ],
    graph: mat.graph
      ? {
          version: mat.graph.version,
          nodes: mat.graph.nodes,
          edges: mat.graph.edges,
          paramMeta: mat.graph.parameters.map((p) => ({
            id: p.id,
            name: p.name,
            valueType: p.valueType,
          })),
        }
      : null,
  });
}

function computeModelResourceBase(
  rawSrc: string,
  resolvedUrl: string,
  resolveAssetBasePath?: Scene3DAssetBasePathResolver,
): string {
  const explicitBase = resolveAssetBasePath?.(rawSrc) ?? '';
  if (explicitBase) return explicitBase;
  if (resolvedUrl && !/^(blob:|data:)/i.test(resolvedUrl)) {
    return dirnamePath(resolvedUrl);
  }
  if (rawSrc && !/^(asset:|blob:|data:)/i.test(rawSrc)) {
    return dirnamePath(rawSrc);
  }
  return '';
}

interface MountedModelState {
  loadKey: string;
  resolvedUrl: string;
  template: LoadedGltfTemplate;
  root: THREE.Object3D;
  mixer: THREE.AnimationMixer | null;
  activeClipName: string | null;
  activeAction: THREE.AnimationAction | null;
}

export function createScene3DRenderer(
  host: HTMLElement,
  initialElement: Scene3DElement,
  options: Scene3DRendererOptions,
): Scene3DRendererInstance {
  const presentationCanvas = document.createElement('canvas');
  presentationCanvas.dataset.ografScene3dCanvas = 'true';
  presentationCanvas.style.width = '100%';
  presentationCanvas.style.height = '100%';
  presentationCanvas.style.display = 'block';
  presentationCanvas.style.pointerEvents = 'none';
  host.innerHTML = '';
  host.appendChild(presentationCanvas);

  const ctx2d = presentationCanvas.getContext('2d');
  const resolveAssetUrl: Scene3DAssetResolver = options.resolveAssetUrl ?? ((s) => s);
  const resolveAssetBasePath = options.resolveAssetBasePath;

  const scope = options.scope ?? host.closest('.canvas-stage-frame') ?? host.getRootNode();
  let pool: SharedWebGPURendererEntry = acquireWebGPURenderer(
    scope,
    Boolean(initialElement.renderSettings.forceWebGLFallback),
  );

  const scene = new THREE.Scene();
  const rootGroup = new THREE.Group();
  rootGroup.name = '__ograf_scene3d_root__';
  scene.add(rootGroup);

  const helperGroup = new THREE.Group();
  helperGroup.name = '__ograf_scene3d_helpers__';
  helperGroup.visible = false;
  const gridHelper = new THREE.GridHelper(12, 24, 0x38bdf8, 0x334155);
  (gridHelper.material as THREE.Material).transparent = true;
  (gridHelper.material as THREE.Material).opacity = 0.35;
  helperGroup.add(gridHelper);
  const axesHelper = new THREE.AxesHelper(2);
  helperGroup.add(axesHelper);
  scene.add(helperGroup);

  let camera: THREE.PerspectiveCamera | THREE.OrthographicCamera =
    initialElement.camera.projection === 'orthographic'
      ? new THREE.OrthographicCamera(
          -3,
          3,
          3,
          -3,
          initialElement.camera.near,
          initialElement.camera.far,
        )
      : new THREE.PerspectiveCamera(
          initialElement.camera.fov,
          Math.max(0.01, options.width / Math.max(1, options.height)),
          initialElement.camera.near,
          initialElement.camera.far,
        );

  let editorCameraOverride: Camera3D | null = null;
  let element = initialElement;
  let layerWidth = Math.max(1, options.width);
  let layerHeight = Math.max(1, options.height);
  let lastElapsedMs = 0;
  let disposed = false;
  let initError: Error | null = null;
  let isReady = false;

  const fallbackMaterial = new THREE.MeshStandardNodeMaterial({
    color: 0xcbd5e1,
    roughness: 0.4,
    metalness: 0.2,
  });

  const compiledMaterials = new Map<string, { key: string; compiled: CompiledMaterial3D }>();
  const lightObjects = new Map<
    string,
    { specKey: string; light: THREE.Light; target?: THREE.Object3D }
  >();
  const nodeObjects = new Map<
    string,
    { kind: Scene3DNode['kind']; geomKey?: string; object: THREE.Object3D }
  >();
  const mountedModels = new Map<string, MountedModelState>();
  const pendingModelLoads = new Set<Promise<void>>();
  const inflightNodeLoadKey = new Map<string, string>();

  const syncMaterials = () => {
    const activeIds = new Set<string>();
    for (const matSpec of element.materials) {
      activeIds.add(matSpec.id);
      const nextKey = materialStructureKey(matSpec);
      const existing = compiledMaterials.get(matSpec.id);
      if (existing && existing.key === nextKey) {
        existing.compiled.updateFromMaterial(matSpec);
      } else {
        existing?.compiled.dispose();
        const compiled = compileMaterial3D(matSpec, resolveAssetUrl, () => {
          if (!disposed && isReady) renderNow();
        });
        compiledMaterials.set(matSpec.id, { key: nextKey, compiled });
      }
    }
    for (const [id, entry] of compiledMaterials) {
      if (!activeIds.has(id)) {
        entry.compiled.dispose();
        compiledMaterials.delete(id);
      }
    }
  };

  const syncLights = () => {
    const activeIds = new Set<string>();
    for (const spec of element.lights) {
      activeIds.add(spec.id);
      const existing = lightObjects.get(spec.id);
      let lightObj: THREE.Light;
      let targetObj: THREE.Object3D | undefined;
      if (existing && existing.specKey === spec.kind) {
        lightObj = existing.light;
        targetObj = existing.target;
      } else {
        if (existing) {
          rootGroup.remove(existing.light);
          if (existing.target) rootGroup.remove(existing.target);
          existing.light.dispose();
        }
        switch (spec.kind) {
          case 'directional': {
            const dl = new THREE.DirectionalLight(spec.color, spec.intensity);
            dl.shadow.mapSize.set(1024, 1024);
            dl.shadow.bias = -0.0004;
            targetObj = dl.target;
            rootGroup.add(dl, dl.target);
            lightObj = dl;
            break;
          }
          case 'point': {
            const pl = new THREE.PointLight(
              spec.color,
              spec.intensity,
              spec.distance ?? 0,
              spec.decay ?? 2,
            );
            rootGroup.add(pl);
            lightObj = pl;
            break;
          }
          case 'spot': {
            const sl = new THREE.SpotLight(
              spec.color,
              spec.intensity,
              spec.distance ?? 0,
              (spec.angle ?? 32) * DEG_TO_RAD,
              spec.penumbra ?? 0.35,
              spec.decay ?? 2,
            );
            sl.shadow.mapSize.set(1024, 1024);
            targetObj = sl.target;
            rootGroup.add(sl, sl.target);
            lightObj = sl;
            break;
          }
          case 'hemisphere': {
            const hl = new THREE.HemisphereLight(
              spec.color,
              spec.groundColor ?? '#1e293b',
              spec.intensity,
            );
            rootGroup.add(hl);
            lightObj = hl;
            break;
          }
          case 'ambient': {
            const al = new THREE.AmbientLight(spec.color, spec.intensity);
            rootGroup.add(al);
            lightObj = al;
            break;
          }
        }
        lightObjects.set(spec.id, {
          specKey: spec.kind,
          light: lightObj,
          ...(targetObj ? { target: targetObj } : {}),
        });
      }
      lightObj.visible = spec.enabled;
      lightObj.color.set(spec.color);
      lightObj.intensity = spec.intensity;
      lightObj.position.set(spec.position[0], spec.position[1], spec.position[2]);
      if (targetObj && spec.target) {
        targetObj.position.set(spec.target[0], spec.target[1], spec.target[2]);
      }
      if (spec.kind === 'hemisphere') {
        (lightObj as THREE.HemisphereLight).groundColor.set(spec.groundColor ?? '#1e293b');
      }
      if (spec.kind === 'spot') {
        const sl = lightObj as THREE.SpotLight;
        sl.angle = (spec.angle ?? 32) * DEG_TO_RAD;
        sl.penumbra = spec.penumbra ?? 0.35;
        sl.distance = spec.distance ?? 0;
        sl.decay = spec.decay ?? 2;
      }
      if (spec.kind === 'point') {
        const pl = lightObj as THREE.PointLight;
        pl.distance = spec.distance ?? 0;
        pl.decay = spec.decay ?? 2;
      }
      if (spec.kind === 'directional' || spec.kind === 'spot' || spec.kind === 'point') {
        lightObj.castShadow = Boolean(spec.castShadow && element.renderSettings.shadows);
      }
    }
    for (const [id, entry] of lightObjects) {
      if (!activeIds.has(id)) {
        rootGroup.remove(entry.light);
        if (entry.target) rootGroup.remove(entry.target);
        entry.light.dispose();
        lightObjects.delete(id);
      }
    }
  };

  const applyModelOverridesAndMorphs = (
    node: Extract<Scene3DNode, { kind: 'model' }>,
    modelState: MountedModelState,
  ) => {
    const overrides = node.materialOverrides ?? {};
    const morphWeights = node.morphWeights ?? {};
    modelState.root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = Boolean(node.castShadow && element.renderSettings.shadows);
      mesh.receiveShadow = Boolean(node.receiveShadow && element.renderSettings.shadows);

      // Material override by mesh name or original material name
      if (!mesh.userData.__ografOrigMat) {
        mesh.userData.__ografOrigMat = mesh.material;
      }
      const origMat = mesh.userData.__ografOrigMat as THREE.Material | THREE.Material[];
      const origName = !Array.isArray(origMat) ? origMat?.name : '';
      const overrideId =
        overrides[mesh.name] || (origName ? overrides[origName] : undefined) || overrides['*'];
      if (overrideId && compiledMaterials.has(overrideId)) {
        mesh.material = compiledMaterials.get(overrideId)!.compiled.material;
      } else {
        mesh.material = origMat;
      }

      if (mesh.morphTargetInfluences) {
        if (mesh.morphTargetDictionary) {
          for (const [targetName, idx] of Object.entries(mesh.morphTargetDictionary)) {
            if (targetName in morphWeights) {
              mesh.morphTargetInfluences[idx] = morphWeights[targetName]!;
            }
          }
        } else {
          for (let i = 0; i < mesh.morphTargetInfluences.length; i += 1) {
            const key = String(i);
            if (key in morphWeights) {
              mesh.morphTargetInfluences[i] = morphWeights[key]!;
            }
          }
        }
      }
    });
  };

  const syncNodes = () => {
    const activeIds = new Set<string>();
    for (const node of element.nodes) {
      activeIds.add(node.id);
      const existing = nodeObjects.get(node.id);
      let obj: THREE.Object3D;

      if (node.kind === 'group') {
        if (existing && existing.kind === 'group') {
          obj = existing.object;
        } else {
          if (existing) existing.object.removeFromParent();
          obj = new THREE.Group();
          nodeObjects.set(node.id, { kind: 'group', object: obj });
        }
      } else if (node.kind === 'primitive') {
        const geomKey = JSON.stringify(node.geometry);
        const mat =
          (node.materialId
            ? compiledMaterials.get(node.materialId)?.compiled.material
            : undefined) ?? fallbackMaterial;
        if (existing && existing.kind === 'primitive') {
          const mesh = existing.object as THREE.Mesh;
          if (existing.geomKey !== geomKey) {
            mesh.geometry.dispose();
            mesh.geometry = buildPrimitiveGeometry(node.geometry);
            existing.geomKey = geomKey;
          }
          mesh.material = mat;
          mesh.castShadow = Boolean(node.castShadow && element.renderSettings.shadows);
          mesh.receiveShadow = Boolean(node.receiveShadow && element.renderSettings.shadows);
          obj = mesh;
        } else {
          if (existing) existing.object.removeFromParent();
          const mesh = new THREE.Mesh(buildPrimitiveGeometry(node.geometry), mat);
          mesh.castShadow = Boolean(node.castShadow && element.renderSettings.shadows);
          mesh.receiveShadow = Boolean(node.receiveShadow && element.renderSettings.shadows);
          nodeObjects.set(node.id, { kind: 'primitive', geomKey, object: mesh });
          obj = mesh;
        }
      } else {
        // model node
        if (existing && existing.kind === 'model') {
          obj = existing.object;
        } else {
          if (existing) existing.object.removeFromParent();
          obj = new THREE.Group();
          nodeObjects.set(node.id, { kind: 'model', object: obj });
        }
        const rawSrc = node.src ?? '';
        const resolvedUrl = rawSrc ? resolveAssetUrl(rawSrc) : '';
        const resourceBasePath = rawSrc
          ? computeModelResourceBase(rawSrc, resolvedUrl, resolveAssetBasePath)
          : '';
        const loadKey = `${resolvedUrl}::${resourceBasePath}`;
        const currentModel = mountedModels.get(node.id);
        if (!resolvedUrl) {
          inflightNodeLoadKey.delete(node.id);
          if (currentModel) {
            currentModel.root.removeFromParent();
            mountedModels.delete(node.id);
          }
        } else if (
          (!currentModel || currentModel.loadKey !== loadKey) &&
          inflightNodeLoadKey.get(node.id) !== loadKey
        ) {
          if (currentModel) {
            currentModel.root.removeFromParent();
            mountedModels.delete(node.id);
          }
          inflightNodeLoadKey.set(node.id, loadKey);
          const loadTask = loadGltfTemplate(resolvedUrl, {
            resourceBasePath,
            resolveAssetUrl,
            renderer: isReady ? pool.renderer : null,
            cacheKey: loadKey,
          })
            .then((template) => {
              if (disposed) return;
              // Ensure node still expects this model URL
              const latestNode = element.nodes.find((n) => n.id === node.id);
              if (!latestNode || latestNode.kind !== 'model') return;
              const latestRaw = latestNode.src ?? '';
              const latestUrl = latestRaw ? resolveAssetUrl(latestRaw) : '';
              const latestBase = latestRaw
                ? computeModelResourceBase(latestRaw, latestUrl, resolveAssetBasePath)
                : '';
              if (`${latestUrl}::${latestBase}` !== loadKey) return;
              const clonedRoot = cloneGltfScene(template);
              const mixer =
                template.animations.length > 0 ? new THREE.AnimationMixer(clonedRoot) : null;
              const state: MountedModelState = {
                loadKey,
                resolvedUrl,
                template,
                root: clonedRoot,
                mixer,
                activeClipName: null,
                activeAction: null,
              };
              const container = nodeObjects.get(node.id)?.object;
              if (container) {
                container.clear();
                container.add(clonedRoot);
                mountedModels.set(node.id, state);
                applyModelOverridesAndMorphs(latestNode, state);
                options.onModelInspected?.(latestRaw, template.inspection);
                if (isReady) renderNow();
              }
            })
            .catch((err) => {
              options.onError?.(err instanceof Error ? err : new Error(String(err)));
            })
            .finally(() => {
              if (inflightNodeLoadKey.get(node.id) === loadKey) {
                inflightNodeLoadKey.delete(node.id);
              }
            });
          pendingModelLoads.add(loadTask);
          loadTask.finally(() => pendingModelLoads.delete(loadTask));
        } else if (currentModel) {
          applyModelOverridesAndMorphs(node, currentModel);
        }
      }

      obj.userData.__ografNodeId = node.id;
      obj.name = node.name;
      applyTransform3D(obj, node);
    }

    // Remove deleted nodes
    for (const [id, entry] of nodeObjects) {
      if (!activeIds.has(id)) {
        entry.object.removeFromParent();
        if (entry.kind === 'primitive') {
          (entry.object as THREE.Mesh).geometry.dispose();
        }
        mountedModels.delete(id);
        inflightNodeLoadKey.delete(id);
        nodeObjects.delete(id);
      }
    }

    // Re-parent hierarchy
    for (const node of element.nodes) {
      const entry = nodeObjects.get(node.id);
      if (!entry) continue;
      const desiredParent =
        (node.parentId ? nodeObjects.get(node.parentId)?.object : undefined) ?? rootGroup;
      if (entry.object.parent !== desiredParent) {
        desiredParent.add(entry.object);
      }
    }
  };

  const syncCamera = () => {
    const activeCam = editorCameraOverride ?? element.camera;
    const isOrtho = activeCam.projection === 'orthographic';
    if (isOrtho !== (camera as THREE.OrthographicCamera).isOrthographicCamera) {
      camera = isOrtho
        ? new THREE.OrthographicCamera(-3, 3, 3, -3, activeCam.near, activeCam.far)
        : new THREE.PerspectiveCamera(activeCam.fov, 1, activeCam.near, activeCam.far);
    }
    applyCameraSettings(camera, activeCam, layerWidth / Math.max(1, layerHeight));
  };

  const syncEnvironment = () => {
    if (!isReady) return;
    const envTex = getPoolEnvironmentTexture(pool, element.environment.preset);
    scene.environment = envTex;
    scene.environmentIntensity = element.environment.intensity;
    scene.environmentRotation.set(0, element.environment.rotationY * DEG_TO_RAD, 0);
  };

  const evaluateAnimationsAt = (elapsedMs: number) => {
    const elapsedSec = Math.max(0, elapsedMs / 1000);
    for (const entry of compiledMaterials.values()) {
      entry.compiled.setTime(elapsedSec);
    }
    for (const node of element.nodes) {
      if (node.kind !== 'model') continue;
      const state = mountedModels.get(node.id);
      if (!state?.mixer || state.template.animations.length === 0) continue;
      const anim = node.animation;
      const desiredClipName = anim?.clipName ?? null;
      if (!desiredClipName) {
        if (state.activeAction) {
          state.activeAction.stop();
          state.activeAction = null;
          state.activeClipName = null;
        }
        continue;
      }
      if (state.activeClipName !== desiredClipName) {
        state.mixer.stopAllAction();
        const clip =
          state.template.animations.find((c) => c.name === desiredClipName) ??
          state.template.animations[0];
        if (clip) {
          const action = state.mixer.clipAction(clip);
          action.setLoop(anim?.loop !== false ? THREE.LoopRepeat : THREE.LoopOnce, Infinity);
          action.clampWhenFinished = true;
          action.play();
          state.activeAction = action;
          state.activeClipName = desiredClipName;
        }
      }
      if (state.activeAction) {
        const clipDuration = state.activeAction.getClip().duration;
        const speed = anim?.speed ?? 1;
        const offset = anim?.timeOffsetSec ?? 0;
        let t = offset + elapsedSec * speed;
        if (clipDuration > 0) {
          t =
            anim?.loop !== false
              ? ((t % clipDuration) + clipDuration) % clipDuration
              : Math.max(0, Math.min(clipDuration, t));
        }
        state.mixer.setTime(t);
      }
    }
  };

  const renderNow = () => {
    if (disposed || !isReady || initError) return;
    const backing = clamp3DBackingSize(
      layerWidth,
      layerHeight,
      element.renderSettings.resolutionScale,
    );
    if (
      presentationCanvas.width !== backing.width ||
      presentationCanvas.height !== backing.height
    ) {
      presentationCanvas.width = backing.width;
      presentationCanvas.height = backing.height;
    }
    if (pool.canvas.width !== backing.width || pool.canvas.height !== backing.height) {
      pool.renderer.setSize(backing.width, backing.height, false);
    }

    pool.renderer.toneMapping = toneMappingMode(element.renderSettings.toneMapping);
    pool.renderer.toneMappingExposure = element.renderSettings.exposure;
    pool.renderer.shadowMap.enabled = element.renderSettings.shadows;
    pool.renderer.setClearColor(0x000000, 0);

    syncCamera();
    syncEnvironment();
    evaluateAnimationsAt(lastElapsedMs);

    try {
      pool.renderer.render(scene, camera);
      if (ctx2d) {
        ctx2d.clearRect(0, 0, backing.width, backing.height);
        ctx2d.drawImage(pool.canvas, 0, 0, backing.width, backing.height);
      }
    } catch (err) {
      // Report render error without permanently wedging subsequent scene updates.
      options.onError?.(err instanceof Error ? err : new Error(String(err)));
    }
  };

  // Initial scene assembly
  syncMaterials();
  syncLights();
  syncNodes();
  syncCamera();

  const initPromise = pool.initPromise
    .then(async () => {
      if (disposed) return;
      isReady = true;
      if (pool.backend) options.onBackendReady?.(pool.backend);
      await Promise.allSettled([...pendingModelLoads]);
      if (!disposed) renderNow();
    })
    .catch((err) => {
      initError = err instanceof Error ? err : new Error(String(err));
      options.onError?.(initError);
      throw initError;
    });

  return {
    get canvas() {
      return presentationCanvas;
    },
    get backend(): Scene3DBackendKind | null {
      return pool.backend;
    },
    async ready() {
      await initPromise;
      await Promise.allSettled([...pendingModelLoads]);
      if (initError) throw initError;
      if (!disposed) {
        renderNow();
        await waitForPoolGpuComplete(pool);
      }
    },
    update(nextElement: Scene3DElement, width: number, height: number) {
      if (disposed) return;
      const forceWebGLChanged =
        Boolean(nextElement.renderSettings.forceWebGLFallback) !==
        Boolean(element.renderSettings.forceWebGLFallback);
      element = nextElement;
      layerWidth = Math.max(1, width);
      layerHeight = Math.max(1, height);

      if (forceWebGLChanged) {
        const prevPool = pool;
        pool = acquireWebGPURenderer(scope, Boolean(element.renderSettings.forceWebGLFallback));
        releaseWebGPURenderer(prevPool);
        isReady = false;
        initError = null;
        pool.initPromise
          .then(() => {
            if (disposed) return;
            isReady = true;
            if (pool.backend) options.onBackendReady?.(pool.backend);
            renderNow();
          })
          .catch((err) => {
            initError = err instanceof Error ? err : new Error(String(err));
            options.onError?.(initError);
          });
      }

      syncMaterials();
      syncLights();
      syncNodes();
      syncCamera();
      if (isReady) renderNow();
    },
    renderAt(elapsedMs: number) {
      if (disposed) return;
      lastElapsedMs = elapsedMs;
      if (isReady) renderNow();
    },
    async waitForGpuComplete() {
      await initPromise;
      await Promise.allSettled([...pendingModelLoads]);
      if (initError) throw initError;
      if (!disposed) {
        renderNow();
        await waitForPoolGpuComplete(pool);
      }
    },
    getInteractiveHandle(): Scene3DInteractiveHandle | null {
      if (disposed) return null;
      return {
        scene,
        camera,
        rendererCanvas: presentationCanvas,
        getNodeObject(nodeId: string) {
          return nodeObjects.get(nodeId)?.object ?? null;
        },
        getLightObject(lightId: string) {
          return lightObjects.get(lightId)?.light ?? null;
        },
        getNodeIdForObject(object: unknown): string | null {
          let cursor = object as THREE.Object3D | null;
          while (cursor) {
            if (typeof cursor.userData?.__ografNodeId === 'string') {
              return cursor.userData.__ografNodeId;
            }
            cursor = cursor.parent;
          }
          return null;
        },
        setEditorCameraOverride(cam: Camera3D | null) {
          editorCameraOverride = cam;
          if (isReady) renderNow();
        },
        setShowHelpers(visible: boolean) {
          helperGroup.visible = visible;
          if (isReady) renderNow();
        },
        renderNow,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of compiledMaterials.values()) entry.compiled.dispose();
      compiledMaterials.clear();
      for (const entry of lightObjects.values()) entry.light.dispose();
      lightObjects.clear();
      for (const entry of nodeObjects.values()) {
        if (entry.kind === 'primitive') (entry.object as THREE.Mesh).geometry.dispose();
      }
      nodeObjects.clear();
      mountedModels.clear();
      inflightNodeLoadKey.clear();
      fallbackMaterial.dispose();
      gridHelper.dispose();
      axesHelper.dispose();
      releaseWebGPURenderer(pool);
    },
  };
}
