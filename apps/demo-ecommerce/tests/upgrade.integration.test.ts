import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { m8MigrationFolders } from '@skeletonstructure/app-composition';
import { createServer } from '@skeletonstructure/core/api';
import { loadConfig } from '@skeletonstructure/core/config';
import {
  closeDatabase,
  createDatabaseAuditSink,
  createMigrationReadinessCheck,
  type Database,
  getDatabase,
  initializeDatabase,
} from '@skeletonstructure/core/database';
import { authMigrationsFolder } from '@skeletonstructure/module-auth';
import { catalogMigrationsFolder } from '@skeletonstructure/module-catalog';
import { inventoryMigrationsFolder } from '@skeletonstructure/module-inventory';
import { ordersMigrationsFolder } from '@skeletonstructure/module-orders';
import { productsMigrationsFolder } from '@skeletonstructure/module-products';
import { usersMigrationsFolder } from '@skeletonstructure/module-users';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { type SQL, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { cartMigrationsFolder } from '../modules/cart/src/index.js';
import {
  createDemoEcommerceComposition,
  runDemoEcommerceMigrations,
} from '../src/server/composition.js';
import { demoCredentials, seedDemoEcommerce } from '../src/server/seed.js';

const repoRoot = fileURLToPath(new URL('../../../', import.meta.url));
const coreBaselinePath = join(repoRoot, 'packages/core/migrations/0000_core_baseline.sql');
const manifestPath = join(repoRoot, 'docs/compatibility/v0.1.0-migrations.json');

const tempFolders: string[] = [];
let container: StartedPostgreSqlContainer;
let database: Database;
let app: FastifyInstance;
let upgradeReport: Awaited<ReturnType<typeof runDemoEcommerceMigrations>>;
let preUpgradeReadiness: Awaited<
  ReturnType<ReturnType<typeof createMigrationReadinessCheck>['check']>
>;
let postUpgradeReadiness: typeof preUpgradeReadiness;

/**
 * Rebuilds the real v0.1.0 core folder: the hash-pinned baseline SQL plus the
 * `when` value recorded in the v0.1.0 journal, deliberately without the later
 * core audit migration.
 */
function makeV010CoreFolder(): string {
  const folder = mkdtempSync(join(tmpdir(), 'skeleton-v010-core-'));
  tempFolders.push(folder);
  mkdirSync(join(folder, 'meta'));

  const baseline = readFileSync(coreBaselinePath);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as Record<string, string>;
  const expected = manifest['packages/core/migrations/0000_core_baseline.sql'];
  expect(expected).toBeDefined();
  expect(createHash('sha256').update(baseline).digest('hex')).toBe(expected);

  writeFileSync(join(folder, '0000_core_baseline.sql'), baseline);
  writeFileSync(
    join(folder, 'meta', '_journal.json'),
    JSON.stringify({
      version: '7',
      dialect: 'postgresql',
      entries: [
        {
          idx: 0,
          version: '7',
          when: 1_795_351_102_170,
          tag: '0000_core_baseline',
          breakpoints: true,
        },
      ],
    }),
  );

  return folder;
}

async function tableExists(name: string): Promise<boolean> {
  const result = await database.db.execute(
    sql`select to_regclass(${`public.${name}`}) as relation`,
  );
  const rows = (result as { rows?: readonly { relation?: unknown }[] }).rows ?? [];
  return rows[0]?.relation !== null && rows[0]?.relation !== undefined;
}

async function scalar(query: SQL): Promise<number> {
  const result = await database.db.execute(query);
  const rows = (result as { rows?: readonly { value?: unknown }[] }).rows ?? [];
  return Number(rows[0]?.value ?? 0);
}

function errorMessageChain(error: unknown): string {
  const messages: string[] = [];
  let current: unknown = error;
  while (current instanceof Error) {
    messages.push(current.message);
    current = current.cause;
  }
  return messages.join(' | ');
}

async function login(
  email: string,
  password: string,
): Promise<{ readonly cookie: string; readonly csrfToken: string }> {
  const response = await app.inject({
    method: 'POST',
    url: '/v1/auth/login',
    payload: { email, password },
  });
  expect(response.statusCode).toBe(200);

  const setCookie = response.headers['set-cookie'];
  const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  expect(typeof first).toBe('string');

  const body = response.json() as { data: { csrfToken: string } };
  return {
    cookie: (first as string).split(';')[0] ?? '',
    csrfToken: body.data.csrfToken,
  };
}

beforeAll(async () => {
  container = await new PostgreSqlContainer('postgres:16-alpine')
    .withDatabase('skeleton')
    .withUsername('skeleton')
    .withPassword('skeleton')
    .start();

  const config = await loadConfig({
    cwd: new URL('..', import.meta.url).pathname,
    envFiles: false,
    environment: { DATABASE_URL: container.getConnectionUri(), NODE_ENV: 'test' },
  });
  await initializeDatabase(config.database);
  database = getDatabase();

  // Recreate a genuine v0.1.0 database from the pinned baseline plus the real
  // module and cart 0000 migrations. None of these files are synthesized. The
  // explicit list is the v0.1.0 module set; newer modules such as notifications
  // and payments must not be treated as pre-upgrade baseline state.
  const currentFolders = m8MigrationFolders();
  const v010Folders = [
    makeV010CoreFolder(),
    usersMigrationsFolder(),
    authMigrationsFolder(),
    catalogMigrationsFolder(),
    productsMigrationsFolder(),
    inventoryMigrationsFolder(),
    ordersMigrationsFolder(),
    cartMigrationsFolder(),
  ];
  let initiallyApplied = 0;
  for (const folder of v010Folders) {
    initiallyApplied += (await database.migrate({ migrationsFolder: folder })).appliedCount;
  }
  expect(initiallyApplied).toBe(8);
  expect(await tableExists('core_audit_events')).toBe(false);

  // The readiness gate is fail-closed: it must reject the pre-upgrade database.
  const readiness = createMigrationReadinessCheck({
    database,
    migrationsFolders: [...currentFolders, cartMigrationsFolder()],
  });
  preUpgradeReadiness = await readiness.check();
  expect(preUpgradeReadiness).toEqual({ status: 'error', reason: 'MIGRATIONS_PENDING' });

  await seedDemoEcommerce(database, config);
  expect(await scalar(sql`select count(*)::int as value from catalog_items`)).toBe(3);

  // Upgrade exactly as `pnpm db:migrate` and the demo migration script do.
  upgradeReport = await runDemoEcommerceMigrations(database);
  postUpgradeReadiness = await readiness.check();

  const auditSink = createDatabaseAuditSink(database);
  const composition = await createDemoEcommerceComposition({
    appConfig: config,
    database,
    audit: auditSink,
  });
  app = await createServer({
    appConfig: config,
    database,
    activationReport: composition.activationReport,
    routeHandlers: composition.routeHandlers,
    authenticator: composition.authenticator,
    csrfGuard: composition.csrfGuard,
    auditSink,
  });
}, 180_000);

afterAll(async () => {
  await app?.close();
  await closeDatabase().catch(() => undefined);
  await container?.stop();
  for (const folder of tempFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
}, 60_000);

describe('v0.1.0 to v0.2.0 upgrade', () => {
  it('applies the new core migrations that the timestamp runner would skip', async () => {
    expect(upgradeReport.core.appliedCount).toBe(2);
    expect(upgradeReport.users.appliedCount).toBe(0);
    expect(upgradeReport.auth.appliedCount).toBe(0);
    expect(upgradeReport.catalog.appliedCount).toBe(0);
    expect(upgradeReport.products.appliedCount).toBe(0);
    expect(upgradeReport.inventory.appliedCount).toBe(0);
    expect(upgradeReport.orders.appliedCount).toBe(0);
    expect(upgradeReport.notifications.appliedCount).toBe(1);
    expect(upgradeReport.payments.appliedCount).toBe(1);
    expect(upgradeReport.cart.appliedCount).toBe(0);
    expect(await tableExists('core_audit_events')).toBe(true);
    expect(await tableExists('core_jobs')).toBe(true);
  });

  it('flips the fail-closed readiness gate from pending to ready', () => {
    expect(preUpgradeReadiness).toEqual({ status: 'error', reason: 'MIGRATIONS_PENDING' });
    expect(postUpgradeReadiness).toEqual({ status: 'ok' });
  });

  it('preserves existing rows and foreign-key relationships', async () => {
    expect(
      await scalar(
        sql`select count(*)::int as value from users_users where email = 'demo@skeletonstructure.local'`,
      ),
    ).toBe(1);
    expect(await scalar(sql`select count(*)::int as value from catalog_items`)).toBe(3);
    expect(await scalar(sql`select count(*)::int as value from commerce_products`)).toBe(3);
    expect(await scalar(sql`select count(*)::int as value from inventory_items`)).toBe(3);
    expect(
      await scalar(
        sql`select count(*)::int as value from commerce_products p join catalog_items c on c.id = p.catalog_item_id`,
      ),
    ).toBe(3);
    expect(
      await scalar(
        sql`select count(*)::int as value from inventory_items i join catalog_items c on c.id = i.catalog_item_id`,
      ),
    ).toBe(3);
  });

  it('remains usable through the application and enforces append-only audit rows', async () => {
    const credentials = demoCredentials();
    const session = await login(credentials.email, credentials.password);

    const itemResult = await database.db.execute(
      sql`select id from catalog_items where slug = 'demo-coffee' limit 1`,
    );
    const itemRows = (itemResult as { rows?: readonly { id?: unknown }[] }).rows ?? [];
    const itemId = itemRows[0]?.id;
    expect(typeof itemId).toBe('string');

    const added = await app.inject({
      method: 'PUT',
      url: `/v1/cart/items/${String(itemId)}`,
      headers: { cookie: session.cookie, 'x-csrf-token': session.csrfToken },
      payload: { quantity: 1 },
    });
    expect(added.statusCode).toBe(200);
    expect(await scalar(sql`select count(*)::int as value from demo_ecommerce_cart_items`)).toBe(1);

    expect(
      await scalar(
        sql`select count(*)::int as value from core_audit_events where action = 'auth.login' and outcome = 'success'`,
      ),
    ).toBeGreaterThan(0);

    const updateError = await database.db
      .execute(sql`update core_audit_events set outcome = 'failure'`)
      .then(
        () => undefined,
        (error: unknown) => error,
      );
    expect(updateError).toBeInstanceOf(Error);
    expect(errorMessageChain(updateError)).toMatch(/append-only/);
  });
});
