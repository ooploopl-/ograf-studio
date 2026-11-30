import { create } from 'zustand';

export type MaterialGraphTarget =
  | { scope: 'layer'; layerId: string; materialId: string }
  | { scope: 'library'; materialId: string };

interface MaterialGraphDialogState {
  open: boolean;
  target: MaterialGraphTarget | null;
  openForLayerMaterial: (layerId: string, materialId: string) => void;
  openForLibraryMaterial: (materialId: string) => void;
  close: () => void;
}

export const useMaterialGraphDialogStore = create<MaterialGraphDialogState>((set) => ({
  open: false,
  target: null,

  openForLayerMaterial(layerId, materialId) {
    set({ open: true, target: { scope: 'layer', layerId, materialId } });
  },

  openForLibraryMaterial(materialId) {
    set({ open: true, target: { scope: 'library', materialId } });
  },

  close() {
    set({ open: false });
  },
}));
