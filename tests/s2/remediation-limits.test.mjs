// AC17: remediation limits (the `remediationPolicy` that plan.md §2 names for S2, which is not a field of the C2 driftAudit shape). The preset
// bounds what the agent may change directly through the project's instructions and the draft and reviewers fields, with no new driftAudit
// field. For the lab audit: registry edits only for safe updates (patch or minor SDK bumps, fixed redirected URLs, added in-scope MCP servers),
// with majors and model-catalogue churn recorded in the report only, and only mechanical edits to lab files, never rewriting prose. For the
// self-improving-agents workflow: mechanical fixes only, with non-mechanical concerns flagged and duplicated-responsibility pairs named but not merged.
// For the cost oracle: the base rates of the price table only, no model removed, no version raised, and what the pull request policy refuses left to a human.
import assert from "node:assert/strict";
import test from "node:test";
import { engineFile } from "../helpers/instance.mjs";
import { abs, DRIFT_KEYS, driftWorkflow, presetManifest, readText } from "./helpers/fixtures.mjs";

// the keys of AC1, and the optional ones: agentSandbox, budgets, changePolicy, dedupe, detectionModel, model, protectedFilesExclude and stagedScripts
const AUDIT_KEYS = ["buildCommands", "draft", "enabled", "instructions", "instructionsFile", "knowledgeSources", "reviewers", "schedule", "upkeepStrategy", "verifyCommands"];
const OPTIONAL_KEYS = ["agentSandbox", "budgets", "changePolicy", "dedupe", "detectionModel", "model", "protectedFilesExclude", "stagedScripts"];

