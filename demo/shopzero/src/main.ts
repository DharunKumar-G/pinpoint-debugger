import { parseArgs } from 'node:util';
import { startShopZero } from './app';

const USAGE = 'usage: main.ts [--test-mode] [--fixed] [--record] [--port <n>]';

function readFlags() {
  try {
    return parseArgs({
      options: {
        'test-mode': { type: 'boolean', default: false },
        fixed: { type: 'boolean', default: false },
        record: { type: 'boolean', default: false },
        port: { type: 'string', default: '3000' },
      },
    }).values;
  } catch (error) {
    console.error(`${(error as Error).message}\n${USAGE}`);
    process.exit(2);
  }
}

const flags = readFlags();
const port = Number(flags.port);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`--port must be a whole number from 0 to 65535, not "${flags.port}"\n${USAGE}`);
  process.exit(2);
}
if (flags.record) {
  console.warn('--record is not available yet; starting without recording.');
}

const app = await startShopZero({ testMode: flags['test-mode'], fixed: flags.fixed, port });
const modes = [flags['test-mode'] && 'test mode', flags.fixed && 'fixed'].filter(Boolean);
console.log(`ShopZero on ${app.url}${modes.length > 0 ? ` (${modes.join(', ')})` : ''}`);
