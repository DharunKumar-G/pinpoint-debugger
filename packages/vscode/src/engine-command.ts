import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';

export function installedEngine(platform: NodeJS.Platform, paths: string[]): string[] {
  for (const dir of paths.filter(isAbsolute)) {
    if (platform === 'win32') {
      // npm creates a .cmd shim on Windows. Launch the JS file directly to preserve argv.
      const entry = join(dir, 'node_modules/pinpoint-debugger/dist/lib/bin/main.js');
      if (existsSync(entry)) return ['node', entry, 'serve', '--stdio'];
    } else {
      const command = join(dir, 'pinpoint');
      if (existsSync(command)) return [command, 'serve', '--stdio'];
    }
  }
  throw new Error('Install the Pinpoint CLI and restart VS Code, or set pinpoint.serverCommand.');
}
