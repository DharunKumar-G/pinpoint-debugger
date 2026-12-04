import { HttpError } from '../../kit/src/serve';

export type Task = {
  id: string;
  title: string;
  done: boolean;
  owner: string;
  dueDate?: string;
  tags: string[];
};

export type TaskPatch = { title?: string; done?: boolean; dueDate?: string };

/** Demo accounts: bearer token -> user name. */
export const USERS: Readonly<Record<string, string>> = { 'tok-ana': 'ana', 'tok-ben': 'ben' };

const TAG = /^([a-z0-9]+-?)+$/;
const SAFE_TAG = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const MAX_TAG = 40;

export class TaskStore {
  private readonly tasks = new Map<string, Task>();
  private nextId = 1;

  reset(): void {
    this.tasks.clear();
    this.nextId = 1;
  }

  add(fields: Omit<Task, 'id'>): Task {
    const task = { id: `t${this.nextId}`, ...fields };
    this.nextId += 1;
    this.tasks.set(task.id, task);
    return task;
  }

  get(id: string): Task {
    const task = this.tasks.get(id);
    if (task === undefined) throw new HttpError(404, 'TASK_NOT_FOUND');
    return task;
  }

  all(): Task[] {
    return [...this.tasks.values()];
  }

  remove(id: string): void {
    this.tasks.delete(id);
  }
}

/** Due dates are kept as ISO strings; clients may send anything the Date constructor reads. */
export function dueDate(value: unknown, fixed: boolean): string | undefined {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string') throw new HttpError(400, 'BAD_DUE_DATE');
  const date = new Date(value);
  if (fixed && Number.isNaN(date.getTime())) throw new HttpError(400, 'BAD_DUE_DATE');
  return date.toISOString();
}

/** Lower-case words joined by single hyphens, at most 40 characters. */
export function checkTags(value: unknown, fixed: boolean): string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new HttpError(400, 'BAD_TAG');
  const pattern = fixed ? SAFE_TAG : TAG;
  for (const tag of value) {
    if (typeof tag !== 'string' || tag.length > MAX_TAG || !pattern.test(tag)) {
      throw new HttpError(400, 'BAD_TAG');
    }
  }
  return value as string[];
}

export function applyPatch(task: Task, patch: TaskPatch, fixed: boolean): Task {
  if (patch.title !== undefined) {
    if (fixed && typeof patch.title !== 'string') throw new HttpError(400, 'BAD_TITLE');
    const title = patch.title.trim();
    if (title === '') throw new HttpError(400, 'BAD_TITLE');
    task.title = title;
  }
  if (patch.done !== undefined) task.done = patch.done === true;
  if (patch.dueDate !== undefined) {
    const due = dueDate(patch.dueDate, fixed);
    if (due === undefined) delete task.dueDate;
    else task.dueDate = due;
  }
  return task;
}

export type TaskPage = { items: Task[]; page: number; pages: number; pageNumbers: number[] };

/** One page of tasks, with the page numbers a client shows as links. */
export function paginate(all: Task[], page: number, size: number, fixed: boolean): TaskPage {
  if (fixed && size < 1) throw new HttpError(400, 'BAD_PAGE_SIZE');
  const pages = Math.ceil(all.length / size);
  const pageNumbers = Array.from({ length: pages }, (_, i) => i + 1);
  if (page < 1 || (pages > 0 && page > pages)) throw new HttpError(404, 'PAGE_NOT_FOUND');
  const start = (page - 1) * size;
  return { items: all.slice(start, start + size), page, pages, pageNumbers };
}
