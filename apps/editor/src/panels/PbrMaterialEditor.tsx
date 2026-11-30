import { useMemo } from 'react';
import {
  PBR_MATERIAL_PRESETS,
  createDefaultTslGraph,
  createMaterial3D,
  type Asset,
  type Material3D,
  type Material3DAlphaMode,
  type PbrMaterialSettings,
  type Scene3DAnimationProperty,
  type Scene3DElement,
  type TSLParameterValue,
} from '@ograf-editor/scene-model';
import { CollapsibleSection } from '../components/CollapsibleSection';
import { ColorInput } from '../components/ColorInput';
import { PropertyKeyframeButton } from '../components/PropertyKeyframeButton';
import { PropertyRow } from '../components/PropertyRow';
import { runDiscreteHistoryStep } from '../state/historyStore';
import { useMaterialGraphDialogStore } from '../state/materialGraphDialogStore';
import { useProjectStore } from '../state/projectStore';
import './PbrMaterialEditor.css';

interface PbrMaterialEditorProps {
  layerId: string;
  element: Scene3DElement;
  assets: readonly Asset[];
  selectedMaterialId: string | null;
  onSelectMaterial: (id: string) => void;
  onUpdateElement: (patch: Partial<Scene3DElement>, label?: string) => void;
  disabled?: boolean;
  keyframeProps?: {
    timeLabel: string;
    isAnimated: (prop: Scene3DAnimationProperty) => boolean;
    isKeyed: (prop: Scene3DAnimationProperty) => boolean;
    onToggle: (prop: Scene3DAnimationProperty) => void;
  };
}

function TextureMapSelect({
  label,
  value,
  imageAssets,
  disabled,
  onChange,
}: {
  label: string;
  value: string | null | undefined;
  imageAssets: readonly Asset[];
  disabled?: boolean;
  onChange: (next: string | null) => void;
}) {
  const str = value ?? '';
  const isAsset = str.startsWith('asset:');
  return (
    <div className="pbr-map-row">
      <span className="pbr-map-label">{label}</span>
      <select
        aria-label={`${label} texture asset`}
        disabled={disabled}
        value={isAsset ? str : ''}
        onChange={(e) => onChange(e.target.value || null)}
      >
        <option value="">None / Path</option>
        {imageAssets.map((asset) => (
          <option key={asset.id} value={`asset:${asset.id}`}>
            {asset.name}
          </option>
        ))}
      </select>
      <input
        type="text"
        aria-label={`${label} relative texture path`}
        placeholder="textures/map.png"
        disabled={disabled}
        value={isAsset ? '' : str}
        onChange={(e) => onChange(e.target.value.trim() || null)}
      />
    </div>
  );
}

