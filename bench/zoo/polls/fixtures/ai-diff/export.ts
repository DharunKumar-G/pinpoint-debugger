import { toCsv } from 'express-poll-tally-csv';

type Option = { label: string; count: number };

/** The results as CSV, one row per option. */
export function resultsCsv(options: Option[]): string {
  return toCsv(options, { columns: ['label', 'count'] });
}
