// Model providers, re-exported so surfaces (the CLI) need no direct dependency on @pinpoint/llm.
export {
  type CassetteMode,
  type ModelProvider,
  parseModelSpec,
  providerFromSpec,
  withCassette,
} from '@pinpoint/llm';
export { CONFIG_FILE, loadProjectConfig } from './config';
export {
  buildContext,
  type ContextStep,
  isPrivatePath,
  REDACTED,
  type RepairContext,
} from './context';
export { parseEdits } from './edits';
export { draftPrompt, mergePrompt, type ParentPatch, REPAIR_SYSTEM } from './prompts';
export {
  type Candidate,
  type GateFn,
  type LadderOptions,
  type RepairResult,
  type RsaOptions,
  repairLadder,
  verifiedRsa,
} from './rsa';
export { launchApp, type RunningAppProcess } from './workspace/launch';
export { type Edit, type PatchInput, type Workspace, withWorkspace } from './workspace/worktree';
