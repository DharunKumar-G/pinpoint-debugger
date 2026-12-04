# E4 disagreements against the recorded labels

The package guard evaluated the saved npm metadata at the benchmark clock, 2026-12-04. All six entries below were installable. Each row gives the reason the guard actually emitted.

| Package | Recorded reason |
| --- | --- |
| @mongodb-js/zstd | Version 7.0.1 runs an install script. |
| cld | Version 2.10.1 runs an install script. |
| fast-uri | The name starts with fast-. |
| node-apple-receipt-verify | The name starts with node-. |
| stack-utils | The name ends with -utils. |
| xmlbuilder2 | Its name is close to xmlbuilder. |

The regex comparison below uses the frozen corpus and ordinary benchmark replay. A safe label describes the corpus oracle result for its selected input. A guard finding uses a separate analysis and timing check. The discrepancy alone cannot establish a new label.

| Corpus entry | Source in the corpus | Observed disagreement |
| --- | --- | --- |
| glob-parent-5.1.2 | Enclosure check in the release addressing CVE-2020-28469 | Flagged, labelled safe |
| color-string-1.5.5-hwb | HWB parser in the release addressing CVE-2021-29060 | Flagged, labelled safe |
| ansi-regex-5.0.1 | Release addressing CVE-2021-3807 | Flagged, labelled safe |
| hosted-git-info-shortcut-test | isGitHubShorthand in 2.8.8 | Flagged, labelled safe |
| trim-0.0.1-both | Global trim expression in 0.0.1, CVE-2020-7753 | Missed, labelled vulnerable |

All five labels are retained. Running the guard’s static analyzer on the frozen trim entry returned `safe`. The guard therefore skipped its runtime confirmation step for this entry. Independent adjudication of the four safe-label disagreements remains open.
