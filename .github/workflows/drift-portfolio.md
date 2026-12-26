---
on:
  schedule:
    - cron: 29 8 * * 4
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
  group: sdlc-drift-portfolio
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
    - github.com
checkout:
  - repository: johnhain-msft/portfolio
    path: portfolio
    current: true
    github-app:
      client-id: ${{ vars.APP_CLIENT_ID }}
      private-key: ${{ secrets.APP_PRIVATE_KEY }}
      repositories:
        - portfolio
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
      CONFIGURED_TARGET_REPO: johnhain-msft/portfolio
      TARGET_REPO_INPUT: ${{ inputs.target_repo }}
      CORRELATION_ID: ${{ inputs.correlation_id }}
      EXTRA_INSTRUCTIONS: ${{ inputs.extra_instructions }}
      DRY_RUN: ${{ inputs.dry_run }}
    run: node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/drift/prepare-run.mjs" --out /tmp/gh-aw/agent --target-repo "$TARGET_REPO_INPUT" --correlation-id "$CORRELATION_ID" --extra-instructions "$EXTRA_INSTRUCTIONS" --dry-run "$DRY_RUN" --upkeep-strategy dependency-and-pattern-modernization
  - name: Deduplicate open pull requests
    env:
      CONFIGURED_TARGET_REPO: johnhain-msft/portfolio
      APP_CLIENT_ID: ${{ vars.APP_CLIENT_ID }}
      APP_PRIVATE_KEY: ${{ secrets.APP_PRIVATE_KEY }}
    run: node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/drift/dedupe-open-prs.mjs" --out /tmp/gh-aw/agent --target-repo "$CONFIGURED_TARGET_REPO" --close-older-key sdlc-drift-portfolio --upkeep-strategy dependency-and-pattern-modernization --project portfolio
  - name: Find the watch index of the previous run
    env:
      GH_TOKEN: ${{ github.token }}
    run: node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/drift/previous-watch-index.mjs" --out /tmp/gh-aw/agent --workflow drift-portfolio.lock.yml --artifact sdlc-watch-index-portfolio
  - name: Snapshot watched sources and package manifests
    env:
      CONFIGURED_TARGET_REPO: johnhain-msft/portfolio
    run: node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/snapshot-watch-sources.mjs" --out /tmp/gh-aw/agent --project portfolio --checkout portfolio --previous /tmp/gh-aw/agent/previous
  - name: Build dependency and pattern modernization work list
    run: node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/drift/scan-dependencies.mjs" --out /tmp/gh-aw/agent --checkout portfolio --previous /tmp/gh-aw/agent/previous
  - name: Upload the watch index
    if: inputs.dry_run != true
    uses: actions/upload-artifact@v4
    with:
      name: sdlc-watch-index-portfolio
      path: /tmp/gh-aw/agent/sources/watch-index.json
      if-no-files-found: error
  - name: Install target checkout dependencies for in-sandbox validation
    working-directory: portfolio
    run: npm ci --ignore-scripts
post-steps:
  - name: npm ci --include=dev
    run: npm ci --include=dev
    working-directory: portfolio
  - name: npm ci --include=dev --prefix apps/lab-studio
    run: npm ci --include=dev --prefix apps/lab-studio
    working-directory: portfolio
  - name: npm run build
    run: npm run build
    working-directory: portfolio
  - name: STUDIO_ORIGIN=https://studio.example.com npm run build:catalog
    run: STUDIO_ORIGIN=https://studio.example.com npm run build:catalog
    working-directory: portfolio
  - name: npm run typecheck
    run: npm run typecheck
    working-directory: portfolio
  - name: npm run lint
    run: npm run lint
    working-directory: portfolio
  - name: npm test
    run: npm test
    working-directory: portfolio
  - name: npm run test:studio
    run: npm run test:studio
    working-directory: portfolio
  - name: npx playwright install --with-deps msedge && npx playwright test tests/browser/sites.spec.ts
    run: npx playwright install --with-deps msedge && npx playwright test tests/browser/sites.spec.ts
    working-directory: portfolio
safe-outputs:
  github-app:
    client-id: ${{ vars.APP_CLIENT_ID }}
    private-key: ${{ secrets.APP_PRIVATE_KEY }}
    repositories:
      - portfolio
  report-failure-as-issue: false
  threat-detection:
    continue-on-error: false
    max-ai-credits: 400
    engine:
      id: copilot
      model: detection
  create-pull-request:
    target-repo: johnhain-msft/portfolio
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
    close-older-key: sdlc-drift-portfolio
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
    target-repo: johnhain-msft/portfolio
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
    - github.com
