// What live runs showed the generated workflows need. Each of these settings was first made by hand in a generated workflow, after a run failed (ae32bf1 and
// 61f0678 in drift-gh-admin-msft, 9a49f71 in cascade-mechanical-ghec-admin), and the next reconcile took it out again, because neither the manifest nor the renderer
// knew it. They are data of sdlc.yaml now and the renderer writes them; the committed workflows and their locks, which are what runs, have to carry them.
import assert from "node:assert/strict";
import test from "node:test";
import YAML from "yaml";
import { renderFleet } from "ai-sdlc-factory/reconcile";
import { engineFile, splitFactoryInstall } from "../helpers/instance.mjs";
import { abs, parseWorkflow, presetManifest, readText, readWorkflow, referenceRequest } from "./helpers/fixtures.mjs";

const W = ".github/workflows";
const rendered = renderFleet(referenceRequest());
assert.ok(rendered.ok, JSON.stringify(rendered.result));
/** The workflow as the renderer writes it, and as it is committed: a reconcile that takes a setting out changes the first, a hand edit the second. */
const versions = (name) => [
  ["rendered", parseWorkflow(rendered.files.get(`${W}/${name}`))],
  ["committed", readWorkflow(name)],
];
const lockOf = (id) => YAML.parse(readText(abs(W, `${id}.lock.yml`)));
const agentSteps = (id) => lockOf(id).jobs.agent.steps;
const isAgentStep = (step) => step.env?.GH_AW_COPILOT_SDK_TOOL_CONFIG !== undefined;

/** The commands that the compiled lock lets the agent run: the `shell(<command>)` entries of the tool configuration of the step that executes it. */
function shellCommands(id) {
  const step = agentSteps(id).find(isAgentStep);
  assert.ok(step, `${id}: the lock has the step that executes the agent`);
  const { allowedTools } = JSON.parse(step.env.GH_AW_COPILOT_SDK_TOOL_CONFIG).permissions;
  return allowedTools.filter((tool) => tool.startsWith("shell(")).map((tool) => tool.slice("shell(".length, -1).replace(/:\*$/, ""));
}

const INSTALL_STEP = { name: "Install target checkout dependencies for in-sandbox validation", "working-directory": "gh-admin-msft", run: "npm ci --ignore-scripts" };
const UPLOAD_STEP_NAME = "Upload the watch index";
const GH_ADMIN_MSFT_BASH = [
  "awk", "cat", "cd", "curl", "cut", "date", "diff", "echo", "find", "git", "grep", "head", "jq", "ls", "mkdir", "node", "npm", "python3", "rg", "sed", "sort", "tail", "tr", "uniq", "wc", "xargs",
];
const BROWSER_GATE = "npx playwright test tests/browser/sites.spec.ts";

test("ae32bf1: drift-gh-admin-msft installs the dependencies of its target after the snapshot and before the agent starts, so that the validators run inside the sandbox", () => {
  for (const [label, workflow] of versions("drift-gh-admin-msft.md")) {
    // the engine is installed first (npm ci): the steps after it are the six of the drift pipeline
    const { install, rest: steps } = splitFactoryInstall(workflow.frontmatter["pre-agent-steps"]);
    assert.equal(install.length, 1, `${label}: the engine install comes first`);
    assert.equal(steps.length, 6, label);
    assert.ok(steps[3].run.includes("snapshot-watch-sources.mjs"), `${label}: the snapshot is the fourth step`);
    assert.equal(steps[4].name, UPLOAD_STEP_NAME, `${label}: the upload of the watch index follows it`);
    assert.deepEqual(steps[5], INSTALL_STEP, label);
  }
  const steps = agentSteps("drift-gh-admin-msft");
  const at = steps.findIndex((step) => step.name === INSTALL_STEP.name);
  assert.ok(at > 0, "the lock runs the step");
  assert.deepEqual({ name: steps[at].name, "working-directory": steps[at]["working-directory"], run: steps[at].run }, INSTALL_STEP);
  assert.equal(steps[at - 1].name, UPLOAD_STEP_NAME, "right after the upload of the watch index");
  assert.ok(String(steps[at - 2].run).includes("snapshot-watch-sources.mjs"), "which follows the snapshot");
  assert.ok(at < steps.findIndex(isAgentStep), "and before the step that executes the agent");
});

