import type { UiStep } from '@pinpoint/core';
import type { RecordedHttp } from './templatize';

/** A recorded request whose response may not have been sent yet. */
export type OpenStep = Omit<RecordedHttp, 'response'> & { response?: RecordedHttp['response'] };

type Logged = OpenStep | UiStep;
type Session = { startedAt: number; steps: Logged[] };

export function isUiStep(step: Logged | RecordedHttp): step is UiStep {
  return 'kind' in step && step.kind === 'ui';
}

/**
 * Requests and UI steps per session, in arrival order. Step ids (s0001, …) and times (`t`, in ms)
 * count from each session's first step.
 */
export class SessionLog {
  private readonly sessions = new Map<string, Session>();

  private session(sessionId: string, now: number): Session {
    let session = this.sessions.get(sessionId);
    if (session === undefined) {
      session = { startedAt: now, steps: [] };
      this.sessions.set(sessionId, session);
    }
    return session;
  }

  private nextId(session: Session): string {
    return `s${String(session.steps.length + 1).padStart(4, '0')}`;
  }

  open(
    sessionId: string,
    now: number,
    request: Pick<RecordedHttp, 'method' | 'path' | 'body'>,
  ): OpenStep {
    const session = this.session(sessionId, now);
    const step: OpenStep = { id: this.nextId(session), t: now - session.startedAt, ...request };
    session.steps.push(step);
    return step;
  }

  addUi(
    sessionId: string,
    now: number,
    event: Pick<UiStep, 'action' | 'target' | 'value'>,
  ): UiStep {
    const session = this.session(sessionId, now);
    const step: UiStep = {
      id: this.nextId(session),
      kind: 'ui',
      t: now - session.startedAt,
      action: event.action,
      ...(event.target === undefined ? {} : { target: event.target }),
      ...(event.value === undefined ? {} : { value: event.value }),
    };
    session.steps.push(step);
    return step;
  }

  /** The session's UI steps and the requests that have a response, in arrival order. */
  finished(sessionId: string): (RecordedHttp | UiStep)[] {
    const steps = this.sessions.get(sessionId)?.steps ?? [];
    return steps.filter(
      (step): step is RecordedHttp | UiStep => isUiStep(step) || step.response !== undefined,
    );
  }

  clear(): void {
    this.sessions.clear();
  }
}
