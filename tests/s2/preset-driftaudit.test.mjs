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
  "ai-cost-oracle": { repo: "johnhain-msft/ai-cost-oracle", file: "instructions/ai-cost-oracle.md" },
};

/** A five-field cron expression: minute hour day-of-month month day-of-week, each from the characters cron allows. */
function isCron(value) {
  const fields = String(value).trim().split(/\s+/);
  return fields.length === 5 && fields.every((field) => /^[0-9*,/\-A-Za-z?LW#]+$/.test(field));
}

test("AC40: the preset renders drift-gh-admin-msft, drift-copilot-lab, drift-self-improving-agents and drift-ai-cost-oracle for their repositories", () => {
  const manifest = presetManifest();
  const enabled = manifest.projects.filter((project) => project.driftAudit.enabled).map((project) => project.projectKey);
  assert.deepEqual([...enabled].sort(), [...DRIFT_KEYS].sort(), "exactly the four drift projects are enabled");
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
  assert.deepEqual([audit.schedule, audit.upkeepStrategy, audit.changePolicy], ["37 7 * * 2", "content-and-docs-sync", "corrections-and-additions"]);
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
  // the sandbox of the agent has no route to PyPI, so pytest may be missing there: the instructions do not send the agent to install it, and say that the verification after the agent does
  assert.match(instructions, /no route to the package registry, so pytest may be missing/, "the instructions say that the sandbox may lack pytest");
  assert.match(instructions, /do not try to install it/, "and that the agent does not try to install it");
  assert.match(instructions, /verification that runs after you finish installs pytest into a virtual environment/, "and that the verification which follows the agent does the install");
});

test("AC17: the instructions of the cost oracle name the files that its pull request policy refuses, and the manifest excludes none of them", () => {
  const instructions = readText(abs("instructions", "ai-cost-oracle.md"));
  // the policy that the renderer writes, and the list of protected files that the compiler turns it into
  assert.deepEqual(driftWorkflow("ai-cost-oracle").frontmatter["safe-outputs"]["create-pull-request"]["protected-files"], { policy: "blocked", exclude: [] });
  const configs = driftLock("ai-cost-oracle").workflow.jobs.safe_outputs.steps.filter((step) => Object.hasOwn(step.env ?? {}, "GH_AW_SAFE_OUTPUTS_HANDLER_CONFIG"));
  assert.equal(configs.length, 1, "one effective safe-output configuration");
  const handler = JSON.parse(configs[0].env.GH_AW_SAFE_OUTPUTS_HANDLER_CONFIG).create_pull_request;
  assert.equal(handler.protected_files_policy, "blocked");
  assert.equal(handler.protect_top_level_dot_folders, true, "a top-level folder whose name starts with a dot is protected, which is the case of .claude-plugin/ and .github/");
  assert.deepEqual(handler.protected_dot_folder_excludes ?? [], []);
  for (const file of ["README.md", "pyproject.toml", "CODEOWNERS", "AGENTS.md", "DESIGN.md", "CONTRIBUTING.md", "SECURITY.md", "CODE_OF_CONDUCT.md"]) {
    assert.ok(handler.protected_files.includes(file), `${file} is a protected file of the compiled policy`);
    assert.ok(instructions.includes(`\`${file}\``), `the instructions name ${file}`);
  }
  for (const folder of [".claude-plugin/", ".github/"]) assert.ok(instructions.includes(`\`${folder}\``), `the instructions name ${folder}`);
  assert.ok(instructions.includes("`## For a human`"), "an edit that the policy refuses is left to a human, in the place that the drift report has for it");
});

test("AC34: drift-gh-admin-msft, drift-copilot-lab and drift-ai-cost-oracle render draft: false and drift-self-improving-agents renders draft: true", () => {
  const draft = (key) => driftWorkflow(key).frontmatter["safe-outputs"]["create-pull-request"].draft;
  assert.equal(draft("gh-admin-msft"), false);
  assert.equal(draft("copilot-lab"), false);
  assert.equal(draft("self-improving-agents"), true);
  assert.equal(draft("ai-cost-oracle"), false);
  for (const key of DRIFT_KEYS) assert.equal(draft(key), driftPreset(key).driftAudit.draft, `${key}: the rendered draft is the manifest's`);
});

test("AC34: the gh-admin-msft and ai-cost-oracle entries list explicit reviewers and the two lab entries list none, leaving assignment to CODEOWNERS", () => {
  const reviewers = (key) => driftWorkflow(key).frontmatter["safe-outputs"]["create-pull-request"].reviewers;
  assert.ok(driftPreset("gh-admin-msft").driftAudit.reviewers.length > 0, "sdlc.yaml lists reviewers for gh-admin-msft");
  assert.deepEqual(reviewers("gh-admin-msft"), driftPreset("gh-admin-msft").driftAudit.reviewers);
  assert.ok(reviewers("gh-admin-msft").length > 0);
  assert.deepEqual(driftPreset("ai-cost-oracle").driftAudit.reviewers, ["johnhain-msft"]);
  assert.deepEqual(reviewers("ai-cost-oracle"), ["johnhain-msft"]);
  assert.deepEqual(reviewers("copilot-lab"), []);
  assert.deepEqual(reviewers("self-improving-agents"), []);
  assert.deepEqual(driftPreset("copilot-lab").driftAudit.reviewers, []);
  assert.deepEqual(driftPreset("self-improving-agents").driftAudit.reviewers, []);
});
