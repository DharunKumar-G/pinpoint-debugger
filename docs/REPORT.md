# Pinpoint evaluation

A checkout crash can arrive with a minute of browsing history and no reliable account of which action triggered it. Pinpoint records the session, tests which requests the failure depends on, and gives a developer or model a short reproduction with source evidence. On eleven planted crashes, every minimized sequence retained its trigger. More model calls sometimes produced a verified repair, but the benefit varied by bug and model.

## From a failure to a repair

The [ShopZero dashboard recording](media/pinpoint-shopzero.webm) shows one recorded session, its minimized recipe, the first suspect and the eight checks on the proposed repair.

| Module | Contribution |
| --- | --- |
| Recorder | Captures HTTP requests or browser events and writes a case with a failure signature. |
| Replayer and oracle | Resets the app, replays a sequence and checks whether the original failure returns. |
| Shrinker | Uses delta debugging and request dependencies to remove unnecessary steps and reduce values. |
| Localizer | Combines coverage from passing and failing runs with stack and crash-site evidence to rank source lines. |
| Explorer | Imports additional failing API sessions into the case format. |
| Guards | Collects findings about package names, API use, regular expressions and secret handling. |
| Repair loop | Drafts patches from the evidence and evaluates each candidate through eight gates in a temporary Git worktree. |
| Reporter | Exports regression tests and a readable account of the failure. The CLI, dashboard, editor and MCP server expose the same case. |

## E1 · How much history survives shrinking?

The five small apps supplied eleven recorded crashes spanning 44–72 requests. The resulting recipes contained 1–5 requests. All eleven retained the trigger. For example, ShopZero checkout fell from 44 requests to four in 29 replays. These counts measure the length of a reproducible recipe. The time a developer needs to understand that recipe is a separate study outcome.

![Recorded and minimized request counts](../bench/results/e1-steps.svg)

## E2 · Where does the faulty line rank?

| Ranking method | First place | First five | Mean EXAM |
| --- | ---: | ---: | ---: |
| Ochiai on the existing tests | 0/11 | 0/11 | 26.1% |
| Ochiai on shrink runs | 0/11 | 1/11 | 15.7% |
| Pinpoint with stack and crash evidence | 9/11 | 10/11 | 1.5% |
| Recorded model ranking from source and failure | 8/11 | 11/11 | 0.9% |

EXAM divides the rank of the first answer line by the number of executable lines. Lower is better. In the notes search case, the exception arises on a continuation line while the answer key identifies the start of the statement. That distinction put the keyed line eleventh.

![Top-one and top-five hits](../bench/results/e2-hits.svg)

## E3 · Which repairs pass all eight gates?

| Model | Raw source and log | Single evidence draft | Best-of-n ladder | Full RSA ladder |
| --- | ---: | ---: | ---: | ---: |
| Haiku | 8/11 | 6/11 | 7/11 | 8/11 |
| Opus | 5/8 | 5/8 | 6/8 | 7/8 |

The three evidence columns are cumulative. A patch that passes early counts in each later column. Both models needed six calls to fix the zero page-size case, while Haiku fixed the booking move with raw context and exhausted the evidence ladder on it. The Haiku totals therefore conceal a change in *which* bugs passed. Opus recording ended when credit ran out. The two notes cases and the closed-poll vote have no Opus result. Comparisons across models require the common subset.

![All-green repairs by setting and model](../bench/results/e3-green.svg)

## E4 · How often do the guards agree with the labels?

| Guard | True positives | False positives | True negatives | False negatives | Precision | Recall |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Package | 4 | 6 | 93 | 0 | 40.0% | 100.0% |
| ReDoS, against the committed corpus labels | 29 | 4 | 28 | 1 | 87.9% | 96.7% |

For packages, the positive label meant that the dated registry snapshot had no installable package. Only four names met that criterion. The six false positives were all installable. Two had install scripts, three matched naming heuristics and one resembled a popular package. These signals can warrant review even when a name exists. See the [disagreement review](../bench/e4-review.md).

The regex guard disagreed with four safe labels and missed one vulnerable label. Timings, the selected inputs and differences between static analysis and runtime behaviour all affect that comparison. The current counts use the original labels.

![Guard precision, recall and false-positive rate](../bench/results/e4-guards.svg)

## A trial on an outside project

After release, the published package (`pinpoint-debugger@0.1.0`) ran on [pass_gen](https://github.com/harishb2006/pass_gen), a small React and Vite password generator that Pinpoint's authors did not write. The app has no server, so only the guards applied. Through the MCP server, `check_imports` and `check_regex` reported nothing, which was correct: its packages exist and it has no regexes.

The crypto guard also reported nothing, which was wrong. The generator builds each password with `Math.random()`, which is predictable. The rule flagged `Math.random()` only when its value went straight into a variable with a secret-like name. Here it passed through `randomIndex` and `generated` before reaching `setPassword(generated)`. Version 0.1.1 follows the value through assignments and collections within the function, and flags it when it reaches a secret-named variable, call or function return. Test fixtures keep ordinary uses, such as picking a colour or an animation step, unflagged. On the same project, 0.1.1 reports `client/src/components/Passgenerator.jsx:31`.

This is one small project, checked by guards only, and the rule changed after its miss was seen. It shows that the rule had a gap, not how often such gaps occur. Version 0.1.1 also lets the dashboard show guard findings for projects without recorded failures, so it opens on this project's checks.

## Validity and next steps

Early localization prompts exposed fixed-mode branches and then their locations through blank lines. The scored model view removes those clues and maps returned lines back to the source. Repair prompts use separate release copies without fixed-mode branches. The E2 and E3 results describe these corrected inputs. The small planted zoo, partial Opus coverage, four positive package labels and timing-sensitive regex checks limit generalisation. Gate success establishes the properties exercised by the checks. Broader specifications could reject a patch that passed here.

E5 proposes a counterbalanced within-subject study with 6–10 developers. Its primary outcome is time to a verified fix, capped at 15 minutes per task. No participant results are available. [Study protocol](../bench/e5/PROTOCOL.md)

Future work includes running the full pipeline on outside Express applications, evaluating production incidents, learning dynamic invariants from passing runs, investigating why-slicing for explanations, and evaluating batch-GCD as an additional cryptographic check.
