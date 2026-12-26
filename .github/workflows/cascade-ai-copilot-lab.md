---
on:
  workflow_dispatch:
    inputs:
      correlation_id:
        description: Correlation id that links the dispatch, the run and any failure issue
        type: string
      upstream_repo:
        description: Upstream repository (owner/name) whose revision is cascaded
        type: string
      previous_sha:
        description: Previously merged upstream revision (40 lowercase hexadecimal characters)
        type: string
      upstream_sha:
        description: Upstream revision to cascade (40 lowercase hexadecimal characters)
        type: string
      upstream_etag:
        description: ETag of the upstream poll that observed upstream_sha
        type: string
      upstream_pr_number:
        description: Number of the merged upstream pull request, or empty
        type: string
      downstream_repo:
        description: Downstream repository (owner/name) that receives the pull request
        type: string
      sync_scope:
        description: Which part of the downstream surface to adapt
        type: string
      on_commit_only_advance:
        description: "Behaviour when only the upstream commit advanced: noop or bump-provenance"
        type: string
      dry_run:
        description: Empty, true or false; true forbids commits and pull requests
        type: string
  bots:
    - mfg-msft-ai-sdlc[bot]
concurrency:
  group: sdlc-state-copilot-lab
  cancel-in-progress: false
permissions:
  contents: read
  issues: read
  pull-requests: read
max-ai-credits: 2000
max-daily-ai-credits: 10000
engine:
  id: copilot
  model: opus
  env:
    COPILOT_GITHUB_TOKEN: ${{ secrets.COPILOT_GITHUB_TOKEN }}
network:
  allowed:
    - api.github.com
checkout:
  - repository: johnhain-msft/portfolio
    path: portfolio
    current: true
    github-app:
      client-id: ${{ vars.APP_CLIENT_ID }}
      private-key: ${{ secrets.APP_PRIVATE_KEY }}
      repositories:
        - portfolio
  - repository: ms-mfg-community/day-in-the-life-copilot-lab
    path: upstream/day-in-the-life-copilot-lab
    ref: ${{ inputs.upstream_sha }}
    fetch-depth: 0
    github-app:
      client-id: ${{ vars.APP_CLIENT_ID }}
      private-key: ${{ secrets.APP_PRIVATE_KEY }}
      repositories:
        - day-in-the-life-copilot-lab
steps:
  - name: Set up Node.js 24
    uses: actions/setup-node@v4
    with:
      node-version: "24"
  - name: Install dependencies (root)
    run: npm ci --include=dev
    working-directory: portfolio
  - name: Install dependencies (apps/lab-studio)
    run: npm ci --include=dev
    working-directory: portfolio/apps/lab-studio
  - name: Install Microsoft Edge
    run: npx playwright install --with-deps msedge
    working-directory: portfolio
pre-agent-steps:
  - run: npm ci --ignore-scripts
  - name: Validate dispatch inputs and checkouts
    env:
      CORRELATION_ID: ${{ inputs.correlation_id }}
      UPSTREAM_REPO_INPUT: ${{ inputs.upstream_repo }}
      PREVIOUS_SHA: ${{ inputs.previous_sha }}
      UPSTREAM_SHA: ${{ inputs.upstream_sha }}
      UPSTREAM_ETAG: ${{ inputs.upstream_etag }}
      UPSTREAM_PR_NUMBER: ${{ inputs.upstream_pr_number }}
      DOWNSTREAM_REPO_INPUT: ${{ inputs.downstream_repo }}
      SYNC_SCOPE: ${{ inputs.sync_scope }}
      ON_COMMIT_ONLY_ADVANCE: ${{ inputs.on_commit_only_advance }}
      DRY_RUN: ${{ inputs.dry_run }}
    run: |-
      set -euo pipefail
      fail() { echo "$1" >&2; exit 2; }
      hex40='^[0-9a-f]{40}$'
      [[ "$UPSTREAM_SHA" =~ $hex40 ]] || fail "upstream_sha must be 40 lowercase hexadecimal characters"
      [[ "$PREVIOUS_SHA" =~ $hex40 ]] || fail "previous_sha must be 40 lowercase hexadecimal characters"
      case "$SYNC_SCOPE" in both|workshop-only|studio-only) ;; *) fail "sync_scope is not accepted by this workflow: $SYNC_SCOPE" ;; esac
      case "$ON_COMMIT_ONLY_ADVANCE" in noop|bump-provenance) ;; *) fail "on_commit_only_advance must be noop or bump-provenance" ;; esac
      [ "$DOWNSTREAM_REPO_INPUT" = "johnhain-msft/portfolio" ] || fail "downstream_repo must be johnhain-msft/portfolio"
      [ "$UPSTREAM_REPO_INPUT" = "ms-mfg-community/day-in-the-life-copilot-lab" ] || fail "upstream_repo must be ms-mfg-community/day-in-the-life-copilot-lab"
      case "$DRY_RUN" in ""|true|false) ;; *) fail "dry_run must be empty, true or false" ;; esac
      [ "$(git -C "$GITHUB_WORKSPACE/upstream/day-in-the-life-copilot-lab" rev-parse HEAD)" = "$UPSTREAM_SHA" ] || fail "the upstream checkout is not at upstream_sha"
      git -C "$GITHUB_WORKSPACE/upstream/day-in-the-life-copilot-lab" cat-file -e "$PREVIOUS_SHA^{commit}" || fail "the upstream checkout does not contain previous_sha"
      echo "DRY_RUN=$DRY_RUN" >> "$GITHUB_ENV"
  - name: Record the base revision and the dispatch evidence
    env:
      CORRELATION_ID: ${{ inputs.correlation_id }}
      UPSTREAM_REPO_INPUT: ${{ inputs.upstream_repo }}
      PREVIOUS_SHA: ${{ inputs.previous_sha }}
      UPSTREAM_SHA: ${{ inputs.upstream_sha }}
      UPSTREAM_ETAG: ${{ inputs.upstream_etag }}
      UPSTREAM_PR_NUMBER: ${{ inputs.upstream_pr_number }}
      DOWNSTREAM_REPO_INPUT: ${{ inputs.downstream_repo }}
      SYNC_SCOPE: ${{ inputs.sync_scope }}
      ON_COMMIT_ONLY_ADVANCE: ${{ inputs.on_commit_only_advance }}
      DRY_RUN: ${{ inputs.dry_run }}
      GH_TOKEN: ${{ github.token }}
    run: |-
      set -euo pipefail
      BASE_SHA="$(git -C "$GITHUB_WORKSPACE/portfolio" rev-parse HEAD)"
      mkdir -p /tmp/gh-aw /tmp/gh-aw/agent
      echo "$BASE_SHA" > /tmp/gh-aw/base-sha.txt
      { echo "BASE_SHA=$BASE_SHA"; echo "UPSTREAM_SHA=$UPSTREAM_SHA"; echo "PREVIOUS_SHA=$PREVIOUS_SHA"; echo "BRANCH_NAME=sdlc/cascade-copilot-lab"; echo "UPSTREAM_DIR=$GITHUB_WORKSPACE/upstream/day-in-the-life-copilot-lab"; } >> "$GITHUB_ENV"
      git -C "$GITHUB_WORKSPACE/upstream/day-in-the-life-copilot-lab" diff --name-status "$PREVIOUS_SHA" "$UPSTREAM_SHA" > /tmp/gh-aw/agent/upstream-diff.txt
      node --input-type=module -e 'import { writeFileSync } from "node:fs"; const e = process.env; writeFileSync("/tmp/gh-aw/agent/dispatch-inputs.json", JSON.stringify({ correlation_id: e.CORRELATION_ID, upstream_repo: e.UPSTREAM_REPO_INPUT, previous_sha: e.PREVIOUS_SHA, upstream_sha: e.UPSTREAM_SHA, upstream_etag: e.UPSTREAM_ETAG, upstream_pr_number: e.UPSTREAM_PR_NUMBER, downstream_repo: e.DOWNSTREAM_REPO_INPUT, sync_scope: e.SYNC_SCOPE, on_commit_only_advance: e.ON_COMMIT_ONLY_ADVANCE, dry_run: e.DRY_RUN }, null, 2) + "\n");'
      if pulls="$(gh api "repos/johnhain-msft/portfolio/pulls?state=open&head=johnhain-msft:sdlc/cascade-copilot-lab" --jq '.[0] // null' 2>/dev/null)"; then
        printf '%s\n' "$pulls" > /tmp/gh-aw/agent/existing-pr.json
      else
        echo null > /tmp/gh-aw/agent/existing-pr.json
      fi
  - name: Capture the drift reports
    working-directory: portfolio
    run: |-
      set -uo pipefail
      mkdir -p /tmp/gh-aw/agent
      TARGET_SHA="$UPSTREAM_SHA"
      LAST_MERGED_SHA="$PREVIOUS_SHA"
      export TARGET_SHA LAST_MERGED_SHA
      set +e
      ( npm run sync:workshop-source -- "$UPSTREAM_DIR" ) > /tmp/gh-aw/agent/preflight-1.txt 2>&1
      rc1=$?
      ( node "$GITHUB_WORKSPACE/scripts/lab-studio-drift.mjs" --portfolio "$GITHUB_WORKSPACE/portfolio" --upstream "$UPSTREAM_DIR" --commit "$TARGET_SHA" ) > /tmp/gh-aw/agent/preflight-2.txt 2>&1
      rc2=$?
      set -e
      cp /tmp/gh-aw/agent/preflight-1.txt /tmp/gh-aw/agent/workshop-drift.txt
      cp /tmp/gh-aw/agent/preflight-2.txt /tmp/gh-aw/agent/lab-studio-drift.txt
      printf 'preflight exit codes: %s %s\n' "$rc1" "$rc2" > /tmp/gh-aw/agent/preflight-exit-codes.txt
      for rc in "$rc1" "$rc2"; do
        if [ "$rc" -ge 2 ]; then echo "a preflight command failed with exit code $rc" >&2; exit 2; fi
      done
      if grep -Eq '^[[:space:]]+at[[:space:]]+[^[:space:]]' /tmp/gh-aw/agent/preflight-1.txt /tmp/gh-aw/agent/preflight-2.txt; then echo "a preflight report holds an uncaught-exception stack trace" >&2; exit 2; fi
  - name: Verify the downstream worktree is read-only so far
    run: |-
      set -euo pipefail
      status="$(git -C "$GITHUB_WORKSPACE/portfolio" status --porcelain)"
      if [ -n "$status" ]; then echo "the downstream worktree is not clean:" >&2; echo "$status" >&2; exit 1; fi
      [ "$(git -C "$GITHUB_WORKSPACE/portfolio" rev-parse HEAD)" = "$BASE_SHA" ] || { echo "the downstream HEAD moved" >&2; exit 1; }
