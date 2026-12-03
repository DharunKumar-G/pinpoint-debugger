---
name: plan-next-phase
description: Expand one phase of docs/TECHNICAL_PLAN.md into a detailed, test-first task plan in docs/plans/, in the same format as the Phase 1 plan. Use when a phase gate has passed or when asked to plan phase N.
argument-hint: "[phase-number]"
disable-model-invocation: true
---

# Plan phase $ARGUMENTS

If the `superpowers:writing-plans` skill is installed, use it for the format and the self-review. Steps 1, 3 and the reuse rule below still apply.

1. **Check the previous gate.** Run the previous phase's gate commands from `docs/TECHNICAL_PLAN.md` §4 and show the output. If any fail, stop and report what failed.
2. **Read** `docs/TECHNICAL_PLAN.md` (§2 Global constraints, §3 Contracts, §4 Phase $ARGUMENTS, §5 Reuse map), the `docs/DESIGN.md` sections for the modules involved, the newest file in `docs/plans/` (copy its format), and every `research/registry.yaml` entry the phase names.
3. **Read the code that exists.** Check the real exports of the packages this phase consumes, so the Interfaces blocks match the code rather than the old plan. Note any drift in a "Plan corrections" list at the top.
4. **Write** `docs/plans/<today YYYY-MM-DD>-phase-$ARGUMENTS-<slug>.md` with:
   - Header: Goal, Architecture, Tech Stack, Spec (`docs/DESIGN.md`, `docs/TECHNICAL_PLAN.md`).
   - Global Constraints copied verbatim from §2.
   - Review Focus: the five input classes or failure modes this phase is most likely to meet that no task tests yet. Add each one's test to the task that owns the code.
   - File map, then tasks. Each task has Files, Interfaces (Consumes and Produces, with exact signatures) and steps: failing test (code with exact assertions) → run (command, expected FAIL) → implement (signature and file) → run (expected PASS) → `pnpm check` → commit.
   - For every task that implements a paper technique, the first step is `/reuse-first <registry-id>`. A task that ports code includes a parity-vector step.
   - Tag a task [H] only if §7 of the technical plan lists it.
5. **Self-review before saving.** Every §4 item for this phase has a task. Names and types match across tasks. No step says "handle edge cases" without a test. No step contains a function body that its signature and tests already determine. The plan is shorter than the code it describes.
6. **Hand off.** Show the file path and a five-line summary, then stop for human review. Don't start implementing.