test("ae32bf1: drift-portfolio runs the E5 dependency scanner before uploading the watch index and installs its target dependencies before the agent starts", () => {
  const portfolioInstall = { name: "Install target checkout dependencies for in-sandbox validation", "working-directory": "portfolio", run: "npm ci --ignore-scripts" };
  for (const [label, workflow] of versions("drift-portfolio.md")) {
    const { install, rest: steps } = splitFactoryInstall(workflow.frontmatter["pre-agent-steps"]);
    assert.equal(install.length, 1, `${label}: the engine install comes first`);
    assert.equal(steps.length, 7, label);
    assert.ok(steps[3].run.includes("snapshot-watch-sources.mjs"), `${label}: snapshot is fourth`);
    assert.ok(steps[4].run.includes("scan-dependencies.mjs"), `${label}: E5 dependency scanner follows snapshot`);
    assert.equal(steps[5].name, UPLOAD_STEP_NAME, `${label}: upload follows dependency scanner`);
    assert.deepEqual(steps[6], portfolioInstall, label);
  }
  const steps = agentSteps("drift-portfolio");
  const at = steps.findIndex((step) => step.name === portfolioInstall.name);
  assert.ok(at > 0 && at < steps.findIndex(isAgentStep), "the lock installs target deps before running the agent");
});

test("ae32bf1: the drift workflows of the projects that did not ask for the install keep their pre-agent steps (5 for custom/docs-sync, 6 with E5 code-quality scan for self-improving-agents) without target npm install", () => {
  for (const [key, expectedSteps] of [["copilot-lab", 5], ["self-improving-agents", 6], ["ai-cost-oracle", 5]]) {
    for (const [label, workflow] of versions(`drift-${key}.md`)) {
      const { install, rest } = splitFactoryInstall(workflow.frontmatter["pre-agent-steps"]);
      assert.equal(install.length, 1, `${key} ${label}: the engine install comes first`);
      assert.equal(rest.length, expectedSteps, `${key} ${label}`);
      if (key === "self-improving-agents") assert.ok(rest[4].run.includes("scan-code-quality.mjs"), `${key} ${label}: E5 code-quality scanner runs before watch-index upload`);
    }
    assert.equal(agentSteps(`drift-${key}`).some((step) => step.run === "npm ci --ignore-scripts" && step["working-directory"] !== undefined), false, `${key}: the lock installs nothing`);
  }
});

test("61f0678: drift-gh-admin-msft lets its agent run the text tools of its validators, and curl only for the hosts that its firewall allows", () => {
  for (const [label, workflow] of versions("drift-gh-admin-msft.md")) assert.deepEqual(workflow.frontmatter.tools.bash, GH_ADMIN_MSFT_BASH, label);
  const commands = shellCommands("drift-gh-admin-msft");
  for (const word of GH_ADMIN_MSFT_BASH) assert.ok(commands.includes(word), `the lock lets the agent run ${word}`);
  for (const word of ["gh", "wget"]) assert.equal(commands.includes(word), false, `the lock does not let the agent run ${word}`);
  // dry run 43631574930: behind the API proxy the agent has no web_fetch tool, so curl is how it reads a source page, and Copilot runs it only for a URL it
  // was given permission for: the lock passes exactly the hosts of network.allowed to the Copilot server, and the firewall allows those and no other
  const step = agentSteps("drift-gh-admin-msft").find(isAgentStep);
  const server = JSON.parse(step.env.GH_AW_COPILOT_SDK_SERVER_ARGS);
  const urls = server.flatMap((arg, index) => (arg === "--allow-url" ? [server[index + 1]] : []));
  assert.deepEqual(urls, readWorkflow("drift-gh-admin-msft.md").frontmatter.network.allowed);
  assert.equal(server.some((arg) => arg.startsWith("--allow-all-urls")), false);
});

