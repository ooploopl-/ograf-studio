import { useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  assetIdFromReference,
  createAsset,
  createLight3D,
  createModelNode3D,
  createPrimitiveNode3D,
  type Asset,
  type Environment3DPreset,
  type Light3D,
  type Light3DKind,
  type PrimitiveGeometry3D,
  type Scene3DAnimationProperty,
  type Scene3DElement,
  type Scene3DModelNode,
  type Scene3DNode,
  type ToneMapping3D,
  type Vec3,
} from '@ograf-editor/scene-model';
import { CollapsibleSection } from '../components/CollapsibleSection';
import { ColorInput } from '../components/ColorInput';
import { PropertyKeyframeButton } from '../components/PropertyKeyframeButton';
import { PropertyRow } from '../components/PropertyRow';
import { fitCameraToBounds3D } from '../state/canvasFileDrop';
import {
  findMissingGltfCompanions,
  hydrateExternalAssetFromLinkedFolder,
  hydrateProjectExternalAssets,
  loadExternalGltfBundle,
  normalizeExternalSourcePath,
  pickAndLinkProjectAssetsFolder,
  useExternalAssetStore,
} from '../state/externalAssetStore';
import { runDiscreteHistoryStep } from '../state/historyStore';
import { useProjectStore } from '../state/projectStore';
import { useScene3DEditStore } from '../state/scene3DEditStore';
import { PbrMaterialEditor } from './PbrMaterialEditor';
import './Scene3DInspector.css';

interface Scene3DInspectorProps {
  layerId: string;
  element: Scene3DElement;
  assets: readonly Asset[];
  disabled?: boolean;
  onChange: (patch: Partial<Scene3DElement>) => void;
  keyframeProps?: {
    timeLabel: string;
    isAnimated: (prop: Scene3DAnimationProperty) => boolean;
    isKeyed: (prop: Scene3DAnimationProperty) => boolean;
    onToggle: (prop: Scene3DAnimationProperty) => void;
  };
}

const PRIMITIVE_KINDS: Array<{ value: PrimitiveGeometry3D['kind']; label: string }> = [
  { value: 'box', label: 'Box' },
  { value: 'sphere', label: 'Sphere' },
  { value: 'cylinder', label: 'Cylinder' },
  { value: 'cone', label: 'Cone' },
  { value: 'torus', label: 'Torus' },
  { value: 'plane', label: 'Plane' },
];

function defaultGeometryFor(kind: PrimitiveGeometry3D['kind']): PrimitiveGeometry3D {
  switch (kind) {
    case 'box':
      return { kind: 'box', width: 1.4, height: 1.4, depth: 1.4, segments: 1 };
    case 'sphere':
      return { kind: 'sphere', radius: 0.9, widthSegments: 48, heightSegments: 32 };
    case 'cylinder':
      return {
        kind: 'cylinder',
        radiusTop: 0.7,
        radiusBottom: 0.7,
        height: 1.6,
        radialSegments: 40,
      };
    case 'cone':
      return { kind: 'cone', radius: 0.8, height: 1.6, radialSegments: 40 };
    case 'torus':
      return { kind: 'torus', radius: 0.85, tube: 0.28, radialSegments: 24, tubularSegments: 64 };
    case 'plane':
      return { kind: 'plane', width: 3, height: 3, widthSegments: 1, heightSegments: 1 };
  }
}

