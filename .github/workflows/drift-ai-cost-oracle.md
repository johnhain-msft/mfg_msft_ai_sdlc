---
on:
  schedule:
    - cron: 37 7 * * 2
  workflow_dispatch:
    inputs:
      target_repo:
        description: "Optional guard: must be empty or equal the configured target repository"
        type: string
      correlation_id:
        description: Correlation id recorded in run context and failure issues
        type: string
      extra_instructions:
        description: Extra instructions appended after the registration instructions
        type: string
      dry_run:
        description: When true, create no branch, pull request or issue
        type: boolean
        default: false
  bots:
    - mfg-msft-ai-sdlc[bot]
concurrency:
  group: sdlc-drift-ai-cost-oracle
  cancel-in-progress: false
permissions:
  actions: read
  contents: read
  issues: read
  pull-requests: read
max-ai-credits: 2000
max-daily-ai-credits: 10000
network:
  allowed:
    - docs.github.com
    - github.com
    - platform.claude.com
checkout:
  - repository: johnhain-msft/ai-cost-oracle
    path: ai-cost-oracle
    current: true
    github-app:
      client-id: ${{ vars.APP_CLIENT_ID }}
      private-key: ${{ secrets.APP_PRIVATE_KEY }}
      repositories:
        - ai-cost-oracle
mcp-servers:
  context7:
    args:
      - -y
      - "@upstash/context7-mcp@latest"
    command: npx
  microsoft-learn:
    type: http
    url: https://learn.microsoft.com/api/mcp
pre-agent-steps:
  - run: |-
      set -euo pipefail
      sdk_stash=""
      trap 'if [ -n "$sdk_stash" ]; then rm -rf "$sdk_stash"; fi' EXIT
      if [ -d node_modules ]; then
        sdk_stash="$(mktemp -d "${RUNNER_TEMP:-/tmp}/gh-aw-sdk-XXXXXX")"
        mv node_modules "$sdk_stash/node_modules"
      fi
      npm ci --ignore-scripts
      if [ -n "$sdk_stash" ] && [ -d "$sdk_stash/node_modules" ]; then
        node --input-type=module -e 'import fs from "node:fs"; import path from "node:path"; const [src, dst] = process.argv.slice(1); const has = (p) => { try { fs.lstatSync(p); return true; } catch { return false; } }; const move = (a, b) => { try { fs.renameSync(a, b); } catch (e) { if (e.code !== "EXDEV") throw e; fs.cpSync(a, b, { recursive: true, verbatimSymlinks: true }); } }; fs.mkdirSync(dst, { recursive: true }); for (const e of fs.readdirSync(src)) { const s = path.join(src, e), d = path.join(dst, e); if (e.startsWith("@") || e === ".bin") { fs.mkdirSync(d, { recursive: true }); for (const c of fs.readdirSync(s)) { const sc = path.join(s, c), dc = path.join(d, c); if (!has(dc)) move(sc, dc); } } else if (!has(d)) { move(s, d); } }' "$sdk_stash/node_modules" node_modules
      fi
  - name: Prepare run context
    env:
      CONFIGURED_TARGET_REPO: johnhain-msft/ai-cost-oracle
      TARGET_REPO_INPUT: ${{ inputs.target_repo }}
      CORRELATION_ID: ${{ inputs.correlation_id }}
      EXTRA_INSTRUCTIONS: ${{ inputs.extra_instructions }}
      DRY_RUN: ${{ inputs.dry_run }}
    run: node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/drift/prepare-run.mjs" --out /tmp/gh-aw/agent --target-repo "$TARGET_REPO_INPUT" --correlation-id "$CORRELATION_ID" --extra-instructions "$EXTRA_INSTRUCTIONS" --dry-run "$DRY_RUN" --upkeep-strategy content-and-docs-sync
  - name: Deduplicate open pull requests
    env:
      CONFIGURED_TARGET_REPO: johnhain-msft/ai-cost-oracle
      APP_CLIENT_ID: ${{ vars.APP_CLIENT_ID }}
      APP_PRIVATE_KEY: ${{ secrets.APP_PRIVATE_KEY }}
    run: node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/drift/dedupe-open-prs.mjs" --out /tmp/gh-aw/agent --target-repo "$CONFIGURED_TARGET_REPO" --close-older-key sdlc-drift-ai-cost-oracle --upkeep-strategy content-and-docs-sync --project ai-cost-oracle
  - name: Find the watch index of the previous run
    env:
      GH_TOKEN: ${{ github.token }}
    run: node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/drift/previous-watch-index.mjs" --out /tmp/gh-aw/agent --workflow drift-ai-cost-oracle.lock.yml --artifact sdlc-watch-index-ai-cost-oracle
  - name: Snapshot watched sources and package manifests
    env:
      CONFIGURED_TARGET_REPO: johnhain-msft/ai-cost-oracle
    run: node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/snapshot-watch-sources.mjs" --out /tmp/gh-aw/agent --project ai-cost-oracle --checkout ai-cost-oracle --previous /tmp/gh-aw/agent/previous
  - name: Upload the watch index
    if: inputs.dry_run != true
    uses: actions/upload-artifact@v4
    with:
      name: sdlc-watch-index-ai-cost-oracle
      path: /tmp/gh-aw/agent/sources/watch-index.json
      if-no-files-found: error
