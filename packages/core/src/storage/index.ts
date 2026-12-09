export { createConfiguredObjectStorage } from './factory.js';
export { createLocalObjectStorage, type LocalObjectStorageOptions } from './local.js';
export { createMemoryObjectStorage, type MemoryObjectStorageOptions } from './memory.js';
export {
  type ObjectStorage,
  type PutObjectInput,
  StorageError,
  type StorageErrorCode,
  type StorageObjectMetadata,
  type StoredObject,
} from './types.js';
