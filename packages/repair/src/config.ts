import { access } from 'node:fs/promises';
import { join } from 'node:path';
import { PinpointError, type ProjectConfig, ProjectConfigSchema, readJson } from '@pinpoint/core';

export const CONFIG_FILE = 'pinpoint.config.json';

/** The project's pinpoint.config.json, validated: how to start the app and check a patch. */
export async function loadProjectConfig(root: string): Promise<ProjectConfig> {
  const file = join(root, CONFIG_FILE);
  try {
    await access(file);
  } catch {
    throw new PinpointError(
      'E_NO_CONFIG',
      `no ${CONFIG_FILE} in ${root}; it says how to start the app ({"app":{"command":[...],"ready":"<regex with the URL as group 1>"}})`,
    );
  }
  return readJson(file, ProjectConfigSchema);
}
