import { runCli } from '../packages/backup/dist/src/cli.js';

process.exitCode = await runCli(['backup', ...process.argv.slice(2)]);
