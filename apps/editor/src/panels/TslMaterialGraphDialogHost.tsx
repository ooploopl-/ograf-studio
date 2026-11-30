import { useEffect } from 'react';
import type { Material3D } from '@ograf-editor/scene-model';
import { useActiveComposition, useProjectStore } from '../state/projectStore';
import { useMaterialGraphDialogStore } from '../state/materialGraphDialogStore';
import { runDiscreteHistoryStep } from '../state/historyStore';
import { TslMaterialGraphEditor } from './TslMaterialGraphEditor';

export function TslMaterialGraphDialogHost() {
  const open = useMaterialGraphDialogStore((s) => s.open);
  const target = useMaterialGraphDialogStore((s) => s.target);
  const close = useMaterialGraphDialogStore((s) => s.close);

  const project = useProjectStore((s) => s.project);
  const updateLayerElement = useProjectStore((s) => s.updateLayerElement);
  const upsertMaterial3DResource = useProjectStore((s) => s.upsertMaterial3DResource);
  const composition = useActiveComposition();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        close();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, close]);

  if (!open || !target) return null;

  let material: Material3D | undefined;
  let onChange: ((next: Material3D) => void) | undefined;

  if (target.scope === 'layer') {
    const layer = composition.layers.find((l) => l.id === target.layerId);
    if (layer && layer.element.type === 'scene3d') {
      const sceneEl = layer.element;
      material = sceneEl.materials.find((m) => m.id === target.materialId);
      onChange = (next) => {
        runDiscreteHistoryStep(() => {
          updateLayerElement(layer.id, {
            materials: sceneEl.materials.map((m) => (m.id === next.id ? next : m)),
          });
        }, 'Edit TSL shader graph');
      };
    }
  } else {
    const resource = project.materials3d?.find((r) => r.id === target.materialId);
    if (resource) {
      material = resource.material;
      onChange = (next) => {
        runDiscreteHistoryStep(() => {
          upsertMaterial3DResource({
            ...resource,
            material: next,
          });
        }, 'Edit library TSL shader graph');
      };
    }
  }

  if (!material || !onChange) return null;

  return (
    <div
      className="tsl-dialog-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="TSL Shader Material Graph Editor"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="tsl-dialog-frame">
        <TslMaterialGraphEditor
          material={material}
          assets={composition.assets}
          onChange={onChange}
          onClose={close}
        />
      </div>
    </div>
  );
}