// Dry runs 43497657653 (this branch) and 43499249738 (main) of drift-copilot-lab: the agent opened with `cd` into the artifact directory and into
// its checkout, the allowlist refused the whole command, and the agent gave up the shell, wrote no audit report and failed the validator. `cd`
// reaches nothing, so every drift workflow allows it, as the mechanical cascades do. Run 43716421196 of drift-copilot-lab (issue #14) did the same
// over `sed` and `cut`, so the lab's audit has those two text tools as well. The cost oracle's agent has python3: it works a rate out by hand with it, and runs the suite of its target
// (`python3 -m pytest`) when pytest is there. Its sandbox cannot install pytest, and the gate that follows the agent does (tests/s2/cost-oracle-gate.test.mjs).
const DRIFT_BASE_BASH = ["cat", "cd", "curl", "date", "find", "git", "grep", "head", "ls", "node", "tail", "wc"];
test("61f0678: the other drift workflows keep the allowlist that cd, git, node and their build commands give them, the lab's audit adds sed and cut and the cost oracle's adds python3", () => {
  for (const [key, bash] of [
    ["copilot-lab", [...DRIFT_BASE_BASH, "cut", "sed"].sort()],
    ["self-improving-agents", DRIFT_BASE_BASH],
    ["ai-cost-oracle", [...DRIFT_BASE_BASH, "python3"].sort()],
  ]) {
    for (const [label, workflow] of versions(`drift-${key}.md`)) {
      assert.deepEqual(workflow.frontmatter.tools.bash, bash, `${key} ${label}`);
    }
    for (const word of bash) assert.ok(shellCommands(`drift-${key}`).includes(word), `${key}: the lock lets the agent run ${word}`);
  }
});

test("9a49f71: the mechanical cascades run the browser gate that ubuntu-latest can run, in the workflow, in its lock and in the router that dispatches them", () => {
  for (const id of ["cascade-mechanical-ghec-admin", "cascade-mechanical-github-intermediate", "cascade-mechanical-ai-sdlc", "cascade-mechanical-ai-cost-oracle"]) {
    for (const [label, workflow] of versions(`${id}.md`)) {
      const posts = workflow.frontmatter["post-steps"];
      assert.deepEqual(posts.at(-1), { name: BROWSER_GATE, run: BROWSER_GATE, "working-directory": "portfolio" }, `${id} ${label}`);
      assert.equal(JSON.stringify(posts).includes("test:browser"), false, `${id} ${label}: the full suite of the portfolio is not a gate`);
    }
    const steps = agentSteps(id);
    assert.ok(steps.some((step) => step.run === BROWSER_GATE && step["working-directory"] === "portfolio"), `${id}: the lock runs the gate`);
    assert.equal(steps.some((step) => /test:browser/.test(String(step.run ?? ""))), false, `${id}: and not the full suite`);
  }
  const router = YAML.parse(readText(abs(W, "cascade-router.yml")));
  const mechanical = router.jobs.route.strategy.matrix.include.filter((edge) => edge.mode === "mechanical");
  assert.deepEqual(mechanical.map((edge) => edge.edgeId), ["ghec-admin", "github-intermediate", "ai-sdlc", "ai-cost-oracle"]);
  for (const edge of mechanical.filter((e) => e.downstreamRepo === "johnhain-msft/portfolio")) assert.equal(edge.verifyCommands.at(-1), BROWSER_GATE, edge.edgeId);
});

test("9a49f71: the AI cascades also run the narrowed browser gate that ubuntu-latest can run, without the full Segoe UI browser suite", () => {
  for (const key of ["copilot-lab", "pipeline-showcase"]) {
    for (const [label, workflow] of versions(`cascade-ai-${key}.md`)) {
      assert.ok(workflow.frontmatter["post-steps"].some((step) => step.run === BROWSER_GATE), `${key} ${label}`);
      assert.equal(JSON.stringify(workflow.frontmatter["post-steps"]).includes("test:browser"), false, `${key} ${label}`);
    }
    const steps = agentSteps(`cascade-ai-${key}`);
    assert.ok(steps.some((step) => step.run === BROWSER_GATE && step["working-directory"] === "portfolio"), `${key}: the lock runs the gate`);
    assert.equal(steps.some((step) => /test:browser/.test(String(step.run ?? ""))), false, `${key}: and not the full suite`);
  }
});

