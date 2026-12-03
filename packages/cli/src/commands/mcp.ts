import { serveMcpStdio } from '@pinpoint/mcp';
import type { CliIO } from '../main';

/**
 * `pinpoint mcp`: serves Pinpoint's tools to coding agents over stdio until the client closes.
 * Register it with e.g. `claude mcp add pinpoint -- pnpm pinpoint mcp --base-url http://localhost:3000`.
 */
export async function mcpCommand(io: CliIO, baseUrl: string | undefined): Promise<number> {
  await serveMcpStdio({ root: io.cwd, ...(baseUrl === undefined ? {} : { baseUrl }) });
  return 0;
}
