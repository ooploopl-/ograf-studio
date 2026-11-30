import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { getScene3DInteractiveInfo } from '@ograf-editor/ograf-runtime';
import {
  createViewportGizmoController,
  type Scene3DInteractiveHandle,
  type ViewportGizmoController,
} from '@ograf-editor/three-runtime';
import type { Camera3D, Scene3DElement, Transform3D } from '@ograf-editor/scene-model';
import { useActiveComposition, useProjectStore } from '../state/projectStore';
import { useScene3DEditStore } from '../state/scene3DEditStore';
import { runDiscreteHistoryStep } from '../state/historyStore';
import { isInteractiveShortcutTarget } from '../state/keyboardShortcuts';
import './Scene3DViewportOverlay.css';

interface Scene3DViewportOverlayProps {
  layerRefs: RefObject<Map<string, HTMLDivElement>>;
}

export function Scene3DViewportOverlay({ layerRefs }: Scene3DViewportOverlayProps) {
  const composition = useActiveComposition();
  const updateLayerElement = useProjectStore((s) => s.updateLayerElement);

  const activeLayerId = useScene3DEditStore((s) => s.activeLayerId);
  const selectedNodeId = useScene3DEditStore((s) => s.selectedNodeId);
  const gizmoMode = useScene3DEditStore((s) => s.gizmoMode);
  const gizmoSpace = useScene3DEditStore((s) => s.gizmoSpace);
  const cameraMode = useScene3DEditStore((s) => s.cameraMode);
  const snapEnabled = useScene3DEditStore((s) => s.snapEnabled);
  const activeBackend = useScene3DEditStore((s) => s.activeBackend);

  const exit = useScene3DEditStore((s) => s.exit);
  const selectNode = useScene3DEditStore((s) => s.selectNode);
  const setGizmoMode = useScene3DEditStore((s) => s.setGizmoMode);
  const toggleGizmoSpace = useScene3DEditStore((s) => s.toggleGizmoSpace);
  const setCameraMode = useScene3DEditStore((s) => s.setCameraMode);
  const toggleSnap = useScene3DEditStore((s) => s.toggleSnap);
  const setActiveBackend = useScene3DEditStore((s) => s.setActiveBackend);

  const activeLayer = activeLayerId
    ? composition.layers.find((layer) => layer.id === activeLayerId)
    : undefined;
  const sceneElement: Scene3DElement | null =
    activeLayer && !activeLayer.isLocked && activeLayer.element.type === 'scene3d'
      ? activeLayer.element
      : null;

  const layerEl = activeLayerId ? (layerRefs.current?.get(activeLayerId) ?? null) : null;
  const [captureEl, setCaptureEl] = useState<HTMLDivElement | null>(null);
  const controllerRef = useRef<ViewportGizmoController | null>(null);
  const elementRef = useRef<Scene3DElement | null>(sceneElement);
  elementRef.current = sceneElement;

  // Exit 3D mode automatically if the layer is deleted, locked, or switched away.
  useEffect(() => {
    if (activeLayerId && !sceneElement) exit();
  }, [activeLayerId, sceneElement, exit]);

  // Attach Three.js OrbitControls + TransformControls once the mounted runtime handle is ready.
  useEffect(() => {
    if (!activeLayerId || !sceneElement || !layerEl || !captureEl) return;
    const contentHost = layerEl.querySelector<HTMLElement>('.layer-content-host');
    if (!contentHost) return;

    let disposed = false;
    let rafId: number | null = null;
    let controller: ViewportGizmoController | null = null;

    const tryAttach = () => {
      if (disposed) return;
      const info = getScene3DInteractiveInfo(contentHost);
      if (!info?.handle) {
        rafId = requestAnimationFrame(tryAttach);
        return;
      }
      if (info.backend) setActiveBackend(info.backend);
      const currentElement = elementRef.current;
      if (!currentElement) return;

      const commitCamera = (camera: Camera3D) => {
        runDiscreteHistoryStep(() => {
          updateLayerElement(activeLayerId, { camera });
        }, 'Orbit 3D camera');
      };

      const commitNodeTransform = (nodeId: string, transform: Transform3D) => {
        const latest = elementRef.current;
        if (!latest) return;
        const nodes = latest.nodes.map((node) =>
          node.id === nodeId ? { ...node, transform } : node,
        );
        runDiscreteHistoryStep(() => {
          updateLayerElement(activeLayerId, { nodes });
        }, 'Transform 3D object');
      };

      controller = createViewportGizmoController(
        captureEl,
        info.handle as Scene3DInteractiveHandle,
        currentElement,
        {
          onSelectNode: (nodeId) => selectNode(nodeId),
          onPreviewCamera: () => {
            // Handled live inside viewportGizmo handle override.
          },
          onCommitCamera: commitCamera,
          onPreviewNodeTransform: () => {
            // Live transform rendered directly on the Three.js Object3D during drag.
          },
          onCommitNodeTransform: commitNodeTransform,
        },
      );
      controllerRef.current = controller;

      const state = useScene3DEditStore.getState();
      controller.setMode(state.gizmoMode);
      controller.setSpace(state.gizmoSpace);
      controller.setCameraMode(state.cameraMode);
      controller.setSnap(state.snapEnabled);
      controller.setSelectedNode(state.selectedNodeId);
    };

    tryAttach();

    return () => {
      disposed = true;
      if (rafId !== null) cancelAnimationFrame(rafId);
      controller?.dispose();
      if (controllerRef.current === controller) controllerRef.current = null;
    };
  }, [activeLayerId, layerEl, captureEl, selectNode, setActiveBackend, updateLayerElement]);

  // Keep gizmo controller synchronized with editor store & element updates.
  useEffect(() => {
    controllerRef.current?.setSelectedNode(selectedNodeId);
  }, [selectedNodeId]);

  useEffect(() => {
    controllerRef.current?.setMode(gizmoMode);
  }, [gizmoMode]);

  useEffect(() => {
    controllerRef.current?.setSpace(gizmoSpace);
  }, [gizmoSpace]);

  useEffect(() => {
    controllerRef.current?.setCameraMode(cameraMode);
  }, [cameraMode]);

  useEffect(() => {
    controllerRef.current?.setSnap(snapEnabled);
  }, [snapEnabled]);

  useEffect(() => {
    if (sceneElement) controllerRef.current?.syncFromElement(sceneElement);
  }, [sceneElement]);

  // Keyboard shortcuts while in interactive 3D viewport mode.
  useEffect(() => {
    if (!activeLayerId || !sceneElement) return;
    const owner = layerEl?.ownerDocument ?? document;
    const onKeyDown = (event: KeyboardEvent) => {
      if (isInteractiveShortcutTarget(event.target)) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 'escape') {
        event.preventDefault();
        event.stopPropagation();
        exit();
      } else if (key === 'w') {
        event.preventDefault();
        event.stopPropagation();
        setGizmoMode('translate');
      } else if (key === 'e') {
        event.preventDefault();
        event.stopPropagation();
        setGizmoMode('rotate');
      } else if (key === 'r') {
        event.preventDefault();
        event.stopPropagation();
        setGizmoMode('scale');
      } else if (key === 'x') {
        event.preventDefault();
        event.stopPropagation();
        toggleGizmoSpace();
      } else if (key === 'f') {
        event.preventDefault();
        event.stopPropagation();
        controllerRef.current?.frameSelected();
      }
    };
    owner.addEventListener('keydown', onKeyDown, true);
    return () => owner.removeEventListener('keydown', onKeyDown, true);
  }, [activeLayerId, sceneElement, layerEl, exit, setGizmoMode, toggleGizmoSpace]);

  if (!activeLayerId || !sceneElement || !layerEl) return null;

  const handleSyncViewToCamera = () => {
    const cam = controllerRef.current?.captureCamera();
    if (!cam) return;
    runDiscreteHistoryStep(() => {
      updateLayerElement(activeLayerId, { camera: cam });
    }, 'Sync 3D viewport to camera');
  };

  return (
    <>
      {createPortal(
        <div
          ref={setCaptureEl}
          className="scene3d-viewport-capture"
          data-scene3d-capture="true"
          onMouseDown={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          onWheel={(e) => e.stopPropagation()}
          onDoubleClick={(e) => e.stopPropagation()}
        />,
        layerEl,
      )}
      <div
        className="scene3d-viewport-hud"
        role="toolbar"
        aria-label="3D Viewport Controls"
        onMouseDown={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
      >
        <span className="scene3d-hud-badge" title="Active Three.js GPU backend">
          {activeBackend === 'webgpu' ? 'WebGPU' : activeBackend === 'webgl2' ? 'WebGL2' : '3D'}
        </span>
        <div className="scene3d-hud-group" role="group" aria-label="Transform gizmo">
          <button
            type="button"
            className={gizmoMode === 'translate' ? 'is-active' : undefined}
            title="Move (W)"
            onClick={() => setGizmoMode('translate')}
          >
            Move
          </button>
          <button
            type="button"
            className={gizmoMode === 'rotate' ? 'is-active' : undefined}
            title="Rotate (E)"
            onClick={() => setGizmoMode('rotate')}
          >
            Rotate
          </button>
          <button
            type="button"
            className={gizmoMode === 'scale' ? 'is-active' : undefined}
            title="Scale (R)"
            onClick={() => setGizmoMode('scale')}
          >
            Scale
          </button>
        </div>
        <button
          type="button"
          className="scene3d-hud-btn"
          title="Toggle World / Local transform space (X)"
          onClick={toggleGizmoSpace}
        >
          {gizmoSpace === 'world' ? 'World' : 'Local'}
        </button>
        <button
          type="button"
          className={`scene3d-hud-btn${snapEnabled ? ' is-active' : ''}`}
          title="Snap translation (0.25) / rotation (15°)"
          onClick={toggleSnap}
        >
          Snap
        </button>
        <div className="scene3d-hud-group" role="group" aria-label="Camera mode">
          <button
            type="button"
            className={cameraMode === 'editor' ? 'is-active' : undefined}
            title="Orbit freely without moving the render camera"
            onClick={() => setCameraMode('editor')}
          >
            Free Cam
          </button>
          <button
            type="button"
            className={cameraMode === 'authored' ? 'is-active' : undefined}
            title="Orbit directly updates the layer render camera"
            onClick={() => setCameraMode('authored')}
          >
            Render Cam
          </button>
        </div>
        {cameraMode === 'editor' && (
          <button
            type="button"
            className="scene3d-hud-btn"
            title="Copy current editor viewport view into the render camera"
            onClick={handleSyncViewToCamera}
          >
            Sync View → Cam
          </button>
        )}
        <button
          type="button"
          className="scene3d-hud-btn"
          title="Frame selected object (F)"
          onClick={() => controllerRef.current?.frameSelected()}
        >
          Frame
        </button>
        <button
          type="button"
          className="scene3d-hud-done"
          title="Exit 3D viewport mode (Esc)"
          onClick={exit}
        >
          Done
        </button>
      </div>
    </>
  );
}