// Run 43926158616 of drift-copilot-lab (issue #17): its agent filed a valid drift report, and then the safe_outputs job (step 7) and the conclusion job (step 3) failed at `Generate
// GitHub App token` with HTTP 404 on GET /repos/ms-mfg-community/mfg_msft_ai_sdlc/installation. The step has one owner, which gh-aw takes from the single checkout entry of the workflow,
// the target's, and it resolves every name of its `repositories` under that owner: the name of the central repository, which the renderer listed first, was looked up under the owner of
// the target, which does not have it. The handlers that a drift or an implementation workflow has all take the target as their target-repo, so the token names that repository alone; what that scope
// gives up in the conclusion job, which also writes with it, is pinned by the test after the one for the cascades.
const DRIFT_PROJECTS = presetManifest().projects.filter((project) => project.driftAudit.enabled);
const tokenSteps = (id, job) => lockOf(id).jobs[job].steps.filter((step) => step.id === "safe-outputs-app-token");

test("43926158616: the safe-outputs token of every drift and implementation workflow is minted for the target repository alone, so a target of another owner never makes it ask for the central repository", () => {
  assert.deepEqual(DRIFT_PROJECTS.map((project) => project.projectKey), ["gh-admin-msft", "copilot-lab", "self-improving-agents", "portfolio", "ai-cost-oracle"]);
  assert.ok(DRIFT_PROJECTS.some((project) => project.repo.startsWith("ms-mfg-community/")), "the preset has targets of another owner, the case that failed");
  for (const project of DRIFT_PROJECTS) {
    const name = project.repo.split("/")[1];
    for (const id of [`drift-${project.projectKey}`, `implement-${project.projectKey}`]) {
      for (const [label, workflow] of versions(`${id}.md`)) {
        const app = workflow.frontmatter["safe-outputs"]["github-app"];
        assert.deepEqual(app.repositories, [name], `${id} ${label}`);
        assert.equal(JSON.stringify(app).includes("github.event.repository.name"), false, `${id} ${label}: the central repository is not named`);
      }
      for (const job of ["safe_outputs", "conclusion"]) {
        const steps = tokenSteps(id, job);
        assert.ok(steps.length > 0, `${id}: the ${job} job mints the token`);
        for (const step of steps) {
          // what actions/create-github-app-token asks the API for: every name under the one owner of the step
          const requested = String(step.with.repositories).split("\n").map((repository) => `${step.with.owner}/${repository}`);
          assert.deepEqual(requested, [project.repo], `${id} ${job}: the lock requests the target repository and no other`);
        }
      }
    }
  }
});

test("43926158616: the cascades, whose token has the orchestrator's owner, still name the central repository and the downstream one", () => {
  const names = [...rendered.files.keys()].filter((name) => /\/cascade-(?:ai|mechanical)-[^/]+\.md$/.test(name));
  assert.equal(names.length, 6, "all six cascade workflows are covered");
  for (const name of names) {
    const id = name.split("/").pop().replace(/\.md$/, "");
    const downstream = parseWorkflow(rendered.files.get(name)).frontmatter["safe-outputs"]["create-pull-request"]["target-repo"].split("/")[1];
    const repositories = ["${{ github.event.repository.name }}", downstream];
    for (const [label, workflow] of versions(`${id}.md`)) {
      assert.deepEqual(workflow.frontmatter["safe-outputs"]["github-app"].repositories, repositories, `${id} ${label}: central and the actual downstream, not just any two repositories`);
    }
    for (const job of ["safe_outputs", "conclusion"]) {
      const steps = tokenSteps(id, job);
      assert.ok(steps.length > 0, `${id}: the ${job} job mints the token`);
      for (const step of steps) {
        assert.equal(step.with.owner, "${{ github.repository_owner }}", `${id} ${job}: the cascades' downstream repositories have the orchestrator's owner (SPEC-05 AC19)`);
        assert.deepEqual(step.with.repositories.split("\n"), repositories, `${id} ${job}: the executable lock preserves both required repository grants`);
      }
    }
  }
});

