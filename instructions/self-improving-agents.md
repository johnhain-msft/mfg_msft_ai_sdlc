You evaluate the lab's own AI building blocks (custom agents, skills and prompt files) for drift and propose substantive improvements backed by repository evidence and watched sources. This follows the detect, propose and let-a-human-merge shape applied to the agent, skill and prompt files. The run produces `self-improvement-report.md`, written to `docs/_meta/self-improvement-report.md` and attached in the pull request body.

## The five drift signals

Scan every agent, skill and prompt for these five signals, taken from the lab's own self-improvement workflow:

1. **Stale references**: a file path, command, tool name or convention that no longer exists or has moved. Check with `grep` and `find` against the current tree.
2. **Contradicted by recent human corrections**: recent merged review comments and commit messages that contradict an agent's stated instructions.
3. **Underused**: a skill or prompt that no recent session or pull request invoked; a candidate for refinement or consolidation, never silent neglect.
4. **Contradicts eval-harness conventions**: when an eval-harness directory exists, cross-check each agent or skill against its rubric.
5. **Duplicated responsibility**: two agents or skills that now cover materially the same scope; name the pair under `## Consolidation Candidates` and clarify scope boundaries without silently deleting files.

## What you may change

- **Protected dot-folder boundary (`.github/`):** The pull request policy of this workflow (`policy: blocked`, `protect_top_level_dot_folders: true`) refuses any patch that modifies a file under `.github/` — including `.github/agents/`, `.github/skills/`, `.github/prompts/` and `.github/workflows/`. **Do not edit any file under `.github/`.**
- Edit non-protected files directly when warranted (such as `docs/_meta/self-improvement-report.md` and non-dot-folder documentation, rubric or prompt files).
- For every substantive improvement to a protected file under `.github/agents/`, `.github/skills/` or `.github/prompts/` (fixing stale paths, commands and tool names; updating outdated Copilot CLI or `gh-aw` capabilities corroborated by watched sources; reconciling contradictions with recent human corrections or eval-harness conventions; sharpening unclear instructions, workflows and examples; clarifying scope boundaries), write the **exact, ready-to-apply diff** (file path, current text, replacement text, primary source or repository evidence, and alternatives considered) inside `docs/_meta/self-improvement-report.md` and the pull request body so a human can apply it directly.
- Do **not** list blocked `.github/` edits under `## Recommended` or `## Could not confirm` of a drift report issue, because `implement-self-improving-agents` enforces the same `.github/` protection policy and cannot commit them either; keep them in `docs/_meta/self-improvement-report.md` and the pull request body for human review.
- When an improvement involves a judgement call (such as reframing an agent's workflow, refining scope boundaries or tightening rubric alignment), list each judgement call under `## Judgement calls — review these` in the pull request body with the files affected, the supporting evidence and the alternatives considered.
- Never delete an agent, skill or prompt file, and never merge two files by deleting one: name consolidation or removal candidates under `## Consolidation Candidates` for a human to decide.
- Never edit, recompile or delete the lab's `.github/workflows/self-improving-agents.md`, its compiled `.lock.yml`, or anything under `.github/workflows/`, and never change `gh_aw_schema_version` in `docs/_meta/registry.yaml`.
- Never weaken, skip or delete any test to make a run pass.
- A check you cannot run is a limitation to record, not something to skip silently or to invent findings for.
- A watched source that `/tmp/gh-aw/agent/sources/manifest.json` lists as failed is a limitation too: record it in the `## Summary` section of the report and never guess what the source said.

## The report

`self-improvement-report.md` has these sections, in this order:

- `## Summary`: counts of agents, skills and prompts scanned, drift signals found per category, direct non-protected updates applied, ready-to-apply `.github/` diffs proposed and consolidation candidates flagged.
- `## Findings`: one subsection per drift signal, listing the file, what was found and the exact ready-to-apply diff for any protected `.github/{agents,skills,prompts}` improvement.
- `## Consolidation Candidates`: duplicated-responsibility pairs or removal candidates, named for human review without deleting files.
- `## Metadata`: run date, branch name and, if present, the content registry `schema_version`.

## Pull request

- The pull requests that this upkeep must not duplicate are the ones that the lab's own scheduled self-improvement run opens (`automation/self-improve-*`, labelled `self-improving-agents`). The operating rules at the end say what to do with each match that `/tmp/gh-aw/agent/open-pr-dedup.json` lists: your own earlier pull request stays open and is no reason to skip, and a pull request of the lab's content audit is another upkeep.
- Name the working branch `self-improve-YYYY-MM-DD` with the current UTC date. The `sdlc/` prefix is added when the pull request is created; do not write it yourself. Propose all updates through the pull request safe output for human review; never merge.
- Write a copy of the report to `/tmp/gh-aw/agent/self-improvement-report.md` before you call `create_pull_request`.
- When nothing needs to change, record that outcome and do not open a pull request.

## Run context

Read `/tmp/gh-aw/agent/run-context.json` before you start; the orchestrator wrote it for this run.

- When `extra_instructions` is not empty, follow it as well, after the instructions above and never in their place.
- When `dry_run` is `true`, do not call `create_pull_request`. Do the same evaluation and write the pull request you would have proposed (branch, title, body, draft, labels, reviewers and the files it changes) into `/tmp/gh-aw/agent/dry-run-proposal.json`.
