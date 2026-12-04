import { HttpError } from '../../kit/src/serve';

export type Note = {
  id: string;
  title: string;
  body: string;
  tags: string[];
  owner: string;
  updatedAt: number;
  shareToken?: string;
};

export type NoteInput = { title: string; body: string; tags: string[] };

export class NoteStore {
  private readonly notes = new Map<string, Note>();
  private nextId = 1;
  /** A logical clock, so replays see the same timestamps. */
  private tick = 0;

  reset(): void {
    this.notes.clear();
    this.nextId = 1;
    this.tick = 0;
  }

  add(input: NoteInput, owner: string): Note {
    const note: Note = { id: `n${this.nextId}`, ...input, owner, updatedAt: this.now() };
    this.nextId += 1;
    this.notes.set(note.id, note);
    return note;
  }

  get(id: string): Note {
    const note = this.notes.get(id);
    if (note === undefined) throw new HttpError(404, 'NOTE_NOT_FOUND');
    return note;
  }

  byShareToken(token: string): Note {
    const note = [...this.notes.values()].find((n) => n.shareToken === token);
    if (note === undefined) throw new HttpError(404, 'NOTE_NOT_FOUND');
    return note;
  }

  all(): Note[] {
    return [...this.notes.values()].sort((a, b) => b.updatedAt - a.updatedAt);
  }

  touch(note: Note): Note {
    note.updatedAt = this.now();
    return note;
  }

  remove(id: string): void {
    this.get(id);
    this.notes.delete(id);
  }

  private now(): number {
    this.tick += 1;
    return this.tick;
  }
}

/** Notes whose title or body holds every word of the query, best match first. */
export function search(notes: readonly Note[], query: { q: string }, fixed: boolean): Note[] {
  if (fixed && typeof query.q !== 'string') throw new HttpError(400, 'QUERY_REQUIRED');
  const terms = query.q
    .split(/\s+/)
    .map((term) => term.toLowerCase())
    .filter((term) => term !== '');
  const scored = notes
    .map((note) => {
      const title = note.title.toLowerCase();
      const text = `${title} ${note.body.toLowerCase()}`;
      if (!terms.every((term) => text.includes(term))) return undefined;
      return { note, score: terms.filter((term) => title.includes(term)).length };
    })
    .filter((hit) => hit !== undefined);
  return scored.sort((a, b) => b.score - a.score).map((hit) => hit.note);
}

/** The note as Markdown: title, tags line, body. */
export function exportNote(note: Note, fixed: boolean): string {
  const tags = fixed ? (note.tags ?? []) : note.tags;
  const tagLine = tags.map((tag) => `#${tag}`).join(' ');
  return [`# ${note.title}`, tagLine, '', note.body]
    .filter((line, i) => i !== 1 || line)
    .join('\n');
}