// What that scope gives up, which SPEC-01 AC69 records. The conclusion job of gh-aw v1.2.2 mints a token of its own, with the owner and repositories of the safe_outputs job (the
// target alone) and permission-actions: read plus contents/issues/pull-requests: write, and hands it to the gh-aw scripts of six steps: four directly (handle_noop_message.cjs,
// handle_detection_runs.cjs, missing_tool.cjs, report_incomplete_handler.cjs) and two with an `|| github.token` fallback (handle_agent_failure.cjs, report_failed_jobs.cjs); a
// seventh step (generate_usage_artifacts.cjs) runs without an explicit github-token (using default github.token) and, via unified_session.cjs -> workflow_job_durations.cjs,
// issues a read-only actions.listJobsForWorkflowRunAttempt call against the central repository whenever GH_AW_JOB_DURATIONS is empty, making no GitHub API write calls. Those six
// scripts address the repository that the workflow runs in (`context.repo`, the central repository), not the target-repo of a handler; a token minted for the target alone cannot
// write to the central repository (on a public central repo it may still read, but writes fail and are caught), even with permission-actions: read, so the central-repository writes
// of the conclusion job remain given up whenever the App token mints. Under the rendered settings, GH_AW_NOOP_REPORT_AS_ISSUE and GH_AW_FAILURE_REPORT_AS_ISSUE are "false", so
// handle_noop_message.cjs and handle_agent_failure.cjs never write an issue even on github.token fallback; missing_tool.cjs and report_incomplete_handler.cjs only log;
// handle_detection_runs.cjs gets APP_TOKEN without fallback so "[aw] Detection Runs" stays given up and fails soft while escalate_failure reports detection failure via
// secrets.GITHUB_TOKEN under GH_AW_DETECTION_CONTINUE_ON_ERROR: "false"; and report_failed_jobs.cjs can open "[aw] Failed jobs" in the central repository only if
// safe-outputs-app-token itself failed to mint (activating || github.token) AND a non-builtin job (escalate_failure or implement_report) also failed.
const APP_TOKEN = "${{ steps.safe-outputs-app-token.outputs.token }}";
const APP_TOKEN_OR_GITHUB = "${{ steps.safe-outputs-app-token.outputs.token || github.token }}";
/** The gh-aw script that a github-script step of a lock runs: the `<name>.cjs` that it requires after the one that sets up the globals. */
const handlerOf = (step) => [...String(step.with?.script ?? "").matchAll(/path\.join\(actionsDir, '([\w.]+\.cjs)'\)/g)].map((match) => match[1]).find((name) => name !== "setup_globals.cjs");
const APP_ONLY_CONCLUSION_SCRIPTS = ["handle_detection_runs.cjs", "handle_noop_message.cjs", "missing_tool.cjs", "report_incomplete_handler.cjs"];
const FALLBACK_CONCLUSION_SCRIPTS = ["handle_agent_failure.cjs", "report_failed_jobs.cjs"];
const CONCLUSION_SCRIPTS = [...APP_ONLY_CONCLUSION_SCRIPTS, ...FALLBACK_CONCLUSION_SCRIPTS].sort();

