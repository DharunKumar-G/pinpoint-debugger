import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { openCaseStore } from '@pinpoint/core';
import { pinpointRecorder } from '@pinpoint/recorder';
import { startShopZero } from './app';

const USAGE = 'usage: main.ts [--test-mode] [--fixed] [--record] [--cases <dir>] [--port <n>]';

function readFlags() {
  try {
    return parseArgs({
      options: {
        'test-mode': { type: 'boolean', default: false },
        fixed: { type: 'boolean', default: false },
        record: { type: 'boolean', default: false },
        port: { type: 'string', default: '3000' },
        cases: { type: 'string' },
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
// Cases go to <cwd>/.pinpoint (or --cases), and paths are shown relative to the working directory.
const root = process.cwd();
const casesRoot = flags.cases === undefined ? join(root, '.pinpoint') : resolve(flags.cases);
const recorder = flags.record
  ? pinpointRecorder({
      store: openCaseStore(casesRoot),
      projectRoot: root,
      appName: 'shopzero',
      testMode: flags['test-mode'],
    })
  : undefined;

const app = await startShopZero({
  testMode: flags['test-mode'],
  fixed: flags.fixed,
  port,
  ...(recorder === undefined ? {} : { recorder }),
});
const modes = [flags['test-mode'] && 'test mode', flags.fixed && 'fixed'].filter(Boolean);
console.log(`ShopZero on ${app.url}${modes.length > 0 ? ` (${modes.join(', ')})` : ''}`);
if (recorder) console.log(`Recording failing sessions into ${join(casesRoot, 'cases')}`);
