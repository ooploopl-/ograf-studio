import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import {
  TSL_GRAPH_TEMPLATES,
  TSL_NODE_CATALOG,
  createDefaultTslGraph,
  validateTslShaderGraph,
  type Asset,
  type Material3D,
  type TSLGraphEdge,
  type TSLGraphNode,
  type TSLGraphParameter,
  type TSLNodeDefinition,
  type TSLNodeKind,
  type TSLParameterValue,
  type TSLParameterValueType,
  type TSLShaderGraph,
  type TSLValueType,
} from '@ograf-editor/scene-model';
import {
  createMaterialPreviewRenderer,
  type MaterialPreviewController,
} from '@ograf-editor/three-runtime';
import { resolveEditorScene3DAssetUrl } from '../state/externalAssetStore';
import { ColorInput } from '../components/ColorInput';
import './TslMaterialGraphEditor.css';

interface TslMaterialGraphEditorProps {
  material: Material3D;
  assets: readonly Asset[];
  onChange: (nextMaterial: Material3D) => void;
  onClose?: () => void;
}

const SOCKET_COLORS: Record<TSLValueType, string> = {
  float: '#6adbd4',
  int: '#6adbd4',
  bool: '#f2d15d',
  vec2: '#58d68d',
  vec3: '#5bc0eb',
  vec4: '#b388eb',
  color: '#ffd166',
  texture: '#ff8a65',
};

const CATEGORY_ORDER: Array<{ id: TSLNodeDefinition['category']; label: string }> = [
  { id: 'Input', label: 'Inputs' },
  { id: 'Math', label: 'Math' },
  { id: 'Vector', label: 'Vector' },
  { id: 'Procedural', label: 'Procedural & Noise' },
  { id: 'Color', label: 'Color' },
  { id: 'Output', label: 'Output' },
];

const NODE_WIDTH = 186;
const HEADER_HEIGHT = 28;
const SOCKET_ROW_HEIGHT = 22;

function getSocketPosition(
  node: TSLGraphNode,
  side: 'input' | 'output',
  socketId: string,
): { x: number; y: number } {
  const spec = TSL_NODE_CATALOG[node.kind];
  const list = side === 'input' ? spec.inputs : spec.outputs;
  const idx = Math.max(
    0,
    list.findIndex((s) => s.id === socketId),
  );
  return {
    x: side === 'input' ? node.x : node.x + NODE_WIDTH,
    y: node.y + HEADER_HEIGHT + 12 + idx * SOCKET_ROW_HEIGHT,
  };
}