test("43926158616 (AC69): the central-repository writes of the conclusion job are given up by every drift and implementation workflow, those of a target with the central owner included, and escalate_failure is what still reports a failed run there", () => {
  const central = presetManifest().projects.find((project) => project.projectKey === "ai-sdlc").repo;
  const sameOwner = DRIFT_PROJECTS.filter((project) => project.repo.split("/")[0] === central.split("/")[0]);
  assert.deepEqual(sameOwner.map((project) => project.projectKey), ["gh-admin-msft", "portfolio", "ai-cost-oracle"], "three targets have the central repository's owner: their tokens could have kept the central repository, and give it up like the others");
  for (const project of DRIFT_PROJECTS) {
    for (const id of [`drift-${project.projectKey}`, `implement-${project.projectKey}`]) {
      const lock = lockOf(id);
      // the writes: the scripts of the conclusion job that get the App token (four directly, two with || github.token fallback in v1.2.2)
      const appOnly = lock.jobs.conclusion.steps.filter((step) => step.with?.["github-token"] === APP_TOKEN);
      const withFallback = lock.jobs.conclusion.steps.filter((step) => step.with?.["github-token"] === APP_TOKEN_OR_GITHUB);
      assert.deepEqual(appOnly.map(handlerOf).sort(), APP_ONLY_CONCLUSION_SCRIPTS, `${id}: the scripts that get the App token with no fallback; a new one has to be read for what it writes to the central repository, and AC69 amended`);
      assert.deepEqual(withFallback.map(handlerOf).sort(), FALLBACK_CONCLUSION_SCRIPTS, `${id}: the scripts that fall back to github.token only when safe-outputs-app-token fails to mint; a new one has to be read and AC69 amended`);
      const noExplicitToken = lock.jobs.conclusion.steps.filter((step) => step.with?.script !== undefined && step.with?.["github-token"] === undefined);
      assert.deepEqual(noExplicitToken.map(handlerOf).sort(), ["generate_usage_artifacts.cjs"], `${id}: only the read-only usage-artifact script runs without an explicit github-token`);
      const writers = [...appOnly, ...withFallback];
      const step = (stepId) => writers.find((candidate) => candidate.id === stepId);
      assert.equal(handlerOf(step("detection_runs")), "handle_detection_runs.cjs", `${id}: the Log detection run step is the one that writes to the central repository`);
      assert.equal(step("detection_runs").with["github-token"], APP_TOKEN, `${id}: detection_runs has no github.token fallback`);
      assert.equal(step("noop").env.GH_AW_NOOP_REPORT_AS_ISSUE, "false", `${id}: handle_noop_message.cjs posts nothing`);
      assert.equal(step("handle_agent_failure").env.GH_AW_FAILURE_REPORT_AS_ISSUE, "false", `${id}: handle_agent_failure.cjs opens and comments on nothing, even on github.token fallback`);
      // the token: the target alone, so that none of those writes reaches the central repository when the App token mints (even with permission-actions: read in v1.2.2)
      const mints = tokenSteps(id, "conclusion");
      assert.equal(mints.length, 1, `${id}: the conclusion job mints one token`);
      const requested = mints[0].with.repositories.split("\n").map((name) => `${mints[0].with.owner}/${name}`);
      assert.deepEqual(requested, [project.repo], `${id}: the target alone`);
      if (sameOwner.includes(project)) assert.equal(mints[0].with.owner, central.split("/")[0], `${id}: the token has the central repository's owner and still does not ask for the central repository`);
      assert.deepEqual(Object.keys(mints[0].with).filter((key) => key.startsWith("permission-")).sort(), ["permission-actions", "permission-contents", "permission-issues", "permission-pull-requests"], `${id}: gh-aw v1.2.2 permissions (actions: read, contents/issues/pull-requests: write, scoped to target alone)`);
      assert.equal(mints[0].with["permission-actions"], "read", `${id}: actions permission is read-only`);
      // the detection problem that is left to record, and the job that reports it
      assert.equal(lock.jobs.detection.steps.find((candidate) => candidate.id === "detection_conclusion").env.GH_AW_DETECTION_CONTINUE_ON_ERROR, "false", `${id}: a detection problem fails the detection job`);
      const escalation = lock.jobs.escalate_failure;
      assert.deepEqual(escalation.needs, ["agent", "detection", "safe_outputs"], `${id}: escalate_failure waits for the detection job`);
      assert.ok(String(escalation.if).startsWith("failure()"), `${id}: and runs when one of them failed`);
      const escalate = escalation.steps.find((candidate) => String(candidate.run ?? "").includes("escalate-gate-failure.mjs"));
      assert.ok(escalate, `${id}: the job runs the escalation`);
      assert.equal(escalate.env.GH_TOKEN, "${{ secrets.GITHUB_TOKEN }}", `${id}: the [sdlc-failure] issue of the central repository is filed with the token of the job, not the App's`);
    }
  }
});

test("43926158616 (AC69): the spec and the generator say what the token of a drift or implementation workflow gives up, and do not claim that those workflows write only to their target", () => {
  const row = readText(abs("specs", "01-manifest-and-reconciler.md")).split("\n").find((line) => line.startsWith("| AC69 |"));
  assert.ok(row, "the spec has the AC69 row");
  for (const text of [...CONCLUSION_SCRIPTS, "[aw] Detection Runs", "[aw] Failed jobs", "permission-actions", "|| github.token", "gh-admin-msft", "given up", "GH_AW_DETECTION_CONTINUE_ON_ERROR", "escalate_failure", "secrets.GITHUB_TOKEN"]) assert.ok(row.includes(text), `AC69 names ${text}`);
  assert.equal(row.includes("is the only repository that they write to"), false, "AC69 does not claim what the conclusion job disproves");
  const generator = readText(engineFile("src", "reconcile.mjs"));
  assert.equal(/writes? only to the target/i.test(generator), false, "no comment of the generator claims it either");
  for (const text of ["Detection Runs", "given up", "AC69"]) assert.ok(generator.includes(text), `the comments of the generator name ${text}`);
});