tools:
  web-fetch: {}
  bash:
    - awk
    - cat
    - cd
    - curl
    - cut
    - date
    - diff
    - echo
    - find
    - git
    - grep
    - head
    - jq
    - ls
    - node
    - npm
    - npx
    - rg
    - sed
    - sort
    - tail
    - tr
    - uniq
    - wc
    - xargs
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
          WORKFLOW_ID: drift-portfolio
          TARGET_REPO: johnhain-msft/portfolio
          CORRELATION_ID: ${{ inputs.correlation_id }}
          RUN_URL: ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}
          PUBLICATION_ERROR: ${{ needs.safe_outputs.outputs.code_push_failure_errors }}
        run: node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/drift/escalate-gate-failure.mjs" --workflow-id "$WORKFLOW_ID" --target-repo "$TARGET_REPO" --correlation-id "$CORRELATION_ID" --run-url "$RUN_URL" --publication-error "$PUBLICATION_ERROR"
      - name: Escalate gate failure (zero-install fallback)
        if: failure()
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          WORKFLOW_ID: drift-portfolio
          TARGET_REPO: johnhain-msft/portfolio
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
          WORKFLOW_FILE: implement-portfolio.lock.yml
          REPORT_ISSUE: ${{ needs.safe_outputs.outputs.created_issue_number }}
          CORRELATION_ID: ${{ inputs.correlation_id || format('run-{0}-{1}', github.run_id, github.run_attempt) }}
        run: gh workflow run "$WORKFLOW_FILE" --repo "$GITHUB_REPOSITORY" --ref "$GITHUB_REF_NAME" -f report_issue="$REPORT_ISSUE" -f correlation_id="$CORRELATION_ID"
---

# Upkeep: portfolio

You maintain the repository `johnhain-msft/portfolio`, checked out at `portfolio/` in the workspace. Work only inside that checkout and follow the registration instructions below.

## Registration instructions

Modernize dependencies, eliminate split-major drift and deprecated packages, and adopt current TypeScript, React, Fastify, Vite, Vitest and Playwright patterns across the portfolio and hosted Lab Studio.

You modernize dependencies, eliminate split-major drift and deprecated packages, and adopt current TypeScript, React, Fastify, Vite, Vitest and Playwright patterns across the portfolio application (`johnhain-msft/portfolio`) and its hosted Copilot Lab Studio workspace.

## What the repository holds

- Root application (`package.json`, `src/`, `scripts/`, `tests/`, `public/`, `tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts`, `playwright.config.ts`): the Fastify server, catalog builder, importers and test suites.
- Hosted Lab Studio workspace (`apps/lab-studio/package.json`, `apps/lab-studio/server/`, `apps/lab-studio/client/`): the Express/Fastify-backed Studio server and React/Vite client.
- Interactive experiences (`experiences/copilot-workshop/`, `experiences/pipeline-showcase/`): experience shells and content modules.
- Cascade-owned outputs (DO NOT EDIT): `public/ghec-admin/**`, `public/github-intermediate/**`, `public/ai-sdlc/**`, `public/ai-cost-oracle/**`, `public/workshop/**`, `public/pipeline-showcase/**`, and cascade provenance files (`public/*/source.json`, `experiences/copilot-workshop/source-inputs.json`, `experiences/copilot-workshop/provenance.json`, `experiences/pipeline-showcase/content/provenance.json`, `apps/lab-studio/lab-sources.json`). Upstream cascades own those surfaces.

## What to do

1. Read `/tmp/gh-aw/agent/sources/changes.md`, `/tmp/gh-aw/agent/sources/manifest.json` and `/tmp/gh-aw/agent/sources/dependency-scan.json` first. The pre-agent scanner lists manifest diffs, split-major and outdated dependency candidates, deprecated lockfile packages and duplicate major versions; watched release pages follow it. Record any failed source or scan limitation instead of guessing.
2. Corroborate every library upgrade, API migration or framework pattern change through the `context7` and `microsoft-learn` MCP servers or the watched release pages (`vitejs/vite`, `fastify/fastify`, `vitest-dev/vitest`, `microsoft/playwright`, `github/copilot-sdk`, `microsoft/TypeScript`). Never apply an unverified breaking change or invent an API.
3. Apply substantive, corroborated code and pattern modernizations directly across `src/`, `scripts/`, `apps/lab-studio/server/src/`, `apps/lab-studio/client/src/`, configuration files (`tsconfig.json`, `eslint.config.mjs`, `vitest.config.ts`, `playwright.config.ts`, `vite.config.ts`), and `README.md`:
   - Replace deprecated framework or runtime APIs with their current equivalents.
   - Tighten TypeScript types, resolve lint or configuration debt, eliminate dead code or duplicate helpers, and align workspace patterns across root and `apps/lab-studio`.
   - Add or update unit tests in `tests/` or `apps/lab-studio/server/tests/` for every behavior or pattern change you introduce.
   - Document every judgement call under `## Judgement calls — review these` in the pull request body, naming the files changed, the supporting source and the alternatives considered.
