---
on:
  schedule:
    - cron: 41 5 * * 0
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
  group: sdlc-drift-copilot-lab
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
    - blog.github.com
    - docs.github.com
    - github.blog
    - github.com
checkout:
  - repository: ms-mfg-community/day-in-the-life-copilot-lab
    path: day-in-the-life-copilot-lab
    current: true
    github-app:
      client-id: ${{ vars.APP_CLIENT_ID }}
      private-key: ${{ secrets.APP_PRIVATE_KEY }}
      repositories:
        - day-in-the-life-copilot-lab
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
      CONFIGURED_TARGET_REPO: ms-mfg-community/day-in-the-life-copilot-lab
      TARGET_REPO_INPUT: ${{ inputs.target_repo }}
      CORRELATION_ID: ${{ inputs.correlation_id }}
      EXTRA_INSTRUCTIONS: ${{ inputs.extra_instructions }}
      DRY_RUN: ${{ inputs.dry_run }}
    run: node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/drift/prepare-run.mjs" --out /tmp/gh-aw/agent --target-repo "$TARGET_REPO_INPUT" --correlation-id "$CORRELATION_ID" --extra-instructions "$EXTRA_INSTRUCTIONS" --dry-run "$DRY_RUN" --upkeep-strategy content-and-docs-sync --factory-dir node_modules/ai-sdlc-factory --stage-scripts scripts/validate-copilot-lab-audit.mjs
  - name: Deduplicate open pull requests
    env:
      CONFIGURED_TARGET_REPO: ms-mfg-community/day-in-the-life-copilot-lab
      APP_CLIENT_ID: ${{ vars.APP_CLIENT_ID }}
      APP_PRIVATE_KEY: ${{ secrets.APP_PRIVATE_KEY }}
    run: node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/drift/dedupe-open-prs.mjs" --out /tmp/gh-aw/agent --target-repo "$CONFIGURED_TARGET_REPO" --close-older-key sdlc-drift-copilot-lab --upkeep-strategy content-and-docs-sync --project copilot-lab
  - name: Find the watch index of the previous run
    env:
      GH_TOKEN: ${{ github.token }}
    run: node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/drift/previous-watch-index.mjs" --out /tmp/gh-aw/agent --workflow drift-copilot-lab.lock.yml --artifact sdlc-watch-index-copilot-lab
  - name: Snapshot watched sources and package manifests
    env:
      CONFIGURED_TARGET_REPO: ms-mfg-community/day-in-the-life-copilot-lab
    run: node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/snapshot-watch-sources.mjs" --out /tmp/gh-aw/agent --project copilot-lab --checkout day-in-the-life-copilot-lab --previous /tmp/gh-aw/agent/previous
  - name: Upload the watch index
    if: inputs.dry_run != true
    uses: actions/upload-artifact@v4
    with:
      name: sdlc-watch-index-copilot-lab
      path: /tmp/gh-aw/agent/sources/watch-index.json
      if-no-files-found: error
