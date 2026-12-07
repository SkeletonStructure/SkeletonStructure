#!/usr/bin/env node
import { pathToFileURL } from 'node:url';

import { createBackup, formatCliError, restoreBackup, verifyBackup } from './commands.js';
import { BackupError } from './lib.js';

interface Args {
  readonly _: string[];
  readonly flags: Record<string, string | boolean>;
}

function parseArgs(argv: readonly string[]): Args {
  const flags: Record<string, string | boolean> = {};
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i] ?? '';
    if (arg === '--') {
      positional.push(...argv.slice(i + 1));
      break;
    }
    if (arg.startsWith('--')) {
      const [rawKey, inline] = arg.slice(2).split('=', 2);
      const key = rawKey ?? '';
      if (inline !== undefined) {
        flags[key] = inline;
      } else {
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith('--')) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positional.push(arg);
    }
  }
  return { _: positional, flags };
}

function stringFlag(flags: Args['flags'], name: string): string | undefined {
  const value = flags[name];
  return typeof value === 'string' ? value : undefined;
}

function boolFlag(flags: Args['flags'], name: string): boolean | undefined {
  const value = flags[name];
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return undefined;
}

function usage(): string {
  return [
    'Usage:',
    '  backup  --output <file> [--ssl <true|false>]',
    '  verify  --file <file> [--manifest <file>]',
    '  restore --file <file> [--manifest <file>] [--ssl <true|false>]',
    '',
    'Environment:',
    '  DATABASE_URL         Source database for backup and source-safety check for restore.',
    '  TARGET_DATABASE_URL  Explicit restore target. Must be an empty database.',
    '',
    'Notes:',
    '  - Connection URLs are read from environment variables only, never from arguments.',
    '  - Existing backup or manifest files are never overwritten; choose a new output path.',
    '  - Restore refuses source==target and does not drop, recreate, or overwrite objects.',
    '  - Verification confirms checksum and archive readability; perform restore drills for recoverability.',
  ].join('\n');
}

function required(name: string): never {
  throw new BackupError('MISSING_ARGUMENT', `Missing required argument: ${name}.`);
}

export async function runCli(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const args = parseArgs(argv);
  const [command] = args._;

  try {
    if (!command || command === 'help' || args.flags.help === true) {
      process.stdout.write(`${usage()}\n`);
      return command ? 0 : 2;
    }

    if (command === 'backup') {
      const output =
        stringFlag(args.flags, 'output') ??
        stringFlag(args.flags, 'file') ??
        required('--output <file>');
      const ssl = boolFlag(args.flags, 'ssl');
      await createBackup({
        outputPath: output,
        ...(ssl !== undefined ? { ssl } : {}),
      });
      return 0;
    }

    if (command === 'verify') {
      const file = stringFlag(args.flags, 'file') ?? args._[1] ?? required('--file <file>');
      const manifestPath = stringFlag(args.flags, 'manifest');
      await verifyBackup({
        backupPath: file,
        ...(manifestPath !== undefined ? { manifestPath } : {}),
      });
      return 0;
    }

    if (command === 'restore') {
      const file = stringFlag(args.flags, 'file') ?? args._[1] ?? required('--file <file>');
      const manifestPath = stringFlag(args.flags, 'manifest');
      const ssl = boolFlag(args.flags, 'ssl');
      await restoreBackup({
        backupPath: file,
        ...(manifestPath !== undefined ? { manifestPath } : {}),
        ...(ssl !== undefined ? { ssl } : {}),
      });
      return 0;
    }

    throw new BackupError('UNKNOWN_COMMAND', `Unknown command: ${command}`);
  } catch (error) {
    process.stderr.write(`${formatCliError(error)}\n`);
    if (
      error instanceof BackupError &&
      (error.code === 'UNKNOWN_COMMAND' || error.code === 'MISSING_ARGUMENT')
    ) {
      process.stderr.write(`\n${usage()}\n`);
    }
    return 1;
  }
}

const isMain =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  runCli().then((code) => {
    process.exitCode = code;
  });
}
