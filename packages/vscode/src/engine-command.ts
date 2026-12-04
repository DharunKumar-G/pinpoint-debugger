import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

export function installedEngine(platform: NodeJS.Platform, paths: string[]): string[] {
  const dirs = paths.filter(isAbsolute);
  // npm places global executables in the prefix on Windows and prefix/bin on POSIX.
  // Run that installation directly even when pnpm has prepended a workspace .bin shim.
  for (const dir of dirs) {
    const prefix = platform === 'win32' ? dir : join(dir, '../lib');
    const entry = join(prefix, 'node_modules/pinpoint-debugger/dist/lib/bin/main.js');
    if (existsSync(entry)) return ['node', entry, 'serve', '--stdio'];
  }
  if (platform !== 'win32') {
    const command = dirs.map((dir) => join(dir, 'pinpoint')).find((path) => existsSync(path));
    if (command) return [command, 'serve', '--stdio'];
  }
  throw new Error('Install the Pinpoint CLI and restart VS Code, or set pinpoint.serverCommand.');
}