function bezierPath(x1: number, y1: number, x2: number, y2: number): string {
  const dx = Math.max(40, Math.abs(x2 - x1) * 0.55);
  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

export function TslMaterialGraphEditor({
  material,
  assets,
  onChange,
  onClose,
}: TslMaterialGraphEditorProps) {
  const graph: TSLShaderGraph = useMemo(
    () => material.graph ?? createDefaultTslGraph(),
    [material.graph],
  );

  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [pan, setPan] = useState({ x: 32, y: 28 });
  const [zoom, setZoom] = useState(1);
  const [previewShape, setPreviewShape] = useState<'sphere' | 'box' | 'torus'>('sphere');
  const [previewPlaying, setPreviewPlaying] = useState(true);
  const [backend, setBackend] = useState<'webgpu' | 'webgl2' | null>(null);
  const [wireDraft, setWireDraft] = useState<{
    fromNodeId: string;
    fromSocket: string;
    x: number;
    y: number;
  } | null>(null);

  const canvasWrapRef = useRef<HTMLDivElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);
  const previewControllerRef = useRef<MaterialPreviewController | null>(null);
  const orbitStateRef = useRef({ azimuth: 0.55, polar: 1.15, dragging: false, lastX: 0, lastY: 0 });
  const nodeDragRef = useRef<{
    nodeId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);
  const panDragRef = useRef<{
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const validationErrors = useMemo(() => validateTslShaderGraph(graph), [graph]);

  const updateGraph = useCallback(
    (updater: (current: TSLShaderGraph) => TSLShaderGraph) => {
      const nextGraph = updater(graph);
      onChange({ ...material, kind: 'tsl-graph', graph: nextGraph });
    },
    [graph, material, onChange],
  );

  // Mount live Three.js WebGPU Material Preview canvas.
  useEffect(() => {
    const canvas = previewCanvasRef.current;
    if (!canvas) return;
    const controller = createMaterialPreviewRenderer(canvas, material, (ref) =>
      resolveEditorScene3DAssetUrl(ref, assets),
    );
    previewControllerRef.current = controller;
    void controller.ready().then(() => {
      setBackend(controller.backend);
    });
    return () => {
      controller.dispose();
      previewControllerRef.current = null;
    };
    // Only recreate preview renderer on mount; updates go through updateMaterial().
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    previewControllerRef.current?.updateMaterial(material);
  }, [material]);

  useEffect(() => {
    previewControllerRef.current?.setShape(previewShape);
  }, [previewShape]);

  useEffect(() => {
    if (!previewPlaying) return;
    let rafId = 0;
    const start = performance.now();
    const loop = (now: number) => {
      previewControllerRef.current?.setTime((now - start) / 1000);
      rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(rafId);
  }, [previewPlaying]);

  const clientToGraphPoint = useCallback(
    (clientX: number, clientY: number) => {
      const rect = canvasWrapRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - pan.x) / zoom,
        y: (clientY - rect.top - pan.y) / zoom,
      };
    },
    [pan, zoom],
  );

  const handleAddNode = (kind: TSLNodeKind) => {
    if (kind === 'output-pbr' && graph.nodes.some((n) => n.kind === 'output-pbr')) return;
    const id = `n_${crypto.randomUUID().slice(0, 6)}`;
    const offset = (graph.nodes.length % 6) * 28;
    const spec = TSL_NODE_CATALOG[kind];
    const config: Record<string, unknown> = spec.defaultConfig ? { ...spec.defaultConfig } : {};
    if (kind === 'input-parameter' && graph.parameters[0]) {
      config.parameterId = graph.parameters[0].id;
    }
    const node: TSLGraphNode = {
      id,
      kind,
      x: 180 + offset,
      y: 100 + offset,
      ...(Object.keys(config).length > 0 ? { config } : {}),
    };
    updateGraph((g) => ({ ...g, nodes: [...g.nodes, node] }));
    setSelectedNodeId(id);
  };

  const handleDeleteNode = (nodeId: string) => {
    const node = graph.nodes.find((n) => n.id === nodeId);
    if (!node || node.kind === 'output-pbr') return;
    updateGraph((g) => ({
      ...g,
      nodes: g.nodes.filter((n) => n.id !== nodeId),
      edges: g.edges.filter((e) => e.fromNodeId !== nodeId && e.toNodeId !== nodeId),
    }));
    if (selectedNodeId === nodeId) setSelectedNodeId(null);
  };

  const handleApplyTemplate = (templateId: string) => {
    if (templateId === 'blank') {
      updateGraph(() => createDefaultTslGraph());
      return;
    }
    const tpl = TSL_GRAPH_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    const built = tpl.create();
    onChange({
      ...material,
      kind: 'tsl-graph',
      pbr: { ...material.pbr, ...built.pbr },
      alphaMode: built.alphaMode,
      graph: structuredClone(built.graph),
    });
  };

  const handleAddParameter = (valueType: TSLParameterValueType) => {
    const idx = graph.parameters.length + 1;
    const name = `param${idx}`;
    const defaultValue: TSLParameterValue =
      valueType === 'color'
        ? '#38bdf8'
        : valueType === 'vec2'
          ? [1, 1]
          : valueType === 'vec3'
            ? [1, 1, 1]
            : valueType === 'bool'
              ? true
              : 1;
    const control: TSLGraphParameter['control'] =
      valueType === 'color'
        ? 'color'
        : valueType === 'vec2'
          ? 'vector2'
          : valueType === 'bool'
            ? 'toggle'
            : 'slider';
    const param: TSLGraphParameter = {
      id: `p_${crypto.randomUUID().slice(0, 6)}`,
      name,
      valueType,
      control,
      defaultValue,
      value: defaultValue,
      ...(valueType === 'float' ? { min: 0, max: 10, step: 0.05 } : {}),
      exposeToOgraf: true,
    };
    updateGraph((g) => ({ ...g, parameters: [...g.parameters, param] }));
  };

  const handleConnect = (toNodeId: string, toSocket: string) => {
    if (!wireDraft) return;
    if (wireDraft.fromNodeId === toNodeId) {
      setWireDraft(null);
      return;
    }
    const newEdge: TSLGraphEdge = {
      id: `e_${crypto.randomUUID().slice(0, 6)}`,
      fromNodeId: wireDraft.fromNodeId,
      fromSocket: wireDraft.fromSocket,
      toNodeId,
      toSocket,
    };
    const nextGraph: TSLShaderGraph = {
      ...graph,
      edges: [
        ...graph.edges.filter((e) => !(e.toNodeId === toNodeId && e.toSocket === toSocket)),
        newEdge,
      ],
    };
    const errs = validateTslShaderGraph(nextGraph);
    if (errs.some((err) => err.toLowerCase().includes('cycle'))) {
      setWireDraft(null);
      return;
    }
    updateGraph(() => nextGraph);
    setWireDraft(null);
  };

  const handleCanvasPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (nodeDragRef.current) {
      const drag = nodeDragRef.current;
      const dx = (e.clientX - drag.startClientX) / zoom;
      const dy = (e.clientY - drag.startClientY) / zoom;
      updateGraph((g) => ({
        ...g,
        nodes: g.nodes.map((n) =>
          n.id === drag.nodeId
            ? {
                ...n,
                x: Math.round(drag.origX + dx),
                y: Math.round(drag.origY + dy),
              }
            : n,
        ),
      }));
      return;
    }
    if (panDragRef.current) {
      const drag = panDragRef.current;
      setPan({
        x: drag.origX + (e.clientX - drag.startClientX),
        y: drag.origY + (e.clientY - drag.startClientY),
      });
      return;
    }
    if (wireDraft) {
      const pt = clientToGraphPoint(e.clientX, e.clientY);
      setWireDraft((prev) => (prev ? { ...prev, x: pt.x, y: pt.y } : null));
    }
  };

  const handleCanvasPointerUp = () => {
    nodeDragRef.current = null;
    panDragRef.current = null;
    if (wireDraft) setWireDraft(null);
  };

  const nodesById = useMemo(
    () => new Map(graph.nodes.map((node) => [node.id, node])),
    [graph.nodes],
  );

  return (
    <div className="tsl-editor-shell">
      <header className="tsl-editor-header">
        <div className="tsl-editor-title">
          <strong>TSL Shader Material Graph</strong>
          <span className="tsl-material-pill">{material.name}</span>
          <span className="tsl-backend-pill">
            {backend === 'webgpu'
              ? 'WebGPU / WGSL'
              : backend === 'webgl2'
                ? 'WebGL2 / GLSL'
                : 'Initializing…'}
          </span>
        </div>
        <div className="tsl-editor-header-actions">
          <select
            aria-label="Load TSL shader graph template"
            value=""
            onChange={(e) => {
              if (e.target.value) handleApplyTemplate(e.target.value);
            }}
          >
            <option value="">Load TSL Template…</option>
            <option value="blank">Default Fresnel Rim</option>
            {TSL_GRAPH_TEMPLATES.map((tpl) => (
              <option key={tpl.id} value={tpl.id}>
                {tpl.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => {
              setPan({ x: 32, y: 28 });
              setZoom(1);
            }}
          >
            Reset View
          </button>
          {onClose && (
            <button type="button" className="tsl-close-btn" onClick={onClose}>
              Done
            </button>
          )}
        </div>
      </header>

      <div className="tsl-editor-body">
        <aside className="tsl-palette" aria-label="TSL node palette and parameters">
          <div className="tsl-palette-section">
            <h4>Exposed Parameters</h4>
            <div className="tsl-param-add-row">
              <button type="button" onClick={() => handleAddParameter('float')}>
                + Float
              </button>
              <button type="button" onClick={() => handleAddParameter('color')}>
                + Color
              </button>
              <button type="button" onClick={() => handleAddParameter('vec2')}>
                + Vec2
              </button>
            </div>
            <div className="tsl-param-list">
              {graph.parameters.map((param) => {
                const currentVal = param.value ?? param.defaultValue;
                return (
                  <div key={param.id} className="tsl-param-item">
                    <div className="tsl-param-item-top">
                      <input
                        type="text"
                        value={param.name}
                        aria-label="Parameter name"
                        onChange={(e) =>
                          updateGraph((g) => ({
                            ...g,
                            parameters: g.parameters.map((p) =>
                              p.id === param.id ? { ...p, name: e.target.value } : p,
                            ),
                          }))
                        }
                      />
                      <span className="tsl-param-type">{param.valueType}</span>
                      <button
                        type="button"
                        title="Delete parameter"
                        onClick={() =>
                          updateGraph((g) => ({
                            ...g,
                            parameters: g.parameters.filter((p) => p.id !== param.id),
                          }))
                        }
                      >
                        ×
                      </button>
                    </div>
                    <div className="tsl-param-item-controls">
                      {param.valueType === 'color' && typeof currentVal === 'string' ? (
                        <ColorInput
                          label={param.name}
                          value={currentVal}
                          onChange={(val) =>
                            updateGraph((g) => ({
                              ...g,
                              parameters: g.parameters.map((p) =>
                                p.id === param.id ? { ...p, value: val, defaultValue: val } : p,
                              ),
                            }))
                          }
                        />
                      ) : (param.valueType === 'float' || param.valueType === 'int') &&
                        typeof currentVal === 'number' ? (
                        <input
                          type="number"
                          step={0.05}
                          value={currentVal}
                          onChange={(e) => {
                            const num = Number(e.target.value) || 0;
                            updateGraph((g) => ({
                              ...g,
                              parameters: g.parameters.map((p) =>
                                p.id === param.id ? { ...p, value: num, defaultValue: num } : p,
                              ),
                            }));
                          }}
                        />
                      ) : null}
                      <label className="tsl-expose-check">
                        <input
                          type="checkbox"
                          checked={param.exposeToOgraf}
                          onChange={(e) =>
                            updateGraph((g) => ({
                              ...g,
                              parameters: g.parameters.map((p) =>
                                p.id === param.id ? { ...p, exposeToOgraf: e.target.checked } : p,
                              ),
                            }))
                          }
                        />
                        Playout
                      </label>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="tsl-palette-section">
            <h4>Add TSL Nodes</h4>
            {CATEGORY_ORDER.map((category) => {
              const entries = Object.values(TSL_NODE_CATALOG).filter(
                (entry) => entry.category === category.id,
              );
              return (
                <div key={category.id} className="tsl-node-cat">
                  <div className="tsl-node-cat-label">{category.label}</div>
                  <div className="tsl-node-cat-grid">
                    {entries.map((entry) => (
                      <button
                        key={entry.kind}
                        type="button"
                        className="tsl-node-add-btn"
                        onClick={() => handleAddNode(entry.kind)}
                      >
                        {entry.label}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </aside>

        <div
          ref={canvasWrapRef}
          className="tsl-graph-canvas"
          onPointerDown={(e) => {
            if (
              e.target === e.currentTarget ||
              (e.target as HTMLElement).dataset.tslBg === 'true'
            ) {
              setSelectedNodeId(null);
              panDragRef.current = {
                startClientX: e.clientX,
                startClientY: e.clientY,
                origX: pan.x,
                origY: pan.y,
              };
            }
          }}
          onPointerMove={handleCanvasPointerMove}
          onPointerUp={handleCanvasPointerUp}
          onWheel={(e) => {
            e.preventDefault();
            const factor = e.deltaY < 0 ? 1.08 : 0.92;
            setZoom((z) => Math.max(0.4, Math.min(2, Number((z * factor).toFixed(3)))));
          }}
        >
          <div
            className="tsl-graph-stage"
            data-tsl-bg="true"
            style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})` }}
          >
            <svg className="tsl-edges-svg" width={4000} height={3000}>
              {graph.edges.map((edge) => {
                const fromNode = nodesById.get(edge.fromNodeId);
                const toNode = nodesById.get(edge.toNodeId);
                if (!fromNode || !toNode) return null;
                const p1 = getSocketPosition(fromNode, 'output', edge.fromSocket);
                const p2 = getSocketPosition(toNode, 'input', edge.toSocket);
                const fromSpec = TSL_NODE_CATALOG[fromNode.kind].outputs.find(
                  (o) => o.id === edge.fromSocket,
                );
                const stroke = SOCKET_COLORS[fromSpec?.type ?? 'float'];
                return (
                  <path
                    key={edge.id}
                    d={bezierPath(p1.x, p1.y, p2.x, p2.y)}
                    stroke={stroke}
                    className="tsl-edge-wire"
                    onClick={(e) => {
                      e.stopPropagation();
                      updateGraph((g) => ({
                        ...g,
                        edges: g.edges.filter((candidate) => candidate.id !== edge.id),
                      }));
                    }}
                  >
                    <title>Click to disconnect wire</title>
                  </path>
                );
              })}
              {wireDraft &&
                (() => {
                  const fromNode = nodesById.get(wireDraft.fromNodeId);
                  if (!fromNode) return null;
                  const p1 = getSocketPosition(fromNode, 'output', wireDraft.fromSocket);
                  return (
                    <path
                      d={bezierPath(p1.x, p1.y, wireDraft.x, wireDraft.y)}
                      stroke="#ffffff"
                      strokeDasharray="5 4"
                      className="tsl-edge-wire-draft"
                    />
                  );
                })()}
            </svg>

            {graph.nodes.map((node) => {
              const spec = TSL_NODE_CATALOG[node.kind];
              const isSelected = selectedNodeId === node.id;
              return (
                <div
                  key={node.id}
                  className={`tsl-node-card${isSelected ? ' is-selected' : ''}${node.kind === 'output-pbr' ? ' is-output' : ''}`}
                  style={{
                    left: node.x,
                    top: node.y,
                    width: NODE_WIDTH,
                  }}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelectedNodeId(node.id);
                  }}
                >
                  <div
                    className="tsl-node-header"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setSelectedNodeId(node.id);
                      nodeDragRef.current = {
                        nodeId: node.id,
                        startClientX: e.clientX,
                        startClientY: e.clientY,
                        origX: node.x,
                        origY: node.y,
                      };
                    }}
                  >
                    <span>{node.label || spec.label}</span>
                    {node.kind !== 'output-pbr' && (
                      <button
                        type="button"
                        title="Delete node"
                        onPointerDown={(e) => e.stopPropagation()}
                        onClick={() => handleDeleteNode(node.id)}
                      >
                        ×
                      </button>
                    )}
                  </div>

                  <div className="tsl-node-sockets">
                    <div className="tsl-node-inputs">
                      {spec.inputs.map((sock) => (
                        <div
                          key={sock.id}
                          className="tsl-socket-row is-input"
                          onPointerUp={(e) => {
                            e.stopPropagation();
                            handleConnect(node.id, sock.id);
                          }}
                        >
                          <span
                            className="tsl-socket-dot"
                            style={{ background: SOCKET_COLORS[sock.type] }}
                            title={`${sock.label} (${sock.type})`}
                          />
                          <span>{sock.label}</span>
                        </div>
                      ))}
                    </div>

                    <div className="tsl-node-outputs">
                      {spec.outputs.map((sock) => (
                        <div
                          key={sock.id}
                          className="tsl-socket-row is-output"
                          onPointerDown={(e) => {
                            e.stopPropagation();
                            const pt = clientToGraphPoint(e.clientX, e.clientY);
                            setWireDraft({
                              fromNodeId: node.id,
                              fromSocket: sock.id,
                              x: pt.x,
                              y: pt.y,
                            });
                          }}
                        >
                          <span>{sock.label}</span>
                          <span
                            className="tsl-socket-dot"
                            style={{ background: SOCKET_COLORS[sock.type] }}
                            title={`Drag to connect ${sock.label} (${sock.type})`}
                          />
                        </div>
                      ))}
                    </div>
                  </div>

                  {node.kind === 'input-constant' && (
                    <div
                      className="tsl-node-inline-edit"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      {node.config?.valueType === 'color' ? (
                        <ColorInput
                          label="Constant Color"
                          value={
                            typeof node.config?.value === 'string' ? node.config.value : '#ffffff'
                          }
                          onChange={(val) =>
                            updateGraph((g) => ({
                              ...g,
                              nodes: g.nodes.map((n) =>
                                n.id === node.id
                                  ? { ...n, config: { ...(n.config ?? {}), value: val } }
                                  : n,
                              ),
                            }))
                          }
                        />
                      ) : (
                        <input
                          type="number"
                          step={0.05}
                          value={typeof node.config?.value === 'number' ? node.config.value : 1}
                          onChange={(e) =>
                            updateGraph((g) => ({
                              ...g,
                              nodes: g.nodes.map((n) =>
                                n.id === node.id
                                  ? {
                                      ...n,
                                      config: {
                                        ...(n.config ?? {}),
                                        value: Number(e.target.value) || 0,
                                      },
                                    }
                                  : n,
                              ),
                            }))
                          }
                        />
                      )}
                    </div>
                  )}

                  {node.kind === 'input-parameter' && (
                    <div
                      className="tsl-node-inline-edit"
                      onPointerDown={(e) => e.stopPropagation()}
                    >
                      <select
                        value={
                          typeof node.config?.parameterId === 'string'
                            ? node.config.parameterId
                            : ''
                        }
                        onChange={(e) =>
                          updateGraph((g) => ({
                            ...g,
                            nodes: g.nodes.map((n) =>
                              n.id === node.id
                                ? {
                                    ...n,
                                    config: { ...(n.config ?? {}), parameterId: e.target.value },
                                  }
                                : n,
                            ),
                          }))
                        }
                      >
                        <option value="">Choose param…</option>
                        {graph.parameters.map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name} ({p.valueType})
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className={`tsl-status-bar${validationErrors.length === 0 ? '' : ' has-errors'}`}>
            {validationErrors.length === 0
              ? `Valid TSL Graph · ${graph.nodes.length} nodes · ${graph.edges.length} wires · Drag output → input to wire, click wire to disconnect`
              : validationErrors.join(' · ')}
          </div>
        </div>

        <aside className="tsl-preview-pane" aria-label="Live 3D material preview">
          <div className="tsl-preview-toolbar">
            <div className="tsl-shape-group">
              {(['sphere', 'box', 'torus'] as const).map((shape) => (
                <button
                  key={shape}
                  type="button"
                  className={previewShape === shape ? 'is-active' : undefined}
                  onClick={() => setPreviewShape(shape)}
                >
                  {shape[0]!.toUpperCase() + shape.slice(1)}
                </button>
              ))}
            </div>
            <button
              type="button"
              className={previewPlaying ? 'is-active' : undefined}
              onClick={() => setPreviewPlaying((p) => !p)}
            >
              {previewPlaying ? 'Pause' : 'Play'}
            </button>
          </div>
          <canvas
            ref={previewCanvasRef}
            className="tsl-preview-canvas"
            width={280}
            height={280}
            onPointerDown={(e) => {
              orbitStateRef.current.dragging = true;
              orbitStateRef.current.lastX = e.clientX;
              orbitStateRef.current.lastY = e.clientY;
              e.currentTarget.setPointerCapture(e.pointerId);
            }}
            onPointerMove={(e) => {
              if (!orbitStateRef.current.dragging) return;
              const dx = e.clientX - orbitStateRef.current.lastX;
              const dy = e.clientY - orbitStateRef.current.lastY;
              orbitStateRef.current.lastX = e.clientX;
              orbitStateRef.current.lastY = e.clientY;
              orbitStateRef.current.azimuth -= dx * 0.012;
              orbitStateRef.current.polar = Math.max(
                0.2,
                Math.min(Math.PI - 0.2, orbitStateRef.current.polar - dy * 0.012),
              );
              previewControllerRef.current?.setOrbit(
                orbitStateRef.current.azimuth,
                orbitStateRef.current.polar,
              );
            }}
            onPointerUp={() => {
              orbitStateRef.current.dragging = false;
            }}
          />
          <p className="tsl-preview-hint">
            Drag to orbit preview. Graph compiles natively via Three.js TSL to WGSL (WebGPU) and
            GLSL (WebGL2 fallback).
          </p>
        </aside>
      </div>
    </div>
  );
}
