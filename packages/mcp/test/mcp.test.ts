import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import {
  type CaseHandle,
  fixedClock,
  GateReportSchema,
  openCaseStore,
  seededRng,
} from '@pinpoint/core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createPinpointMcpServer, TOOL_NAMES } from '../src/index';

const ROOT = fileURLToPath(new URL('../../../', import.meta.url));
const SIGNATURE = {
  kind: 'exception' as const,
  type: 'TypeError',
  message: 'Reduce of empty array with no initial value',
  frames: ['demo/shopzero/src/checkout.ts:checkout'],
  route: 'POST /api/checkout',
  status: 500,
  hash: '0123456789abcdef',
};

type ToolReply = { isError?: boolean; content: { type: string; text: string }[] };

describe('Pinpoint MCP server', { timeout: 60_000 }, () => {
  let dir: string;
  let handle: CaseHandle;
  let client: Client;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'mcp-'));
    const store = openCaseStore(dir, { clock: fixedClock(0), rng: seededRng(4) });
    handle = await store.create(
      {
        schemaVersion: 1,
        sessionId: 'mcp',
        app: { name: 'shopzero', baseUrl: 'http://127.0.0.1:1' },
        steps: [
          { id: 's0001', kind: 'http', t: 0, method: 'POST', path: '/api/cart' },
          {
            id: 's0002',
            kind: 'http',
            t: 1,
            method: 'POST',
            path: '/api/checkout',
            body: { cartId: 'c1' },
          },
        ],
        deps: {},
        failure: SIGNATURE,
      },
      SIGNATURE,
    );
    const server = createPinpointMcpServer({ root: ROOT, casesRoot: dir });
    const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
    client = new Client({ name: 'test', version: '0.0.0' });
    await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  });
  afterEach(async () => {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  });

  const call = async (name: string, args: Record<string, unknown>) =>
    (await client.callTool({ name, arguments: args })) as ToolReply;
  const json = (reply: ToolReply) => JSON.parse(reply.content[0]?.text ?? 'null');

  it('lists the seven tools of the technical plan', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([...TOOL_NAMES].sort());
    expect(TOOL_NAMES).toEqual([
      'reproduce',
      'shrink',
      'localize',
      'check_imports',
      'check_regex',
      'verify_patch',
      'get_case',
    ]);
  });

  it('get_case returns a summary', async () => {
    const summary = json(await call('get_case', { caseId: handle.id }));
    expect(summary).toMatchObject({
      id: handle.id,
      status: 'recorded',
      signature: { type: 'TypeError', route: 'POST /api/checkout' },
      steps: 2,
      minimal: null,
      suspects: [],
      patches: [],
    });
  });

  it('verify_patch with a malformed diff returns a gate-1 failure report', async () => {
    const reply = await call('verify_patch', { caseId: handle.id, diff: 'this is not a diff' });
    expect(reply.isError).toBeFalsy();
    const report = GateReportSchema.parse(json(reply));
    expect(report.allGreen).toBe(false);
    expect(report.results[0]).toMatchObject({
      gate: 1,
      pass: false,
      detail: expect.stringContaining('E_PATCH_APPLY'),
    });
    expect(report.results).toHaveLength(8);
  });

  it('an unknown case is a tool error carrying E_CASE_NOT_FOUND; paths outside the root are refused', async () => {
    const reply = await call('get_case', { caseId: 'c-nope' });
    expect(reply.isError).toBe(true);
    expect(reply.content[0]?.text).toMatch(/^E_CASE_NOT_FOUND: /);
    const outside = await call('check_regex', { paths: ['../elsewhere.ts'] });
    expect(outside.isError).toBe(true);
    expect(outside.content[0]?.text).toMatch(/^E_PATH: /);
  });

  it('check_regex flags the login regex', async () => {
    const findings = json(await call('check_regex', { paths: ['demo/shopzero/src/auth.ts'] }));
    expect(findings).toEqual([
      expect.objectContaining({
        guard: 'redos',
        file: 'demo/shopzero/src/auth.ts',
        severity: 'high',
      }),
    ]);
  });
});
