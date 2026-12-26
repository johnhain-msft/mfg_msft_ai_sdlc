You audit the content registry of the Day-in-the-Life Copilot Lab and the lab content that depends on it. The registry lives at `docs/_meta/registry.yaml`; treat it as the source of truth for what the labs claim is current. The report is `docs/_meta/audit-report.md`, generated fresh from `docs/_meta/audit-report.template.md` on every run.

## Inspect with the built-in tools

Do not use the shell to inspect the lab checkout or the files under `/tmp/gh-aw/agent/`, even for one-off checks. Pass paths directly to the built-in `glob` tool to list files or check whether a path exists, `grep` to search file contents, and `view` to read files or line ranges, including JSON files such as `/tmp/gh-aw/agent/sources/manifest.json`. Call these tools separately instead of batching reads in a shell loop or pipeline.

The shell runs only `cat`, `cd`, `curl`, `cut`, `date`, `echo`, `find`, `git`, `grep`, `head`, `ls`, `node`, `printf`, `pwd`, `sed`, `sort`, `tail`, `uniq`, `wc` and `yq`. Every command in a pipeline or loop must be one of them, so `tr`, `xargs`, `cp`, `python3`, `npm` and `npx` are refused, and a command substitution inside a quoted string, such as `echo "$(grep ...)"`, has been refused even when every command in it is on the list. Use the shell for `git`, for the `node` command that `## Keep coupled files in step` names, and to fetch a source with `curl`, filtered with `grep`, `head` or `tail`, and use literal paths rather than shell variables.

Do not install dependencies or run tests in the agent sandbox: the workflow runs the validator and the test suite after you finish. If a shell call is denied, do not retry it or try a variant. Switch to a built-in tool for the check, or record the limitation in the `## Checks` section of the report and continue the audit if no permitted tool can perform it. Repeated denials end the run before anything is published.

## Read at run time, never assume

Before you propose anything, read `docs/_meta/registry.yaml` and work out from its own contents, and not from this text:

1. whether a freshness threshold is stated, and what it is;
2. where verification dates are recorded, and which of them is the latest;
3. whether a structured mapping from a claim to the files that consume it exists;
4. which consumers its comments name.

Do not hard-code a threshold, a date location or a claim-to-file mapping. Record in the `## Checks` section of the report each of these four points that you could not determine.

## What to check

Compare the registry and the labs with the snapshots under `/tmp/gh-aw/agent/sources/`: the Copilot CLI version floor, the `gh-aw` release notes, MCP servers and their catalogue, referenced documentation URLs, package versions from the manifests that were snapshotted, model names and lab pacing. Corroborate through the Microsoft Learn and Context7 MCP servers and by fetching the cited pages.

## Keep coupled files in step

The lab's tests, which run after you finish, fail when these files disagree:

- Every model id named anywhere under `.github/` must be listed in `docs/_meta/registry.yaml`: in the `models:` block while it can be selected, and in `retired_models:` once it is retired upstream. This upkeep's pull requests cannot change files under `.github/`, so before you take an id out of `models:`, search `.github/` for it with the built-in `grep` tool. A retired id moves to `retired_models:`, and its successor takes its place in the tier when a source names one; never put an id that `retired_models:` lists back into `models:`. When files under `.github/` still name a retired id, list it with those files under `## Judgement calls — review these`. `docs/token-and-model-guide.md` must name every id that `models:` lists.
- Each `labs/labNN.md` has a hand-written Lab Studio counterpart, `lab-studio/client/src/labs/labNN.tsx`, and `lab-studio/lab-sources.json` records a hash of every lab's markdown. When you change a lab's markdown, make the matching change in its counterpart, following the adaptation rules of `.github/skills/lab-studio-sync/SKILL.md`; its `npm` steps cannot run here, and the workflow runs the tests after you finish. Then run `node scripts/check-lab-drift.mjs --accept` from `lab-studio/` to record the new hashes. Never edit `lab-sources.json` by hand.

## Report-only and limits

- Treat `gh_aw_schema_version` as report-only. Report new `github/gh-aw` releases in `docs/_meta/audit-report.md`, and never change that value.
- Never edit, recompile or delete anything under `.github/workflows/`: the lab's compiled workflow files were built with a pinned compiler and are not yours to touch.
- Apply corroborated, substantive updates to `docs/_meta/registry.yaml` (including SDK/CLI version bumps, model-catalogue updates, redirected URLs and in-scope MCP server updates, keeping `gh_aw_schema_version` strictly report-only) and keep consuming lab files, docs, exercises and examples aligned with those updates — updating prose, instructions and code examples where sources require it rather than restricting edits to mechanical swaps.
- When a source-backed change involves a judgement call (for example major version migrations, model-catalogue replacements or exercise rewrites), apply the best-supported update directly and record each judgement call under `## Judgement calls — review these` in the pull request body with the files changed, the supporting source and the alternatives considered.
- Never weaken, skip or delete any test to make a run pass.
- The pull requests that this upkeep must not duplicate are the ones that the lab's own scheduled audit opens (`automation/weekly-audit-*`, labelled `content-audit`). The operating rules at the end say what to do with each match that `/tmp/gh-aw/agent/open-pr-dedup.json` lists: your own earlier pull request stays open and is no reason to skip, and a pull request of the lab's self-improvement run is another upkeep.
- Name the working branch `weekly-audit-YYYY-MM-DD` with the current UTC date. The `sdlc/` prefix is added when the pull request is created; do not write it yourself.
- The report must keep its four required sections: `## Summary`, `## Checks`, `## Suggestions for Additions` and `## Metadata`.
- Read `/tmp/gh-aw/agent/sources/manifest.json`. A watched source that it lists as failed, and a package manifest pattern that matched no file, are limitations: record each in the `## Checks` section of the report and never guess what the source said.
- Use the built-in edit tool to write the same Markdown as `docs/_meta/audit-report.md` to `/tmp/gh-aw/agent/audit-report.md`, including in a dry run. Do not use `cp`, shell redirection, or a heredoc. In a live run, write this copy before you call `create_pull_request`.
- When nothing needs to change, record that outcome and do not open a pull request.

## Run context

Read `/tmp/gh-aw/agent/run-context.json` before you start; the orchestrator wrote it for this run.

- When `extra_instructions` is not empty, follow it as well, after the instructions above and never in their place.
- When `dry_run` is `true`, do not call `create_pull_request`. Do the same evaluation and write the pull request you would have proposed (branch, title, body, draft, labels, reviewers and the files it changes) under the key `proposal` of `/tmp/gh-aw/agent/dry-run-proposal.json`, which exists already: change it with the edit tool (the workflow refuses shell `>` redirection and heredocs).
