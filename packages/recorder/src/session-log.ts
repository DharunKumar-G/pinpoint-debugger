import type { RecordedHttp } from './templatize';

/** A recorded request whose response may not have been sent yet. */
export type OpenStep = Omit<RecordedHttp, 'response'> & { response?: RecordedHttp['response'] };

type Session = { startedAt: number; steps: OpenStep[] };

/**
 * Requests per session, in arrival order. Step ids (s0001, …) and times (`t`, in ms) count from each
 * session's first request.
 */
export class SessionLog {
  private readonly sessions = new Map<string, Session>();

  open(
    sessionId: string,
    now: number,
    request: Pick<RecordedHttp, 'method' | 'path' | 'body'>,
  ): OpenStep {
    let session = this.sessions.get(sessionId);
    if (session === undefined) {
      session = { startedAt: now, steps: [] };
      this.sessions.set(sessionId, session);
    }
    const step: OpenStep = {
      id: `s${String(session.steps.length + 1).padStart(4, '0')}`,
      t: now - session.startedAt,
      ...request,
    };
    session.steps.push(step);
    return step;
  }

  /** The session's steps that have a response, in arrival order. */
  finished(sessionId: string): RecordedHttp[] {
    const steps = this.sessions.get(sessionId)?.steps ?? [];
    return steps.filter((step): step is RecordedHttp => step.response !== undefined);
  }

  clear(): void {
    this.sessions.clear();
  }
}