post-steps:
  - name: ( set -euo pipefail; copy="${RUNNER_TEMP:?RUNNER_TEMP is not set}/gh-aw/sdlc-validator"; cmp -s "$copy/scripts/validate-copilot-lab-audit.mjs" "$GITHUB_WORKSPACE/scripts/validate-copilot-lab-audit.mjs" || { echo "scripts/validate-copilot-lab-audit.mjs is not the copy that prepare-run made before the agent started" >&2; exit 1; }; cmp -s "$copy/node_modules/ai-sdlc-factory/package.json" "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory"/package.json || { echo "node_modules/ai-sdlc-factory/package.json is not the copy that prepare-run made before the agent started" >&2; exit 1; }; diff -rq "$copy/node_modules/ai-sdlc-factory/src/drift/lib" "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory"/src/drift/lib >&2 || { echo "node_modules/ai-sdlc-factory/src/drift/lib is not the copy that prepare-run made before the agent started" >&2; exit 1; }; ! test -e "$GITHUB_WORKSPACE/scripts/node_modules" || { echo "scripts/node_modules is not the copy that prepare-run made before the agent started" >&2; exit 1; }; node "$copy/scripts/validate-copilot-lab-audit.mjs" )
    run: ( set -euo pipefail; copy="${RUNNER_TEMP:?RUNNER_TEMP is not set}/gh-aw/sdlc-validator"; cmp -s "$copy/scripts/validate-copilot-lab-audit.mjs" "$GITHUB_WORKSPACE/scripts/validate-copilot-lab-audit.mjs" || { echo "scripts/validate-copilot-lab-audit.mjs is not the copy that prepare-run made before the agent started" >&2; exit 1; }; cmp -s "$copy/node_modules/ai-sdlc-factory/package.json" "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory"/package.json || { echo "node_modules/ai-sdlc-factory/package.json is not the copy that prepare-run made before the agent started" >&2; exit 1; }; diff -rq "$copy/node_modules/ai-sdlc-factory/src/drift/lib" "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory"/src/drift/lib >&2 || { echo "node_modules/ai-sdlc-factory/src/drift/lib is not the copy that prepare-run made before the agent started" >&2; exit 1; }; ! test -e "$GITHUB_WORKSPACE/scripts/node_modules" || { echo "scripts/node_modules is not the copy that prepare-run made before the agent started" >&2; exit 1; }; node "$copy/scripts/validate-copilot-lab-audit.mjs" )
    working-directory: day-in-the-life-copilot-lab
  - name: ( set -euo pipefail; for f in tests/content-currency/registry-consumed.test.ts tests/lab-structure/lab10-contract.test.ts tests/workshop/time-budget.test.ts; do test -f "$f" || { echo "missing required test file $f" >&2; exit 1; }; done; GH_DATA_DIR="$(mktemp -d)"; export GH_DATA_DIR; XDG_DATA_HOME="$GH_DATA_DIR"; export XDG_DATA_HOME; gh extension install github/gh-aw --pin v0.86.2; npm ci; VALLY="$(sed -nE "s/^vally_cli_version:[[:space:]]*[\"']?([0-9][0-9A-Za-z.+-]*)[\"']?[[:space:]]*(#.*)?$/\1/p" docs/_meta/registry.yaml)"; test -n "$VALLY" || { echo "docs/_meta/registry.yaml names no version of the Vally CLI (vally_cli_version)" >&2; exit 1; }; npm install --prefix "$GH_DATA_DIR/vally" --no-audit --no-fund "@microsoft/vally-cli@$VALLY"; PATH="$GH_DATA_DIR/vally/node_modules/.bin:$PATH"; export PATH; npm test )
    run: ( set -euo pipefail; for f in tests/content-currency/registry-consumed.test.ts tests/lab-structure/lab10-contract.test.ts tests/workshop/time-budget.test.ts; do test -f "$f" || { echo "missing required test file $f" >&2; exit 1; }; done; GH_DATA_DIR="$(mktemp -d)"; export GH_DATA_DIR; XDG_DATA_HOME="$GH_DATA_DIR"; export XDG_DATA_HOME; gh extension install github/gh-aw --pin v0.86.2; npm ci; VALLY="$(sed -nE "s/^vally_cli_version:[[:space:]]*[\"']?([0-9][0-9A-Za-z.+-]*)[\"']?[[:space:]]*(#.*)?$/\1/p" docs/_meta/registry.yaml)"; test -n "$VALLY" || { echo "docs/_meta/registry.yaml names no version of the Vally CLI (vally_cli_version)" >&2; exit 1; }; npm install --prefix "$GH_DATA_DIR/vally" --no-audit --no-fund "@microsoft/vally-cli@$VALLY"; PATH="$GH_DATA_DIR/vally/node_modules/.bin:$PATH"; export PATH; npm test )
    env:
      GH_TOKEN: ${{ github.token }}
    working-directory: day-in-the-life-copilot-lab
safe-outputs:
  github-app:
    client-id: ${{ vars.APP_CLIENT_ID }}
    private-key: ${{ secrets.APP_PRIVATE_KEY }}
    repositories:
      - day-in-the-life-copilot-lab
  report-failure-as-issue: false
  threat-detection:
    continue-on-error: false
    max-ai-credits: 400
    engine:
      id: copilot
      model: detection
  create-pull-request:
    target-repo: ms-mfg-community/day-in-the-life-copilot-lab
    title-prefix: "chore(sdlc-drift): "
    labels:
      - automated
      - sdlc-drift
      - needs-review
    reviewers: []
    draft: false
    branch-prefix: sdlc/
    preserve-branch-name: true
    recreate-ref: false
    close-older-pull-requests: false
    close-older-key: sdlc-drift-copilot-lab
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
    target-repo: ms-mfg-community/day-in-the-life-copilot-lab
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
    - blog.github.com
    - --allow-url
    - docs.github.com
    - --allow-url
    - github.blog
    - --allow-url
    - github.com
tools:
  web-fetch: {}
  bash:
    - cat
    - cd
    - curl
    - cut
    - date
    - find
    - git
    - grep
    - head
    - ls
    - node
    - sed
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
          WORKFLOW_ID: drift-copilot-lab
          TARGET_REPO: ms-mfg-community/day-in-the-life-copilot-lab
          CORRELATION_ID: ${{ inputs.correlation_id }}
          RUN_URL: ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}
          PUBLICATION_ERROR: ${{ needs.safe_outputs.outputs.code_push_failure_errors }}
        run: node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/drift/escalate-gate-failure.mjs" --workflow-id "$WORKFLOW_ID" --target-repo "$TARGET_REPO" --correlation-id "$CORRELATION_ID" --run-url "$RUN_URL" --publication-error "$PUBLICATION_ERROR"
      - name: Escalate gate failure (zero-install fallback)
        if: failure()
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          WORKFLOW_ID: drift-copilot-lab
          TARGET_REPO: ms-mfg-community/day-in-the-life-copilot-lab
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
          WORKFLOW_FILE: implement-copilot-lab.lock.yml
          REPORT_ISSUE: ${{ needs.safe_outputs.outputs.created_issue_number }}
          CORRELATION_ID: ${{ inputs.correlation_id || format('run-{0}-{1}', github.run_id, github.run_attempt) }}
        run: gh workflow run "$WORKFLOW_FILE" --repo "$GITHUB_REPOSITORY" --ref "$GITHUB_REF_NAME" -f report_issue="$REPORT_ISSUE" -f correlation_id="$CORRELATION_ID"
---

# Upkeep: copilot-lab

You maintain the repository `ms-mfg-community/day-in-the-life-copilot-lab`, checked out at `day-in-the-life-copilot-lab/` in the workspace. Work only inside that checkout and follow the registration instructions below.

## Registration instructions

Audit the lab content registry and the lab content against the watched sources and propose substantive, source-backed updates across the registry and labs.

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

## Upkeep strategy: content-and-docs-sync

Compare the watched-source snapshots with the target's documentation, labs and presentation content, and keep them in step with what a corroborated source supports.

## Change policy: judgement-and-flag

Within the limits of the registration instructions, your pull request applies source-backed corrections, additions and judgement calls: a correction is a change where a corroborated source contradicts what this repository says, an addition is content that the sources announce and this repository does not cover yet (a new feature, setting, limit or retirement that deserves a lab step, a slide or a reference note), and a judgement call is a change that a source supports but that needs a choice which the source does not make for you. Whenever the pull request makes a judgement call, its body has a `## Judgement calls — review these` heading that lists each judgement call with the files that you changed, the source and the alternatives that you considered.

## Watched sources

Snapshots of these pages are in `/tmp/gh-aw/agent/sources/` (see `manifest.json` there for fetch results):

- GitHub changelog (changelog): https://github.blog/changelog/
- GitHub changelog feed (feed): https://github.blog/changelog/feed/
- GitHub changelog feed (canonical host) (feed): https://blog.github.com/changelog/feed/
- GitHub Agentic Workflows releases (release-notes): https://github.com/github/gh-aw/releases
- GitHub Copilot CLI releases (release-notes): https://github.com/github/copilot-cli/releases

The snapshot step also saved the text of the pages that this repository cites most: up to 60 pages on `docs.github.com` that files matching `README.md`, `labs/**/*.md`, `docs/**/*.md`, `solutions/**/*.md` and `workshop/**/*.md` link to, under `/tmp/gh-aw/agent/sources/cited/`. `manifest.json` lists each of them with the files that cite it.

## What changed since the last run

Start with `/tmp/gh-aw/agent/sources/changes.md`. It compares this run's snapshots with the watch index of the last successful run (its first line names that run, or says that there is none and why) and lists the changelog, feed and release entries that are new since then, each once with the sources that list it, the pages and cited pages whose text changed, with the files of this repository that cite them, and the sources that could not be fetched.

When a source's first page lists none of the entries that the baseline knew, the snapshot step has read its older pages until one does, up to a limit; a source that still does not reach the baseline is listed under `## Possible gaps` with the period that neither run saw. Open the older pages of that source for that period yourself, decide those entries as well, and name the gap under `## Limitations` when you cannot.

That list is your work list, and every item of it gets a decision. Triage each item first from its title and excerpt: search this repository for the feature, setting or product that it names. Open, read and corroborate the items that touch something this repository covers or should cover, and read an entry or a page with `curl --fail --silent --show-error --location <url>` whenever its excerpt is not enough to decide, piped into `grep` or `head` when the page is long: `curl` reaches the hosts of the watched URLs and of the cited pages and no other, there is no `web_fetch` tool, and the shell has no `wget` or `gh` and refuses a redirection or a heredoc. An item that does not concern this repository is not relevant: count it, but do not list it in the report. A long list is no reason to skip items: decide each one.

The shell runs only these commands: `cat`, `cd`, `curl`, `cut`, `date`, `echo`, `find`, `git`, `grep`, `head`, `ls`, `node`, `printf`, `pwd`, `sed`, `sort`, `tail`, `uniq`, `wc`, `yq`. Every command of a pipeline or a loop must be one of them, and a command substitution inside a quoted string, such as `echo "$(grep ...)"`, has been refused even when every command in it is on the list. Do not retry a refused call or a variant of it: repeated refusals end the run before anything is published. Read, list and search files with the built-in `view`, `glob` and `grep` tools, and write them with the edit tool.

## Drift report

File a drift report when at least one item of the work list is recommended or could not be confirmed, or when this run has a limitation that a human has to know about: a source that could not be fetched, or a possible gap that you could not close. File it with exactly one `create_issue` call; a human reads it, and filing it starts its implementation: a run of the workflow `implement-copilot-lab` researches every item under `## Recommended` and `## Could not confirm` again and opens one pull request that closes the report, starting from the report alone. Title it `Drift report: copilot-lab YYYY-MM-DD` with the current UTC date (the `[sdlc-drift] ` prefix is added for you). When there is nothing of that kind (every item is not relevant or applied by your pull request, every source was fetched and every gap closed), file no report: call `noop` with one line that says how many items you triaged and which baseline you compared with. Your pull request lists the items that it applies; the report does not list them again.

When the registration instructions above define a report of their own (such as `docs/_meta/audit-report.md` or `self-improvement-report.md`), write that report as they say on every run, a dry run and a run that changes nothing included, because the checks that run after you look for it; the body of the issue is that report followed by the sections below other than `## Summary`. Otherwise the body has these sections, in this order, and leaves out `## Recommended` and `## Could not confirm` when they would be empty:

- `## Summary`: the baseline run, what changed upstream since then and what this run did, including the pull request that it opened, if any, and one line that counts the items that you triaged as not relevant (never list them).
- `## Recommended`: a task list (`- [ ] `) of the corrections, additions and judgement calls that this run did not change and should be changed: corrections, where a corroborated source contradicts this repository; additions, content that the sources announce and this repository does not cover yet (a new feature, setting, limit or retirement that deserves a lab step, a slide or a reference note); and judgement calls, changes that a source supports but that need a choice which the source does not make for you. Each item says what to change, names the files that it concerns and links its source.
- `## Could not confirm`: a task list (`- [ ] `) of the claims that you could not corroborate, each with its source, what stopped you and the files that it would concern.
- `## Limitations`: the sources that could not be fetched, the possible gaps that you could not close and the checks that could not run.

Call `create_pull_request` before `create_issue` and name the pull request in the report. If you request both, pass that call's `output_id` as `depends-on` to `create_issue`; if the pull request cannot publish, the report must not publish either. In a dry run call neither: `/tmp/gh-aw/agent/dry-run-proposal.json` exists already with `null` under `proposal` and `report`; replace the `null` of `report` with the report that you would have filed, `{ "title": ..., "body": ... }`, using the edit tool: the shell of this workflow refuses a redirection or a heredoc. Leave it `null` when you would have filed none.

## Package manifests

Dependency versions were snapshotted from files matching:

- `package.json`
- `node/package.json`
- `**/*.csproj`

## Build commands

This project has no build commands.

## Operating rules

- Read `/tmp/gh-aw/agent/open-pr-dedup.json` before you call `create_pull_request`; skip the pull request when it lists a matching open pull request that you must not duplicate (`duplicate` is `true`: a match whose `decision` is `skip`), and list what you would have changed under `## Recommended` of the drift report instead. If your registration instructions keep specific edits (such as files blocked by the protected-files policy) out of `## Recommended`, follow those instructions and record them where the instructions direct instead. A match whose `decision` is `ignore` is an earlier pull request of this same workflow, which stays open and carries other items, the pull request of another upkeep or the implementation of an earlier report: none is a reason to skip. Never open a duplicate.
- Corroborate every proposed change through the Microsoft Learn and Context7 servers or by fetching the cited page.
- Commit rebuilt outputs and source edits to the working branch before you call `create_pull_request`.
- Never run `git push`, `gh pr` or a write-method `gh api` call and never merge: pull requests and issues are created only through the `create_pull_request` and `create_issue` safe outputs.
- The verification commands run after you finish; fix the cause of a failure rather than working around it.
- If you find no drift, record that outcome and do not open a pull request.