4. Handle dependency version upgrades cleanly with respect to the protected files policy and offline sandbox:
   - `package.json` and `package-lock.json` are protected by the pull request policy (`policy: blocked`), and this sandbox has no route to `registry.npmjs.org` so `npm install` cannot fetch tarballs or regenerate lockfiles inside the sandbox (while the post-agent verification gate runs `npm ci --include=dev` in both the root checkout and `apps/lab-studio`).
   - **Do not edit any `package.json` or `package-lock.json` file.**
   - For every split-major alignment (for example `vite` or `@types/node` across root and `apps/lab-studio`), deprecated transitive package remediation, or dependency bump that requires `npm install` lockfile regeneration, complete the breaking-change and API-compatibility audit using `context7` and the release notes, apply any backward-compatible code or config preparation refactors directly, and record an actionable upgrade checklist (manifest path, current and target versions, breaking-change notes, source URL and exact `npm install` command) under `## Manual Lockfile Upgrades (Actionable Checklist)` in the pull request body (or under `## Summary` / `## Limitations` of a drift report).
   - **Never list lockfile-bound dependency version bumps under `## Recommended` or `## Could not confirm` of a drift report issue**, because `implement-portfolio` shares the same offline sandbox and `package.json`/`package-lock.json` protection policy and cannot regenerate lockfiles either. Reserve `## Recommended` strictly for code, config, test and documentation modernizations that `implement-portfolio` can apply and verify directly.
5. Verify inside the sandbox before finishing. Root `node_modules` are pre-installed (`npm ci --ignore-scripts`); `apps/lab-studio/node_modules` are installed by the post-agent verification gate. Run `npx tsc --noEmit`, `npm run lint`, and `npm test` in the root checkout, fix any failure you introduced, and quote exact pass/fail counts in the pull request body.
6. Write a structured change summary for the pull request body: each change, the primary source URL that supports it, the sandbox checks executed, `## Manual Lockfile Upgrades (Actionable Checklist)` for any dependency upgrades requiring lockfile regeneration, a `## Judgement calls — review these` section when applicable, and anything you could not confirm.

## Limits

- Never edit `package.json` or `package-lock.json` (protected by `policy: blocked` and required to stay in sync for `npm ci`).
- Never edit cascade-owned generated directories (`public/ghec-admin/**`, `public/github-intermediate/**`, `public/ai-sdlc/**`, `public/ai-cost-oracle/**`, `public/workshop/**`, `public/pipeline-showcase/**`) or cascade provenance files (`public/*/source.json`, `experiences/copilot-workshop/source-inputs.json`, `experiences/copilot-workshop/provenance.json`, `experiences/pipeline-showcase/content/provenance.json`, `apps/lab-studio/lab-sources.json`).
- Never edit `.github/workflows/`, `CODEOWNERS`, `SECURITY.md`, or other protected dotfiles and security configurations.
- Never weaken, skip or delete security, authentication, runtime or sandbox isolation tests (`tests/auth.test.ts`, `tests/runtime.test.ts`, `apps/lab-studio/server/tests/sandbox.test.ts`, `apps/lab-studio/server/tests/command-skills.test.ts`, `apps/lab-studio/server/tests/verify-commands.test.ts`) or relax `hosted.ts`, `sandbox.ts` or `copilot-bridge.ts` security boundaries.
- Name the working branch `modernize-YYYY-MM-DD` with the current UTC date. The `sdlc/` prefix is added when the pull request is created; do not write it yourself.
- Propose all updates through the pull request safe output for human review; never merge.
- When nothing needs to change, record that outcome and do not open a pull request.

## Run context

Read `/tmp/gh-aw/agent/run-context.json` before you start; the orchestrator wrote it for this run.

