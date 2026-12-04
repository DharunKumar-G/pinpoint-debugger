import { HttpError } from '../../kit/src/serve';

export type Option = { id: string; label: string; count: number };
export type Poll = {
  id: string;
  question: string;
  /** Option ids and labels, fixed when the poll is created. */
  choices: { id: string; label: string }[];
  /** Live counts while the poll is open. */
  tally: Option[];
  /** Counts frozen when the poll closes. */
  final: Option[];
  closed: boolean;
};

export type Results = {
  pollId: string;
  closed: boolean;
  total: number;
  options: (Option & { share: number })[];
  winner: { id: string; label: string; count: number } | null;
};

const MAX_OPTIONS = 8;

export class PollStore {
  private readonly polls = new Map<string, Poll>();
  private nextId = 1;

  reset(): void {
    this.polls.clear();
    this.nextId = 1;
  }

  create(question: string, labels: unknown): Poll {
    if (!Array.isArray(labels) || labels.length < 2 || labels.length > MAX_OPTIONS) {
      throw new HttpError(400, 'BAD_OPTIONS');
    }
    const choices = labels.map((label, i) => {
      if (typeof label !== 'string' || label.trim() === '') throw new HttpError(400, 'BAD_OPTIONS');
      return { id: `o${i + 1}`, label: label.trim() };
    });
    const poll: Poll = {
      id: `poll${this.nextId}`,
      question,
      choices,
      tally: choices.map((c) => ({ ...c, count: 0 })),
      final: [],
      closed: false,
    };
    this.nextId += 1;
    this.polls.set(poll.id, poll);
    return poll;
  }

  get(id: string): Poll {
    const poll = this.polls.get(id);
    if (poll === undefined) throw new HttpError(404, 'POLL_NOT_FOUND');
    return poll;
  }

  all(): Poll[] {
    return [...this.polls.values()];
  }
}

export function vote(poll: Poll, optionId: string, fixed: boolean): Option {
  if (!poll.choices.some((c) => c.id === optionId)) throw new HttpError(404, 'OPTION_NOT_FOUND');
  if (fixed && poll.closed) throw new HttpError(409, 'POLL_CLOSED');
  const option = poll.tally.find((o) => o.id === optionId) as Option;
  option.count++;
  return option;
}

export function close(poll: Poll): Poll {
  if (poll.closed) return poll;
  poll.final = poll.tally.map((o) => ({ ...o }));
  poll.tally = [];
  poll.closed = true;
  return poll;
}

/** Counts, shares of the vote, and the leading option (the earliest one on a tie). */
export function results(poll: Poll, fixed: boolean): Results {
  const counts = poll.closed ? poll.final : poll.tally;
  const total = counts.reduce((sum, o) => sum + o.count, 0);
  const options = counts.map((o) => ({
    ...o,
    share: total === 0 ? 0 : Math.round((o.count / total) * 1000) / 10,
  }));
  const voted = options.filter((o) => o.count > 0);
  if (fixed && voted.length === 0)
    return { pollId: poll.id, closed: poll.closed, total, options, winner: null };
  const leader = voted.reduce((best, o) => (o.count > best.count ? o : best));
  return {
    pollId: poll.id,
    closed: poll.closed,
    total,
    options,
    winner: { id: leader.id, label: leader.label, count: leader.count },
  };
}
