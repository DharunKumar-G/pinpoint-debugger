// Worktrees, app launch and AI-edit bisect: model-free, so surfaces can import it without
// loading @pinpoint/llm (as with ../gates).

export { CONFIG_FILE, loadProjectConfig } from '../config';
export { type BisectOptions, bisectCase } from './bisect';
export { launchApp, type RunningAppProcess } from './launch';
export {
  type Edit,
  type PatchInput,
  type Workspace,
  type WorkspaceOptions,
  withWorkspace,
} from './worktree';
