import type { Session } from '../../../src/session-kit';
import { sessionLength } from '../../../src/session-kit';
import { traffic } from './traffic';

const session: Session = async (c, rng) => {
  await traffic(c, rng, sessionLength(rng));
  const note = await c.ok<{ id: string }>('POST', '/api/notes', {
    title: 'Quick thought',
    body: 'call the plumber',
  });
  await c.ok('GET', `/api/notes/${note.id}`);
  await c.crash('GET', `/api/notes/${note.id}/export`);
};
export default session;