/** The sentences of a Markdown text: bullets and lines are split, then each line at a full stop that ends a sentence. */
function sentences(text) {
  return text
    .split("\n")
    .map((line) => line.replace(/^\s*(?:[-*]|\d+\.)\s+/, "").trim())
    .filter((line) => line !== "" && !line.startsWith("#"))
    .flatMap((line) => line.split(/(?<=\.)\s+(?=[A-Z`])/));
}

const lab = () => sentences(readText(abs("instructions", "copilot-lab.md")));
const improving = () => sentences(readText(abs("instructions", "self-improving-agents.md")));
const oracle = () => sentences(readText(abs("instructions", "ai-cost-oracle.md")));
const portfolio = () => sentences(readText(abs("instructions", "portfolio.md")));

test("AC17: copilot-lab.md enables substantive registry and lab updates while keeping gh_aw_schema_version report-only, .github/workflows/ untouched and tests intact", () => {
  const all = lab();
  assert.ok(all.includes("Treat `gh_aw_schema_version` as report-only."));
  assert.ok(all.some((sentence) => sentence.startsWith("Never edit, recompile or delete anything under `.github/workflows/`:")));
  assert.ok(all.some((sentence) => sentence.includes("Apply corroborated, substantive updates to `docs/_meta/registry.yaml`")));
  assert.ok(all.some((sentence) => sentence.includes("`## Judgement calls — review these`")));
  assert.ok(all.includes("Never weaken, skip or delete any test to make a run pass."));
});

test("AC17: self-improving-agents.md allows direct scoped .github/{agents,skills,prompts} improvements while keeping .github/workflows/, CODEOWNERS and schema_version protected and forbidding deletions", () => {
  const all = improving();
  assert.ok(all.some((sentence) => sentence.includes("`.github/agents/**`") && sentence.includes("`.github/skills/**`") && sentence.includes("`.github/prompts/**`")));
  assert.ok(all.some((sentence) => sentence.includes("Apply substantive, corroborated improvements directly")));
  assert.ok(all.some((sentence) => sentence.includes("`## Judgement calls — review these`")));
  assert.ok(all.some((sentence) => sentence.startsWith("Never delete an agent, skill or prompt file")));
  assert.ok(all.some((sentence) => sentence.includes("`.github/workflows/self-improving-agents.md`") && sentence.includes("`gh_aw_schema_version`")));
  assert.ok(all.includes("Never weaken, skip or delete any test to make a run pass."));
});

test("AC17: ai-cost-oracle.md enables substantive updates while preserving retired models, human-owned release versions, hand-computed test expectations and dot-folder protection", () => {
  const all = oracle();
  assert.ok(all.includes("Never remove a model: older transcripts and session stores still name retired ones."));
  assert.ok(all.includes("Never raise a version yourself: a release is for a human to decide."));
  assert.ok(all.includes("Work each expected value out by hand from the published rate (tokens times the rate per million), never by copying what the code under test returns."));
  assert.ok(all.some((sentence) => sentence.includes("`.claude-plugin/`") && sentence.includes("`policy: blocked`")));
  assert.ok(all.includes("Do not edit protected files or dot-folders."));
  assert.ok(all.some((sentence) => /^Do not edit `install\.sh` or `assets\/`, and never weaken, skip or delete a test to make a run pass\.$/.test(sentence)));
});

test("AC17: portfolio.md enables substantive code/pattern modernization while keeping package.json/package-lock.json blocked, routing lockfile upgrades out of Recommended, and protecting cascade outputs and security tests", () => {
  const all = portfolio();
  assert.ok(all.some((sentence) => sentence.startsWith("Never edit `package.json` or `package-lock.json`")));
  assert.ok(all.some((sentence) => sentence.includes("Never list lockfile-bound dependency version bumps under `## Recommended`")));
  assert.ok(all.some((sentence) => sentence.startsWith("Never edit cascade-owned generated directories")));
  assert.ok(all.some((sentence) => sentence.startsWith("Never edit `.github/workflows/`")));
  assert.ok(all.some((sentence) => sentence.startsWith("Never weaken, skip or delete security, authentication, runtime or sandbox isolation tests")));
});

test("AC17: the substantive bounds and safety invariants reach the rendered prompts of all drift workflows, and the draft and reviewers fields carry the rest of the policy", () => {
  assert.ok(driftWorkflow("copilot-lab").body.includes("Apply corroborated, substantive updates to `docs/_meta/registry.yaml`"));
  assert.ok(driftWorkflow("self-improving-agents").body.includes("Apply substantive, corroborated improvements directly to `.github/agents/**`, `.github/skills/**`, `.github/prompts/**`"));
  assert.ok(driftWorkflow("ai-cost-oracle").body.includes("Never remove a model: older transcripts and session stores still name retired ones."));
  assert.ok(driftWorkflow("portfolio").body.includes("Never edit cascade-owned generated directories"));
  for (const key of DRIFT_KEYS) assert.equal(driftWorkflow(key).frontmatter["safe-outputs"]["create-pull-request"].draft, false, key);
  assert.deepEqual(driftWorkflow("copilot-lab").frontmatter["safe-outputs"]["create-pull-request"].reviewers, []);
  assert.deepEqual(driftWorkflow("portfolio").frontmatter["safe-outputs"]["create-pull-request"].reviewers, ["johnhain-msft"]);
  assert.deepEqual(driftWorkflow("ai-cost-oracle").frontmatter["safe-outputs"]["create-pull-request"].reviewers, ["johnhain-msft"]);
});

test("AC17: every preset driftAudit block has exactly the keys of AC1 (and the optional fields of the projects that ask for them) and no remediationPolicy key", () => {
  for (const project of presetManifest().projects) {
    assert.deepEqual(Object.keys(project.driftAudit).filter((key) => !OPTIONAL_KEYS.includes(key)).sort(), AUDIT_KEYS, project.projectKey);
    assert.equal("agentSandbox" in project.driftAudit, ["gh-admin-msft", "copilot-lab", "portfolio", "ai-cost-oracle"].includes(project.projectKey), project.projectKey);
    assert.equal("stagedScripts" in project.driftAudit, ["copilot-lab", "self-improving-agents"].includes(project.projectKey), `${project.projectKey}: the two projects that run the lab validator stage it`);
    assert.equal("dedupe" in project.driftAudit, ["self-improving-agents", "portfolio"].includes(project.projectKey), `${project.projectKey}: project-level dedupe override`);
    assert.equal("protectedFilesExclude" in project.driftAudit, project.projectKey === "self-improving-agents", `${project.projectKey}: per-project rooted dot-folder exclude`);
    assert.equal("model" in project.driftAudit, project.driftAudit.enabled, `${project.projectKey}: every enabled drift project pins a model`);
    assert.equal("remediationPolicy" in project.driftAudit, false, project.projectKey);
    assert.equal("remediationPolicy" in project, false, project.projectKey);
  }
  assert.equal(readText(abs("sdlc.yaml")).includes("remediationPolicy"), false);
  for (const key of DRIFT_KEYS) assert.equal(JSON.stringify(driftWorkflow(key).frontmatter).includes("remediationPolicy"), false, key);
});

test("AC17: the schema gains no field: remediationPolicy is not a property of any definition", () => {
  // the schema of the installed engine, which is the one that validates this repository's manifest
  const schema = readText(engineFile("schemas", "sdlc.schema.json"));
  assert.equal(schema.includes("remediationPolicy"), false);
  assert.equal(schema.includes("workflowKey"), false, "and neither is <workflowKey>");
});
