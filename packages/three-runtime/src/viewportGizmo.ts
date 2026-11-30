import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';
import type { Camera3D, Scene3DElement, Transform3D } from '@ograf-editor/scene-model';
import { computeCameraForBounds } from './gltfLoader';
import type {
  Scene3DInteractiveHandle,
  ViewportGizmoCallbacks,
  ViewportGizmoController,
} from './types';

const RAD_TO_DEG = 180 / Math.PI;
const round3 = (n: number) => Math.round(n * 1000) / 1000;

export function createViewportGizmoController(
  overlayElement: HTMLElement,
  handle: Scene3DInteractiveHandle,
  initialElement: Scene3DElement,
  callbacks: ViewportGizmoCallbacks,
): ViewportGizmoController {
  const scene = handle.scene as THREE.Scene;
  const camera = handle.camera as THREE.PerspectiveCamera | THREE.OrthographicCamera;

  handle.setShowHelpers(true);

  const orbit = new OrbitControls(camera, overlayElement);
  orbit.enableDamping = false;
  orbit.target.set(
    initialElement.camera.target[0],
    initialElement.camera.target[1],
    initialElement.camera.target[2],
  );
  orbit.update();

  const transformControls = new TransformControls(camera, overlayElement);
  const gizmoHelper = transformControls.getHelper();
  scene.add(gizmoHelper);

  let selectedNodeId: string | null = null;
  let cameraMode: 'authored' | 'editor' = 'authored';
  let currentElement = initialElement;
  let isDraggingGizmo = false;
  let isOrbitDragging = false;
  let pointerDownPos: { x: number; y: number } | null = null;

  const readCurrentCamera = (): Camera3D => ({
    ...currentElement.camera,
    position: [round3(camera.position.x), round3(camera.position.y), round3(camera.position.z)],
    target: [round3(orbit.target.x), round3(orbit.target.y), round3(orbit.target.z)],
    near: round3(camera.near),
    far: round3(camera.far),
  });

  const readNodeTransform = (obj: THREE.Object3D): Transform3D => ({
    position: [round3(obj.position.x), round3(obj.position.y), round3(obj.position.z)],
    rotation: [
      round3(obj.rotation.x * RAD_TO_DEG),
      round3(obj.rotation.y * RAD_TO_DEG),
      round3(obj.rotation.z * RAD_TO_DEG),
    ],
    scale: [round3(obj.scale.x), round3(obj.scale.y), round3(obj.scale.z)],
  });

  const onOrbitStart = () => {
    isOrbitDragging = true;
  };
  const onOrbitChange = () => {
    const cam = readCurrentCamera();
    if (cameraMode === 'editor') {
      handle.setEditorCameraOverride(cam);
    } else {
      handle.setEditorCameraOverride(cam);
      callbacks.onPreviewCamera(cam);
    }
    handle.renderNow();
  };
  const onOrbitEnd = () => {
    if (!isOrbitDragging) return;
    isOrbitDragging = false;
    const cam = readCurrentCamera();
    if (cameraMode === 'authored') {
      handle.setEditorCameraOverride(null);
      callbacks.onCommitCamera(cam);
    } else {
      handle.setEditorCameraOverride(cam);
    }
    handle.renderNow();
  };

  orbit.addEventListener('start', onOrbitStart);
  orbit.addEventListener('change', onOrbitChange);
  orbit.addEventListener('end', onOrbitEnd);

  const onDraggingChanged = (event: { value: unknown }) => {
    isDraggingGizmo = Boolean(event.value);
    orbit.enabled = !isDraggingGizmo;
    if (!isDraggingGizmo && selectedNodeId) {
      const obj = handle.getNodeObject(selectedNodeId) as THREE.Object3D | null;
      if (obj) callbacks.onCommitNodeTransform(selectedNodeId, readNodeTransform(obj));
    }
  };
  const onTransformChange = () => {
    if (isDraggingGizmo && selectedNodeId) {
      const obj = handle.getNodeObject(selectedNodeId) as THREE.Object3D | null;
      if (obj) callbacks.onPreviewNodeTransform(selectedNodeId, readNodeTransform(obj));
    }
    handle.renderNow();
  };

  transformControls.addEventListener('dragging-changed', onDraggingChanged);
  transformControls.addEventListener('objectChange', onTransformChange);

  const raycaster = new THREE.Raycaster();
  const pointerNdc = new THREE.Vector2();

  const onPointerDown = (e: PointerEvent) => {
    if (e.button !== 0) return;
    pointerDownPos = { x: e.clientX, y: e.clientY };
  };
  const onPointerUp = (e: PointerEvent) => {
    if (e.button !== 0 || !pointerDownPos || isDraggingGizmo) {
      pointerDownPos = null;
      return;
    }
    const dist = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
    pointerDownPos = null;
    if (dist > 4) return; // Was an orbit drag, not a pick click

    const rect = overlayElement.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    pointerNdc.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointerNdc.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

    raycaster.setFromCamera(pointerNdc, camera);
    const pickTargets: THREE.Object3D[] = [];
    for (const node of currentElement.nodes) {
      const obj = handle.getNodeObject(node.id) as THREE.Object3D | null;
      if (obj) pickTargets.push(obj);
    }
    const hits = raycaster.intersectObjects(pickTargets, true);
    const hitId = hits.length > 0 ? handle.getNodeIdForObject(hits[0]!.object) : null;
    callbacks.onSelectNode(hitId);
  };

  overlayElement.addEventListener('pointerdown', onPointerDown);
  overlayElement.addEventListener('pointerup', onPointerUp);

  handle.renderNow();

  return {
    setSelectedNode(nodeId: string | null) {
      selectedNodeId = nodeId;
      const obj = nodeId ? (handle.getNodeObject(nodeId) as THREE.Object3D | null) : null;
      if (obj) transformControls.attach(obj);
      else transformControls.detach();
      handle.renderNow();
    },
    setMode(mode) {
      transformControls.setMode(mode);
      handle.renderNow();
    },
    setSpace(space) {
      transformControls.setSpace(space);
      handle.renderNow();
    },
    setCameraMode(mode) {
      cameraMode = mode;
      if (mode === 'authored') {
        handle.setEditorCameraOverride(null);
        camera.position.set(...currentElement.camera.position);
        orbit.target.set(...currentElement.camera.target);
        orbit.update();
      } else {
        handle.setEditorCameraOverride(readCurrentCamera());
      }
      handle.renderNow();
    },
    setSnap(enabled: boolean) {
      transformControls.setTranslationSnap(enabled ? 0.25 : null);
      transformControls.setRotationSnap(enabled ? (15 * Math.PI) / 180 : null);
      transformControls.setScaleSnap(enabled ? 0.1 : null);
    },
    syncFromElement(element: Scene3DElement) {
      currentElement = element;
      if (!isOrbitDragging && cameraMode === 'authored') {
        camera.position.set(...element.camera.position);
        orbit.target.set(...element.camera.target);
        orbit.update();
      }
      if (selectedNodeId) {
        const obj = handle.getNodeObject(selectedNodeId) as THREE.Object3D | null;
        if (obj) transformControls.attach(obj);
        else transformControls.detach();
      }
      handle.renderNow();
    },
    captureCamera(): Camera3D {
      return readCurrentCamera();
    },
    frameSelected() {
      const targetObj =
        (selectedNodeId ? (handle.getNodeObject(selectedNodeId) as THREE.Object3D | null) : null) ??
        scene.getObjectByName('__ograf_scene3d_root__') ??
        null;
      const box = new THREE.Box3();
      if (targetObj) {
        targetObj.updateMatrixWorld(true);
        targetObj.traverse((child) => {
          const instanced = child as THREE.InstancedMesh;
          if (instanced.isInstancedMesh) instanced.computeBoundingBox();
        });
        box.setFromObject(targetObj);
      }
      if (!box.isEmpty()) {
        const framed = computeCameraForBounds(
          {
            min: [box.min.x, box.min.y, box.min.z],
            max: [box.max.x, box.max.y, box.max.z],
          },
          readCurrentCamera(),
        );
        camera.position.set(...framed.position);
        camera.near = framed.near;
        camera.far = framed.far;
        camera.updateProjectionMatrix();
        orbit.target.set(...framed.target);
        orbit.update();
        if (cameraMode === 'authored') {
          handle.setEditorCameraOverride(null);
          callbacks.onCommitCamera(framed);
        } else {
          handle.setEditorCameraOverride(framed);
        }
        handle.renderNow();
        return;
      }
      const targetPos = new THREE.Vector3(0, 0, 0);
      if (targetObj) targetObj.getWorldPosition(targetPos);
      orbit.target.copy(targetPos);
      orbit.update();
      onOrbitChange();
      if (cameraMode === 'authored') callbacks.onCommitCamera(readCurrentCamera());
    },
    dispose() {
      overlayElement.removeEventListener('pointerdown', onPointerDown);
      overlayElement.removeEventListener('pointerup', onPointerUp);
      orbit.removeEventListener('start', onOrbitStart);
      orbit.removeEventListener('change', onOrbitChange);
      orbit.removeEventListener('end', onOrbitEnd);
      transformControls.removeEventListener('dragging-changed', onDraggingChanged);
      transformControls.removeEventListener('objectChange', onTransformChange);
      transformControls.detach();
      scene.remove(gizmoHelper);
      transformControls.dispose();
      orbit.dispose();
      handle.setEditorCameraOverride(null);
      handle.setShowHelpers(false);
      handle.renderNow();
    },
  };
}