/** The commands that the lock of a cascade (the Copilot engine without the SDK) lets its agent run: the `--allow-tool 'shell(<command>)'` arguments of the step that starts it. */
function cascadeShellCommands(id) {
  const step = agentSteps(id).find((candidate) => String(candidate.run ?? "").includes("--allow-tool"));
  assert.ok(step, `${id}: the lock has the step that starts the agent`);
  return [...step.run.matchAll(/--allow-tool '\\''shell\(([^)]+)\)'\\''/g)].map((match) => match[1].replace(/:\*$/, ""));
}

test("43933185358: every mechanical cascade lets its agent run command -v, in the workflow and in its lock, so that the agent can look for the importer before it runs it", () => {
  const ids = [...rendered.files.keys()].filter((name) => /\/cascade-mechanical-[^/]+\.md$/.test(name)).map((name) => name.split("/").pop().replace(/\.md$/, ""));
  assert.deepEqual(ids.sort(), ["cascade-mechanical-ai-cost-oracle", "cascade-mechanical-ai-sdlc", "cascade-mechanical-ghec-admin", "cascade-mechanical-github-intermediate"]);
  for (const id of ids) {
    for (const [label, workflow] of versions(`${id}.md`)) assert.ok(workflow.frontmatter.tools.bash.includes("command"), `${id} ${label}`);
    assert.ok(cascadeShellCommands(id).includes("command"), `${id}: the lock lets the agent run command`);
  }
  const commands = cascadeShellCommands("cascade-mechanical-ghec-admin");
  for (const word of ["cd", "echo", "git", "head", "command", "npm"]) assert.ok(commands.includes(word), `the lock of ghec-admin lets the agent run ${word}`);
  for (const word of ["gh", "curl", "wget"]) assert.equal(commands.includes(word), false, `and not ${word}`);
});

test("QA: every rendered and compiled drift or cascade disables automatic failure issues and carries the generated-bundle patch limit", () => {
  const names = [...rendered.files.keys()].filter((name) => /\/(?:drift-|cascade-(?:ai-|mechanical-)).*\.md$/.test(name));
  assert.equal(names.length, 11, "all five drift and six cascade workflows are covered");
  for (const name of names) {
    const id = name.split("/").pop().replace(/\.md$/, "");
    for (const [label, workflow] of versions(`${id}.md`)) {
      assert.equal(workflow.frontmatter["safe-outputs"]["report-failure-as-issue"], false, `${id} ${label}`);
      assert.equal(workflow.frontmatter["safe-outputs"]["create-pull-request"]["max-patch-size"], 10240, `${id} ${label}`);
    }
    const lock = lockOf(id);
    for (const [job, key] of [
      ["activation", "GH_AW_BLOCKED_VERSION_REPORT_AS_ISSUE"],
      ["conclusion", "GH_AW_FAILURE_REPORT_AS_ISSUE"],
    ]) {
      const reporting = lock.jobs[job].steps.filter((step) => Object.hasOwn(step.env ?? {}, key));
      assert.equal(reporting.length, 1, `${id}: ${job} has one reporting control`);
      assert.equal(reporting[0].env[key], "false", `${id}: ${key} is disabled in the executable workflow`);
    }
    for (const [job, key] of [
      ["agent", "GH_AW_SAFE_OUTPUTS_CONFIG"],
      ["safe_outputs", "GH_AW_SAFE_OUTPUTS_HANDLER_CONFIG"],
    ]) {
      const configs = lock.jobs[job].steps.filter((step) => Object.hasOwn(step.env ?? {}, key));
      assert.equal(configs.length, 1, `${id}: ${job} has one effective safe-output configuration`);
      assert.equal(JSON.parse(configs[0].env[key]).create_pull_request.max_patch_size, 10240, `${id}: ${key} enforces the same patch limit`);
    }
  }
});

