import { join } from 'node:path';
import { type Dashboard, startDashboard } from '@pinpoint/dashboard';
import type { CliIO } from '../main';

export type DashboardRun = {
  port?: number | undefined;
  /** Resolves when the dashboard should stop (default: Ctrl+C or SIGTERM). */
  until?: Promise<unknown>;
};

/** `pinpoint dashboard`: the case browser for this project's `.pinpoint/` on 127.0.0.1. */
export async function dashboardCommand(io: CliIO, run: DashboardRun = {}): Promise<number> {
  const dashboard: Dashboard = await startDashboard({
    root: join(io.cwd, '.pinpoint'),
    ...(run.port === undefined ? {} : { port: run.port }),
  });
  io.stdout.write(`Pinpoint dashboard: ${dashboard.url}\n`);
  await (run.until ?? untilSignal());
  await dashboard.close();
  return 0;
}

function untilSignal(): Promise<void> {
  return new Promise((resolve) => {
    process.once('SIGINT', () => resolve());
    process.once('SIGTERM', () => resolve());
  });
}
