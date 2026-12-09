export type JobErrorCode =
  | 'JOB_INVALID_INPUT'
  | 'JOB_IDEMPOTENCY_CONFLICT'
  | 'JOB_NOT_FOUND'
  | 'JOB_HANDLER_MISSING'
  | 'JOB_INVALID_PAYLOAD'
  | 'JOB_HANDLER_FAILED';

export class JobError extends Error {
  readonly code: JobErrorCode;

  constructor(code: JobErrorCode, message: string) {
    super(message);
    this.name = 'JobError';
    this.code = code;
  }
}
