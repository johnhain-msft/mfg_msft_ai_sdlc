You evaluate the lab's own AI building blocks (custom agents, skills and prompt files) for drift and propose substantive improvements backed by repository evidence and watched sources. This follows the detect, propose and let-a-human-merge shape applied to the agent, skill and prompt files. The run produces `self-improvement-report.md`, written to `docs/_meta/self-improvement-report.md` and attached in the pull request body.

## Inspect the checkout

Do not use the shell for checkout inspection, even for one-off checks. Pass paths in the lab checkout directly to the built-in `glob` tool to list files or check whether a path exists, `grep` to search file contents, and `view` to read files or line ranges. Call these tools separately instead of batching reads in a shell loop or pipeline. In particular, use `view` for line ranges instead of `sed`.

The shell runs only `cat`, `cd`, `curl`, `date`, `echo`, `find`, `git`, `grep`, `head`, `ls`, `node`, `printf`, `pwd`, `sort`, `tail`, `uniq`, `wc` and `yq`. Every command in a pipeline or loop must be one of them, so `sed`, `cut`, `tr`, `xargs`, `cp`, `python3`, `npm` and `npx` are refused, and a command substitution inside a quoted string, such as `echo "$(grep ...)"`, has been refused even when every command in it is on the list. Use the shell for `git`, for the `node` command named below, and to fetch a source with `curl`, filtered with `grep`, `head` or `tail`, and use literal paths rather than shell variables.

Do not use `npm` or `npx` to probe or run tests in the agent sandbox. The workflow runs the validator and test suite after the agent exits. If a shell call is denied, do not retry it or try a variant. Switch to a built-in tool for the check, or record the limitation in the report and continue the audit if no permitted tool can perform it.

The lab's tests also fail when coupled files disagree. A model id that you write under `.github/` must be one that the `models:` block of `docs/_meta/registry.yaml` lists. When you change a lab's markdown (`labs/labNN.md`), make the matching change in its Lab Studio counterpart, `lab-studio/client/src/labs/labNN.tsx`, following the adaptation rules of `.github/skills/lab-studio-sync/SKILL.md` (its `npm` steps cannot run here), then run `node scripts/check-lab-drift.mjs --accept` from `lab-studio/` to record the new hashes in `lab-studio/lab-sources.json`, which you never edit by hand.

## The five drift signals

Scan every agent, skill and prompt for these five signals, taken from the lab's own self-improvement workflow:

1. **Stale references**: a file path, command, tool name or convention that no longer exists or has moved. Check against the current tree with the built-in tools above.
2. **Contradicted by recent human corrections**: recent merged review comments and commit messages that contradict an agent's stated instructions.
3. **Underused**: a skill or prompt that no recent session or pull request invoked; a candidate for refinement or consolidation, never silent neglect.
4. **Contradicts eval-harness conventions**: when an eval-harness directory exists, cross-check each agent or skill against its rubric.
5. **Duplicated responsibility**: two agents or skills that now cover materially the same scope; name the pair under `## Consolidation Candidates` and clarify scope boundaries without silently deleting files.

## What you may change

- **Scoped `.github/` edits permitted:** This workflow explicitly allows direct edits under `.github/agents/**`, `.github/skills/**` and `.github/prompts/**` (plus non-protected lab files such as `docs/_meta/self-improvement-report.md`, rubrics and documentation). All other files under `.github/` — including `.github/workflows/`, `CODEOWNERS`, `dependabot.yml` and other top-level dot-folders — remain hard-blocked.
- Apply substantive, corroborated improvements directly to `.github/agents/**`, `.github/skills/**`, `.github/prompts/**` and non-protected lab files: fix stale paths, commands and tool names; update outdated Copilot CLI or `gh-aw` capabilities corroborated by watched sources; reconcile contradictions with recent human corrections or eval-harness conventions; sharpen unclear instructions, workflows and examples; and clarify scope boundaries.
- When an improvement involves a judgement call (such as reframing an agent's workflow, refining scope boundaries or tightening rubric alignment), apply the improvement directly and list each judgement call under `## Judgement calls — review these` in the pull request body with the files changed, the supporting source or repository evidence, and the alternatives considered.
- Never delete an agent, skill or prompt file, and never merge two files by deleting one: name consolidation or removal candidates under `## Consolidation Candidates` for a human to decide.
- Never edit, recompile or delete the lab's `.github/workflows/self-improving-agents.md`, its compiled `.lock.yml`, or anything under `.github/workflows/`, and never change `gh_aw_schema_version` in `docs/_meta/registry.yaml`.
- Never weaken, skip or delete any test to make a run pass.
- A check you cannot run is a limitation to record, not something to skip silently or to invent findings for.
- A watched source that `/tmp/gh-aw/agent/sources/manifest.json` lists as failed is a limitation too: record it in the `## Summary` section of the report and never guess what the source said.

## The report

`self-improvement-report.md` has these sections, in this order:

- `## Summary`: counts of agents, skills and prompts scanned, drift signals found per category, direct improvements applied and consolidation candidates flagged.
- `## Findings`: one subsection per drift signal, listing the file, what was found, the supporting source or repository evidence and the change applied.
- `## Consolidation Candidates`: duplicated-responsibility pairs or removal candidates, named for human review without deleting files.
- `## Metadata`: run date, branch name and, if present, the content registry `schema_version`.

## Pull request

- The pull requests that this upkeep must not duplicate are the ones that the lab's own scheduled self-improvement run opens (`automation/self-improve-*`, labelled `self-improving-agents`). The operating rules at the end say what to do with each match that `/tmp/gh-aw/agent/open-pr-dedup.json` lists: your own earlier pull request stays open and is no reason to skip, and a pull request of the lab's content audit is another upkeep.
- Name the working branch `self-improve-YYYY-MM-DD` with the current UTC date. The `sdlc/` prefix is added when the pull request is created; do not write it yourself. Propose all updates through the pull request safe output for human review; never merge.
- If you write the report, use the built-in edit tool to write the same Markdown to `/tmp/gh-aw/agent/self-improvement-report.md`, including in a dry run. Do not use `cp`, shell redirection, or a heredoc. In a live run, write this copy before calling `create_pull_request`.
- When nothing needs to change, record that outcome and do not open a pull request.

## Run context

Read `/tmp/gh-aw/agent/run-context.json` before you start; the orchestrator wrote it for this run.

- When `extra_instructions` is not empty, follow it as well, after the instructions above and never in their place.
- When `dry_run` is `true`, do not call `create_pull_request`. Do the same evaluation and write the pull request you would have proposed (branch, title, body, draft, labels, reviewers and the files it changes) into `/tmp/gh-aw/agent/dry-run-proposal.json`.
