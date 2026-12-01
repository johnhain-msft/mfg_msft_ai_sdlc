// AC19 and AC40: the gate of johnhain-msft/ai-cost-oracle. The suite that gates its pull request is `python3 -m pytest tests/ -v`, and on a hosted runner that command fails as it
// stands: the ubuntu-24.04 image has Python 3.12.3, pip and pipx and no pytest (its README does not list it). The gate runs as a post-step of the agent job, and detection and
// safe_outputs need that job to succeed, so a gate that cannot pass files no drift report and no pull request, and escalate_failure opens a gate-failure issue on every run.
// The sandbox of the agent cannot repair it, because its firewall reaches the hosts of the watched URLs and no other (PyPI is not one of them), so the gate has to provision pytest
// itself, before it runs the suite. It does that in a virtual environment of its own: the python3 of the image is Debian's, which is externally managed (PEP 668; the image only
// lifts that refusal through /etc/pip.conf, which another runner need not have), and a gate has no business changing the runner's own python.
//
// The structural tests read the rendered post-steps; the behavioural ones run them under bash on a stand-in for that python3 (tests/s2/helpers/runner-python.mjs), which has no
// pytest and is externally managed. A test that only looked for the string `python3 -m pytest tests/ -v` in the post-step would pass on the command that cannot succeed, so these
// check the effect: the gate passes there only when it has installed pytest into a virtual environment first.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { driftLock, driftWorkflow, implementLock, implementWorkflow, renderedVerifyCommands } from "./helpers/fixtures.mjs";
import { BASH_SKIP, createGateWorkspace } from "./helpers/gate-harness.mjs";
import { createRunnerPython } from "./helpers/runner-python.mjs";

const CHECKOUT = "ai-cost-oracle";
const SUITE = "-m pytest tests/ -v";
const WORKFLOWS = [
  ["drift", () => driftWorkflow(CHECKOUT)],
  ["implementation", () => implementWorkflow(CHECKOUT)],
];
const forward = (value) => value.replace(/\\/g, "/");

/** The post-steps of a workflow, and the text of the gate: every step's `run`, in order. */
const gateOf = (workflow) => {
  const steps = workflow.frontmatter["post-steps"];
  return { steps, script: steps.map((step) => step.run).join("\n") };
};

test("AC19 and AC40: the post-steps of the cost oracle are its verifyCommands, in order, run in the target checkout, with no step that can pass a failure on", () => {
  const manifest = renderedVerifyCommands(CHECKOUT);
  assert.ok(manifest.length >= 1, "the manifest declares a gate");
  for (const [label, load] of WORKFLOWS) {
    const { steps } = gateOf(load());
    assert.deepEqual(steps.map((step) => step.run), manifest, `${label}: the rendered post-steps run the manifest's commands`);
    for (const step of steps) {
      assert.equal(step["working-directory"], CHECKOUT, `${label}: ${step.name} runs in the checkout of the target`);
      assert.equal("continue-on-error" in step || "if" in step, false, `${label}: ${step.name} is no step that a failure can pass`);
    }
  }
});

test("AC40: the gate of the cost oracle makes a virtual environment outside the checkout, installs pytest into it and only then runs the suite, with that environment's interpreter", () => {
  for (const [label, load] of WORKFLOWS) {
    const { script } = gateOf(load());
    const venv = script.indexOf("-m venv ");
    const install = script.search(/-m pip install\b[^;&|)\n]*\bpytest\b/);
    const suite = script.indexOf(SUITE);
    assert.ok(venv > -1, `${label}: the gate makes a virtual environment`);
    assert.ok(install > venv, `${label}: pytest is installed after the environment exists`);
    assert.ok(suite > install, `${label}: the suite runs after pytest is installed`);
    assert.match(script, /\$\{RUNNER_TEMP:\?[^}]+\}\/[\w.-]+/, `${label}: the environment is under RUNNER_TEMP, with the guard that refuses an unset one, so not in the checkout`);
    // the bare python3 is the runner's own: it has no pytest and refuses an install (PEP 668), so neither the install nor the suite may go through it
    assert.equal(/(?:^|[\s;&|(])python3?\s+-m\s+(?:pytest|pip)\b/.test(script), false, `${label}: neither pip nor pytest is run by the bare interpreter of the runner`);
    assert.equal(/--break-system-packages|--user\b|\bsudo\b|\bapt(?:-get)?\b|\bpipx\b/.test(script), false, `${label}: no system-wide install, no privilege and no other installer`);
  }
});

