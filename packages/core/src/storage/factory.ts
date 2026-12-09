import type { AppConfig } from '../config/index.js';
import { createLocalObjectStorage } from './local.js';
import { createMemoryObjectStorage } from './memory.js';
import type { ObjectStorage } from './types.js';

/** Builds the configured storage adapter. Applications still own HTTP upload/download surfaces. */
export function createConfiguredObjectStorage(config: AppConfig): ObjectStorage {
  const provider = config.providers.storage;
  if (provider.driver === 'local') {
    return createLocalObjectStorage({
      root: provider.local.root,
      maxObjectBytes: provider.local.maxObjectBytes,
    });
  }
  return createMemoryObjectStorage({ maxObjectBytes: provider.memory.maxObjectBytes });
}
