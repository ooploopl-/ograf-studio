import graphicRuntimeSource from '@ograf-editor/ograf-runtime/dist/graphic-runtime.js?raw';
import threeRuntimeSource from '@ograf-editor/three-runtime/dist/three-runtime.js?raw';
import {
  buildCoordinatedExportArtifactsWithRuntime,
  type ExportArtifacts,
  type ExportProfile,
} from '@ograf-editor/codegen';
import { componentLibraryFromTemplates } from './componentSetLibrary';
import { collectExternalExportFiles } from './externalAssetStore';
import type { InstalledStudioPlugin } from './pluginSettingsStore';
import { resolveProjectSetTemplate, type ProjectSetDocument } from './projectSet';
import {
  resolveStudioRendererComponent,
  resolveStudioRendererProject,
} from './studioRendererResolution';

/** Pure compilation shared by workers, packages and non-browser callers. */
export function buildCoordinatedProjectSetArtifacts(
  set: ProjectSetDocument,
  profile?: ExportProfile,
  installed: readonly InstalledStudioPlugin[] = [],
): ExportArtifacts {
  const snapshot = structuredClone(set);
  if (!snapshot.transitionLogic)
    throw new Error('Set up and apply playout transitions before exporting a coordinated package.');
  if (!snapshot.templates.length) throw new Error('Insert a template before exporting this set.');
  const resolvedTemplates = snapshot.templates.map((template) => ({
    id: template.id,
    name: template.name,
    project: resolveStudioRendererProject(
      resolveProjectSetTemplate(snapshot, template.id),
      installed,
    ),
  }));
  const externalAssetFiles = new Map<
    string,
    { data: string; base64: boolean; mimeType?: string }
  >();
  for (const template of resolvedTemplates) {
    for (const [key, entry] of collectExternalExportFiles(template.project)) {
      externalAssetFiles.set(key, entry);
    }
  }
  return buildCoordinatedExportArtifactsWithRuntime(
    {
      id: snapshot.id,
      outputLayer: snapshot.outputLayer,
      name: snapshot.name,
      definition: snapshot.transitionLogic,
      templates: resolvedTemplates,
      componentAssets: componentLibraryFromTemplates(snapshot).map((component) =>
        resolveStudioRendererComponent(component, installed),
      ),
    },
    graphicRuntimeSource,
    profile,
    { threeRuntimeSource, externalAssetFiles },
  );
}
