import type { Asset, Composition } from '@ograf-editor/scene-model';

export interface ResourceAssetsByKind {
  images: Asset[];
  media: Asset[];
  audio: Asset[];
  fonts: Asset[];
  models3d: Asset[];
  sources: Asset[];
}

export function partitionResourceAssets(assets: readonly Asset[]): ResourceAssetsByKind {
  return {
    images: assets.filter((asset) => asset.kind === 'image'),
    media: assets.filter((asset) => asset.kind === 'media'),
    audio: assets.filter((asset) => asset.kind === 'audio'),
    fonts: assets.filter((asset) => asset.kind === 'font'),
    models3d: assets.filter((asset) => asset.kind === 'model3d'),
    sources: assets.filter((asset) => asset.kind === 'source'),
  };
}

export function resourceTreeBranchCounts(composition: Composition) {
  const assets = partitionResourceAssets(composition.assets);
  return {
    brandKit: composition.designSystem.tokens.length,
    components: composition.components.length,
    images: assets.images.length,
    media: assets.media.length,
    audio: assets.audio.length,
    fonts: assets.fonts.length,
    models3d: assets.models3d.length,
    sources: assets.sources.length,
  };
}
