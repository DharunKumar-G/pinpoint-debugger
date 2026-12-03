// Claude through the Claude Code CLI in print mode, with the developer's own login: no API key.
// Command (checked against `claude --help`, Claude Code 2.1.335, 2026-12-04):
//   claude -p --output-format json --model <m> --tools "" --no-session-persistence
//          --strict-mcp-config --system-prompt-file <file>      (prompt on stdin)
import { spawn } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PinpointError } from '@pinpoint/core';
import { z } from 'zod';
import type { ModelProvider, ModelRequest } from '../types';

export const CLAUDE_CODE_DEFAULT_MODEL = 'claude-opus-5-5';

export type ProcessResult = { code: number | null; stdout: string; stderr: string };
export type RunProcess = (
  command: string,
  args: string[],
  opts: { input: string; cwd: string; env: Record<string, string | undefined>; timeoutMs: number },
) => Promise<ProcessResult>;

export type ClaudeCodeOptions = {
  model?: string;
  /** Default "claude" on PATH. */
  command?: string;
  timeoutMs?: number;
  run?: RunProcess;
  env?: Record<string, string | undefined>;
};

const Result = z.object({ is_error: z.boolean(), result: z.string().optional() });

/** Variables that mark a process as running inside Claude Code; a nested CLI must not inherit them. */
const SESSION_VARS = ['CLAUDECODE', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_CHILD_SESSION'];

/**
 * Each call runs one non-interactive turn with no tools, in an empty temporary folder, so the model
 * can only answer in text: it never reads or edits the project.
 */
export function claudeCodeProvider(opts: ClaudeCodeOptions = {}): ModelProvider {
  const model = opts.model ?? CLAUDE_CODE_DEFAULT_MODEL;
  const run = opts.run ?? runProcess;
  return {
    id: 'claude-code',
    model,
    async complete(req) {
      const dir = await mkdtemp(join(tmpdir(), 'pinpoint-claude-'));
      try {
        const args = ['-p', '--output-format', 'json', '--model', model, '--tools', ''];
        args.push('--no-session-persistence', '--strict-mcp-config');
        if (req.system !== undefined) {
          const systemFile = join(dir, 'system.txt');
          await writeFile(systemFile, req.system, 'utf8');
          args.push('--system-prompt-file', systemFile);
        }
        const env = { ...(opts.env ?? process.env) };
        for (const name of SESSION_VARS) delete env[name];
        const result = await run(opts.command ?? 'claude', args, {
          input: transcript(req),
          cwd: dir,
          env,
          timeoutMs: opts.timeoutMs ?? 600_000,
        });
        if (result.code !== 0) {
          throw new PinpointError(
            'E_MODEL',
            `claude -p exited with ${result.code}: ${(result.stderr || result.stdout).trim().slice(0, 500)}`,
          );
        }
        const parsed = Result.safeParse(JSON.parse(result.stdout));
        if (!parsed.success || parsed.data.is_error || parsed.data.result === undefined) {
          throw new PinpointError('E_MODEL', `claude -p failed: ${result.stdout.slice(0, 500)}`);
        }
        return parsed.data.result;
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}

/** One user message as is; a longer conversation as a labelled transcript. */
function transcript(req: ModelRequest): string {
  const [only, ...rest] = req.messages;
  if (only !== undefined && rest.length === 0 && only.role === 'user') return only.content;
  return req.messages
    .map((m) => `${m.role === 'user' ? 'User' : 'Assistant'}:\n${m.content}`)
    .join('\n\n');
}

function runProcess(...[command, args, opts]: Parameters<RunProcess>): Promise<ProcessResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: opts.cwd,
      env: opts.env,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill(), opts.timeoutMs);
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(new PinpointError('E_MODEL', `could not start ${command}: ${error.message}`));
    });
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    child.stdin.end(opts.input, 'utf8');
  });
}