test("FinOps, model pins, detectionModel and protected-files: opus, detectionModel=detection, budgets (2000/10000/400), per-project rooted dot-folder excludes on self-improving-agents, and sdlc-onboard allowed-files isolation reach the rendered workflows and compiled locks", () => {
  const opusIds = [
    ...DRIFT_PROJECTS.flatMap((project) => [`drift-${project.projectKey}`, `implement-${project.projectKey}`]),
    "cascade-ai-copilot-lab",
    "cascade-ai-pipeline-showcase",
  ];
  for (const id of opusIds) {
    for (const [label, workflow] of versions(`${id}.md`)) {
      assert.equal(workflow.frontmatter.engine.model, "opus", `${id} ${label}: engine.model`);
    }
    const first = readText(abs(W, `${id}.lock.yml`)).split("\n")[0];
    assert.ok(first.includes('"agent_model":"opus"'), `${id}: compiled lock pins agent_model opus`);
  }
  const allWorkflows = [...rendered.files.keys()].filter((file) => file.endsWith(".md")).map((file) => file.split("/").pop().replace(/\.md$/, ""));
  assert.equal(allWorkflows.length, 17);
  for (const id of allWorkflows) {
    const workflow = readWorkflow(`${id}.md`);
    assert.equal(workflow.frontmatter["max-ai-credits"], 2000, `${id}: max-ai-credits`);
    assert.equal(workflow.frontmatter["max-daily-ai-credits"], 10000, `${id}: max-daily-ai-credits`);
    assert.equal(workflow.frontmatter["safe-outputs"]["threat-detection"]["max-ai-credits"], 400, `${id}: threat-detection max-ai-credits`);
    assert.deepEqual(workflow.frontmatter["safe-outputs"]["threat-detection"].engine, { id: "copilot", model: "detection" }, `${id}: threat-detection engine`);
    const lockText = readText(abs(W, `${id}.lock.yml`));
    assert.ok(lockText.includes('"detection_agent_model":"detection"'), `${id}: lock pins detection_agent_model detection`);
    assert.ok(lockText.includes('GH_AW_MAX_DAILY_AI_CREDITS: "10000"'), `${id}: lock carries daily budget`);
    assert.ok(lockText.includes('GH_AW_MAX_AI_CREDITS="400"') || lockText.includes('GH_AW_MAX_AI_CREDITS: "400"'), `${id}: lock carries detection budget`);
  }
  // Per-project rooted excludes unlock .github/{agents,prompts,skills}/** only on self-improving-agents while keeping .github/workflows/ blocked.
  const selfImproveConfigs = lockOf("drift-self-improving-agents").jobs.safe_outputs.steps.filter((step) => Object.hasOwn(step.env ?? {}, "GH_AW_SAFE_OUTPUTS_HANDLER_CONFIG"));
  const selfImproveHandler = JSON.parse(selfImproveConfigs[0].env.GH_AW_SAFE_OUTPUTS_HANDLER_CONFIG).create_pull_request;
  assert.equal(selfImproveHandler.protect_top_level_dot_folders, true);
  for (const glob of [".github/agents/**", ".github/prompts/**", ".github/skills/**"]) {
    assert.ok(selfImproveHandler.protected_files_path_exclude.includes(glob), `self-improving-agents lock includes ${glob}`);
  }
  // Security boundary: sdlc-onboard opens PRs against this central orchestrator repository whose package.json pins ai-sdlc-factory.
  // It stays isolated via allowed-files (manifest YAML + instructions/**) and protected-files exclude: [].
  const onboardConfigs = lockOf("sdlc-onboard").jobs.safe_outputs.steps.filter((step) => Object.hasOwn(step.env ?? {}, "GH_AW_SAFE_OUTPUTS_HANDLER_CONFIG"));
  assert.equal(onboardConfigs.length, 1);
  const onboardHandler = JSON.parse(onboardConfigs[0].env.GH_AW_SAFE_OUTPUTS_HANDLER_CONFIG).create_pull_request;
  assert.equal(onboardHandler.protected_files_policy, "blocked");
  assert.deepEqual(onboardHandler.allowed_files, ["*.yaml", "*.yml", "instructions/**"]);
  assert.ok(onboardHandler.protected_files.includes("package.json"), "sdlc-onboard keeps package.json hard-blocked");
  assert.ok(onboardHandler.protected_files.includes("package-lock.json"), "sdlc-onboard keeps package-lock.json hard-blocked");
});