post-steps:
  - name: Record the base and head revisions
    run: |-
      set -euo pipefail
      BASE_SHA="$(cat /tmp/gh-aw/base-sha.txt)"
      if ! [[ "$BASE_SHA" =~ ^[0-9a-f]{40}$ ]]; then echo "base-sha.txt must hold 40 lowercase hexadecimal characters" >&2; exit 1; fi
      AGENT_HEAD_SHA="$(git -C "$GITHUB_WORKSPACE/portfolio" rev-parse HEAD)"
      cat > /tmp/gh-aw/cascade-shas.json <<EOF
      {"baseSha":"$BASE_SHA","headSha":"$AGENT_HEAD_SHA"}
      EOF
      { echo "BASE_SHA=$BASE_SHA"; echo "AGENT_HEAD_SHA=$AGENT_HEAD_SHA"; } >> "$GITHUB_ENV"
  - name: Upload the cascade revisions
    uses: actions/upload-artifact@v4
    with:
      name: sdlc-cascade-shas-${{ github.run_id }}
      path: /tmp/gh-aw/cascade-shas.json
      if-no-files-found: error
  - name: Prepare the checks of a dry run
    env:
      AGENT_OUTPUT_TYPES: ${{ steps.collect_output.outputs.output_types }}
      PROVENANCE_FILE: experiences/copilot-workshop/source-inputs.json
      PROVENANCE_POINTER: /commit
    run: |-
      set -euo pipefail
      if [ "${DRY_RUN:-}" != "true" ]; then exit 0; fi
      could_not='(^|,)(report_incomplete|missing_tool|missing_data|report_missing_tool|report_missing_data)(,|$)'
      if [ -z "$AGENT_OUTPUT_TYPES" ] || [[ "$AGENT_OUTPUT_TYPES" =~ $could_not ]]; then
        echo "the agent did not do the task: it reported ${AGENT_OUTPUT_TYPES:-nothing}, and its log says why" >&2
        exit 1
      fi
      if [ "$AGENT_HEAD_SHA" != "$BASE_SHA" ]; then
        echo "dry_run is true but the agent committed $BASE_SHA..$AGENT_HEAD_SHA" >&2
        exit 1
      fi
      cd "$GITHUB_WORKSPACE/portfolio"
      git reset --quiet
      changes="$(mktemp)"
      git diff --name-only --no-renames -z HEAD -- README.md apps/lab-studio/README.md apps/lab-studio/client/src/components/Home.tsx apps/lab-studio/client/src/components/Manual.tsx apps/lab-studio/client/src/components/Rail.tsx apps/lab-studio/client/src/labs apps/lab-studio/client/src/styles.css apps/lab-studio/lab-sources.json apps/lab-studio/server/src/sim-terminal.ts apps/lab-studio/server/src/verify.ts apps/lab-studio/server/tests/lab-drift.test.ts apps/lab-studio/server/tests/lesson-content.test.ts apps/lab-studio/server/tests/sim-terminal.test.ts apps/lab-studio/server/tests/source.test.ts experiences/copilot-workshop/content experiences/copilot-workshop/content/index.ts experiences/copilot-workshop/content/interludes.ts experiences/copilot-workshop/content/lab-pace.ts experiences/copilot-workshop/provenance.json experiences/copilot-workshop/public/LICENSE experiences/copilot-workshop/public/NOTICE.txt experiences/copilot-workshop/source-inputs.json public/catalog.html public/copilot-project.html public/workshop tests/copilot-workshop.test.ts > "$changes"
      git ls-files -z --others --exclude-standard -- README.md apps/lab-studio/README.md apps/lab-studio/client/src/components/Home.tsx apps/lab-studio/client/src/components/Manual.tsx apps/lab-studio/client/src/components/Rail.tsx apps/lab-studio/client/src/labs apps/lab-studio/client/src/styles.css apps/lab-studio/lab-sources.json apps/lab-studio/server/src/sim-terminal.ts apps/lab-studio/server/src/verify.ts apps/lab-studio/server/tests/lab-drift.test.ts apps/lab-studio/server/tests/lesson-content.test.ts apps/lab-studio/server/tests/sim-terminal.test.ts apps/lab-studio/server/tests/source.test.ts experiences/copilot-workshop/content experiences/copilot-workshop/content/index.ts experiences/copilot-workshop/content/interludes.ts experiences/copilot-workshop/content/lab-pace.ts experiences/copilot-workshop/provenance.json experiences/copilot-workshop/public/LICENSE experiences/copilot-workshop/public/NOTICE.txt experiences/copilot-workshop/source-inputs.json public/catalog.html public/copilot-project.html public/workshop tests/copilot-workshop.test.ts >> "$changes"
      if [ ! -s "$changes" ]; then exit 0; fi
      git --literal-pathspecs add --all --force --pathspec-from-file="$changes" --pathspec-file-nul
      git -c user.name="dry run" -c user.email=dry-run@example.invalid commit --quiet --no-verify -m "What a dry run changed, committed for its checks only"
      node --input-type=module -e '
      import { readFileSync } from "node:fs";
      const file = process.env.GITHUB_WORKSPACE + "/portfolio/" + process.env.PROVENANCE_FILE;
      let value;
      try { value = JSON.parse(readFileSync(file, "utf8")); }
      catch { console.error("the adaptation left no readable " + process.env.PROVENANCE_FILE); process.exit(1); }
      for (const key of process.env.PROVENANCE_POINTER.split("/").slice(1).map((part) => part.replace(/~1/g, "/").replace(/~0/g, "~"))) value = value?.[key];
      if (value !== process.env.UPSTREAM_SHA) {
        console.error("the adaptation did not record " + process.env.UPSTREAM_SHA + " in " + process.env.PROVENANCE_FILE + " (it records " + JSON.stringify(value) + ")");
        process.exit(1);
      }
      '
      changed="$(git -C "$GITHUB_WORKSPACE/portfolio" -c core.quotePath=false diff --name-only --no-renames "$BASE_SHA" HEAD)"
      allowed='^(README\.md|public/copilot-project\.html|public/catalog\.html|experiences/copilot-workshop/content/index\.ts|experiences/copilot-workshop/content/interludes\.ts|experiences/copilot-workshop/content/lab-pace\.ts|experiences/copilot-workshop/content/m[^/]*\.ts|experiences/copilot-workshop/provenance\.json|experiences/copilot-workshop/source-inputs\.json|experiences/copilot-workshop/public/LICENSE|experiences/copilot-workshop/public/NOTICE\.txt|public/workshop/.*|tests/copilot-workshop\.test\.ts|apps/lab-studio/lab-sources\.json|apps/lab-studio/README\.md|apps/lab-studio/client/src/labs/.*|apps/lab-studio/client/src/components/Home\.tsx|apps/lab-studio/client/src/components/Manual\.tsx|apps/lab-studio/client/src/components/Rail\.tsx|apps/lab-studio/client/src/styles\.css|apps/lab-studio/server/src/sim-terminal\.ts|apps/lab-studio/server/src/verify\.ts|apps/lab-studio/server/tests/source\.test\.ts|apps/lab-studio/server/tests/lab-drift\.test\.ts|apps/lab-studio/server/tests/lesson-content\.test\.ts|apps/lab-studio/server/tests/sim-terminal\.test\.ts)$'
      bad=0
      while IFS= read -r file; do
        [ -n "$file" ] || continue
        [[ "$file" =~ $allowed ]] || { echo "path outside the allowed files: $file" >&2; bad=1; }
      done <<< "$changed"
      exit "$bad"
  - name: node --frozen-intrinsics "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/verify-immutable-gates.mjs" --downstream "$GITHUB_WORKSPACE/portfolio" --base "$BASE_SHA" --workflow cascade-ai-copilot-lab
    run: node --frozen-intrinsics "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/verify-immutable-gates.mjs" --downstream "$GITHUB_WORKSPACE/portfolio" --base "$BASE_SHA" --workflow cascade-ai-copilot-lab
  - name: npm run build:workshop
    run: npm run build:workshop
    working-directory: portfolio
  - name: npm run build:experiences
    run: npm run build:experiences
    working-directory: portfolio
  - name: git -C "$GITHUB_WORKSPACE/portfolio" status --porcelain
    run: |-
      set -euo pipefail
      status="$(git -C "$GITHUB_WORKSPACE/portfolio" status --porcelain)"
      if [ -n "$status" ]; then
        echo "worktree is not clean:" >&2
        echo "$status" >&2
        exit 1
      fi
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
  - name: npx playwright test tests/browser/sites.spec.ts
    run: npx playwright test tests/browser/sites.spec.ts
    working-directory: portfolio
  - name: "post-run check: a dry run must not leave a commit"
    run: |-
      # post-run check: a dry run must not leave a commit
      if [ "${DRY_RUN:-}" = "true" ] && [ "$AGENT_HEAD_SHA" != "$BASE_SHA" ]; then
        echo "dry_run is true but the agent committed $BASE_SHA..$AGENT_HEAD_SHA" >&2
        exit 1
      fi
    working-directory: portfolio
  - name: "post-run check: committed provenance records upstream_sha"
    run: |-
      # post-run check: committed provenance records upstream_sha
      # HEAD and not AGENT_HEAD_SHA: in a dry run HEAD holds what the agent left uncommitted
      if [ "$(git rev-parse HEAD)" != "$BASE_SHA" ]; then
        node --input-type=module -e '
        import { readFileSync } from "node:fs";
        const root = process.env.GITHUB_WORKSPACE + "/portfolio/";
        const want = process.env.UPSTREAM_SHA;
        const read = (file) => {
          try { return JSON.parse(readFileSync(root + file, "utf8")); }
          catch { console.error("provenance file is missing or unparseable: " + file); process.exit(1); }
        };
        const revision = read("experiences/copilot-workshop/provenance.json");
        const inputs = read("experiences/copilot-workshop/source-inputs.json");
        const studio = read("apps/lab-studio/lab-sources.json");
        const stale = [];
        if (revision.commit !== want) stale.push("provenance.json commit");
        if (revision.documentCommit !== want) stale.push("provenance.json documentCommit");
        if (inputs.commit !== want) stale.push("source-inputs.json commit");
        if (!studio._provenance || studio._provenance.commit !== want) stale.push("lab-sources.json _provenance.commit");
        if (stale.length > 0) { console.error("stale provenance: " + stale.join(", ")); process.exit(1); }
        '
        node "$GITHUB_WORKSPACE/scripts/lab-studio-drift.mjs" --portfolio "$GITHUB_WORKSPACE/portfolio" --upstream "$UPSTREAM_DIR" --commit "$UPSTREAM_SHA"
      fi
    working-directory: portfolio
  - name: "post-run check: Studio UI preserves hosted session and lesson wiring"
    run: |-
      # post-run check: Studio UI preserves hosted session and lesson wiring
      node --input-type=module -e '
      import { readFileSync } from "node:fs";
      const root = process.env.GITHUB_WORKSPACE + "/portfolio/";
      const plain = (s) => s.replace(/\{"([^"]*)"\}/g, "$1").replace(/<[^>]+>/g, "").replace(/\s+/g, " ");
      const checks = [
        ["apps/lab-studio/client/src/components/Home.tsx", false, ["loadWebsiteSession()", "/workspace/status", "resumePlace(", "sourceRevisionUrl()", "SOURCE_ONLY_EXERCISES", "setupGuideUrl()", "SETUP_GUIDE.note"]],
        ["apps/lab-studio/client/src/components/Manual.tsx", false, ["MarkReadCard", "sourceLabUrl(", "sourceLabPath("]],
        ["apps/lab-studio/client/src/labs/lab05.tsx", true, ["consolidate-lessons skill", "it is a command skill", "/consolidate-lessons", "compares this wiki with github copilot memory", "custom memory service", "(lab 10, step 5)"]],
      ];
      const missing = [];
      for (const [file, asPlain, tokens] of checks) {
        let text;
        try { text = readFileSync(root + file, "utf8"); }
        catch { missing.push(file + " (unreadable)"); continue; }
        const hay = asPlain ? plain(text).toLowerCase() : text;
        for (const token of tokens) if (!hay.includes(token)) missing.push(file + ": " + token);
      }
      if (missing.length > 0) { console.error("Studio UI wiring missing: " + missing.join(", ")); process.exit(1); }
      '
    working-directory: portfolio
  - name: "post-run check: Studio simulator and catalog preserve command-skill wiring and project cards"
    run: |-
      # post-run check: Studio simulator and catalog preserve command-skill wiring and project cards
      node --input-type=module -e '
      import { readFileSync } from "node:fs";
      const root = process.env.GITHUB_WORKSPACE + "/portfolio/";
      const read = (file) => {
        try { return readFileSync(root + file, "utf8"); }
        catch { return null; }
      };
      const problems = [];
      const sim = read("apps/lab-studio/server/src/sim-terminal.ts");
      if (sim === null) {
        problems.push("apps/lab-studio/server/src/sim-terminal.ts (unreadable)");
      } else {
        if (!/from\s+["\x27]\.\/skills\.js["\x27]/.test(sim)) problems.push("sim-terminal.ts: missing ./skills.js import");
        for (const token of ["expandCommandSkill", "findWorkspaceSkill", "scanWorkspaceSkills", "export const skillCommands", "function runCommandSkill(", "is a knowledge skill, not a command"]) {
          if (!sim.includes(token)) problems.push("sim-terminal.ts: missing " + token);
        }
        if (!/op\s*===\s*["\x27]reload["\x27]/.test(sim)) problems.push("sim-terminal.ts: missing reload check");
        const forbidden = [
          ["module import", /(?:from\s*|import\s+|import\s*\(\s*|require\s*\(\s*)["\x27](?:node:)?(?:child_process|http|http2|https|net|dgram|tls|dns|worker_threads|cluster|module|inspector)["\x27]/],
          ["dynamic import(", /\bimport\s*\(/],
          ["require(", /\brequire\s*\(/],
          ["builtin/escape call", /\b(?:getBuiltinModule|createRequire|runInThisContext|compileFunction)\b|process\.(?:binding|_linkedBinding|dlopen)\b/],
          ["fetch(", /(?:(?<![.\w$])|\b(?:globalThis|global)\s*\.\s*)fetch\s*\(/],
        ];
        for (const [label, re] of forbidden) {
          if (re.test(sim)) problems.push("sim-terminal.ts: forbidden process/network/escape construct (" + label + ")");
        }
      }
      const catalog = read("public/catalog.html");
      if (catalog === null) {
        problems.push("public/catalog.html (unreadable)");
      } else {
        for (const id of [
          "id=\"project-card\"",
          "id=\"ghec-project-card\"",
          "id=\"intermediate-project-card\"",
          "id=\"pipeline-project-card\"",
          "id=\"ai-sdlc-project-card\"",
          "id=\"cost-oracle-project-card\"",
        ]) {
          if (!catalog.includes(id)) problems.push("public/catalog.html: missing " + id);
        }
        const sourcesText = read("apps/lab-studio/lab-sources.json");
        if (sourcesText === null) {
          problems.push("apps/lab-studio/lab-sources.json (unreadable)");
        } else {
          let totalLabs = null;
          try {
            totalLabs = Object.keys(JSON.parse(sourcesText)).filter((k) => /^lab\d+$/.test(k)).length;
          } catch {
            problems.push("apps/lab-studio/lab-sources.json (unparseable)");
          }
          if (totalLabs !== null) {
            if (totalLabs < 7) {
              problems.push("lab-sources.json: unexpected hosted lab count " + totalLabs);
            } else {
              const expected = "+ " + (totalLabs - 7) + " more labs";
              const moreLabsPattern = new RegExp("<span class=[\"\\x27]preview-muted[\"\\x27]>\\+\\s*" + (totalLabs - 7) + "\\s+more labs</span>");
              if (!moreLabsPattern.test(catalog)) {
                problems.push("public/catalog.html: expected " + expected + " to match " + totalLabs + " hosted labs");
              }
            }
          }
        }
      }
      if (problems.length > 0) { console.error("Studio simulator/catalog guard failed: " + problems.join("; ")); process.exit(1); }
      '
    working-directory: portfolio
  - name: "post-run check: the upstream checkout stays read-only"
    run: |-
      # post-run check: the upstream checkout stays read-only
      test -z "$(git -C "$UPSTREAM_DIR" status --porcelain)"
    working-directory: portfolio
safe-outputs:
  github-app:
    client-id: ${{ vars.APP_CLIENT_ID }}
    private-key: ${{ secrets.APP_PRIVATE_KEY }}
    repositories:
      - ${{ github.event.repository.name }}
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
    title-prefix: "feat(cascade): "
    labels:
      - automated
      - sdlc-cascade
      - ai-adapted
      - needs-review
    reviewers:
      - johnhain-msft
    draft: false
    preserve-branch-name: true
    recreate-ref: true
    close-older-pull-requests: true
    close-older-key: sdlc-cascade-copilot-lab
    if-no-changes: ignore
    auto-merge: false
    fallback-as-issue: false
    allowed-files:
      - README.md
      - public/copilot-project.html
      - public/catalog.html
      - experiences/copilot-workshop/content/index.ts
      - experiences/copilot-workshop/content/interludes.ts
      - experiences/copilot-workshop/content/lab-pace.ts
      - experiences/copilot-workshop/content/m*.ts
      - experiences/copilot-workshop/provenance.json
      - experiences/copilot-workshop/source-inputs.json
      - experiences/copilot-workshop/public/LICENSE
      - experiences/copilot-workshop/public/NOTICE.txt
      - public/workshop/**
      - tests/copilot-workshop.test.ts
      - apps/lab-studio/lab-sources.json
      - apps/lab-studio/README.md
      - apps/lab-studio/client/src/labs/**
      - apps/lab-studio/client/src/components/Home.tsx
      - apps/lab-studio/client/src/components/Manual.tsx
      - apps/lab-studio/client/src/components/Rail.tsx
      - apps/lab-studio/client/src/styles.css
      - apps/lab-studio/server/src/sim-terminal.ts
      - apps/lab-studio/server/src/verify.ts
      - apps/lab-studio/server/tests/source.test.ts
      - apps/lab-studio/server/tests/lab-drift.test.ts
      - apps/lab-studio/server/tests/lesson-content.test.ts
      - apps/lab-studio/server/tests/sim-terminal.test.ts
    exclude-lock-yml: true
    protected-files:
      policy: blocked
      exclude:
        - /README.md
        - /apps/lab-studio/README.md
    max: 1
    max-patch-size: 10240
tools:
  bash:
    - cat
    - cd
    - date
    - find
    - git
    - grep
    - head
    - ls
    - node
    - npm
    - tail
    - wc
  edit: {}
jobs:
  detection:
    if: needs.agent.result == 'success'
  safe_outputs:
    if: needs.agent.result == 'success' && inputs.dry_run != 'true'
  conclusion:
    if: inputs.dry_run != 'true'
  finalize_poll_state:
    needs:
      - agent
      - detection
      - safe_outputs
    if: success() && inputs.dry_run != 'true'
    permissions:
      issues: write
    steps:
      - id: app_token
        uses: actions/create-github-app-token@v2
        with:
          app-id: ${{ vars.APP_CLIENT_ID }}
          private-key: ${{ secrets.APP_PRIVATE_KEY }}
          owner: ${{ github.repository_owner }}
          repositories: ${{ github.event.repository.name }},portfolio
          permission-contents: read
          permission-pull-requests: read
          permission-actions-variables: write
      - uses: actions/checkout@v4
        with:
          token: ${{ steps.app_token.outputs.token }}
          sparse-checkout: |-
            /package.json
            /package-lock.json
            /sdlc.yaml
          sparse-checkout-cone-mode: false
          persist-credentials: false
      - run: npm ci --ignore-scripts
      - uses: actions/download-artifact@v4
        with:
          name: sdlc-cascade-shas-${{ github.run_id }}
          path: /tmp/gh-aw
      - name: Export the base and head revisions
        run: |-
          set -euo pipefail
          BASE_SHA="$(jq -r .baseSha /tmp/gh-aw/cascade-shas.json)"
          AGENT_HEAD_SHA="$(jq -r .headSha /tmp/gh-aw/cascade-shas.json)"
          for value in "$BASE_SHA" "$AGENT_HEAD_SHA"; do
            [[ "$value" =~ ^[0-9a-f]{40}$ ]] || { echo "cascade-shas.json holds a malformed revision" >&2; exit 1; }
          done
          { echo "BASE_SHA=$BASE_SHA"; echo "AGENT_HEAD_SHA=$AGENT_HEAD_SHA"; } >> "$GITHUB_ENV"
      - name: Update the poll state
        if: inputs.dry_run != 'true'
        env:
          GH_TOKEN: ${{ steps.app_token.outputs.token }}
          ISSUES_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          UPSTREAM_SHA: ${{ inputs.upstream_sha }}
          CORRELATION_ID: ${{ inputs.correlation_id }}
          UPSTREAM_ETAG: ${{ inputs.upstream_etag }}
          REPO_SLUG: COPILOT_LAB
          BRANCH_NAME: sdlc/cascade-copilot-lab
          PROVENANCE_FILE: experiences/copilot-workshop/source-inputs.json
          AGENT_OUTPUT_TYPES: ${{ needs.agent.outputs.output_types }}
        run: |-
          node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/update-poll-state.mjs" --slug "$REPO_SLUG" --branch "$BRANCH_NAME" --provenance-file "$PROVENANCE_FILE" --base-sha "$BASE_SHA" --head-sha "$AGENT_HEAD_SHA" --target-sha "$UPSTREAM_SHA" --etag "$UPSTREAM_ETAG" > "${RUNNER_TEMP:-/tmp}/poll-state-result.json"
          cat "${RUNNER_TEMP:-/tmp}/poll-state-result.json"
          if [ -s "${RUNNER_TEMP:-/tmp}/poll-state-result.json" ]; then
            node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/ai-pull-request-result.mjs" --slug "$REPO_SLUG" --poll-state-result "${RUNNER_TEMP:-/tmp}/poll-state-result.json"
          fi
      - name: Record cascade failure (zero-install fallback)
        if: failure() && inputs.dry_run != 'true'
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          WORKFLOW_ID: cascade-ai-copilot-lab
          DOWNSTREAM_REPO: johnhain-msft/portfolio
          UPSTREAM_SHA: ${{ inputs.upstream_sha }}
          CORRELATION_ID: ${{ inputs.correlation_id }}
          RUN_URL: ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}
        run: |-
          set -euo pipefail
          label="sdlc-gate-failure"
          subject="${DOWNSTREAM_REPO}"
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
            # a run is recorded once: the script of the factory names it in the body of the issue that it opens, and in a comment of an issue that exists
            names_run() {
              local rest="$1"
              while [ -n "$RUN_URL" ] && [[ "$rest" == *"$RUN_URL"* ]]; do
                rest="${rest#*"$RUN_URL"}"
                case "$rest" in [0-9]*) ;; *) return 0 ;; esac
              done
              return 1
            }
            if names_run "$earlier"; then echo "this run is already recorded in issue #${number}"; exit 0; fi
            comment_total=0
            comment_page=1
            while [ "$comment_page" -le 100 ]; do
              comments="$(gh api "repos/${GITHUB_REPOSITORY}/issues/${number}/comments?per_page=100&page=${comment_page}")"
              written="$(jq -r '.[] | .body // ""' <<<"$comments")"
              size="$(jq 'length' <<<"$comments")"
              if names_run "$written"; then echo "this run is already recorded in issue #${number}"; exit 0; fi
              comment_total=$((comment_total + size))
              if [ "$size" -lt 100 ]; then break; fi
              comment_page=$((comment_page + 1))
            done
            history="$(printf '%s\n' "$earlier" | sed -n '/^## History$/,$p' | grep '^- ' | tail -n 19 || true)"
            count="$(printf '%s\n' "$earlier" | sed -n 's/^| Occurrences | \([0-9][0-9]*\) |$/\1/p' | tail -n 1)"
            if [ -z "$count" ]; then count="$(printf '%s\n' "$history" | grep -c '^- ' || true)"; fi
          fi
          occurrences=$((count + 1))
          revision="not determined"
          if [[ "${UPSTREAM_SHA:-}" =~ ^[0-9a-f]{40}$ ]]; then revision="\`${UPSTREAM_SHA}\`"; fi
          entry="- ${now} — [run](${RUN_URL}) — correlation id \`${correlation}\` — upstream revision: ${revision}"
          body="$(
            printf '<!-- sdlc-failure:v1 workflow=%s subject=%s -->\n' "$WORKFLOW_ID" "$subject"
            printf 'The `%s` workflow failed for `%s`. A job of it failed before the factory could record the failure, so the zero-install fallback did, with `gh` and `jq` alone; the run says why.\n\n' "$WORKFLOW_ID" "$subject"
            printf '| | |\n|---|---|\n'
            printf '| Workflow | `%s` |\n' "$WORKFLOW_ID"
            printf '| Downstream repository | `%s` |\n' "$subject"
            printf '| Upstream revision | %s |\n' "$revision"
            printf '| Run | %s |\n' "$RUN_URL"
            printf '| Correlation id | `%s` |\n' "$correlation"
            printf '| Last failure | %s |\n' "$now"
            printf '| Occurrences | %s |\n\n' "$occurrences"
            printf '## History\n'
            if [ -n "$history" ]; then printf '%s\n' "$history"; fi
            printf '%s\n\n' "$entry"
            printf 'A second failure of the same workflow on the same downstream repository updates this issue instead of opening another. Close it once the cause is fixed.\n'
          )"
          if [ -n "$existing" ] && { [ "$count" -eq 0 ] || [ "$comment_total" -gt 0 ]; }; then
            # the body is not this step's to edit: it holds no count of earlier failures, so the script of the factory wrote it, or something else has been written to the issue since, so the
            # count that this step keeps in the body would no longer be the count of the issue. The script records a later failure by a comment and leaves the body alone, and so does this step
            comment="$(
              printf 'Another failure was recorded for this issue. A job of the `%s` workflow failed before the factory could record it, so the zero-install fallback did, with `gh` and `jq` alone; the run says why.\n\n' "$WORKFLOW_ID"
              printf '| | |\n|---|---|\n'
              printf '| Workflow | `%s` |\n' "$WORKFLOW_ID"
              printf '| Subject | `%s` |\n' "$subject"
              printf '| Correlation id | `%s` |\n' "$correlation"
              printf '| Target | %s |\n' "$revision"
              printf '| Run | %s |\n' "$RUN_URL"
              printf '| When | %s |\n' "$now"
              printf '| Reason | `not determined (see the run)` |\n'
            )"
            gh api -X POST "repos/${GITHUB_REPOSITORY}/issues/${number}/comments" -f body="$comment" >/dev/null
            echo "commented on issue #${number}: ${title}"
            exit 0
          fi
          if [ -n "$existing" ]; then
            gh api -X PATCH "repos/${GITHUB_REPOSITORY}/issues/${number}" -f body="$body" >/dev/null
            echo "updated issue #${number}: ${title}"
          else
            gh api -X POST "repos/${GITHUB_REPOSITORY}/issues" -f title="$title" -f body="$body" -f "labels[]=${label}" >/dev/null
            echo "opened an issue: ${title}"
          fi
  escalate_failure:
    needs:
      - agent
      - detection
      - safe_outputs
    if: failure() && inputs.dry_run != 'true'
    detection-gate: status-only
    permissions:
      issues: write
    steps:
      - id: app_token
        uses: actions/create-github-app-token@v2
        with:
          app-id: ${{ vars.APP_CLIENT_ID }}
          private-key: ${{ secrets.APP_PRIVATE_KEY }}
          owner: ${{ github.repository_owner }}
          repositories: ${{ github.event.repository.name }},portfolio
          permission-contents: read
          permission-pull-requests: read
          permission-actions-variables: write
      - uses: actions/checkout@v4
        with:
          token: ${{ steps.app_token.outputs.token }}
          sparse-checkout: |-
            /package.json
            /package-lock.json
            /sdlc.yaml
          sparse-checkout-cone-mode: false
          persist-credentials: false
      - run: npm ci --ignore-scripts
      - name: Record the failure
        if: inputs.dry_run != 'true'
        env:
          GH_TOKEN: ${{ steps.app_token.outputs.token }}
          ISSUES_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          UPSTREAM_SHA: ${{ inputs.upstream_sha }}
          CORRELATION_ID: ${{ inputs.correlation_id }}
          REPO_SLUG: COPILOT_LAB
          BRANCH_NAME: sdlc/cascade-copilot-lab
        run: node "$GITHUB_WORKSPACE/node_modules/ai-sdlc-factory/src/update-poll-state.mjs" --record-failure --slug "$REPO_SLUG" --target-sha "$UPSTREAM_SHA" --workflow-id cascade-ai-copilot-lab
      - name: Record cascade failure (zero-install fallback)
        if: failure() && inputs.dry_run != 'true'
        env:
          GH_TOKEN: ${{ secrets.GITHUB_TOKEN }}
          WORKFLOW_ID: cascade-ai-copilot-lab
          DOWNSTREAM_REPO: johnhain-msft/portfolio
          UPSTREAM_SHA: ${{ inputs.upstream_sha }}
          CORRELATION_ID: ${{ inputs.correlation_id }}
          RUN_URL: ${{ github.server_url }}/${{ github.repository }}/actions/runs/${{ github.run_id }}
        run: |-
          set -euo pipefail
          label="sdlc-gate-failure"
          subject="${DOWNSTREAM_REPO}"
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
            # a run is recorded once: the script of the factory names it in the body of the issue that it opens, and in a comment of an issue that exists
            names_run() {
              local rest="$1"
              while [ -n "$RUN_URL" ] && [[ "$rest" == *"$RUN_URL"* ]]; do
                rest="${rest#*"$RUN_URL"}"
                case "$rest" in [0-9]*) ;; *) return 0 ;; esac
              done
              return 1
            }
            if names_run "$earlier"; then echo "this run is already recorded in issue #${number}"; exit 0; fi
            comment_total=0
            comment_page=1
            while [ "$comment_page" -le 100 ]; do
              comments="$(gh api "repos/${GITHUB_REPOSITORY}/issues/${number}/comments?per_page=100&page=${comment_page}")"
              written="$(jq -r '.[] | .body // ""' <<<"$comments")"
              size="$(jq 'length' <<<"$comments")"
              if names_run "$written"; then echo "this run is already recorded in issue #${number}"; exit 0; fi
              comment_total=$((comment_total + size))
              if [ "$size" -lt 100 ]; then break; fi
              comment_page=$((comment_page + 1))
            done
            history="$(printf '%s\n' "$earlier" | sed -n '/^## History$/,$p' | grep '^- ' | tail -n 19 || true)"
            count="$(printf '%s\n' "$earlier" | sed -n 's/^| Occurrences | \([0-9][0-9]*\) |$/\1/p' | tail -n 1)"
            if [ -z "$count" ]; then count="$(printf '%s\n' "$history" | grep -c '^- ' || true)"; fi
          fi
          occurrences=$((count + 1))
          revision="not determined"
          if [[ "${UPSTREAM_SHA:-}" =~ ^[0-9a-f]{40}$ ]]; then revision="\`${UPSTREAM_SHA}\`"; fi
          entry="- ${now} — [run](${RUN_URL}) — correlation id \`${correlation}\` — upstream revision: ${revision}"
          body="$(
            printf '<!-- sdlc-failure:v1 workflow=%s subject=%s -->\n' "$WORKFLOW_ID" "$subject"
            printf 'The `%s` workflow failed for `%s`. A job of it failed before the factory could record the failure, so the zero-install fallback did, with `gh` and `jq` alone; the run says why.\n\n' "$WORKFLOW_ID" "$subject"
            printf '| | |\n|---|---|\n'
            printf '| Workflow | `%s` |\n' "$WORKFLOW_ID"
            printf '| Downstream repository | `%s` |\n' "$subject"
            printf '| Upstream revision | %s |\n' "$revision"
            printf '| Run | %s |\n' "$RUN_URL"
            printf '| Correlation id | `%s` |\n' "$correlation"
            printf '| Last failure | %s |\n' "$now"
            printf '| Occurrences | %s |\n\n' "$occurrences"
            printf '## History\n'
            if [ -n "$history" ]; then printf '%s\n' "$history"; fi
            printf '%s\n\n' "$entry"
            printf 'A second failure of the same workflow on the same downstream repository updates this issue instead of opening another. Close it once the cause is fixed.\n'
          )"
          if [ -n "$existing" ] && { [ "$count" -eq 0 ] || [ "$comment_total" -gt 0 ]; }; then
            # the body is not this step's to edit: it holds no count of earlier failures, so the script of the factory wrote it, or something else has been written to the issue since, so the
            # count that this step keeps in the body would no longer be the count of the issue. The script records a later failure by a comment and leaves the body alone, and so does this step
            comment="$(
              printf 'Another failure was recorded for this issue. A job of the `%s` workflow failed before the factory could record it, so the zero-install fallback did, with `gh` and `jq` alone; the run says why.\n\n' "$WORKFLOW_ID"
              printf '| | |\n|---|---|\n'
              printf '| Workflow | `%s` |\n' "$WORKFLOW_ID"
              printf '| Subject | `%s` |\n' "$subject"
              printf '| Correlation id | `%s` |\n' "$correlation"
              printf '| Target | %s |\n' "$revision"
              printf '| Run | %s |\n' "$RUN_URL"
              printf '| When | %s |\n' "$now"
              printf '| Reason | `not determined (see the run)` |\n'
            )"
            gh api -X POST "repos/${GITHUB_REPOSITORY}/issues/${number}/comments" -f body="$comment" >/dev/null
            echo "commented on issue #${number}: ${title}"
            exit 0
          fi
          if [ -n "$existing" ]; then
            gh api -X PATCH "repos/${GITHUB_REPOSITORY}/issues/${number}" -f body="$body" >/dev/null
            echo "updated issue #${number}: ${title}"
          else
            gh api -X POST "repos/${GITHUB_REPOSITORY}/issues" -f title="$title" -f body="$body" -f "labels[]=${label}" >/dev/null
            echo "opened an issue: ${title}"
          fi
---

# AI adaptation: copilot-lab

Adapt the downstream checkout `portfolio/` of `johnhain-msft/portfolio` to the upstream changes in `ms-mfg-community/day-in-the-life-copilot-lab`. The cumulative range you adapt against is `previous_sha..upstream_sha`; the exact revisions are in `/tmp/gh-aw/agent/dispatch-inputs.json`. Work in this order: read the evidence, decide whether anything must change, make the edits, run the deterministic commands, commit, and only then open the pull request.

## Adaptation instructions

Adapt the Copilot workshop pages and the hosted Lab Studio labs to the cumulative upstream change. Read the drift reports under /tmp/gh-aw/agent/ first (workshop-drift.txt, lab-studio-drift.txt and upstream-diff.txt) and change only what the evidence supports. Treat the workshop report as opaque text and never assume that its exit code distinguishes drift from a crash. Changes are required when the workshop report lists changed, new or gone inputs or PROBLEM lines, or when lab-studio-drift.txt lists a lab in changedLabs. Update the workshop pages (experiences/copilot-workshop/content/index.ts, interludes.ts, lab-pace.ts and the m*.ts modules), experiences/copilot-workshop/public/LICENSE, experiences/copilot-workshop/public/NOTICE.txt, README.md, public/copilot-project.html, public/catalog.html and tests/copilot-workshop.test.ts. Keep every page inside the content rules of the locked rules module: speech counted at 140 words a minute (SPEAKING_WPM) plus the live cues (LIVE_SECONDS), the audience-word limits, no hollow cards, cue discipline, source links pinned to the new revision and the 227 of 240 minute budget. The workshop sync command writes none of content/*.ts, lab-pace.ts or public/LICENSE, so update lab-pace.ts, public/LICENSE and the page content yourself, and keep every source-lab link pointing at the pinned revision. In tests/copilot-workshop.test.ts keep the lines before the first describe(, every describe( header and the five locked it(...) blocks byte for byte. Update the Studio labs and UI (apps/lab-studio/client/src/labs/**, apps/lab-studio/client/src/components/{Home,Manual,Rail}.tsx and apps/lab-studio/client/src/styles.css), apps/lab-studio/README.md, apps/lab-studio/server/src/sim-terminal.ts, apps/lab-studio/server/src/verify.ts and the Studio tests source.test.ts, lab-drift.test.ts, lesson-content.test.ts and sim-terminal.test.ts, and never edit sandbox.test.ts, command-skills.test.ts or verify-commands.test.ts. When porting upstream Studio UI, simulator, track and catalog changes into apps/lab-studio/client/src/labs/**, components/{Home,Manual,Rail}.tsx, styles.css, server/src/sim-terminal.ts and public/catalog.html, preserve: (i) in Home.tsx: loadWebsiteSession() and the /workspace/status check, resumePlace(), sourceRevisionUrl(), and the "three more exercises" (SOURCE_ONLY_EXERCISES) and setupGuideUrl() / SETUP_GUIDE.note sections required by source.test.ts; (ii) in Manual.tsx: MarkReadCard and sourceLabUrl() / sourceLabPath(); (iii) in lab05.tsx: the final <Note> naming consolidate-lessons skill, It is a command skill, and /consolidate-lessons (required by lesson-content.test.ts) together with compares this wiki with GitHub Copilot Memory, custom memory service, and (Lab 10, step 5) (required by memory-sync.test.ts); (iv) in apps/lab-studio/server/src/sim-terminal.ts: the command-skill wiring (expandCommandSkill, findWorkspaceSkill and scanWorkspaceSkills imported from ./skills.js, export const skillCommands, runCommandSkill, /skills reload, and the "is a knowledge skill, not a command" and [command] handling required by command-skills.test.ts and verify-commands.test.ts), with no static/dynamic process, network, or host-escape constructs (child_process, http/https/net/dgram/tls/dns/worker_threads/cluster/module/inspector, dynamic import(), require(), getBuiltinModule, createRequire, runInThisContext, compileFunction, process.binding/_linkedBinding/dlopen, or fetch()); (v) in public/catalog.html: update only the Everything GitHub Copilot preview lab count (+ <N> more labs, where <N> is HOSTED_LAB_COUNT - 7) and keep all six project cards (project-card, ghec-project-card, intermediate-project-card, pipeline-project-card, ai-sdlc-project-card, cost-oracle-project-card) intact; (vi) in apps/lab-studio/README.md: update the 40-hex Pinned to <sha> revision to $UPSTREAM_SHA (since apps/lab-studio/README.md is not in revisionPins.files); (vii) in public/copilot-project.html: update the lab count and the 7-hex short revision in prose that bump-studio-revision-pins.mjs reports on stderr as unreplaced-short-sha; (viii) flag any changes to apps/lab-studio/server/src/sim-terminal.ts (since it ships in the Studio runner server process alongside hosted routes and the Copilot bridge) as well as any upstream changes to locked server files (sandbox.ts, copilot-bridge.ts, skills.ts, index.ts) in the pull request body for human review. Hosted authentication and sandbox isolation must be preserved: the authentication and runtime tests, hosted.ts, AccountBar.tsx, and the gateway, bridge, sandbox and skills sources of the Studio server stay zero-diff. Never touch the locked rule, runtime, authentication and sandbox files.

## Evidence

Read the artifacts under `/tmp/gh-aw/agent/` first. They were captured before you started and are what you know about the upstream change:

- `dispatch-inputs.json`: the ten dispatch inputs verbatim, among them `correlation_id`, `previous_sha`, `upstream_sha` and `on_commit_only_advance`.
- `upstream-diff.txt`: the changed upstream files of `previous_sha..upstream_sha`, with their status.
- `existing-pr.json`: the open pull request for the branch of this workflow, or `null`.
- `workshop-drift.txt` (also `preflight-1.txt`): the output of `npm run sync:workshop-source -- "$UPSTREAM_DIR"`.
- `lab-studio-drift.txt` (also `preflight-2.txt`): the output of `node "$GITHUB_WORKSPACE/scripts/lab-studio-drift.mjs" --portfolio "$GITHUB_WORKSPACE/portfolio" --upstream "$UPSTREAM_DIR" --commit "$TARGET_SHA"`.
- `preflight-exit-codes.txt`: the exit codes of those commands. An exit code of 1 is a drift report for you to act on, not a failure.

The variables `UPSTREAM_DIR`, `UPSTREAM_SHA`, `PREVIOUS_SHA`, `BASE_SHA` and `BRANCH_NAME` are exported for you. The upstream checkout `$UPSTREAM_DIR` is read-only: never write to it.

## What to do

1. Decide from the evidence which case applies. When nothing has to be adapted, read `on_commit_only_advance` in `dispatch-inputs.json`: `noop` means that you leave the worktree exactly as it is, with no edit and no commit, so that the run ends without a pull request; `bump-provenance` means that you make no content edit and go to step 3, which records the new revision. Otherwise adapt the downstream as the adaptation instructions say.
2. Make the edits, changing only the files you may change and never the files you must not change (both lists are below).
3. Run the deterministic commands below, in their order.
4. Commit what they and you changed, with the commands that close that block.
5. Open the pull request (the last section).

## Files you may change

Only these paths (the pull request is refused for any other file):

- `README.md`
- `public/copilot-project.html`
- `public/catalog.html`
- `experiences/copilot-workshop/content/index.ts`
- `experiences/copilot-workshop/content/interludes.ts`
- `experiences/copilot-workshop/content/lab-pace.ts`
- `experiences/copilot-workshop/content/m*.ts`
- `experiences/copilot-workshop/provenance.json`
- `experiences/copilot-workshop/source-inputs.json`
- `experiences/copilot-workshop/public/LICENSE`
- `experiences/copilot-workshop/public/NOTICE.txt`
- `public/workshop/**`
- `tests/copilot-workshop.test.ts`
- `apps/lab-studio/lab-sources.json`
- `apps/lab-studio/README.md`
- `apps/lab-studio/client/src/labs/**`
- `apps/lab-studio/client/src/components/Home.tsx`
- `apps/lab-studio/client/src/components/Manual.tsx`
- `apps/lab-studio/client/src/components/Rail.tsx`
- `apps/lab-studio/client/src/styles.css`
- `apps/lab-studio/server/src/sim-terminal.ts`
- `apps/lab-studio/server/src/verify.ts`
- `apps/lab-studio/server/tests/source.test.ts`
- `apps/lab-studio/server/tests/lab-drift.test.ts`
- `apps/lab-studio/server/tests/lesson-content.test.ts`
- `apps/lab-studio/server/tests/sim-terminal.test.ts`

## Files you must not change

A difference in any of them fails the verification that runs after you finish, and no pull request is opened:

- `experiences/copilot-workshop/content/rules.ts`
- `experiences/copilot-workshop/content/source.ts`
- `experiences/copilot-workshop/content/types.ts`
- `experiences/copilot-workshop/src`
- `src`
- `scripts`
- `tests/auth.test.ts`
- `tests/runtime.test.ts`
- `tests/catalog.test.ts`
- `tests/copilot-workshop-geometry.test.ts`
- `tests/copilot-workshop-runtime.test.ts`
- `apps/lab-studio/server/src/index.ts`
- `apps/lab-studio/server/src/copilot-bridge.ts`
- `apps/lab-studio/server/src/sandbox.ts`
- `apps/lab-studio/server/src/skills.ts`
- `apps/lab-studio/server/tests/sandbox.test.ts`
- `apps/lab-studio/client/src/hosted.ts`
- `apps/lab-studio/client/src/components/AccountBar.tsx`

The companion test files of the other adaptation workflows are theirs alone:

- `tests/pipeline-showcase.test.ts`

## Test blocks that stay byte for byte

After you finish, these parts of the test files below are compared with the base revision, and any difference fails the run. Every other test in those files may be edited.

- `tests/copilot-workshop.test.ts`: the lines before the first `describe(`, every `describe(` header line, and these blocks:
  - `it("passes every content rule: no errors and no warnings")`
  - `it("gives every teaching page a literal script, not notes")`
  - `it("can be delivered in the minutes the plan gives it: speech at the app's own rate plus the live cues, on every page and in every module")`
  - `it("plans with one speaking rate: the pace band tops out at it, and the speaker view reads it from the rules instead of typing its own")`
  - `it("keeps audience pages sparse")`

## Deterministic commands

Run these from `$GITHUB_WORKSPACE/portfolio`, in this order, after your edits. A non-zero exit of any command is a failed run: stop, do not commit, and do not open the pull request. The last two lines commit the result.

```bash
cd "$GITHUB_WORKSPACE/portfolio"
node "$GITHUB_WORKSPACE/scripts/bump-studio-revision-pins.mjs" --portfolio "$GITHUB_WORKSPACE/portfolio" --new-sha "$UPSTREAM_SHA"
npm run sync:workshop-source -- "$UPSTREAM_DIR" --accept
node "$GITHUB_WORKSPACE/scripts/lab-studio-drift.mjs" --portfolio "$GITHUB_WORKSPACE/portfolio" --upstream "$UPSTREAM_DIR" --commit "$UPSTREAM_SHA" --accept
npm run build:workshop
git add -- README.md apps/lab-studio/README.md apps/lab-studio/client/src/components/Home.tsx apps/lab-studio/client/src/components/Manual.tsx apps/lab-studio/client/src/components/Rail.tsx apps/lab-studio/client/src/labs apps/lab-studio/client/src/styles.css apps/lab-studio/lab-sources.json apps/lab-studio/server/src/sim-terminal.ts apps/lab-studio/server/src/verify.ts apps/lab-studio/server/tests/lab-drift.test.ts apps/lab-studio/server/tests/lesson-content.test.ts apps/lab-studio/server/tests/sim-terminal.test.ts apps/lab-studio/server/tests/source.test.ts experiences/copilot-workshop/content experiences/copilot-workshop/content/index.ts experiences/copilot-workshop/content/interludes.ts experiences/copilot-workshop/content/lab-pace.ts experiences/copilot-workshop/provenance.json experiences/copilot-workshop/public/LICENSE experiences/copilot-workshop/public/NOTICE.txt experiences/copilot-workshop/source-inputs.json public/catalog.html public/copilot-project.html public/workshop tests/copilot-workshop.test.ts
git commit -m "feat(cascade): adapt copilot-lab to $UPSTREAM_SHA"
```

## Pull request

Only after that commit, call `create_pull_request` with exactly the branch `sdlc/cascade-copilot-lab`. Its body lists `previous_sha..upstream_sha`, the `correlation_id` of `dispatch-inputs.json`, the adapted modules and Studio labs, and anything a reviewer must check by hand.

## Rules

- When no adaptation is required, leave the worktree clean, make no commit and call the `noop` tool with the reason, so the run ends without a pull request and the revision counts as handled. When something keeps you from doing the task (a command that fails, a tool or a file that is missing), do not call `noop`: report it, so that the run fails and the revision is tried again.
- When the dispatch input `dry_run` is `true`, do not run `git commit` and do not call `create_pull_request`. Leave your edits in the worktree, where they are checked after you finish, and call `noop` instead, with one line on what the pull request would have held.
- Do not edit anything under `upstream/`. The pull request is created only through the safe output; do not publish branches yourself.
- The shell of this workflow refuses a redirection or a heredoc; write files with the edit tool.