function Vec3Editor({
  label,
  value,
  step = 0.1,
  disabled,
  onChange,
  kfPrefix,
  keyframeProps,
}: {
  label: string;
  value: Vec3;
  step?: number;
  disabled?: boolean;
  onChange: (next: Vec3) => void;
  kfPrefix?: [Scene3DAnimationProperty, Scene3DAnimationProperty, Scene3DAnimationProperty];
  keyframeProps?: Scene3DInspectorProps['keyframeProps'];
}) {
  const axes = ['X', 'Y', 'Z'] as const;
  return (
    <div className="scene3d-vec3-block">
      <span className="scene3d-vec3-label">{label}</span>
      <div className="scene3d-vec3-grid">
        {axes.map((axis, idx) => (
          <div key={axis} className="scene3d-vec3-cell">
            <span className={`scene3d-axis scene3d-axis-${axis.toLowerCase()}`}>{axis}</span>
            <input
              type="number"
              step={step}
              disabled={disabled}
              value={value[idx]}
              onChange={(e) => {
                const next: Vec3 = [value[0], value[1], value[2]];
                next[idx] = Number(e.target.value) || 0;
                onChange(next);
              }}
            />
            {kfPrefix && keyframeProps && (
              <PropertyKeyframeButton
                label={`${label} ${axis}`}
                timeLabel={keyframeProps.timeLabel}
                animated={keyframeProps.isAnimated(kfPrefix[idx]!)}
                keyed={keyframeProps.isKeyed(kfPrefix[idx]!)}
                disabled={disabled}
                onToggle={() => keyframeProps.onToggle(kfPrefix[idx]!)}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function Scene3DInspector({
  layerId,
  element,
  assets,
  disabled = false,
  onChange,
  keyframeProps,
}: Scene3DInspectorProps) {
  const addPreparedAsset = useProjectStore((s) => s.addPreparedAsset);
  const activeEditLayerId = useScene3DEditStore((s) => s.activeLayerId);
  const selectedNodeId = useScene3DEditStore((s) => s.selectedNodeId);
  const selectedLightId = useScene3DEditStore((s) => s.selectedLightId);
  const selectedMaterialId = useScene3DEditStore((s) => s.selectedMaterialId);
  const enter3D = useScene3DEditStore((s) => s.enter);
  const exit3D = useScene3DEditStore((s) => s.exit);
  const selectNode = useScene3DEditStore((s) => s.selectNode);
  const selectLight = useScene3DEditStore((s) => s.selectLight);
  const selectMaterial = useScene3DEditStore((s) => s.selectMaterial);

  const linkedFolderName = useExternalAssetStore((s) => s.linkedFolderName);
  const discoveredFolderModels = useExternalAssetStore((s) => s.discoveredFolderModels);
  const externalEntries = useExternalAssetStore((s) => s.entriesByPath);
  const inspectionsByRef = useExternalAssetStore((s) => s.inspectionsByRef);
  const pathByAssetId = useExternalAssetStore((s) => s.pathByAssetId);

  const glbInputRef = useRef<HTMLInputElement>(null);
  const gltfFolderInputRef = useRef<HTMLInputElement>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const isEditing3D = activeEditLayerId === layerId;
  const modelAssets = useMemo(() => assets.filter((asset) => asset.kind === 'model3d'), [assets]);

  const selectedNode = useMemo(
    () => element.nodes.find((n) => n.id === selectedNodeId) ?? element.nodes[0] ?? null,
    [element.nodes, selectedNodeId],
  );
  const selectedLight = useMemo(
    () => element.lights.find((l) => l.id === selectedLightId) ?? null,
    [element.lights, selectedLightId],
  );

  const commit = (patch: Partial<Scene3DElement>, label?: string) => {
    if (label) {
      runDiscreteHistoryStep(() => onChange(patch), label);
    } else {
      onChange(patch);
    }
  };

  const updateNode = (nodeId: string, updater: (node: Scene3DNode) => Scene3DNode) => {
    onChange({
      nodes: element.nodes.map((node) => (node.id === nodeId ? updater(node) : node)),
    });
  };

  const updateLight = (lightId: string, updater: (light: Light3D) => Light3D) => {
    onChange({
      lights: element.lights.map((light) => (light.id === lightId ? updater(light) : light)),
    });
  };

  const handleAddPrimitive = () => {
    const node = createPrimitiveNode3D('box', element.materials[0]?.id ?? null);
    node.name = `Primitive ${element.nodes.length + 1}`;
    commit({ nodes: [...element.nodes, node] }, 'Add 3D primitive');
    selectNode(node.id);
  };

  const handleAddLight = () => {
    const light = createLight3D('point');
    light.name = `Light ${element.lights.length + 1}`;
    commit({ lights: [...element.lights, light] }, 'Add 3D light');
    selectLight(light.id);
  };

  const handleImportGlb = async (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = '';
    if (files.length === 0) return;
    try {
      setStatusMessage(
        `Loading ${files.length === 1 ? files[0]!.name : `${files.length} glTF files`}…`,
      );
      const bundle = await loadExternalGltfBundle(files);
      if (bundle.models.length === 0) {
        setStatusMessage('No .glb or .gltf model files found in the selection.');
        return;
      }
      let firstCreatedNodeId = '';
      runDiscreteHistoryStep(() => {
        const addedNodes = bundle.models.map((model) => {
          const asset = createAsset({
            name: model.fileName,
            kind: 'model3d',
            dataUri: '',
            sourcePath: model.sourcePath,
            packagePath: model.sourcePath,
            mimeType: model.mimeType,
            originalFileName: model.fileName,
            byteSize: model.byteSize,
          });
          const assetId = addPreparedAsset(asset);
          useExternalAssetStore.getState().bindAssetIdToPath(assetId, model.sourcePath);
          const firstClip = model.inspection?.clips[0]?.name ?? null;
          const node = createModelNode3D(
            model.fileName.replace(/\.[^.]+$/, '') || '3D Model',
            `asset:${assetId}`,
          );
          if (firstClip && node.animation) node.animation.clipName = firstClip;
          return { node, bounds: model.inspection?.bounds };
        });
        firstCreatedNodeId = addedNodes[0]?.node.id ?? '';
        const shouldAutoFrame = element.nodes.length === 0;
        const firstBounds = addedNodes.find((a) => a.bounds)?.bounds;
        const nextCamera =
          shouldAutoFrame &&
          firstBounds &&
          (firstBounds.min[0] !== firstBounds.max[0] ||
            firstBounds.min[1] !== firstBounds.max[1] ||
            firstBounds.min[2] !== firstBounds.max[2])
            ? fitCameraToBounds3D(firstBounds, element.camera)
            : undefined;
        onChange({
          nodes: [...element.nodes, ...addedNodes.map((a) => a.node)],
          ...(nextCamera ? { camera: nextCamera } : {}),
        });
      }, 'Add 3D model');
      if (firstCreatedNodeId) selectNode(firstCreatedNodeId);
      if (bundle.missingCompanions.length > 0) {
        const firstMissing = bundle.missingCompanions[0]!;
        setStatusMessage(
          `Referenced ${firstMissing.modelPath}, but missing companion(s): ${firstMissing.missing.slice(0, 3).join(', ')}. Use "+ glTF Folder" or "Link Folder…".`,
        );
      } else {
        setStatusMessage(
          `Referenced ${bundle.models.map((m) => m.sourcePath).join(', ')}${bundle.companionCount > 0 ? ` (+${bundle.companionCount} companions)` : ''} (not embedded in .ogs).`,
        );
      }
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const handleLinkFolder = async () => {
    try {
      const folder = await pickAndLinkProjectAssetsFolder();
      if (!folder) return;
      const hydrated = await hydrateProjectExternalAssets(assets);
      const discovered = useExternalAssetStore.getState().discoveredFolderModels.length;
      setStatusMessage(
        `Linked "${folder}" (${discovered} glTF/GLB found, ${hydrated} referenced asset${hydrated === 1 ? '' : 's'} ready).`,
      );
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : String(err));
    }
  };

  const resolveModelSourcePath = (node: Scene3DModelNode): string => {
    const src = node.src?.trim() ?? '';
    if (!src) return '';
    const id = assetIdFromReference(src);
    if (id) {
      return pathByAssetId[id] ?? assets.find((a) => a.id === id)?.sourcePath ?? '';
    }
    return normalizeExternalSourcePath(src);
  };

  const resolveModelInspection = (node: Scene3DModelNode) => {
    const src = node.src?.trim() ?? '';
    if (!src) return undefined;
    if (inspectionsByRef[src]) return inspectionsByRef[src];
    const id = assetIdFromReference(src);
    if (id) {
      const p = pathByAssetId[id];
      if (p && externalEntries[p]?.inspection) return externalEntries[p]!.inspection;
      const asset = assets.find((a) => a.id === id);
      if (asset?.sourcePath) {
        const norm = normalizeExternalSourcePath(asset.sourcePath);
        if (externalEntries[norm]?.inspection) return externalEntries[norm]!.inspection;
        if (inspectionsByRef[norm]) return inspectionsByRef[norm];
      }
    }
    const norm = normalizeExternalSourcePath(src);
    return externalEntries[norm]?.inspection ?? inspectionsByRef[norm];
  };

  return (
    <div className="scene3d-inspector">
      <input
        ref={glbInputRef}
        type="file"
        multiple
        accept=".glb,.gltf,.bin,.png,.jpg,.jpeg,.webp,.avif,.ktx2,model/gltf-binary,model/gltf+json"
        style={{ display: 'none' }}
        onChange={(e) => void handleImportGlb(e)}
      />
      <input
        ref={gltfFolderInputRef}
        type="file"
        multiple
        {...({ webkitdirectory: '', directory: '' } as Record<string, string>)}
        style={{ display: 'none' }}
        onChange={(e) => void handleImportGlb(e)}
      />

      <div className="scene3d-action-bar">
        <button
          type="button"
          className={`scene3d-primary-btn${isEditing3D ? ' is-active' : ''}`}
          disabled={disabled}
          onClick={() => (isEditing3D ? exit3D() : enter3D(layerId, selectedNode?.id ?? null))}
        >
          {isEditing3D ? 'Exit 3D Viewport' : 'Edit 3D on Stage'}
        </button>
        <button
          type="button"
          className="scene3d-secondary-btn"
          title="Link local project folder to load folder-referenced models/textures without bundling into .ogs"
          onClick={handleLinkFolder}
        >
          {linkedFolderName ? `Folder: ${linkedFolderName}` : 'Link Folder…'}
        </button>
      </div>

      {statusMessage && (
        <div className="scene3d-status-note" role="status">
          {statusMessage}
        </div>
      )}

      <CollapsibleSection sectionId="scene3d-hierarchy" title="3D Scene Hierarchy" defaultOpen>
        <div className="scene3d-quick-add">
          <button type="button" disabled={disabled} onClick={handleAddPrimitive}>
            + Primitive
          </button>
          <button type="button" disabled={disabled} onClick={() => glbInputRef.current?.click()}>
            + GLB / glTF
          </button>
          <button
            type="button"
            disabled={disabled}
            title="Import a glTF folder with companion .bin & textures (never embedded in .ogs)"
            onClick={() => gltfFolderInputRef.current?.click()}
          >
            + glTF Folder
          </button>
          <button type="button" disabled={disabled} onClick={handleAddLight}>
            + Light
          </button>
        </div>

        <div className="scene3d-tree" role="list">
          {element.nodes.map((node) => {
            const active = !selectedLight && selectedNode?.id === node.id;
            return (
              <div
                key={node.id}
                role="listitem"
                className={`scene3d-tree-row${active ? ' is-selected' : ''}`}
                onClick={() => selectNode(node.id)}
              >
                <span className="scene3d-tree-badge">
                  {node.kind === 'model' ? 'GLB' : node.kind === 'primitive' ? '3D' : 'GRP'}
                </span>
                <span className="scene3d-tree-name">{node.name}</span>
                <button
                  type="button"
                  title={node.visible ? 'Hide 3D object' : 'Show 3D object'}
                  disabled={disabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    updateNode(node.id, (n) => ({ ...n, visible: !n.visible }));
                  }}
                >
                  {node.visible ? '●' : '○'}
                </button>
                <button
                  type="button"
                  title="Delete 3D object"
                  disabled={disabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    commit(
                      { nodes: element.nodes.filter((n) => n.id !== node.id) },
                      'Delete 3D object',
                    );
                  }}
                >
                  ×
                </button>
              </div>
            );
          })}
          {element.lights.map((light) => {
            const active = selectedLight?.id === light.id;
            return (
              <div
                key={light.id}
                role="listitem"
                className={`scene3d-tree-row${active ? ' is-selected' : ''}`}
                onClick={() => selectLight(light.id)}
              >
                <span className="scene3d-tree-badge is-light">LGT</span>
                <span className="scene3d-tree-name">{light.name}</span>
                <button
                  type="button"
                  title={light.enabled ? 'Disable light' : 'Enable light'}
                  disabled={disabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    updateLight(light.id, (l) => ({ ...l, enabled: !l.enabled }));
                  }}
                >
                  {light.enabled ? '●' : '○'}
                </button>
                <button
                  type="button"
                  title="Delete light"
                  disabled={disabled}
                  onClick={(e) => {
                    e.stopPropagation();
                    commit(
                      { lights: element.lights.filter((l) => l.id !== light.id) },
                      'Delete 3D light',
                    );
                  }}
                >
                  ×
                </button>
              </div>
            );
          })}
        </div>
      </CollapsibleSection>

      {selectedNode && !selectedLight && (
        <CollapsibleSection
          sectionId="scene3d-selected-node"
          title={`Object: ${selectedNode.name}`}
          defaultOpen
        >
          <PropertyRow help="3D object display name." className="inspector-row">
            <span>Name</span>
            <input
              type="text"
              disabled={disabled}
              value={selectedNode.name}
              onChange={(e) => updateNode(selectedNode.id, (n) => ({ ...n, name: e.target.value }))}
            />
          </PropertyRow>

          <Vec3Editor
            label="Position"
            value={selectedNode.transform.position}
            step={0.1}
            disabled={disabled}
            kfPrefix={[
              `nodes.${selectedNode.id}.position.x`,
              `nodes.${selectedNode.id}.position.y`,
              `nodes.${selectedNode.id}.position.z`,
            ]}
            keyframeProps={keyframeProps}
            onChange={(position) =>
              updateNode(selectedNode.id, (n) => ({
                ...n,
                transform: { ...n.transform, position },
              }))
            }
          />
          <Vec3Editor
            label="Rotation (°)"
            value={selectedNode.transform.rotation}
            step={1}
            disabled={disabled}
            kfPrefix={[
              `nodes.${selectedNode.id}.rotation.x`,
              `nodes.${selectedNode.id}.rotation.y`,
              `nodes.${selectedNode.id}.rotation.z`,
            ]}
            keyframeProps={keyframeProps}
            onChange={(rotation) =>
              updateNode(selectedNode.id, (n) => ({
                ...n,
                transform: { ...n.transform, rotation },
              }))
            }
          />
          <Vec3Editor
            label="Scale"
            value={selectedNode.transform.scale}
            step={0.05}
            disabled={disabled}
            kfPrefix={[
              `nodes.${selectedNode.id}.scale.x`,
              `nodes.${selectedNode.id}.scale.y`,
              `nodes.${selectedNode.id}.scale.z`,
            ]}
            keyframeProps={keyframeProps}
            onChange={(scale) =>
              updateNode(selectedNode.id, (n) => ({
                ...n,
                transform: { ...n.transform, scale },
              }))
            }
          />

          {selectedNode.kind !== 'group' && (
            <div className="pbr-toggles-row">
              <label>
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={selectedNode.castShadow}
                  onChange={(e) =>
                    updateNode(selectedNode.id, (n) =>
                      n.kind !== 'group' ? { ...n, castShadow: e.target.checked } : n,
                    )
                  }
                />
                Cast Shadow
              </label>
              <label>
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={selectedNode.receiveShadow}
                  onChange={(e) =>
                    updateNode(selectedNode.id, (n) =>
                      n.kind !== 'group' ? { ...n, receiveShadow: e.target.checked } : n,
                    )
                  }
                />
                Receive Shadow
              </label>
            </div>
          )}

          {selectedNode.kind === 'primitive' && (
            <>
              <PropertyRow help="Procedural 3D primitive mesh shape." className="inspector-row">
                <span>Geometry</span>
                <select
                  disabled={disabled}
                  value={selectedNode.geometry.kind}
                  onChange={(e) => {
                    const nextKind = e.target.value as PrimitiveGeometry3D['kind'];
                    updateNode(selectedNode.id, (n) =>
                      n.kind === 'primitive' ? { ...n, geometry: defaultGeometryFor(nextKind) } : n,
                    );
                  }}
                >
                  {PRIMITIVE_KINDS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </PropertyRow>

              <PropertyRow help="Assigned PBR or TSL shader material." className="inspector-row">
                <span>Material</span>
                <select
                  disabled={disabled}
                  value={selectedNode.materialId ?? ''}
                  onChange={(e) => {
                    const materialId = e.target.value || null;
                    updateNode(selectedNode.id, (n) =>
                      n.kind === 'primitive' ? { ...n, materialId } : n,
                    );
                    if (materialId) selectMaterial(materialId);
                  }}
                >
                  <option value="">Default PBR</option>
                  {element.materials.map((mat) => (
                    <option key={mat.id} value={mat.id}>
                      {mat.name}
                    </option>
                  ))}
                </select>
              </PropertyRow>
            </>
          )}

          {selectedNode.kind === 'model' &&
            (() => {
              const inspection = resolveModelInspection(selectedNode);
              const src = selectedNode.src ?? '';
              const isRef = Boolean(assetIdFromReference(src));
              const anim = selectedNode.animation ?? {
                clipName: null,
                speed: 1,
                loop: true,
                timeOffsetSec: 0,
              };
              const overrides = selectedNode.materialOverrides ?? {};
              return (
                <>
                  <PropertyRow
                    help="Select a folder-referenced 3D model asset from Resources."
                    className="inspector-row"
                  >
                    <span>Model Asset</span>
                    <select
                      disabled={disabled}
                      value={isRef ? src : ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (!val) return;
                        if (val.startsWith('linked:')) {
                          const relPath = val.slice('linked:'.length);
                          setStatusMessage(`Hydrating ${relPath}…`);
                          void hydrateExternalAssetFromLinkedFolder(relPath).then((entry) => {
                            if (!entry) {
                              setStatusMessage(`Could not read "${relPath}" from linked folder.`);
                              return;
                            }
                            runDiscreteHistoryStep(() => {
                              const asset = createAsset({
                                name: entry.fileName,
                                kind: 'model3d',
                                dataUri: '',
                                sourcePath: entry.sourcePath,
                                packagePath: entry.sourcePath,
                                mimeType: entry.mimeType,
                                originalFileName: entry.fileName,
                                byteSize: entry.byteSize,
                              });
                              const assetId = addPreparedAsset(asset);
                              useExternalAssetStore
                                .getState()
                                .bindAssetIdToPath(assetId, entry.sourcePath);
                              const firstClip = entry.inspection?.clips[0]?.name ?? null;
                              updateNode(selectedNode.id, (n) =>
                                n.kind === 'model'
                                  ? {
                                      ...n,
                                      src: `asset:${assetId}`,
                                      ...(firstClip
                                        ? {
                                            animation: {
                                              speed: 1,
                                              loop: true,
                                              timeOffsetSec: 0,
                                              ...n.animation,
                                              clipName: firstClip,
                                            },
                                          }
                                        : {}),
                                    }
                                  : n,
                              );
                            }, 'Assign linked 3D model');
                            setStatusMessage(`Loaded ${entry.sourcePath} from linked folder.`);
                          });
                          return;
                        }
                        updateNode(selectedNode.id, (n) =>
                          n.kind === 'model' ? { ...n, src: val } : n,
                        );
                      }}
                    >
                      <option value="">Relative Path…</option>
                      {modelAssets.map((asset) => (
                        <option key={asset.id} value={`asset:${asset.id}`}>
                          {asset.name} ({asset.sourcePath ?? 'models/'})
                        </option>
                      ))}
                      {discoveredFolderModels.length > 0 && (
                        <optgroup label={`Linked Folder (${linkedFolderName ?? 'Folder'})`}>
                          {discoveredFolderModels.map((relPath) => (
                            <option key={`linked:${relPath}`} value={`linked:${relPath}`}>
                              {relPath}
                            </option>
                          ))}
                        </optgroup>
                      )}
                    </select>
                  </PropertyRow>

                  <PropertyRow
                    help="Relative path to .glb/.gltf file from the project folder (never embedded in .ogs)."
                    className="inspector-row"
                  >
                    <span>Folder Path</span>
                    <input
                      type="text"
                      disabled={disabled}
                      placeholder="models/object.glb"
                      value={isRef ? '' : src}
                      onChange={(e) =>
                        updateNode(selectedNode.id, (n) =>
                          n.kind === 'model' ? { ...n, src: e.target.value.trim() || null } : n,
                        )
                      }
                    />
                  </PropertyRow>

                  {(() => {
                    const sourcePath = resolveModelSourcePath(selectedNode);
                    const missing = sourcePath
                      ? findMissingGltfCompanions(sourcePath, externalEntries)
                      : [];
                    if (missing.length === 0) return null;
                    return (
                      <div className="scene3d-status-note" role="alert">
                        Missing companion file(s): {missing.slice(0, 3).join(', ')}
                        {missing.length > 3 ? ` (+${missing.length - 3} more)` : ''}. Use "+ glTF
                        Folder" or "Link Folder…".
                      </div>
                    );
                  })()}

                  {inspection && (
                    <div className="scene3d-model-meta">
                      <div>
                        {inspection.meshes.length} meshes · {inspection.triangleCount} tris ·{' '}
                        {inspection.clips.length} clips
                        {inspection.textureCount ? ` · ${inspection.textureCount} tex` : ''}
                        {inspection.hasInstancing ? ' · Instanced' : ''}
                        {inspection.hasSkinning ? ' · Skinned' : ''}
                        {inspection.hasMorphTargets ? ' · Morphs' : ''}
                      </div>
                      <button
                        type="button"
                        className="scene3d-secondary-btn"
                        disabled={disabled}
                        style={{ marginTop: 4 }}
                        onClick={() => {
                          const framed = fitCameraToBounds3D(inspection.bounds, element.camera);
                          commit({ camera: framed }, 'Fit camera to 3D model');
                        }}
                      >
                        Fit Camera to Model
                      </button>
                    </div>
                  )}

                  <PropertyRow
                    help="glTF animation clip driven deterministically by the OGraf clock."
                    className="inspector-row"
                  >
                    <span>Anim Clip</span>
                    {inspection && inspection.clips.length > 0 ? (
                      <select
                        disabled={disabled}
                        value={anim.clipName ?? ''}
                        onChange={(e) =>
                          updateNode(selectedNode.id, (n) =>
                            n.kind === 'model'
                              ? { ...n, animation: { ...anim, clipName: e.target.value || null } }
                              : n,
                          )
                        }
                      >
                        <option value="">None</option>
                        {inspection.clips.map((clip) => (
                          <option key={clip.name} value={clip.name}>
                            {clip.name} ({clip.duration.toFixed(2)}s)
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        type="text"
                        disabled={disabled}
                        placeholder="Clip name (optional)"
                        value={anim.clipName ?? ''}
                        onChange={(e) =>
                          updateNode(selectedNode.id, (n) =>
                            n.kind === 'model'
                              ? { ...n, animation: { ...anim, clipName: e.target.value || null } }
                              : n,
                          )
                        }
                      />
                    )}
                  </PropertyRow>

                  <PropertyRow
                    help="Animation playback speed and looping."
                    className="inspector-row"
                  >
                    <span>Clip Speed</span>
                    <div className="pbr-pair-row">
                      <input
                        type="number"
                        step={0.1}
                        disabled={disabled}
                        value={anim.speed}
                        onChange={(e) =>
                          updateNode(selectedNode.id, (n) =>
                            n.kind === 'model'
                              ? {
                                  ...n,
                                  animation: { ...anim, speed: Number(e.target.value) || 0 },
                                }
                              : n,
                          )
                        }
                      />
                      <label className="scene3d-inline-check">
                        <input
                          type="checkbox"
                          disabled={disabled}
                          checked={anim.loop}
                          onChange={(e) =>
                            updateNode(selectedNode.id, (n) =>
                              n.kind === 'model'
                                ? { ...n, animation: { ...anim, loop: e.target.checked } }
                                : n,
                            )
                          }
                        />
                        Loop
                      </label>
                    </div>
                  </PropertyRow>

                  {inspection && inspection.morphTargets.length > 0 && (
                    <>
                      {inspection.morphTargets.slice(0, 8).map((targetName) => {
                        const weight = selectedNode.morphWeights?.[targetName] ?? 0;
                        return (
                          <PropertyRow
                            key={`morph-${targetName}`}
                            help={`glTF morph target "${targetName}" blend weight (0–1).`}
                            className="inspector-row"
                          >
                            <span>Morph {targetName}</span>
                            <input
                              type="range"
                              min={0}
                              max={1}
                              step={0.01}
                              disabled={disabled}
                              value={weight}
                              onChange={(e) =>
                                updateNode(selectedNode.id, (n) =>
                                  n.kind === 'model'
                                    ? {
                                        ...n,
                                        morphWeights: {
                                          ...(n.morphWeights ?? {}),
                                          [targetName]: Number(e.target.value),
                                        },
                                      }
                                    : n,
                                )
                              }
                            />
                          </PropertyRow>
                        );
                      })}
                    </>
                  )}

                  <PropertyRow
                    help="Override all glTF mesh materials with a Studio PBR / TSL material."
                    className="inspector-row"
                  >
                    <span>Override Mat</span>
                    <select
                      disabled={disabled}
                      value={overrides['*'] ?? ''}
                      onChange={(e) => {
                        const matId = e.target.value;
                        updateNode(selectedNode.id, (n) => {
                          if (n.kind !== 'model') return n;
                          const nextOverrides = { ...(n.materialOverrides ?? {}) };
                          if (matId) nextOverrides['*'] = matId;
                          else delete nextOverrides['*'];
                          return { ...n, materialOverrides: nextOverrides };
                        });
                      }}
                    >
                      <option value="">Keep glTF Materials</option>
                      {element.materials.map((mat) => (
                        <option key={mat.id} value={mat.id}>
                          All Meshes → {mat.name}
                        </option>
                      ))}
                    </select>
                  </PropertyRow>
                </>
              );
            })()}
        </CollapsibleSection>
      )}

      {selectedLight && (
        <CollapsibleSection
          sectionId="scene3d-selected-light"
          title={`Light: ${selectedLight.name}`}
          defaultOpen
        >
          <PropertyRow help="3D light source type." className="inspector-row">
            <span>Type</span>
            <select
              disabled={disabled}
              value={selectedLight.kind}
              onChange={(e) =>
                updateLight(selectedLight.id, (l) => ({
                  ...l,
                  kind: e.target.value as Light3DKind,
                }))
              }
            >
              <option value="directional">Directional</option>
              <option value="point">Point</option>
              <option value="spot">Spot</option>
              <option value="hemisphere">Hemisphere</option>
              <option value="ambient">Ambient</option>
            </select>
          </PropertyRow>
          <PropertyRow help="Light color tint." className="inspector-row">
            <span>Color</span>
            <ColorInput
              label="Light Color"
              disabled={disabled}
              value={selectedLight.color}
              onChange={(color) => updateLight(selectedLight.id, (l) => ({ ...l, color }))}
            />
          </PropertyRow>
          <PropertyRow help="Light emission intensity." className="inspector-row">
            <span>Intensity</span>
            <div className="pbr-slider-row">
              <input
                type="range"
                min={0}
                max={10}
                step={0.1}
                disabled={disabled}
                value={selectedLight.intensity}
                onChange={(e) =>
                  updateLight(selectedLight.id, (l) => ({
                    ...l,
                    intensity: Number(e.target.value),
                  }))
                }
              />
              <input
                type="number"
                min={0}
                max={50}
                step={0.1}
                disabled={disabled}
                value={selectedLight.intensity}
                onChange={(e) =>
                  updateLight(selectedLight.id, (l) => ({
                    ...l,
                    intensity: Number(e.target.value),
                  }))
                }
              />
              {keyframeProps && (
                <PropertyKeyframeButton
                  label="Light Intensity"
                  timeLabel={keyframeProps.timeLabel}
                  animated={keyframeProps.isAnimated(`lights.${selectedLight.id}.intensity`)}
                  keyed={keyframeProps.isKeyed(`lights.${selectedLight.id}.intensity`)}
                  disabled={disabled}
                  onToggle={() => keyframeProps.onToggle(`lights.${selectedLight.id}.intensity`)}
                />
              )}
            </div>
          </PropertyRow>
          {selectedLight.kind !== 'ambient' && (
            <Vec3Editor
              label="Position"
              value={selectedLight.position}
              step={0.2}
              disabled={disabled}
              kfPrefix={[
                `lights.${selectedLight.id}.position.x`,
                `lights.${selectedLight.id}.position.y`,
                `lights.${selectedLight.id}.position.z`,
              ]}
              keyframeProps={keyframeProps}
              onChange={(position) => updateLight(selectedLight.id, (l) => ({ ...l, position }))}
            />
          )}
          <div className="pbr-toggles-row">
            <label>
              <input
                type="checkbox"
                disabled={disabled}
                checked={Boolean(selectedLight.castShadow)}
                onChange={(e) =>
                  updateLight(selectedLight.id, (l) => ({ ...l, castShadow: e.target.checked }))
                }
              />
              Cast Shadow
            </label>
          </div>
        </CollapsibleSection>
      )}

      <CollapsibleSection
        sectionId="scene3d-materials"
        title="PBR Materials & TSL Shaders"
        defaultOpen
      >
        <PbrMaterialEditor
          layerId={layerId}
          element={element}
          assets={assets}
          selectedMaterialId={selectedMaterialId}
          onSelectMaterial={selectMaterial}
          onUpdateElement={commit}
          disabled={disabled}
          keyframeProps={keyframeProps}
        />
      </CollapsibleSection>

      <CollapsibleSection sectionId="scene3d-camera" title="Camera" defaultOpen={false}>
        <PropertyRow help="Perspective or orthographic projection." className="inspector-row">
          <span>Projection</span>
          <select
            disabled={disabled}
            value={element.camera.projection}
            onChange={(e) =>
              onChange({
                camera: {
                  ...element.camera,
                  projection: e.target.value as 'perspective' | 'orthographic',
                },
              })
            }
          >
            <option value="perspective">Perspective</option>
            <option value="orthographic">Orthographic</option>
          </select>
        </PropertyRow>
        <Vec3Editor
          label="Position"
          value={element.camera.position}
          step={0.2}
          disabled={disabled}
          kfPrefix={['camera.position.x', 'camera.position.y', 'camera.position.z']}
          keyframeProps={keyframeProps}
          onChange={(position) => onChange({ camera: { ...element.camera, position } })}
        />
        <Vec3Editor
          label="Target"
          value={element.camera.target}
          step={0.2}
          disabled={disabled}
          kfPrefix={['camera.target.x', 'camera.target.y', 'camera.target.z']}
          keyframeProps={keyframeProps}
          onChange={(target) => onChange({ camera: { ...element.camera, target } })}
        />
        <PropertyRow help="Vertical field of view in degrees." className="inspector-row">
          <span>FOV (°)</span>
          <div className="pbr-slider-row">
            <input
              type="range"
              min={10}
              max={120}
              step={1}
              disabled={disabled}
              value={element.camera.fov}
              onChange={(e) =>
                onChange({ camera: { ...element.camera, fov: Number(e.target.value) } })
              }
            />
            <input
              type="number"
              min={10}
              max={120}
              step={1}
              disabled={disabled}
              value={element.camera.fov}
              onChange={(e) =>
                onChange({ camera: { ...element.camera, fov: Number(e.target.value) } })
              }
            />
            {keyframeProps && (
              <PropertyKeyframeButton
                label="Camera FOV"
                timeLabel={keyframeProps.timeLabel}
                animated={keyframeProps.isAnimated('camera.fov')}
                keyed={keyframeProps.isKeyed('camera.fov')}
                disabled={disabled}
                onToggle={() => keyframeProps.onToggle('camera.fov')}
              />
            )}
          </div>
        </PropertyRow>
      </CollapsibleSection>

      <CollapsibleSection
        sectionId="scene3d-render"
        title="Environment & WebGPU Render"
        defaultOpen={false}
      >
        <PropertyRow help="Procedural studio IBL reflection map." className="inspector-row">
          <span>Studio IBL</span>
          <select
            disabled={disabled}
            value={element.environment.preset}
            onChange={(e) =>
              onChange({
                environment: {
                  ...element.environment,
                  preset: e.target.value as Environment3DPreset,
                },
              })
            }
          >
            <option value="studio">Studio</option>
            <option value="softbox">Softbox</option>
            <option value="dramatic">Dramatic</option>
            <option value="none">None</option>
          </select>
        </PropertyRow>
        <PropertyRow help="Strength of IBL reflections and ambient fill." className="inspector-row">
          <span>Env Int.</span>
          <input
            type="number"
            min={0}
            max={5}
            step={0.1}
            disabled={disabled}
            value={element.environment.intensity}
            onChange={(e) =>
              onChange({
                environment: { ...element.environment, intensity: Number(e.target.value) },
              })
            }
          />
        </PropertyRow>
        <PropertyRow help="HDR-to-SDR tone mapping curve." className="inspector-row">
          <span>Tone Map</span>
          <select
            disabled={disabled}
            value={element.renderSettings.toneMapping}
            onChange={(e) =>
              onChange({
                renderSettings: {
                  ...element.renderSettings,
                  toneMapping: e.target.value as ToneMapping3D,
                },
              })
            }
          >
            <option value="aces">ACES Filmic</option>
            <option value="agx">AgX</option>
            <option value="neutral">Neutral</option>
            <option value="none">None</option>
          </select>
        </PropertyRow>
        <PropertyRow help="Output exposure multiplier." className="inspector-row">
          <span>Exposure</span>
          <input
            type="number"
            min={0.1}
            max={4}
            step={0.05}
            disabled={disabled}
            value={element.renderSettings.exposure}
            onChange={(e) =>
              onChange({
                renderSettings: { ...element.renderSettings, exposure: Number(e.target.value) },
              })
            }
          />
        </PropertyRow>
        <PropertyRow help="Backing pixel scale multiplier." className="inspector-row">
          <span>Res Scale</span>
          <select
            disabled={disabled}
            value={element.renderSettings.resolutionScale}
            onChange={(e) =>
              onChange({
                renderSettings: {
                  ...element.renderSettings,
                  resolutionScale: Number(e.target.value),
                },
              })
            }
          >
            <option value={0.5}>0.5×</option>
            <option value={1}>1×</option>
            <option value={1.5}>1.5×</option>
            <option value={2}>2×</option>
          </select>
        </PropertyRow>
        <div className="pbr-toggles-row">
          <label>
            <input
              type="checkbox"
              disabled={disabled}
              checked={element.renderSettings.shadows}
              onChange={(e) =>
                onChange({
                  renderSettings: { ...element.renderSettings, shadows: e.target.checked },
                })
              }
            />
            Shadows
          </label>
          <label>
            <input
              type="checkbox"
              disabled={disabled}
              checked={Boolean(element.renderSettings.forceWebGLFallback)}
              onChange={(e) =>
                onChange({
                  renderSettings: {
                    ...element.renderSettings,
                    forceWebGLFallback: e.target.checked,
                  },
                })
              }
            />
            Force WebGL2
          </label>
        </div>
      </CollapsibleSection>
    </div>
  );
}
