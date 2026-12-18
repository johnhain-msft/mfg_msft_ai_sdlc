// AC34 and AC40: the shipped preset data. sdlc.yaml holds the four driftAudit blocks that render the fleet of the three
// upstream repositories, and the draft and reviewer policy of their pull requests.
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { abs, DRIFT_KEYS, driftLock, driftPreset, driftWorkflow, implementWorkflow, presetManifest, readText, renderedVerifyCommands } from "./helpers/fixtures.mjs";

const STRATEGIES = ["content-and-docs-sync", "dependency-and-pattern-modernization", "code-quality-and-improvement-scan", "custom"];
const EXPECTED = {
  "gh-admin-msft": { repo: "johnhain-msft/gh-admin-msft", file: "instructions/gh-admin-msft.md" },
  "copilot-lab": { repo: "ms-mfg-community/day-in-the-life-copilot-lab", file: "instructions/copilot-lab.md" },
  "self-improving-agents": { repo: "ms-mfg-community/day-in-the-life-copilot-lab", file: "instructions/self-improving-agents.md" },
  portfolio: { repo: "johnhain-msft/portfolio", file: "instructions/portfolio.md" },
  "ai-cost-oracle": { repo: "johnhain-msft/ai-cost-oracle", file: "instructions/ai-cost-oracle.md" },
};

