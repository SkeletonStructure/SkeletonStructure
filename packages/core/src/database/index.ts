export {
  AUDIT_ACTIONS,
  type AuditAction,
  type AuditContext,
  AuditError,
  type AuditEvent,
  type AuditExecutor,
  type AuditMetadata,
  type AuditMetadataValue,
  type AuditOutcome,
  type AuditSink,
  type BuiltInAuditAction,
  createDatabaseAuditSink,
  type NamespacedAuditAction,
} from './audit.js';
export { DATABASE_ERROR_CODES, DatabaseError, type DatabaseErrorCode } from './errors.js';
export {
  checkDatabaseHealth,
  closeDatabase,
  getDatabase,
  type InitializeDatabaseOptions,
  initializeDatabase,
  isDatabaseInitialized,
  runDatabaseMigrations,
} from './manager.js';
export {
  createMigrationReadinessCheck,
  type MigrationReadinessOptions,
  readExpectedMigrationHashes,
} from './migration-readiness.js';
export { defaultMigrationsFolder } from './migrations.js';
export { createPostgresDatabase, type PostgresDatabaseDependencies } from './postgres.js';
export { auditEvents, jobs } from './schema.js';
export type {
  Database,
  DatabaseConfig,
  DatabaseHealthReason,
  DatabaseHealthResult,
  DatabaseHealthStatus,
  DatabaseTransaction,
  DrizzleDatabase,
  MigrateOptions,
  MigrationReport,
  PoolClientLike,
  PoolLike,
} from './types.js';