export function PbrMaterialEditor({
  layerId,
  element,
  assets,
  selectedMaterialId,
  onSelectMaterial,
  onUpdateElement,
  disabled = false,
  keyframeProps,
}: PbrMaterialEditorProps) {
  const upsertMaterial3DResource = useProjectStore((s) => s.upsertMaterial3DResource);
  const openGraph = useMaterialGraphDialogStore((s) => s.openForLayerMaterial);

  const materials = element.materials;
  const activeMaterial: Material3D | undefined =
    materials.find((m) => m.id === selectedMaterialId) ?? materials[0];

  const imageAssets = useMemo(() => assets.filter((asset) => asset.kind === 'image'), [assets]);

  const patchMaterial = (updater: (mat: Material3D) => Material3D, label = 'Edit 3D material') => {
    if (!activeMaterial) return;
    const nextMaterials = materials.map((m) => (m.id === activeMaterial.id ? updater(m) : m));
    onUpdateElement({ materials: nextMaterials }, label);
  };

  const patchPbr = (patch: Partial<PbrMaterialSettings>, label = 'Edit PBR material') => {
    patchMaterial((m) => ({ ...m, pbr: { ...m.pbr, ...patch } }), label);
  };

  const handleAddMaterial = () => {
    const created = createMaterial3D({
      name: `Material ${materials.length + 1}`,
    });
    onUpdateElement({ materials: [...materials, created] }, 'Add 3D material');
    onSelectMaterial(created.id);
  };

  const handleDuplicateMaterial = () => {
    if (!activeMaterial) return;
    const { id: _ignored, ...rest } = structuredClone(activeMaterial);
    const copy = createMaterial3D({
      ...rest,
      name: `${activeMaterial.name} Copy`,
    });
    onUpdateElement({ materials: [...materials, copy] }, 'Duplicate 3D material');
    onSelectMaterial(copy.id);
  };

  const handleDeleteMaterial = () => {
    if (!activeMaterial || materials.length <= 1) return;
    const remaining = materials.filter((m) => m.id !== activeMaterial.id);
    const fallbackId = remaining[0]?.id ?? null;
    const nodes = element.nodes.map((node) => {
      if (node.kind === 'primitive' && node.materialId === activeMaterial.id) {
        return { ...node, materialId: fallbackId };
      }
      return node;
    });
    onUpdateElement({ materials: remaining, nodes }, 'Remove 3D material');
    if (fallbackId) onSelectMaterial(fallbackId);
  };

  const handleSaveToLibrary = () => {
    if (!activeMaterial) return;
    runDiscreteHistoryStep(() => {
      upsertMaterial3DResource({
        id: activeMaterial.id,
        material: structuredClone(activeMaterial),
      });
    }, 'Save 3D material to project library');
  };

  const handleOpenGraph = () => {
    if (!activeMaterial) return;
    if (!activeMaterial.graph) {
      const graph = createDefaultTslGraph();
      patchMaterial((m) => ({ ...m, kind: 'tsl-graph', graph }), 'Initialize TSL shader graph');
    }
    openGraph(layerId, activeMaterial.id);
  };

  const renderKf = (prop: Scene3DAnimationProperty, label: string) => {
    if (!keyframeProps) return null;
    return (
      <PropertyKeyframeButton
        label={label}
        timeLabel={keyframeProps.timeLabel}
        animated={keyframeProps.isAnimated(prop)}
        keyed={keyframeProps.isKeyed(prop)}
        disabled={disabled}
        onToggle={() => keyframeProps.onToggle(prop)}
      />
    );
  };

  if (!activeMaterial) {
    return (
      <div className="pbr-editor-empty">
        <p>No materials in this 3D scene.</p>
        <button type="button" disabled={disabled} onClick={handleAddMaterial}>
          + Add PBR Material
        </button>
      </div>
    );
  }

  const pbr = activeMaterial.pbr;
  const matId = activeMaterial.id;

  const updateParamValue = (paramId: string, value: TSLParameterValue) => {
    patchMaterial((m) => {
      if (!m.graph) return m;
      return {
        ...m,
        graph: {
          ...m.graph,
          parameters: m.graph.parameters.map((p) =>
            p.id === paramId ? { ...p, value, defaultValue: value } : p,
          ),
        },
      };
    }, 'Edit TSL shader parameter');
  };

  return (
    <div className="pbr-editor">
      <div className="pbr-material-bar">
        <select
          aria-label="Active 3D material"
          disabled={disabled}
          value={activeMaterial.id}
          onChange={(e) => onSelectMaterial(e.target.value)}
        >
          {materials.map((mat) => (
            <option key={mat.id} value={mat.id}>
              {mat.name}
            </option>
          ))}
        </select>
        <button
          type="button"
          title="New PBR material"
          disabled={disabled}
          onClick={handleAddMaterial}
        >
          +
        </button>
        <button
          type="button"
          title="Duplicate material"
          disabled={disabled}
          onClick={handleDuplicateMaterial}
        >
          Dup
        </button>
        <button
          type="button"
          title="Save to project 3D Materials library"
          disabled={disabled}
          onClick={handleSaveToLibrary}
        >
          Lib
        </button>
        <button
          type="button"
          title="Delete material"
          disabled={disabled || materials.length <= 1}
          onClick={handleDeleteMaterial}
        >
          ×
        </button>
      </div>

      <PropertyRow help="Material name inside this 3D scene." className="inspector-row">
        <span>Name</span>
        <input
          type="text"
          disabled={disabled}
          value={activeMaterial.name}
          onChange={(e) => patchMaterial((m) => ({ ...m, name: e.target.value }))}
        />
      </PropertyRow>

      <div className="pbr-presets-grid" role="group" aria-label="PBR material presets">
        {PBR_MATERIAL_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            className="pbr-preset-chip"
            disabled={disabled}
            title={preset.description}
            onClick={() =>
              patchMaterial(
                (m) => ({
                  ...m,
                  pbr: { ...m.pbr, ...preset.pbr },
                  ...(preset.alphaMode ? { alphaMode: preset.alphaMode } : {}),
                  ...(preset.doubleSided !== undefined ? { doubleSided: preset.doubleSided } : {}),
                }),
                `Apply ${preset.name} preset`,
              )
            }
          >
            <span
              className="pbr-preset-swatch"
              style={{
                background:
                  preset.pbr.emissiveIntensity && preset.pbr.emissiveIntensity > 0
                    ? (preset.pbr.emissiveColor ?? preset.pbr.baseColor ?? '#38bdf8')
                    : (preset.pbr.baseColor ?? '#cbd5e1'),
              }}
            />
            <span>{preset.name}</span>
          </button>
        ))}
      </div>

      <PropertyRow help="Physically-based base albedo color." className="inspector-row">
        <span>Base Color</span>
        <ColorInput
          label="Base Color"
          disabled={disabled}
          value={pbr.baseColor}
          onChange={(baseColor) => patchPbr({ baseColor })}
        />
      </PropertyRow>

      <PropertyRow
        help="0 is dielectric (plastic/glass), 1 is bare metal."
        className="inspector-row"
      >
        <span>Metalness</span>
        <div className="pbr-slider-row">
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            disabled={disabled}
            value={pbr.metalness}
            onChange={(e) => patchPbr({ metalness: Number(e.target.value) })}
          />
          <input
            type="number"
            min={0}
            max={1}
            step={0.01}
            disabled={disabled}
            value={pbr.metalness}
            onChange={(e) => patchPbr({ metalness: Number(e.target.value) })}
          />
          {renderKf(`materials.${matId}.pbr.metalness`, 'Metalness')}
        </div>
      </PropertyRow>

      <PropertyRow help="0 is mirror smooth, 1 is completely matte." className="inspector-row">
        <span>Roughness</span>
        <div className="pbr-slider-row">
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            disabled={disabled}
            value={pbr.roughness}
            onChange={(e) => patchPbr({ roughness: Number(e.target.value) })}
          />
          <input
            type="number"
            min={0}
            max={1}
            step={0.01}
            disabled={disabled}
            value={pbr.roughness}
            onChange={(e) => patchPbr({ roughness: Number(e.target.value) })}
          />
          {renderKf(`materials.${matId}.pbr.roughness`, 'Roughness')}
        </div>
      </PropertyRow>

      <PropertyRow help="Self-lit emissive color." className="inspector-row">
        <span>Emissive</span>
        <ColorInput
          label="Emissive Color"
          disabled={disabled}
          value={pbr.emissiveColor}
          onChange={(emissiveColor) => patchPbr({ emissiveColor })}
        />
      </PropertyRow>

      <PropertyRow help="Intensity multiplier for self-lit emission." className="inspector-row">
        <span>Emissive Int.</span>
        <div className="pbr-slider-row">
          <input
            type="range"
            min={0}
            max={5}
            step={0.05}
            disabled={disabled}
            value={pbr.emissiveIntensity}
            onChange={(e) => patchPbr({ emissiveIntensity: Number(e.target.value) })}
          />
          <input
            type="number"
            min={0}
            max={20}
            step={0.05}
            disabled={disabled}
            value={pbr.emissiveIntensity}
            onChange={(e) => patchPbr({ emissiveIntensity: Number(e.target.value) })}
          />
          {renderKf(`materials.${matId}.pbr.emissiveIntensity`, 'Emissive Intensity')}
        </div>
      </PropertyRow>

      <PropertyRow
        help="Surface opacity (use Transparent Blend alpha mode for translucency)."
        className="inspector-row"
      >
        <span>Opacity</span>
        <div className="pbr-slider-row">
          <input
            type="range"
            min={0}
            max={1}
            step={0.01}
            disabled={disabled}
            value={pbr.opacity}
            onChange={(e) => patchPbr({ opacity: Number(e.target.value) })}
          />
          <input
            type="number"
            min={0}
            max={1}
            step={0.01}
            disabled={disabled}
            value={pbr.opacity}
            onChange={(e) => patchPbr({ opacity: Number(e.target.value) })}
          />
          {renderKf(`materials.${matId}.pbr.opacity`, 'Material Opacity')}
        </div>
      </PropertyRow>

      <PropertyRow
        help="Alpha blending mode for transparent or cutout materials."
        className="inspector-row"
      >
        <span>Alpha Mode</span>
        <select
          disabled={disabled}
          value={activeMaterial.alphaMode}
          onChange={(e) =>
            patchMaterial((m) => ({ ...m, alphaMode: e.target.value as Material3DAlphaMode }))
          }
        >
          <option value="opaque">Opaque</option>
          <option value="blend">Transparent Blend</option>
          <option value="mask">Alpha Cutout</option>
        </select>
      </PropertyRow>

      <div className="pbr-toggles-row">
        <label>
          <input
            type="checkbox"
            disabled={disabled}
            checked={activeMaterial.doubleSided}
            onChange={(e) => patchMaterial((m) => ({ ...m, doubleSided: e.target.checked }))}
          />
          Double Sided
        </label>
        <label>
          <input
            type="checkbox"
            disabled={disabled}
            checked={activeMaterial.kind === 'tsl-graph'}
            onChange={(e) => {
              const useGraph = e.target.checked;
              patchMaterial((m) => ({
                ...m,
                kind: useGraph ? 'tsl-graph' : 'pbr',
                ...(useGraph && !m.graph ? { graph: createDefaultTslGraph() } : {}),
              }));
            }}
          />
          Use TSL Graph
        </label>
      </div>

      <CollapsibleSection
        sectionId="scene3d-pbr-physical"
        title="Physical Coat, Glass & Sheen"
        defaultOpen={false}
      >
        <PropertyRow
          help="Clear glossy automotive/acrylic lacquer layer."
          className="inspector-row"
        >
          <span>Clearcoat</span>
          <div className="pbr-slider-row">
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              disabled={disabled}
              value={pbr.clearcoat}
              onChange={(e) => patchPbr({ clearcoat: Number(e.target.value) })}
            />
            <input
              type="number"
              min={0}
              max={1}
              step={0.01}
              disabled={disabled}
              value={pbr.clearcoat}
              onChange={(e) => patchPbr({ clearcoat: Number(e.target.value) })}
            />
            {renderKf(`materials.${matId}.pbr.clearcoat`, 'Clearcoat')}
          </div>
        </PropertyRow>
        <PropertyRow help="Roughness of the clearcoat layer." className="inspector-row">
          <span>Coat Rough.</span>
          <div className="pbr-slider-row">
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              disabled={disabled}
              value={pbr.clearcoatRoughness}
              onChange={(e) => patchPbr({ clearcoatRoughness: Number(e.target.value) })}
            />
            <input
              type="number"
              min={0}
              max={1}
              step={0.01}
              disabled={disabled}
              value={pbr.clearcoatRoughness}
              onChange={(e) => patchPbr({ clearcoatRoughness: Number(e.target.value) })}
            />
          </div>
        </PropertyRow>
        <PropertyRow help="Physical glass/acrylic light transmission." className="inspector-row">
          <span>Transmission</span>
          <div className="pbr-slider-row">
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              disabled={disabled}
              value={pbr.transmission}
              onChange={(e) => patchPbr({ transmission: Number(e.target.value) })}
            />
            <input
              type="number"
              min={0}
              max={1}
              step={0.01}
              disabled={disabled}
              value={pbr.transmission}
              onChange={(e) => patchPbr({ transmission: Number(e.target.value) })}
            />
            {renderKf(`materials.${matId}.pbr.transmission`, 'Transmission')}
          </div>
        </PropertyRow>
        <PropertyRow help="Index of refraction and glass thickness." className="inspector-row">
          <span>IOR / Thick.</span>
          <div className="pbr-pair-row">
            <input
              type="number"
              min={1}
              max={2.5}
              step={0.01}
              disabled={disabled}
              value={pbr.ior}
              title="Index of Refraction"
              onChange={(e) => patchPbr({ ior: Number(e.target.value) })}
            />
            <input
              type="number"
              min={0}
              max={10}
              step={0.05}
              disabled={disabled}
              value={pbr.thickness}
              title="Transmission Thickness"
              onChange={(e) => patchPbr({ thickness: Number(e.target.value) })}
            />
          </div>
        </PropertyRow>
        <PropertyRow help="Velvet/fabric grazing-angle sheen." className="inspector-row">
          <span>Sheen</span>
          <div className="pbr-slider-row">
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              disabled={disabled}
              value={pbr.sheen}
              onChange={(e) => patchPbr({ sheen: Number(e.target.value) })}
            />
            <ColorInput
              label="Sheen Color"
              disabled={disabled}
              value={pbr.sheenColor}
              onChange={(sheenColor) => patchPbr({ sheenColor })}
            />
          </div>
        </PropertyRow>
        <PropertyRow help="Thin-film pearlescent iridescence and IOR." className="inspector-row">
          <span>Iridescence</span>
          <div className="pbr-slider-row">
            <input
              type="range"
              min={0}
              max={1}
              step={0.01}
              disabled={disabled}
              value={pbr.iridescence}
              onChange={(e) => patchPbr({ iridescence: Number(e.target.value) })}
            />
            <input
              type="number"
              min={1}
              max={2.4}
              step={0.05}
              disabled={disabled}
              value={pbr.iridescenceIOR}
              title="Iridescence IOR"
              onChange={(e) => patchPbr({ iridescenceIOR: Number(e.target.value) })}
            />
          </div>
        </PropertyRow>
      </CollapsibleSection>

      <CollapsibleSection
        sectionId="scene3d-pbr-textures"
        title="PBR Texture Maps (Folder / Asset)"
        defaultOpen={false}
      >
        <TextureMapSelect
          label="Base Map"
          value={pbr.baseColorMap}
          imageAssets={imageAssets}
          disabled={disabled}
          onChange={(baseColorMap) => patchPbr({ baseColorMap })}
        />
        <TextureMapSelect
          label="Normal Map"
          value={pbr.normalMap}
          imageAssets={imageAssets}
          disabled={disabled}
          onChange={(normalMap) => patchPbr({ normalMap })}
        />
        <PropertyRow help="Strength of tangent-space normal map." className="inspector-row">
          <span>Normal Scale</span>
          <input
            type="number"
            min={0}
            max={4}
            step={0.1}
            disabled={disabled}
            value={pbr.normalScale}
            onChange={(e) => patchPbr({ normalScale: Number(e.target.value) })}
          />
        </PropertyRow>
        <TextureMapSelect
          label="Roughness"
          value={pbr.roughnessMap}
          imageAssets={imageAssets}
          disabled={disabled}
          onChange={(roughnessMap) => patchPbr({ roughnessMap })}
        />
        <TextureMapSelect
          label="Metalness"
          value={pbr.metalnessMap}
          imageAssets={imageAssets}
          disabled={disabled}
          onChange={(metalnessMap) => patchPbr({ metalnessMap })}
        />
        <TextureMapSelect
          label="AO Map"
          value={pbr.aoMap}
          imageAssets={imageAssets}
          disabled={disabled}
          onChange={(aoMap) => patchPbr({ aoMap })}
        />
        <TextureMapSelect
          label="Emissive"
          value={pbr.emissiveMap}
          imageAssets={imageAssets}
          disabled={disabled}
          onChange={(emissiveMap) => patchPbr({ emissiveMap })}
        />
      </CollapsibleSection>

      <div className="pbr-tsl-card">
        <div className="pbr-tsl-header">
          <strong>TSL Shader Node Graph</strong>
          <span className="pbr-tsl-meta">
            {activeMaterial.kind === 'tsl-graph' && activeMaterial.graph
              ? `${activeMaterial.graph.nodes.length} nodes · ${activeMaterial.graph.edges.length} wires`
              : 'Standard PBR'}
          </span>
        </div>
        <button
          type="button"
          className="pbr-open-graph-btn"
          disabled={disabled}
          onClick={handleOpenGraph}
        >
          Open TSL Shader Graph Editor…
        </button>
        {activeMaterial.kind === 'tsl-graph' &&
          activeMaterial.graph &&
          activeMaterial.graph.parameters.length > 0 && (
            <div className="pbr-tsl-params">
              {activeMaterial.graph.parameters.map((param) => {
                const currentVal = param.value ?? param.defaultValue;
                return (
                  <PropertyRow
                    key={param.id}
                    help={`TSL uniform parameter "${param.name}" (${param.valueType}).`}
                    className="inspector-row"
                  >
                    <span>{param.name}</span>
                    {param.valueType === 'color' && typeof currentVal === 'string' ? (
                      <ColorInput
                        label={param.name}
                        disabled={disabled}
                        value={currentVal}
                        onChange={(val) => updateParamValue(param.id, val)}
                      />
                    ) : (param.valueType === 'float' || param.valueType === 'int') &&
                      typeof currentVal === 'number' ? (
                      <div className="pbr-slider-row">
                        <input
                          type="range"
                          min={param.min ?? 0}
                          max={param.max ?? 10}
                          step={param.step ?? 0.05}
                          disabled={disabled}
                          value={currentVal}
                          onChange={(e) => updateParamValue(param.id, Number(e.target.value))}
                        />
                        <input
                          type="number"
                          step={param.step ?? 0.05}
                          disabled={disabled}
                          value={currentVal}
                          onChange={(e) => updateParamValue(param.id, Number(e.target.value))}
                        />
                        {renderKf(`materials.${matId}.params.${param.name}`, param.name)}
                      </div>
                    ) : (
                      <input
                        type="text"
                        disabled={disabled}
                        value={JSON.stringify(currentVal)}
                        onChange={(e) => {
                          try {
                            updateParamValue(
                              param.id,
                              JSON.parse(e.target.value) as TSLParameterValue,
                            );
                          } catch {
                            // Wait for valid JSON value.
                          }
                        }}
                      />
                    )}
                  </PropertyRow>
                );
              })}
            </div>
          )}
      </div>
    </div>
  );
}