post-steps:
  - name: ( set -euo pipefail; venv="${RUNNER_TEMP:?RUNNER_TEMP is not set}/ai-cost-oracle-venv"; python3 -m venv "$venv"; "$venv/bin/python" -m pip install pytest; "$venv/bin/python" -m pytest tests/ -v )
    run: ( set -euo pipefail; venv="${RUNNER_TEMP:?RUNNER_TEMP is not set}/ai-cost-oracle-venv"; python3 -m venv "$venv"; "$venv/bin/python" -m pip install pytest; "$venv/bin/python" -m pytest tests/ -v )
    working-directory: ai-cost-oracle
safe-outputs:
  github-app:
    client-id: ${{ vars.APP_CLIENT_ID }}
    private-key: ${{ secrets.APP_PRIVATE_KEY }}
    repositories:
      - ai-cost-oracle
  report-failure-as-issue: false
  threat-detection:
    continue-on-error: false
    max-ai-credits: 400
    engine:
      id: copilot
      model: detection
  create-pull-request:
    target-repo: johnhain-msft/ai-cost-oracle
    title-prefix: "chore(sdlc-drift): "
    labels:
      - automated
      - sdlc-drift
      - needs-review
    reviewers:
      - johnhain-msft
    draft: false
    branch-prefix: sdlc/
    preserve-branch-name: true
    recreate-ref: false
    close-older-pull-requests: false
    close-older-key: sdlc-drift-ai-cost-oracle
    if-no-changes: error
    exclude-lock-yml: true
    protected-files:
      policy: blocked
      exclude:
        - README.md
        - pyproject.toml
    auto-merge: false
    fallback-as-issue: false
    max: 1
    max-patch-size: 10240
  create-issue:
    target-repo: johnhain-msft/ai-cost-oracle
    title-prefix: "[sdlc-drift] "
    labels:
      - automated
      - sdlc-drift
      - drift-report
    close-older-issues: false
    max: 1
  steps:
    - name: Sequence the drift report after its pull request
      env:
        GH_AW_AGENT_OUTPUT: ${{ steps.setup-agent-output-env.outputs.GH_AW_AGENT_OUTPUT }}
      run: |-
        node --input-type=module -e '// Embedded by the renderer in the drift safe-outputs job: it needs only Node, not the factory checkout.
        import fs from "node:fs";

        const OUTPUT_ID = /^so_[A-Za-z0-9_-]{12}$/;
        const typeOf = (item) => String(item?.type ?? "").replace(/-/g, "_");

        /** Make a requested report depend on every requested PR, preserving any other explicit prerequisites. */
        export function sequenceDriftReport(items) {
          if (!Array.isArray(items)) return false;
          const pulls = items.filter((item) => typeOf(item) === "create_pull_request");
          const reports = items.filter((item) => typeOf(item) === "create_issue");
          if (pulls.length === 0 || reports.length === 0) return false;
          const ids = pulls.map((item) => {
            if (typeof item.output_id !== "string" || !OUTPUT_ID.test(item.output_id)) throw new Error("a requested pull request has no safe-output output_id: refusing to publish either output without a report dependency");
            return item.output_id;
          });
          if (new Set(ids).size !== ids.length) throw new Error("requested pull requests have duplicate safe-output output_ids: refusing to publish either output without an unambiguous report dependency");
          let changed = false;
          for (const report of reports) {
            if (Object.hasOwn(report, "depends-on") && Object.hasOwn(report, "depends_on")) throw new Error("the drift report names both dependency aliases: refusing to publish either output");
            const alias = Object.hasOwn(report, "depends-on") ? "depends-on" : "depends_on";
            const value = report[alias];
            const existing = value === undefined ? [] : Array.isArray(value) ? value : [value];
            if (existing.some((id) => typeof id !== "string" || !OUTPUT_ID.test(id)) || new Set(existing).size !== existing.length) throw new Error("the drift report has invalid safe-output prerequisites: refusing to publish either output");
            const merged = [...new Set([...existing, ...ids])];
            const dependency = merged.length === 1 ? merged[0] : merged;
            if (alias === "depends-on" && JSON.stringify(value) === JSON.stringify(dependency)) continue;
            delete report.depends_on;
            report["depends-on"] = dependency;
            changed = true;
          }
          return changed;
        }

        /** The gh-aw setup step downloaded this JSON; rewrite it atomically only when the dependency needs to be added. */
        export function sequenceDriftReportFile(file) {
          if (!file || !fs.existsSync(file)) return false;
          const text = fs.readFileSync(file, "utf8");
          if (text.trim() === "") return false;
          const output = JSON.parse(text);
          if (!sequenceDriftReport(output?.items)) return false;
          const temporary = file + ".sdlc-report-dependency.tmp";
          try {
            fs.writeFileSync(temporary, JSON.stringify(output), { flag: "wx" });
            fs.renameSync(temporary, file);
          } finally {
            if (fs.existsSync(temporary)) fs.unlinkSync(temporary);
          }
          return true;
        }
        sequenceDriftReportFile(process.env.GH_AW_AGENT_OUTPUT);'
