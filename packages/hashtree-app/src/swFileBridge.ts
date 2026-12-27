import {
  createSwFileBridge as createBaseSwFileBridge,
  type SwClientLike,
  type SwClientsLike,
  type SwFileBridge,
  type SwFileBridgeOptions,
  type SwGlobalScopeLike,
  type SwMessageEventLike,
} from '@hashtree/worker/sw-file-bridge';
import { hardenHtreeResponseHeaders } from './swResponseHeaders.ts';

export type {
  SwClientLike,
  SwClientsLike,
  SwFileBridge,
  SwFileBridgeOptions,
  SwGlobalScopeLike,
  SwMessageEventLike,
};

export function createSwFileBridge(options: SwFileBridgeOptions): SwFileBridge {
  return createBaseSwFileBridge({
    applyResponseHeaders: hardenHtreeResponseHeaders,
    ...options,
  });
}