- When `extra_instructions` is not empty, follow it as well, after the instructions above and never in their place.
- When `dry_run` is `true`, do not call `create_pull_request` and leave the target checkout clean (`git checkout -- .` before finishing if you tested edits). Do the same evaluation and write the pull request you would have proposed (branch, title, body, draft, labels, reviewers and the files it changes) under the key `proposal` of `/tmp/gh-aw/agent/dry-run-proposal.json`, which exists already: change it with the edit tool (the workflow refuses shell `>` redirection and heredocs).

## Upkeep strategy: dependency-and-pattern-modernization

Evaluate the package manifest snapshots for library and framework upgrades and pattern migrations (for example 17 -> 18) using the Context7 documentation server.

Before you started, a scan of the target's own manifests and lockfiles wrote the work list for this strategy to `/tmp/gh-aw/agent/sources/changes.md`: what the dependencies declare now compared with the last successful run (`## Manifest diff`), the candidates for an upgrade or a pattern migration that the declarations show (`## Outdated & pattern modernization candidates`), and what the lockfile says about deprecated packages, git and URL dependencies that are not pinned and duplicate major versions (`## Lockfile advisory & hygiene signals`). The scan had no network access, so it cannot tell you which releases exist: decide each item against the documentation, and change nothing that the documentation and the cited sources do not support. An implementation run has no such file: it starts from the drift report, which carries the items of that list.

## Change policy: judgement-and-flag

Within the limits of the registration instructions, your pull request applies source-backed corrections, additions and judgement calls: a correction is a change where a corroborated source contradicts what this repository says, an addition is content that the sources announce and this repository does not cover yet (a new feature, setting, limit or retirement that deserves a lab step, a slide or a reference note), and a judgement call is a change that a source supports but that needs a choice which the source does not make for you. Whenever the pull request makes a judgement call, its body has a `## Judgement calls — review these` heading that lists each judgement call with the files that you changed, the source and the alternatives that you considered.

## Watched sources

Snapshots of these pages are in `/tmp/gh-aw/agent/sources/` (see `manifest.json` there for fetch results):

- Vite releases (release-notes): https://github.com/vitejs/vite/releases
- Fastify releases (release-notes): https://github.com/fastify/fastify/releases
- Vitest releases (release-notes): https://github.com/vitest-dev/vitest/releases
- Playwright releases (release-notes): https://github.com/microsoft/playwright/releases
- GitHub Copilot SDK releases (release-notes): https://github.com/github/copilot-sdk/releases
- TypeScript releases (release-notes): https://github.com/microsoft/TypeScript/releases

## What changed since the last run

Start with `/tmp/gh-aw/agent/sources/changes.md`. It begins with the work list of this project's upkeep strategy, which a scan of this repository's own manifests and lockfiles wrote before you started: `## Manifest diff` (what the dependencies declare now compared with the watch index of the last successful run, or a line that says this is the first run), `## Outdated & pattern modernization candidates` and `## Lockfile advisory & hygiene signals`; `/tmp/gh-aw/agent/sources/dependency-scan.json` has the same findings in full. The watched sources follow between the markers `<!-- watched-sources:begin -->` and `<!-- watched-sources:end -->`: the changelog, feed and release entries that are new since the last successful run, each once with the sources that list it, the pages and cited pages whose text changed, with the files of this repository that cite them, and the sources that could not be fetched.

When a source's first page lists none of the entries that the baseline knew, the snapshot step has read its older pages until one does, up to a limit; a source that still does not reach the baseline is listed under `## Possible gaps` with the period that neither run saw. Open the older pages of that source for that period yourself, decide those entries as well, and name the gap under `## Limitations` when you cannot.

That list is your work list, and every item of it gets a decision. Triage each item first from its title and excerpt: search this repository for the feature, setting or product that it names. Open, read and corroborate the items that touch something this repository covers or should cover, and read an entry or a page with `curl --fail --silent --show-error --location <url>` whenever its excerpt is not enough to decide, piped into `grep` or `head` when the page is long: `curl` reaches the hosts of the watched URLs and of the cited pages and no other, there is no `web_fetch` tool, and the shell has no `wget` or `gh` and refuses a redirection or a heredoc. An item that does not concern this repository is not relevant: count it, but do not list it in the report. A long list is no reason to skip items: decide each one.