engine:
  id: copilot
  model: opus
  copilot-sdk: true
  env:
    COPILOT_GITHUB_TOKEN: ${{ secrets.COPILOT_GITHUB_TOKEN }}
  args:
    - --allow-url
    - docs.github.com
    - --allow-url
    - github.com
    - --allow-url
    - platform.claude.com
tools:
  web-fetch: {}
  bash:
    - cat
    - cd
    - curl
    - date
    - find
    - git
    - grep
    - head
    - ls
    - node
    - python3
    - tail
    - wc
  edit: {}
jobs:
  detection:
    if: needs.agent.result == 'success'
  safe_outputs:
    if: needs.agent.result == 'success' && inputs.dry_run != true
  conclusion:
    if: inputs.dry_run != true
  escalate_failure:
    needs:
      - agent
      - detection
      - safe_outputs
    if: failure() && inputs.dry_run != true
    detection-gate: status-only
    permissions:
      actions: read
      contents: read
      issues: write
    steps:
      - uses: actions/checkout@v4
        with:
          sparse-checkout: |-
            /package.json
            /package-lock.json
            /sdlc.yaml
          sparse-checkout-cone-mode: false
          persist-credentials: false
      - run: npm ci --ignore-scripts
      - name: Escalate gate failure
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          WORKFLOW_ID: drift-ai-cost-oracle
          TARGET_REPO: johnhain-msft/ai-cost-oracle
          CORRELATION_ID: ${{ inputs.correlation_id }}
          RUN_URL: ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}
          PUBLICATION_ERROR: ${{ needs.safe_outputs.outputs.code_push_failure_errors }}
        run: node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/drift/escalate-gate-failure.mjs" --workflow-id "$WORKFLOW_ID" --target-repo "$TARGET_REPO" --correlation-id "$CORRELATION_ID" --run-url "$RUN_URL" --publication-error "$PUBLICATION_ERROR"
      - name: Escalate gate failure (zero-install fallback)
        if: failure()
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          WORKFLOW_ID: drift-ai-cost-oracle
          TARGET_REPO: johnhain-msft/ai-cost-oracle
          CORRELATION_ID: ${{ inputs.correlation_id }}
          RUN_URL: ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}
          PUBLICATION_ERROR: ${{ needs.safe_outputs.outputs.code_push_failure_errors }}
        run: |-
          set -euo pipefail
          label="sdlc-gate-failure"
          subject="${TARGET_REPO}"
          title="[sdlc-failure] ${WORKFLOW_ID} (${subject})"
          now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
          shape='^[A-Za-z0-9][A-Za-z0-9._:/+=-]{0,127}$'
          correlation="${CORRELATION_ID:-}"
          if ! [[ "$correlation" =~ $shape ]]; then correlation="run-${GITHUB_RUN_ID}-${GITHUB_RUN_ATTEMPT:-1}"; fi
          existing=""
          page=1
          while [ "$page" -le 100 ]; do
            batch="$(gh api "repos/${GITHUB_REPOSITORY}/issues?state=open&labels=${label}&per_page=100&page=${page}")"
            existing="$(jq -c --arg title "$title" '[.[] | select(.title == $title and (has("pull_request") | not))] | first // empty' <<<"$batch")"
            if [ -n "$existing" ] || [ "$(jq 'length' <<<"$batch")" -lt 100 ]; then break; fi
            page=$((page + 1))
          done
          if [ -z "$existing" ] && [ "$page" -gt 100 ]; then
            echo "more than 10000 open issues carry the label ${label} and none is '${title}': no issue is opened, because it may be further down the list" >&2
            exit 1
          fi
          history=""
          count=0
          if [ -n "$existing" ]; then
            number="$(jq -r '.number' <<<"$existing")"
            earlier="$(jq -r '.body // ""' <<<"$existing")"
            history="$(printf '%s\n' "$earlier" | sed -n '/^## History$/,$p' | grep '^- ' | tail -n 19 || true)"
            count="$(printf '%s\n' "$earlier" | sed -n 's/^| Occurrences | \([0-9][0-9]*\) |$/\1/p' | tail -n 1)"
            if [ -z "$count" ]; then count="$(printf '%s\n' "$history" | grep -c '^- ' || true)"; fi
          fi
          occurrences=$((count + 1))
          entry="- ${now} — [run](${RUN_URL}) — correlation id \`${correlation}\` — failing command: not determined (see the run)"
          publication="${PUBLICATION_ERROR:-}"
          if [ -n "$publication" ]; then
            publication="$(printf '%s' "$publication" | sed -z 's/[[:cntrl:]][[:cntrl:]]*/ /g;s/\x60/\x27/g;s/^[[:space:]]*//;s/[[:space:]]*$//')"
            if [ "${#publication}" -gt 600 ]; then publication="${publication:0:599}…"; fi
            publication="${publication//|/\\|}"
          fi
          body="$(
            printf '<!-- sdlc-gate-failure:v1 workflow=%s target=%s -->\n' "$WORKFLOW_ID" "$subject"
            printf 'The `%s` workflow failed for `%s`. The escalation script of the factory could not open this issue, so the zero-install fallback did, with `gh` and `jq` alone; the run says why.\n\n' "$WORKFLOW_ID" "$subject"
            printf '| | |\n|---|---|\n'
            printf '| Workflow | `%s` |\n' "$WORKFLOW_ID"
            printf '| Target repository | `%s` |\n' "$subject"
            printf '| Failing command | not determined (see the run) |\n'
            if [ -n "$publication" ]; then printf '| Publication error | `%s` |\n' "$publication"; fi
            printf '| Run | %s |\n' "$RUN_URL"
            printf '| Correlation id | `%s` |\n' "$correlation"
            printf '| Last failure | %s |\n' "$now"
            printf '| Occurrences | %s |\n\n' "$occurrences"
            printf '## History\n'
            if [ -n "$history" ]; then printf '%s\n' "$history"; fi
            printf '%s\n\n' "$entry"
            printf 'A second failure of the same workflow on the same target repository updates this issue instead of opening another. Close it once the cause is fixed.\n'
          )"
          if [ -n "$existing" ]; then
            gh api -X PATCH "repos/${GITHUB_REPOSITORY}/issues/${number}" -f body="$body" >/dev/null
            echo "updated issue #${number}: ${title}"
          else
            gh api -X POST "repos/${GITHUB_REPOSITORY}/issues" -f title="$title" -f body="$body" -f "labels[]=${label}" >/dev/null
            echo "opened an issue: ${title}"
          fi
  implement_report:
    needs:
      - safe_outputs
    if: needs.safe_outputs.result == 'success' && needs.safe_outputs.outputs.created_issue_number != '' && inputs.dry_run != true
    permissions:
      actions: write
    steps:
      - name: Start the implementation of the drift report
        env:
          GH_TOKEN: ${{ github.token }}
          WORKFLOW_FILE: implement-ai-cost-oracle.lock.yml
          REPORT_ISSUE: ${{ needs.safe_outputs.outputs.created_issue_number }}
          CORRELATION_ID: ${{ inputs.correlation_id || format('run-{0}-{1}', github.run_id, github.run_attempt) }}
        run: gh workflow run "$WORKFLOW_FILE" --repo "$GITHUB_REPOSITORY" --ref "$GITHUB_REF_NAME" -f report_issue="$REPORT_ISSUE" -f correlation_id="$CORRELATION_ID"
