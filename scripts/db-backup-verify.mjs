import { runCli } from '../packages/backup/dist/src/cli.js';

process.exitCode = await runCli(['verify', ...process.argv.slice(2)]);
