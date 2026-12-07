import { runCli } from '../packages/backup/dist/src/cli.js';

process.exitCode = await runCli(['restore', ...process.argv.slice(2)]);