---

# Upkeep: ai-cost-oracle

You maintain the repository `johnhain-msft/ai-cost-oracle`, checked out at `ai-cost-oracle/` in the workspace. Work only inside that checkout and follow the registration instructions below.

## Registration instructions

Keep the Claude model pricing table, Copilot CLI telemetry schema, plugin manifests and documentation current against watched Anthropic and GitHub Copilot sources.

You maintain the cost-oracle plugin in this repository: a Python tool that predicts what an AI request will cost before it is spent, in US dollars for Claude (token counts priced at the published API rates) and in AI credits (AIC) for GitHub Copilot (learned from the user's own session history). Your job is to keep its price table, its readers of the two session stores, its plugin manifests and its documentation current with the sources the orchestrator watches for this project.

## What the repository holds

- `skills/cost-oracle/scripts/pricing.py`: `CLAUDE_PRICES`, the USD price per million input and output tokens of each Claude model id; the cache read and cache write multipliers of the input rate (`CACHE_READ_MULTIPLIER`, `CACHE_WRITE_5M_MULTIPLIER`, `CACHE_WRITE_1H_MULTIPLIER`); and `NANO_AIU_PER_AIC`, the conversion from the nano-AIU that Copilot records to AIC.
- `skills/cost-oracle/scripts/copilot_source.py`: reads the Copilot CLI session store `~/.copilot/session-store.db`; the AI credits that each request spent are `assistant_usage_events.total_nano_aiu`, in nano-AIU.
- `skills/cost-oracle/scripts/claude_source.py`: reads the Claude Code transcripts `~/.claude/projects/*/*.jsonl` and the token usage of their assistant turns.
- `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json`: the plugin manifest and the marketplace entry. `pyproject.toml` holds the project version.
- `skills/cost-oracle/SKILL.md` and `agents/cost-oracle.md`: the skill and the agent, which name the commands, the model ids and the folders in which Copilot CLI and Claude Code keep skills, agents and plugins.
- `README.md` and `demo/demo.md`: the overview, with its install commands, and a recorded demo run, whose raw capture is `demo/transcript.txt`.
- `tests/`: the pytest suite. `tests/test_pricing.py` pins the model lookup and the cost arithmetic.

The other modules of `skills/cost-oracle/scripts/` (the estimator, the corpus, the feedback loop and the command line) learn from session history: edit them when a corroborated Copilot CLI, Claude Code or pricing-model change requires updating how pricing, session ingestion or CLI flags work, and leave unrelated logic as is.

## What to do

1. Read `/tmp/gh-aw/agent/sources/manifest.json` and the snapshots beside it first. A source that could not be fetched, and a package manifest pattern that matched no file, are limitations to report, never something to guess.
2. Compare what the watched sources now say with what the repository states: the Anthropic pricing page (`platform.claude.com/docs/en/about-claude/pricing`) for the Claude model ids, their rates and the cache multipliers, and the Copilot CLI releases (`github.com/github/copilot-cli/releases`) and the Copilot documentation (`docs.github.com/en/copilot`) for commands, flags, plugin handling, the session store and the definition of an AI credit. Corroborate every proposed change through the `microsoft-learn` and `context7` MCP servers or by fetching the primary page itself; never change a price, a model id or a flag on the strength of a single unverified mention.
3. When Anthropic publishes a new Claude model, a new rate or a new corroborated pricing structure, update `CLAUDE_PRICES` (and `ModelPrice` / pricing helpers when warranted) in `skills/cost-oracle/scripts/pricing.py`:
   - Use the API model id as the sources print it, in the dash form that the table uses (a dot becomes a dash, as `normalize_model` does). When a source names a model without its id, record it as something you could not confirm and do not guess the id.
   - Update base input/output rates, cache multipliers (`CACHE_READ_MULTIPLIER`, `CACHE_WRITE_5M_MULTIPLIER`, `CACHE_WRITE_1H_MULTIPLIER`) and `NANO_AIU_PER_AIC` whenever corroborated primary sources publish updated values; if adding support for a new documented pricing tier requires a design choice, implement it cleanly with tests and flag the choice under `## Judgement calls — review these`.
   - Never remove a model: older transcripts and session stores still name retired ones. Report the retirement instead.
   - Read `resolve_claude_price` before you add an id: it matches a date-suffixed id by prefix, in the order of the table, so an id that is a prefix of another comes after the longer one.
   - Update the comment above the table that says when the rates were last confirmed.
4. In the same change, update and add unit tests: `tests/test_pricing.py` first, then any other test under `tests/` affected by the rate, schema or behavior change (search `tests/` for the model id, rates and changed symbols). A changed rate changes the expected cost of every test that prices that model, and a new model or schema path gets tests of its own. Work each expected value out by hand from the published rate (tokens times the rate per million), never by copying what the code under test returns.
5. When a Copilot CLI release or the Copilot documentation changes what this repository relies on (the session store and the table or columns that `copilot_source.py` reads, Claude transcript format in `claude_source.py`, plugin and marketplace commands, the folders where plugins, skills and agents are installed, or renamed flags), make substantive code and documentation updates across `skills/cost-oracle/scripts/`, `skills/cost-oracle/SKILL.md`, `agents/cost-oracle.md`, `README.md` and `pyproject.toml` (dependencies/metadata, never bumping the release version). Update prose and examples cleanly where sources require it rather than restricting edits to mechanical swaps. You cannot open a user's session store here: when the release notes leave a schema change ambiguous, record it as something you could not confirm.
6. Keep the versions aligned. `pyproject.toml` holds the version, `.claude-plugin/plugin.json` carries the same one, and `.claude-plugin/marketplace.json` declares none or the same one. Compare the three on every run and report a mismatch. Never raise a version yourself: a release is for a human to decide.
7. Run `python3 -m pytest tests/ -v` from the target checkout and fix any test failures. If Python reports `No module named pytest`, do not retry, install it, or create a shim or substitute runner. Record that pytest was unavailable in the sandbox, check the expected values of added or changed tests by hand, and continue to the required safe output. The post-agent gate installs real pytest in a separate runner virtual environment and runs the full suite before any pull request can be opened. Report your own test results or the sandbox limitation in the pull request body; do not claim the gate has already passed.
8. Write a structured change summary for the pull request body: each change, the primary source URL that supports it, the test run, a `## Judgement calls — review these` section listing any design or editorial judgement calls (files changed, source and alternatives considered), and anything you looked at but could not confirm.

## Limits

- Use only the workflow's shell allowlist: `cat`, `cd`, `curl`, `date`, `find`, `git`, `grep`, `head`, `ls`, `node`, `python3`, `tail`, and `wc`. Every command in a pipeline must be allowed. For inspection, prefer the file tools or use `head` and `tail` for line ranges and `grep` for matches instead of `sed` or `cut`. Use literal paths rather than shell variables for tool-output files, and use the edit tool for changes. If a command is denied, use an allowed alternative or report the limitation; repeated denials terminate the agent before the gate runs.
- Make source-backed changes only: no price, model id, flag or path that a corroborated source does not support. Do not rename files, delete files or invent an unverified feature.
- `README.md` and `pyproject.toml` are excluded from protected-file blocking so you may update documentation and non-version project metadata directly, while `.claude-plugin/`, `.github/`, `CODEOWNERS`, `AGENTS.md`, `DESIGN.md`, `CONTRIBUTING.md`, `SECURITY.md` and `CODE_OF_CONDUCT.md` remain protected by the pull request policy (`policy: blocked`). Do not edit protected files or dot-folders. When a corroborated change needs an edit inside `.claude-plugin/` or another protected file, leave the file as it is and give the exact edit (file, current text, new text and source) to a human in the drift report or pull request body.
- `demo/demo.md` and `demo/transcript.txt` are the recorded output of a real run: never edit them to match a new rate or model id. Name the lines that went stale and leave them for a human.
- Do not edit `install.sh` or `assets/`, and never weaken, skip or delete a test to make a run pass.
- Name the working branch `weekly-audit-YYYY-MM-DD` with the current UTC date. The `sdlc/` prefix is added when the pull request is created; do not write it yourself.
- Propose all updates through the pull request safe output for human review; never merge.
- When nothing needs to change, record that outcome and do not open a pull request.

## Run context

Read `/tmp/gh-aw/agent/run-context.json` before you start; the orchestrator wrote it for this run.

- When `extra_instructions` is not empty, follow it as well, after the instructions above and never in their place.
- When `dry_run` is `true`, do not call `create_pull_request`. Do the same evaluation and write the pull request you would have proposed (branch, title, body, draft, labels, reviewers and the files it changes) under the key `proposal` of `/tmp/gh-aw/agent/dry-run-proposal.json`, which exists already: change it with the edit tool (the workflow refuses shell `>` redirection and heredocs).

## Upkeep strategy: content-and-docs-sync

Compare the watched-source snapshots with the target's documentation, labs and presentation content, and keep them in step with what a corroborated source supports.

## Change policy: judgement-and-flag

Within the limits of the registration instructions, your pull request applies source-backed corrections, additions and judgement calls: a correction is a change where a corroborated source contradicts what this repository says, an addition is content that the sources announce and this repository does not cover yet (a new feature, setting, limit or retirement that deserves a lab step, a slide or a reference note), and a judgement call is a change that a source supports but that needs a choice which the source does not make for you. Whenever the pull request makes a judgement call, its body has a `## Judgement calls — review these` heading that lists each judgement call with the files that you changed, the source and the alternatives that you considered.

## Watched sources

Snapshots of these pages are in `/tmp/gh-aw/agent/sources/` (see `manifest.json` there for fetch results):

- Anthropic Claude API pricing (docs): https://platform.claude.com/docs/en/about-claude/pricing
- GitHub Copilot CLI releases (release-notes): https://github.com/github/copilot-cli/releases
- GitHub Copilot documentation (docs): https://docs.github.com/en/copilot

## What changed since the last run

Start with `/tmp/gh-aw/agent/sources/changes.md`. It compares this run's snapshots with the watch index of the last successful run (its first line names that run, or says that there is none and why) and lists the changelog, feed and release entries that are new since then, each once with the sources that list it, the pages and cited pages whose text changed, with the files of this repository that cite them, and the sources that could not be fetched.

When a source's first page lists none of the entries that the baseline knew, the snapshot step has read its older pages until one does, up to a limit; a source that still does not reach the baseline is listed under `## Possible gaps` with the period that neither run saw. Open the older pages of that source for that period yourself, decide those entries as well, and name the gap under `## Limitations` when you cannot.

That list is your work list, and every item of it gets a decision. Triage each item first from its title and excerpt: search this repository for the feature, setting or product that it names. Open, read and corroborate the items that touch something this repository covers or should cover, and read an entry or a page with `curl --fail --silent --show-error --location <url>` whenever its excerpt is not enough to decide, piped into `grep` or `head` when the page is long: `curl` reaches the hosts of the watched URLs and of the cited pages and no other, there is no `web_fetch` tool, and the shell has no `wget` or `gh` and refuses a redirection or a heredoc. An item that does not concern this repository is not relevant: count it, but do not list it in the report. A long list is no reason to skip items: decide each one.

The shell runs only these commands: `cat`, `cd`, `curl`, `date`, `echo`, `find`, `git`, `grep`, `head`, `ls`, `node`, `printf`, `pwd`, `python3`, `sort`, `tail`, `uniq`, `wc`, `yq`. Every command of a pipeline or a loop must be one of them, and a command substitution inside a quoted string, such as `echo "$(grep ...)"`, has been refused even when every command in it is on the list. Do not retry a refused call or a variant of it: repeated refusals end the run before anything is published. Read, list and search files with the built-in `view`, `glob` and `grep` tools, and write them with the edit tool.

## Drift report

File a drift report when at least one item of the work list is recommended or could not be confirmed, or when this run has a limitation that a human has to know about: a source that could not be fetched, or a possible gap that you could not close. File it with exactly one `create_issue` call; a human reads it, and filing it starts its implementation: a run of the workflow `implement-ai-cost-oracle` researches every item under `## Recommended` and `## Could not confirm` again and opens one pull request that closes the report, starting from the report alone. Title it `Drift report: ai-cost-oracle YYYY-MM-DD` with the current UTC date (the `[sdlc-drift] ` prefix is added for you). When there is nothing of that kind (every item is not relevant or applied by your pull request, every source was fetched and every gap closed), file no report: call `noop` with one line that says how many items you triaged and which baseline you compared with. Your pull request lists the items that it applies; the report does not list them again.

When the registration instructions above define a report of their own (such as `docs/_meta/audit-report.md` or `self-improvement-report.md`), write that report as they say on every run, a dry run and a run that changes nothing included, because the checks that run after you look for it; the body of the issue is that report followed by the sections below other than `## Summary`. Otherwise the body has these sections, in this order, and leaves out `## Recommended` and `## Could not confirm` when they would be empty:

- `## Summary`: the baseline run, what changed upstream since then and what this run did, including the pull request that it opened, if any, and one line that counts the items that you triaged as not relevant (never list them).
- `## Recommended`: a task list (`- [ ] `) of the corrections, additions and judgement calls that this run did not change and should be changed: corrections, where a corroborated source contradicts this repository; additions, content that the sources announce and this repository does not cover yet (a new feature, setting, limit or retirement that deserves a lab step, a slide or a reference note); and judgement calls, changes that a source supports but that need a choice which the source does not make for you. Each item says what to change, names the files that it concerns and links its source.
- `## Could not confirm`: a task list (`- [ ] `) of the claims that you could not corroborate, each with its source, what stopped you and the files that it would concern.
- `## Limitations`: the sources that could not be fetched, the possible gaps that you could not close and the checks that could not run.

Call `create_pull_request` before `create_issue` and name the pull request in the report. If you request both, pass that call's `output_id` as `depends-on` to `create_issue`; if the pull request cannot publish, the report must not publish either. In a dry run call neither: `/tmp/gh-aw/agent/dry-run-proposal.json` exists already with `null` under `proposal` and `report`; replace the `null` of `report` with the report that you would have filed, `{ "title": ..., "body": ... }`, using the edit tool: the shell of this workflow refuses a redirection or a heredoc. Leave it `null` when you would have filed none.

## Package manifests

Dependency versions were snapshotted from files matching:

- `pyproject.toml`

## Build commands

This project has no build commands.

## Operating rules

- Read `/tmp/gh-aw/agent/open-pr-dedup.json` before you call `create_pull_request`; skip the pull request when it lists a matching open pull request that you must not duplicate (`duplicate` is `true`: a match whose `decision` is `skip`), and list what you would have changed under `## Recommended` of the drift report instead. If your registration instructions keep specific edits (such as files blocked by the protected-files policy) out of `## Recommended`, follow those instructions and record them where the instructions direct instead. A match whose `decision` is `ignore` is an earlier pull request of this same workflow, which stays open and carries other items, the pull request of another upkeep or the implementation of an earlier report: none is a reason to skip. Never open a duplicate.
- Corroborate every proposed change through the Microsoft Learn and Context7 servers or by fetching the cited page.
- Commit rebuilt outputs and source edits to the working branch before you call `create_pull_request`.
- Never run `git push`, `gh pr` or a write-method `gh api` call and never merge: pull requests and issues are created only through the `create_pull_request` and `create_issue` safe outputs.
- The verification commands run after you finish; fix the cause of a failure rather than working around it.
- If you find no drift, record that outcome and do not open a pull request.
