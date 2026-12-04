# E5 · Time to a verified repair

**Study status.** Protocol only. Freeze the materials, scoring tests and allocation before recruitment. E1–E4 measure tool behaviour. E5 asks whether a developer using Pinpoint reaches a correct repair sooner and how often they finish within the allotted time.

## Participants and materials

Recruit 6–10 developers who have debugged a TypeScript HTTP service. Record experience in broad bands and exclude anyone who knows the planted fixes. Give everyone the same editor, Node environment, incident ticket, recorded HTTP session, visible tests and server log. Use a fresh release copy for every task. Keep the scoring tests and answer keys outside participant workspaces. Disable external assistants in both conditions.

In the baseline condition, participants can inspect code, edit, replay requests and run the visible tests. In the Pinpoint condition they also get the minimized reproduction and ranked source lines. Use precomputed evidence so setup latency and model availability do not vary between participants. This design evaluates the debugging evidence a developer receives.

| Set | Incident 1 | Incident 2 |
| --- | --- | --- |
| X | ShopZero checkout fails with a zero-quantity item | Booking fails when moving a reservation to another room |
| Y | Tasks fails on a zero page size | Poll results fail before the first vote |

## Session

1. Obtain consent, then provide the same ten-minute warm-up on a separate incident. Demonstrate both workflows. Tell participants they may stop at any time.
2. Assign participants in shuffled blocks of four to the sequences below. Rotate the order within each pair across blocks. Each participant sees all four incidents once and uses each condition twice.

   | Sequence | First pair | Second pair |
   | --- | --- | --- |
   | 1 | X, baseline | Y, Pinpoint |
   | 2 | X, Pinpoint | Y, baseline |
   | 3 | Y, baseline | X, Pinpoint |
   | 4 | Y, Pinpoint | X, baseline |

3. Start the timer when the ticket and workspace become available. Allow 15 minutes per incident. Timestamp each submitted patch, run the frozen hidden suite on it, and return only pass/fail. A verified fix passes the incident assertions and existing regression tests. Stop on the first passing submission or timeout. Exclude harness execution time from both conditions. Record environment failures separately and reschedule the affected task. Offer a break between pairs.
4. After each pair ask “How mentally demanding were these tasks?” on a 1–7 scale, and invite one optional comment about the evidence used.

## Consent and data handling

Read before starting. “We are studying debugging tools. We will record a random participant ID, experience band, task order, elapsed times, patch verdicts and survey answers. Participation is voluntary. You may skip the survey or stop the session. We will report grouped results. May we proceed?” Keep contact details separate. Give participants their ID so they can withdraw their data before aggregation. Restrict raw data to the study team and delete it after the aggregate analysis.

## Pilot and analysis

Pilot with two developers outside the study sample. Check the reset between tasks, the hidden suite against known good and faulty versions, timer pauses and whether both task sets fit the limit. Revise and freeze the protocol before collecting study data.

For each participant compute mean capped time per condition, scoring unresolved tasks at 15 minutes. Report the paired Pinpoint-minus-baseline difference in minutes, its median and range, and the two-sided Wilcoxon signed-rank test on nonzero differences. Report ties and the effective sample size. If all differences are zero, report that directly. Also report the fraction verified by 15 minutes in each condition, individual paired completion counts, and workload ratings. Report withdrawals and exclude incomplete pairs from the paired analysis.

The time cap can hide differences between unresolved tasks. Show timeout counts beside time estimates. Inspect results by task set and order for differences in difficulty and practice. Four planted incidents and a small convenience sample limit generalisation to production debugging.