/** A five-field cron expression: minute hour day-of-month month day-of-week, each from the characters cron allows. */
function isCron(value) {
  const fields = String(value).trim().split(/\s+/);
  return fields.length === 5 && fields.every((field) => /^[0-9*,/\-A-Za-z?LW#]+$/.test(field));
}

test("AC40: the preset renders drift-gh-admin-msft, drift-copilot-lab, drift-self-improving-agents, drift-portfolio and drift-ai-cost-oracle for their repositories", () => {
  const manifest = presetManifest();
  const enabled = manifest.projects.filter((project) => project.driftAudit.enabled).map((project) => project.projectKey);
  assert.deepEqual([...enabled].sort(), [...DRIFT_KEYS].sort(), "exactly the five drift projects are enabled");
  for (const key of DRIFT_KEYS) {
    const project = driftPreset(key);
    assert.equal(project.repo, EXPECTED[key].repo, key);
    assert.equal(driftWorkflow(key).frontmatter["safe-outputs"]["create-pull-request"]["target-repo"], EXPECTED[key].repo, `${key}: the rendered target-repo`);
  }
});

test("AC40: each entry has a valid cron schedule, an upkeepStrategy of the enum and an instructionsFile that exists", () => {
  for (const key of DRIFT_KEYS) {
    const audit = driftPreset(key).driftAudit;
    assert.equal(audit.enabled, true, key);
    assert.ok(isCron(audit.schedule), `${key}: '${audit.schedule}' is a five-field cron`);
    assert.ok(STRATEGIES.includes(audit.upkeepStrategy), `${key}: ${audit.upkeepStrategy}`);
    assert.equal(audit.instructionsFile, EXPECTED[key].file, key);
    assert.ok(fs.existsSync(abs(audit.instructionsFile)), `${audit.instructionsFile} exists`);
    assert.ok(readText(abs(audit.instructionsFile)).trim().length > 0, `${audit.instructionsFile} is not empty`);
  }
});

test("AC40: every watched URL has a literal hostname, and both MCP servers are declared", () => {
  for (const key of DRIFT_KEYS) {
    const sources = driftPreset(key).driftAudit.knowledgeSources;
    assert.ok(sources.watchUrls.length > 0, `${key} watches at least one URL`);
    for (const entry of sources.watchUrls) {
      const url = new URL(entry.url);
      assert.match(url.protocol, /^https?:$/, entry.url);
      assert.equal(entry.url.includes("*"), false, `${entry.url} has no wildcard`);
      assert.match(url.hostname, /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/, `${entry.url} has a literal hostname`);
      assert.ok(["changelog", "blog", "docs", "release-notes", "feed"].includes(entry.kind), `${entry.url}: kind ${entry.kind}`);
    }
    assert.ok("microsoft-learn" in sources.mcpServers && "context7" in sources.mcpServers, `${key} declares microsoft-learn and context7`);
  }
});

test("AC40: the lab watches the github/gh-aw releases page and its package manifests cover node/package.json and **/*.csproj", () => {
  for (const key of ["copilot-lab", "self-improving-agents"]) {
    const watched = driftPreset(key).driftAudit.knowledgeSources.watchUrls;
    const releases = watched.filter((entry) => entry.kind === "release-notes" && new URL(entry.url).pathname === "/github/gh-aw/releases");
    assert.equal(releases.length, 1, `${key} has one release-notes entry for the github/gh-aw releases page`);
    // the Atom feed of a release page also lists the bare tags of the repository: on 2026-11-13, 9 of the 10 entries of github/gh-aw's were
    // gh-aw/work-queue/<sha> tags, so the feed showed one release where the page shows ten
    for (const entry of watched) assert.doesNotMatch(new URL(entry.url).pathname, /\/releases\.atom$/, `${key}: ${entry.url} is the release page, not its Atom feed`);
  }
  const manifests = driftPreset("copilot-lab").driftAudit.knowledgeSources.packageManifests;
  assert.ok(manifests.includes("node/package.json"), "node/package.json");
  assert.ok(manifests.includes("**/*.csproj"), "**/*.csproj");
});

test("AC40: the lab's own scheduled workflows are not part of this repository's fleet", () => {
  const workflows = fs.readdirSync(abs(".github", "workflows"));
  for (const name of ["weekly-content-audit.md", "weekly-content-audit.lock.yml", "self-improving-agents.md", "self-improving-agents.lock.yml"]) {
    assert.equal(workflows.includes(name), false, `${name} stays in the lab`);
  }
});

test("AC40: the cost oracle watches the Anthropic pricing page, the Copilot CLI releases and the Copilot documentation, and the suite that gates its pull request runs after its agent, in the target checkout", () => {
  const audit = driftPreset("ai-cost-oracle").driftAudit;
  assert.deepEqual(
    audit.knowledgeSources.watchUrls.map((entry) => [entry.url, entry.kind]),
    [
      ["https://platform.claude.com/docs/en/about-claude/pricing", "docs"],
      ["https://github.com/github/copilot-cli/releases", "release-notes"],
      ["https://docs.github.com/en/copilot", "docs"],
    ],
  );
  assert.deepEqual(audit.knowledgeSources.packageManifests, ["pyproject.toml"]);
  assert.deepEqual(audit.buildCommands, []);
  // the gate is `python3 -m pytest tests/ -v` once pytest is installed, which the command itself does: tests/s2/cost-oracle-gate.test.mjs holds what it must do and shows that it passes on a runner without pytest
  assert.ok(audit.verifyCommands.length >= 1 && audit.verifyCommands.every((command) => command.includes("-m pytest tests/ -v")), "the suite is what the gate runs");
  assert.deepEqual([audit.schedule, audit.upkeepStrategy, audit.changePolicy], ["37 7 * * 2", "content-and-docs-sync", "judgement-and-flag"]);
  // what the rendered workflow lets the agent reach, and what runs after it
  const { network, tools, "post-steps": postSteps } = driftWorkflow("ai-cost-oracle").frontmatter;
  assert.deepEqual(network.allowed, ["docs.github.com", "github.com", "platform.claude.com"], "the firewall allows the hosts of the watched URLs and no other: PyPI is not one of them, which is why the gate installs pytest and the agent cannot");
  assert.ok(tools.bash.includes("python3"), "the agent has python3, to work out a rate by hand and to run the suite when pytest is there");
  assert.deepEqual(postSteps, renderedVerifyCommands("ai-cost-oracle").map((command) => ({ name: command, run: command, "working-directory": "ai-cost-oracle" })), "and the gate runs after it, one step for each command of the manifest, in the checkout of the target");
});

test("AC40: the instructions of the cost oracle reach the prompts of its drift and implementation workflows, with its run context and the branch name of its upkeep", () => {
  const instructions = readText(abs("instructions", "ai-cost-oracle.md")).replace(/\s+$/, "");
  for (const { body } of [driftWorkflow("ai-cost-oracle"), implementWorkflow("ai-cost-oracle")]) {
    assert.ok(body.includes(instructions), "instructions/ai-cost-oracle.md is rendered into the prompt, unmodified");
  }
  for (const section of ["## What the repository holds", "## What to do", "## Limits", "## Run context"]) assert.ok(instructions.includes(`\n${section}\n`), `the instructions have the section ${section}`);
  // the surfaces that the upkeep keeps current, and the command that gates it
  for (const text of [
    "skills/cost-oracle/scripts/pricing.py",
    "`CLAUDE_PRICES`",
    "`NANO_AIU_PER_AIC`",
    "skills/cost-oracle/scripts/copilot_source.py",
    "`assistant_usage_events.total_nano_aiu`",
    "~/.copilot/session-store.db",
    "skills/cost-oracle/scripts/claude_source.py",
    "~/.claude/projects/*/*.jsonl",
    "`.claude-plugin/plugin.json`",
    "`.claude-plugin/marketplace.json`",
    "`pyproject.toml`",
    "`tests/test_pricing.py`",
    "/tmp/gh-aw/agent/sources/manifest.json",
    "`microsoft-learn` and `context7`",
    "`python3 -m pytest tests/ -v`",
  ]) {
    assert.ok(instructions.includes(text), `the instructions name ${text}`);
  }
  // the branch name of the weekly upkeep, which the deduplication of the fleet recognizes by its prefix, and the run context of the drift workflows
  assert.ok(instructions.includes("`weekly-audit-YYYY-MM-DD`"));
  assert.ok(presetManifest().dedupe.upkeeps.some((upkeep) => upkeep.id === "weekly-audit" && upkeep.branchPrefixes.includes("sdlc/weekly-audit-")), "the manifest knows the branch of that upkeep");
  assert.equal(presetManifest().dedupe.strategyUpkeep[driftPreset("ai-cost-oracle").driftAudit.upkeepStrategy], "weekly-audit");
  assert.ok(instructions.includes("`/tmp/gh-aw/agent/run-context.json`"));
  assert.ok(instructions.includes("`extra_instructions`"));
  assert.ok(instructions.includes("`/tmp/gh-aw/agent/dry-run-proposal.json`"));
  assert.ok(instructions.includes("shell `>` redirection and heredocs"), "a dry run is written with the edit tool");
  assert.match(instructions, /`No module named pytest`, do not retry, install it, or create a shim or substitute runner/, "the agent does not retry or work around missing pytest");
  assert.match(instructions, /continue to the required safe output/, "missing sandbox pytest does not prevent the agent from handing off its work");
  assert.match(instructions, /post-agent gate installs real pytest in a separate runner virtual environment and runs the full suite/, "the post-agent gate still runs the real suite");
});

test("AC40: portfolio uses dependency-and-pattern-modernization with judgement-and-flag, watches core framework releases, covers all four Node manifests and runs the full portfolio verification gates", () => {
  const audit = driftPreset("portfolio").driftAudit;
  assert.deepEqual([audit.schedule, audit.upkeepStrategy, audit.changePolicy, audit.model], ["29 8 * * 4", "dependency-and-pattern-modernization", "judgement-and-flag", "opus"]);
  assert.deepEqual(audit.knowledgeSources.packageManifests, [
    "package.json",
    "apps/lab-studio/package.json",
    "apps/lab-studio/server/package.json",
    "apps/lab-studio/client/package.json",
  ]);
  for (const repo of ["vitejs/vite", "fastify/fastify", "vitest-dev/vitest", "microsoft/playwright", "github/copilot-sdk", "microsoft/TypeScript"]) {
    assert.ok(audit.knowledgeSources.watchUrls.some((entry) => entry.url === `https://github.com/${repo}/releases` && entry.kind === "release-notes"), `portfolio watches ${repo}`);
  }
  assert.deepEqual(audit.verifyCommands, [
    "npm ci --include=dev",
    "npm ci --include=dev --prefix apps/lab-studio",
    "npm run build",
    "STUDIO_ORIGIN=https://studio.example.com npm run build:catalog",
    "npm run typecheck",
    "npm run lint",
    "npm test",
    "npm run test:studio",
    "npx playwright install --with-deps msedge && npx playwright test tests/browser/sites.spec.ts",
  ]);
  const instructions = readText(abs("instructions", "portfolio.md")).replace(/\s+$/, "");
  for (const { body } of [driftWorkflow("portfolio"), implementWorkflow("portfolio")]) {
    assert.ok(body.includes(instructions), "instructions/portfolio.md is rendered into the prompt, unmodified");
  }
  assert.ok(instructions.includes("`modernize-YYYY-MM-DD`"));
  assert.ok(instructions.includes("cascade-owned generated directories"));
  assert.ok(instructions.includes("Do not edit any `package.json` or `package-lock.json` file."));
  assert.ok(instructions.includes("Never list lockfile-bound dependency version bumps under `## Recommended`"));
});

test("AC17: the instructions of the cost oracle distinguish unlocked files (README.md, pyproject.toml) from files its pull request policy keeps blocked", () => {
  const instructions = readText(abs("instructions", "ai-cost-oracle.md"));
  // the policy that the renderer writes, and the list of protected files that the compiler turns it into
  const expectedExclude = ["README.md", "pyproject.toml"];
  assert.deepEqual(driftWorkflow("ai-cost-oracle").frontmatter["safe-outputs"]["create-pull-request"]["protected-files"], { policy: "blocked", exclude: expectedExclude });
  const configs = driftLock("ai-cost-oracle").workflow.jobs.safe_outputs.steps.filter((step) => Object.hasOwn(step.env ?? {}, "GH_AW_SAFE_OUTPUTS_HANDLER_CONFIG"));
  assert.equal(configs.length, 1, "one effective safe-output configuration");
  const handler = JSON.parse(configs[0].env.GH_AW_SAFE_OUTPUTS_HANDLER_CONFIG).create_pull_request;
  assert.equal(handler.protected_files_policy, "blocked");
  assert.equal(handler.protect_top_level_dot_folders, true, "a top-level folder whose name starts with a dot is protected, which is the case of .claude-plugin/ and .github/");
  assert.deepEqual(handler.protected_dot_folder_excludes ?? [], []);
  for (const unlocked of ["README.md", "pyproject.toml"]) {
    assert.equal(handler.protected_files.includes(unlocked), false, `${unlocked} is excluded from protected_files`);
    assert.ok(instructions.includes(`\`${unlocked}\``), `the instructions name ${unlocked}`);
  }
  for (const file of ["package.json", "package-lock.json", "CODEOWNERS", "AGENTS.md", "DESIGN.md", "CONTRIBUTING.md", "SECURITY.md", "CODE_OF_CONDUCT.md"]) {
    assert.ok(handler.protected_files.includes(file), `${file} remains a protected file of the compiled policy`);
  }
  for (const file of ["CODEOWNERS", "AGENTS.md", "DESIGN.md", "CONTRIBUTING.md", "SECURITY.md", "CODE_OF_CONDUCT.md"]) {
    assert.ok(instructions.includes(`\`${file}\``), `the instructions name ${file}`);
  }
  for (const folder of [".claude-plugin/", ".github/"]) assert.ok(instructions.includes(`\`${folder}\``), `the instructions name ${folder}`);
});

test("AC34: all five drift workflows render draft: false", () => {
  const draft = (key) => driftWorkflow(key).frontmatter["safe-outputs"]["create-pull-request"].draft;
  for (const key of DRIFT_KEYS) {
    assert.equal(draft(key), false, `${key}: draft is false`);
    assert.equal(draft(key), driftPreset(key).driftAudit.draft, `${key}: the rendered draft is the manifest's`);
  }
});

test("AC34: gh-admin-msft, portfolio and ai-cost-oracle list explicit reviewers and the two lab entries list none, leaving assignment to CODEOWNERS", () => {
  const reviewers = (key) => driftWorkflow(key).frontmatter["safe-outputs"]["create-pull-request"].reviewers;
  for (const key of ["gh-admin-msft", "portfolio", "ai-cost-oracle"]) {
    assert.deepEqual(driftPreset(key).driftAudit.reviewers, ["johnhain-msft"], key);
    assert.deepEqual(reviewers(key), ["johnhain-msft"], key);
  }
  assert.deepEqual(reviewers("copilot-lab"), []);
  assert.deepEqual(reviewers("self-improving-agents"), []);
  assert.deepEqual(driftPreset("copilot-lab").driftAudit.reviewers, []);
  assert.deepEqual(driftPreset("self-improving-agents").driftAudit.reviewers, []);
});

/** The shell allowlist that instructions name (the backticked words of the sentence that introduces it), or null when they name none. */
const namedAllowlist = (text) => {
  const sentence = /(?:The shell runs only|Use only the workflow's shell allowlist:)([^.]*)\./.exec(text)?.[1];
  return sentence === undefined ? null : [...sentence.matchAll(/`([^`]+)`/g)].map((match) => match[1]);
};
/** The commands that instructions name as refused by the shell. */
const namedRefused = (text) => [.../so ((?:`[^`]+`(?:, | and )?)+) are refused/.exec(text)?.[1].matchAll(/`([^`]+)`/g) ?? []].map((match) => match[1]);
/**
 * The executables that Copilot may run in a compiled workflow: the `--allow-tool shell(...)` arguments recorded in its lock, without the MCP
 * servers that the same list names. gh-aw adds commands of its own to `tools.bash` (echo, printf, pwd, sort, uniq and yq in v1.2.2).
 */
const compiledShell = (key, kind) => {
  const workflow = kind === "drift" ? driftWorkflow(key) : implementWorkflow(key);
  const servers = new Set(["github", "safeoutputs", ...Object.keys(workflow.frontmatter["mcp-servers"] ?? {})]);
  const words = [...readText(abs(".github", "workflows", `${kind}-${key}.lock.yml`)).matchAll(/^\s*# --allow-tool shell\(([^)]+)\)\s*$/gm)].map((match) => match[1].split(/[ :]/)[0]);
  return [...new Set(words.filter((word) => !servers.has(word)))].sort();
};

test("instructions that name their shell allowlist name commands that the compiled workflows allow, and call refused only what they refuse", () => {
  // runs 49158934380, 50069059187 and the self-improvement runs of December: Copilot refused shell calls whose executables were not on the
  // allowlist, and repeated denials ended the agent (driver exit 80) before it published anything. The allowlist that counts is the one that the
  // lock passes to Copilot, which is wider than tools.bash
  const naming = [];
  for (const key of DRIFT_KEYS) {
    const text = readText(abs(driftPreset(key).driftAudit.instructionsFile));
    const allowlist = namedAllowlist(text);
    if (allowlist === null) continue;
    naming.push(key);
    for (const kind of ["drift", "implement"]) {
      const compiled = compiledShell(key, kind);
      for (const word of driftWorkflow(key).frontmatter.tools.bash) assert.ok(compiled.includes(word), `${kind}-${key}: the lock allows ${word} of tools.bash`);
      for (const word of allowlist) assert.ok(compiled.includes(word), `${kind}-${key}: the instructions name ${word}, which the lock allows`);
      if (/The shell runs only/.test(text)) assert.deepEqual([...allowlist].sort(), compiled, `${kind}-${key}: "runs only" names exactly what the lock allows`);
      for (const command of namedRefused(text)) assert.equal(compiled.includes(command), false, `${kind}-${key}: the instructions call ${command} refused, and the lock does not allow it`);
    }
  }
  assert.deepEqual(naming.sort(), ["ai-cost-oracle", "copilot-lab", "self-improving-agents"], "the upkeeps whose agents were stopped by denied shell calls name their allowlist");
});

test("a drift project that watches the changelog on github.blog lets its agent reach blog.github.com, where github.blog redirects every changelog URL", () => {
  // implementation run 49524970132: curl followed the redirect of a changelog post and the firewall refused blog.github.com (awf-sni-guard)
  const watching = DRIFT_KEYS.filter((key) => driftPreset(key).driftAudit.knowledgeSources.watchUrls.some((entry) => new URL(entry.url).hostname === "github.blog"));
  assert.deepEqual(watching.sort(), ["copilot-lab", "gh-admin-msft", "self-improving-agents"]);
  for (const key of watching) {
    for (const [kind, workflow] of [["drift", driftWorkflow(key)], ["implementation", implementWorkflow(key)]]) {
      assert.ok(workflow.frontmatter.network.allowed.includes("blog.github.com"), `${key}: the firewall of the ${kind} workflow allows blog.github.com`);
      const args = workflow.frontmatter.engine.args;
      assert.ok(args.some((arg, index) => arg === "--allow-url" && args[index + 1] === "blog.github.com"), `${key}: Copilot may reach blog.github.com in the ${kind} workflow`);
    }
  }
});