test("AC40: the drift and the implementation workflow of the cost oracle carry the same gate", () => {
  const [drift, implementation] = WORKFLOWS.map(([, load]) => gateOf(load()).steps);
  assert.deepEqual(implementation, drift, "the implementation workflow takes the post-steps of the drift workflow, so the two cannot differ");
});

test("AC40 QA: both compiled cost-oracle workflows retain the mandatory verification step in the agent job", () => {
  for (const [label, source, compiled] of [
    ["drift", driftWorkflow(CHECKOUT), driftLock(CHECKOUT)],
    ["implementation", implementWorkflow(CHECKOUT), implementLock(CHECKOUT)],
  ]) {
    const expected = gateOf(source).steps;
    const steps = compiled.workflow.jobs.agent.steps.filter((step) => expected.some((gate) => gate.name === step.name));
    assert.deepEqual(steps, expected, `${label}: compilation preserves run, working directory and failure propagation, without if or continue-on-error`);
    assert.ok(compiled.workflow.jobs.safe_outputs.needs.includes("agent"), `${label}: safe outputs depend on the job that runs the gate`);
  }
});

/** Runs the steps in a gate workspace of the target on the stand-in runner, and reports what the runner and the stand-in saw. */
async function runOnRunner(steps, { env = {} } = {}) {
  const gate = createGateWorkspace({
    checkoutName: CHECKOUT,
    files: { "pyproject.toml": '[project]\nname = "cost-oracle"\nversion = "1.0.0"\n', "tests/test_pricing.py": "def test_rates():\n    assert 1 + 1 == 2\n" },
  });
  const python = createRunnerPython();
  try {
    const outcome = await gate.runSteps(steps, { env: python.env(gate.shims.env().PATH, env) });
    return { outcome, calls: python.calls(), runnerTemp: forward(gate.runnerTemp), checkout: forward(gate.checkout) };
  } finally {
    python.cleanup();
    gate.cleanup();
  }
}

test("AC40: the stand-in is the runner of the finding: the suite command alone fails on it, and so does an install into its python3, which is externally managed", { skip: BASH_SKIP }, async () => {
  const bare = (run) => [{ name: run, run, "working-directory": CHECKOUT }];
  const suite = await runOnRunner(bare("python3 -m pytest tests/ -v"));
  assert.equal(suite.outcome.code, 1, "the command that the manifest used to hold cannot pass on this runner");
  assert.match(suite.outcome.output, /No module named pytest/);
  const install = await runOnRunner(bare("python3 -m pip install pytest"));
  assert.equal(install.outcome.code, 1);
  assert.match(install.outcome.output, /externally-managed-environment/);
});

for (const [label, load] of WORKFLOWS) {
  test(`AC40: the ${label} gate of the cost oracle passes on a runner whose python3 has no pytest: it installs pytest into a virtual environment of its own first, outside the checkout, and the suite runs with it`, { skip: BASH_SKIP }, async () => {
    const { steps } = gateOf(load());
    const { outcome, calls, runnerTemp, checkout } = await runOnRunner(steps);
    assert.equal(outcome.code, 0, outcome.log);
    assert.equal(outcome.failed, null);
    assert.equal(calls.length, 3, `exactly three python calls: ${JSON.stringify(calls)}`);
    const venv = /^-m venv (\S+)$/.exec(calls[0].args)?.[1];
    assert.ok(venv, "the first call makes the environment");
    assert.deepEqual(calls.map((call) => call.interpreter), ["system", "venv", "venv"], "the runner's python3 makes the environment, and the environment's interpreter installs pytest and runs the suite");
    assert.match(calls[1].args, /^-m pip install\b.*\bpytest\b/, "the second call installs pytest");
    assert.equal(calls[2].args, "-m pytest tests/ -v", "and the third runs the suite");
    assert.ok(venv.startsWith(`${runnerTemp}/`), "the environment is under RUNNER_TEMP");
    assert.equal(venv.startsWith(`${checkout}/`), false, "and not in the checkout, which the pull request is made from");
    assert.ok(calls[2].cwd.endsWith(`/${CHECKOUT}`), "the suite runs in the checkout of the target");
    assert.match(outcome.output, /3 passed/, "and it ran: that line is the stand-in's pytest, which only answers once pytest was installed into the environment");
  });
}