The shell runs only these commands: `awk`, `cat`, `cd`, `curl`, `cut`, `date`, `diff`, `echo`, `find`, `git`, `grep`, `head`, `jq`, `ls`, `node`, `npm`, `npx`, `printf`, `pwd`, `rg`, `sed`, `sort`, `tail`, `tr`, `uniq`, `wc`, `xargs`, `yq`. Every command of a pipeline or a loop must be one of them, and a command substitution inside a quoted string, such as `echo "$(grep ...)"`, has been refused even when every command in it is on the list. Do not retry a refused call or a variant of it: repeated refusals end the run before anything is published. Read, list and search files with the built-in `view`, `glob` and `grep` tools, and write them with the edit tool.

## Drift report

File a drift report when at least one item of the work list is recommended or could not be confirmed, or when this run has a limitation that a human has to know about: a source that could not be fetched, or a possible gap that you could not close. File it with exactly one `create_issue` call; a human reads it, and filing it starts its implementation: a run of the workflow `implement-portfolio` researches every item under `## Recommended` and `## Could not confirm` again and opens one pull request that closes the report, starting from the report alone. Title it `Drift report: portfolio YYYY-MM-DD` with the current UTC date (the `[sdlc-drift] ` prefix is added for you). When there is nothing of that kind (every item is not relevant or applied by your pull request, every source was fetched and every gap closed), file no report: call `noop` with one line that says how many items you triaged and which baseline you compared with. Your pull request lists the items that it applies; the report does not list them again.

When the registration instructions above define a report of their own (such as `docs/_meta/audit-report.md` or `self-improvement-report.md`), write that report as they say on every run, a dry run and a run that changes nothing included, because the checks that run after you look for it; the body of the issue is that report followed by the sections below other than `## Summary`. Otherwise the body has these sections, in this order, and leaves out `## Recommended` and `## Could not confirm` when they would be empty:

- `## Summary`: the baseline run, what changed upstream since then and what this run did, including the pull request that it opened, if any, and one line that counts the items that you triaged as not relevant (never list them).
- `## Recommended`: a task list (`- [ ] `) of the corrections, additions and judgement calls that this run did not change and should be changed: corrections, where a corroborated source contradicts this repository; additions, content that the sources announce and this repository does not cover yet (a new feature, setting, limit or retirement that deserves a lab step, a slide or a reference note); and judgement calls, changes that a source supports but that need a choice which the source does not make for you. Each item says what to change, names the files that it concerns and links its source.
- `## Could not confirm`: a task list (`- [ ] `) of the claims that you could not corroborate, each with its source, what stopped you and the files that it would concern.
- `## Limitations`: the sources that could not be fetched, the possible gaps that you could not close and the checks that could not run.

Call `create_pull_request` before `create_issue` and name the pull request in the report. If you request both, pass that call's `output_id` as `depends-on` to `create_issue`; if the pull request cannot publish, the report must not publish either. In a dry run call neither: `/tmp/gh-aw/agent/dry-run-proposal.json` exists already with `null` under `proposal` and `report`; replace the `null` of `report` with the report that you would have filed, `{ "title": ..., "body": ... }`, using the edit tool: the shell of this workflow refuses a redirection or a heredoc. Leave it `null` when you would have filed none.

## Package manifests

Dependency versions were snapshotted from files matching:

- `package.json`
- `apps/lab-studio/package.json`
- `apps/lab-studio/server/package.json`
- `apps/lab-studio/client/package.json`

## Build commands

This project has no build commands.

## Operating rules

- Read `/tmp/gh-aw/agent/open-pr-dedup.json` before you call `create_pull_request`; skip the pull request when it lists a matching open pull request that you must not duplicate (`duplicate` is `true`: a match whose `decision` is `skip`), and list what you would have changed under `## Recommended` of the drift report instead. If your registration instructions keep specific edits (such as files blocked by the protected-files policy) out of `## Recommended`, follow those instructions and record them where the instructions direct instead. A match whose `decision` is `ignore` is an earlier pull request of this same workflow, which stays open and carries other items, the pull request of another upkeep or the implementation of an earlier report: none is a reason to skip. Never open a duplicate.
- Corroborate every proposed change through the Microsoft Learn and Context7 servers or by fetching the cited page.
- Commit rebuilt outputs and source edits to the working branch before you call `create_pull_request`.
- Never run `git push`, `gh pr` or a write-method `gh api` call and never merge: pull requests and issues are created only through the `create_pull_request` and `create_issue` safe outputs.
- The verification commands run after you finish; fix the cause of a failure rather than working around it.
- If you find no drift, record that outcome and do not open a pull request.
