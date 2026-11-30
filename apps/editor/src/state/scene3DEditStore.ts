import { create } from 'zustand';

export type Scene3DGizmoMode = 'translate' | 'rotate' | 'scale';
export type Scene3DGizmoSpace = 'world' | 'local';
export type Scene3DCameraMode = 'authored' | 'editor';

interface Scene3DEditState {
  /** Layer ID currently in interactive 3D viewport mode on the Stage, or null when inactive. */
  activeLayerId: string | null;
  selectedNodeId: string | null;
  selectedLightId: string | null;
  selectedMaterialId: string | null;
  gizmoMode: Scene3DGizmoMode;
  gizmoSpace: Scene3DGizmoSpace;
  cameraMode: Scene3DCameraMode;
  snapEnabled: boolean;
  showHelpers: boolean;
  activeBackend: 'webgpu' | 'webgl2' | null;
  enter: (layerId: string, initialNodeId?: string | null) => void;
  exit: () => void;
  selectNode: (nodeId: string | null) => void;
  selectLight: (lightId: string | null) => void;
  selectMaterial: (materialId: string | null) => void;
  setGizmoMode: (mode: Scene3DGizmoMode) => void;
  toggleGizmoSpace: () => void;
  setGizmoSpace: (space: Scene3DGizmoSpace) => void;
  setCameraMode: (mode: Scene3DCameraMode) => void;
  toggleSnap: () => void;
  toggleHelpers: () => void;
  setActiveBackend: (backend: 'webgpu' | 'webgl2' | null) => void;
}

export const useScene3DEditStore = create<Scene3DEditState>((set) => ({
  activeLayerId: null,
  selectedNodeId: null,
  selectedLightId: null,
  selectedMaterialId: null,
  gizmoMode: 'translate',
  gizmoSpace: 'world',
  cameraMode: 'editor',
  snapEnabled: false,
  showHelpers: true,
  activeBackend: null,

  enter(layerId, initialNodeId) {
    set((state) => ({
      activeLayerId: layerId,
      selectedNodeId:
        initialNodeId !== undefined
          ? initialNodeId
          : state.activeLayerId === layerId
            ? state.selectedNodeId
            : null,
      selectedLightId: state.activeLayerId === layerId ? state.selectedLightId : null,
    }));
  },

  exit() {
    set({ activeLayerId: null });
  },

  selectNode(nodeId) {
    set({ selectedNodeId: nodeId, selectedLightId: null });
  },

  selectLight(lightId) {
    set({ selectedLightId: lightId, selectedNodeId: null });
  },

  selectMaterial(materialId) {
    set({ selectedMaterialId: materialId });
  },

  setGizmoMode(gizmoMode) {
    set({ gizmoMode });
  },

  toggleGizmoSpace() {
    set((state) => ({ gizmoSpace: state.gizmoSpace === 'world' ? 'local' : 'world' }));
  },

  setGizmoSpace(gizmoSpace) {
    set({ gizmoSpace });
  },

  setCameraMode(cameraMode) {
    set({ cameraMode });
  },

  toggleSnap() {
    set((state) => ({ snapEnabled: !state.snapEnabled }));
  },

  toggleHelpers() {
    set((state) => ({ showHelpers: !state.showHelpers }));
  },

  setActiveBackend(activeBackend) {
    set({ activeBackend });
  },
}));
