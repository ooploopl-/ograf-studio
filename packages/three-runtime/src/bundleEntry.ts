import { createScene3DRenderer } from './sceneController';
import type { ThreeRuntimeBridge } from './types';

export { createScene3DRenderer };
export type {
  Scene3DAssetResolver,
  Scene3DBackendKind,
  Scene3DInteractiveHandle,
  Scene3DRendererInstance,
  Scene3DRendererOptions,
  ThreeRuntimeBridge,
} from './types';

const bridge: ThreeRuntimeBridge = {
  createScene3DRenderer,
};

export default bridge;
