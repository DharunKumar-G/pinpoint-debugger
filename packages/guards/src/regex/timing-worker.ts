// The code a timing worker runs, as a string for `new Worker(code, { eval: true })`: it needs no
// loader (tsx, Vitest or a bundle), and it is plain CommonJS so any Node can run it.
// workerData: { source, flags, input }. Posts the milliseconds one `test` took.
export const TIMING_WORKER = `
const { parentPort, workerData } = require('node:worker_threads');
const { source, flags, input } = workerData;
const pattern = new RegExp(source, flags);
const started = process.hrtime.bigint();
pattern.test(input);
parentPort.postMessage(Number(process.hrtime.bigint() - started) / 1e6);
`;
