import { describe, expect, it } from 'vitest';

import type { Database } from '../../src/database/index.js';
import { createJobStore } from '../../src/jobs/index.js';

const store = createJobStore({} as Database);
const base = { queue: 'default', type: 'audit' } as const;

describe('job store payload validation', () => {
  it('rejects a top-level function with JOB_INVALID_INPUT', async () => {
    await expect(store.enqueue({ ...base, payload: () => undefined })).rejects.toMatchObject({
      name: 'JobError',
      code: 'JOB_INVALID_INPUT',
      message: 'payload must be JSON serializable.',
    });
  });

  it('rejects a top-level symbol with JOB_INVALID_INPUT', async () => {
    await expect(store.enqueue({ ...base, payload: Symbol('audit') })).rejects.toMatchObject({
      name: 'JobError',
      code: 'JOB_INVALID_INPUT',
      message: 'payload must be JSON serializable.',
    });
  });
});