test("AC19 and AC40 QA: a failed virtual-environment creation never reaches pip or pytest, even if an interpreter was left behind", { skip: BASH_SKIP }, async () => {
  const { outcome, calls } = await runOnRunner(gateOf(driftWorkflow(CHECKOUT)).steps, { env: { SDLC_S2_PYTHON_VENV_FAIL: "1" } });
  assert.equal(outcome.code, 1, outcome.log);
  assert.match(outcome.output, /ensurepip failed/);
  assert.equal(calls.length, 1, `only environment creation ran: ${JSON.stringify(calls)}`);
  assert.equal(calls[0].interpreter, "system");
  assert.match(calls[0].args, /^-m venv /);
});

test("AC40 QA: repeated verification with a spaced RUNNER_TEMP stays outside the checkout and runs the suite on each invocation", { skip: BASH_SKIP }, async () => {
  const gate = createGateWorkspace({
    checkoutName: CHECKOUT,
    files: { "tests/test_pricing.py": "def test_rates():\n    assert 1 + 1 == 2\n" },
  });
  const python = createRunnerPython();
  const runnerTemp = path.join(gate.runnerTemp, "path with spaces");
  try {
    const env = python.env(gate.shims.env().PATH, { RUNNER_TEMP: forward(runnerTemp) });
    for (let invocation = 0; invocation < 2; invocation += 1) {
      const outcome = await gate.runSteps(gateOf(driftWorkflow(CHECKOUT)).steps, { env });
      assert.equal(outcome.code, 0, `invocation ${invocation + 1}: ${outcome.log}`);
      const calls = python.calls().slice(invocation * 3);
      assert.deepEqual(calls.map((call) => call.interpreter), ["system", "venv", "venv"]);
      assert.equal(calls[0].args, `-m venv ${forward(runnerTemp)}/ai-cost-oracle-venv`);
      assert.equal(calls[2].args, "-m pytest tests/ -v", "the second invocation does not reuse a previous result");
      assert.ok(calls.every((call) => call.cwd.endsWith(`/${CHECKOUT}`)));
      const installed = fs.readFileSync(path.join(runnerTemp, "ai-cost-oracle-venv", "installed.txt"), "utf8");
      assert.ok(installed.split("\n").includes("pytest"), "pytest is installed into the environment outside the checkout");
      assert.equal(gate.git("status", "--porcelain"), "", "verification leaves no generated or modified file in the PR checkout");
    }
  } finally {
    python.cleanup();
    gate.cleanup();
  }
});

test("AC19 and AC40: the gate of the cost oracle exits 1 when pytest cannot be installed, and then never runs the suite", { skip: BASH_SKIP }, async () => {
  const { steps } = gateOf(driftWorkflow(CHECKOUT));
  const { outcome, calls } = await runOnRunner(steps, { env: { SDLC_S2_PYTHON_PIP_FAIL: "1" } });
  assert.equal(outcome.code, 1, outcome.log);
  assert.ok(steps.map((step) => step.name).includes(outcome.failed), "the failing step is a step of the gate");
  assert.match(outcome.output, /Could not find a version that satisfies the requirement pytest/, "it failed at the install, which is what this case makes fail");
  assert.equal(calls.some((call) => call.args.includes("-m pytest")), false, "the suite did not run on a runner without pytest");
});

test("AC19 and AC40: the gate of the cost oracle exits 1 when the suite fails, and exits 1 without making an environment when RUNNER_TEMP is not set", { skip: BASH_SKIP }, async () => {
  const { steps } = gateOf(driftWorkflow(CHECKOUT));
  const failing = await runOnRunner(steps, { env: { SDLC_S2_PYTHON_PYTEST_FAIL: "1" } });
  assert.equal(failing.outcome.code, 1, failing.outcome.log);
  assert.match(failing.outcome.output, /1 failed, 2 passed/, "the suite ran, and it is its failure that is the gate's: pytest was there to fail");
  assert.equal(failing.calls.at(-1).args, "-m pytest tests/ -v");
  const unset = await runOnRunner(steps, { env: { RUNNER_TEMP: "" } });
  assert.equal(unset.outcome.code, 1, unset.outcome.log);
  assert.match(unset.outcome.output, /RUNNER_TEMP is not set/);
  assert.deepEqual(unset.calls, [], "no python ran: the environment is never made at a path that was guessed");
});
