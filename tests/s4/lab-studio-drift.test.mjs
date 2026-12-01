// AC31-AC34: scripts/lab-studio-drift.mjs recomputes the lab hashes of the studio manifest from an upstream checkout, reports the difference, and with
// --accept records it in place. The hashes are those of the studio's own checker (fixtures/lab-sources/expected-hashes.json was produced by it).
// The manifest lists lab01 to labNN with NN of at least 20 and no gap: a lesson file that upstream gains after the last one is drift too, and --accept appends it.
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { labDigest, run } from "../../scripts/lab-studio-drift.mjs";
import { HELPERS, REPO_ROOT, abs, commitAll, fixture, git, jsonOf, labUpstream, readJson, readText, runNode, studioCheckout, tempDir, writeFiles } from "./helpers/fixtures.mjs";

const OLD = "d362e1c8752b398307ae84341ccc82fec63b595f";
const NEW = "b".repeat(40);
const MANIFEST = "apps/lab-studio/lab-sources.json";
const LABS = Array.from({ length: 20 }, (_, index) => `lab${String(index + 1).padStart(2, "0")}`);

function drift(portfolio, upstream, extra = [], options = {}) {
  return runNode(HELPERS.drift, ["--portfolio", portfolio, "--upstream", upstream, "--commit", NEW, ...extra], options);
}

const noStatus = (result) => assert.equal(result.stdout.includes('"status"'), false, `standard output carries no status on a fatal error: ${result.stdout}`);

test("AC31: an upstream tree whose hashes all match is in-sync (exit 0), even though the recorded commit is not --commit, and nothing is written", () => {
  const { dir } = studioCheckout();
  const result = drift(dir, labUpstream());
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(jsonOf(result.stdout), { status: "in-sync", previousCommit: OLD, targetCommit: NEW, changedLabs: [] });
  assert.equal(result.stdout.trim().split("\n").length, 1, "exactly one JSON object");
  assert.equal(git(dir, ["status", "--porcelain"]).stdout, "");
});

test("AC31: one changed lab is drift (exit 1) and is named in changedLabs; without --accept nothing is written", () => {
  const { dir } = studioCheckout();
  const upstream = labUpstream();
  fs.appendFileSync(path.join(upstream, "labs", "lab05.md"), "A new line.\n");
  const result = drift(dir, upstream);
  assert.equal(result.code, 1, result.stderr);
  assert.deepEqual(jsonOf(result.stdout), { status: "drift", previousCommit: OLD, targetCommit: NEW, changedLabs: ["lab05"] });
  assert.equal(git(dir, ["diff", "--exit-code"], { allowFailure: true }).status, 0, "the checkout is untouched");
});

test("AC31/AC33: --accept exits 0 with status accepted, rewrites only the commit and the changed hash, and a second run changes nothing", () => {
  const { dir } = studioCheckout();
  const upstream = labUpstream();
  fs.appendFileSync(path.join(upstream, "labs", "lab05.md"), "A new line.\n");
  const first = drift(dir, upstream, ["--accept"]);
  assert.equal(first.code, 0, first.stderr);
  assert.deepEqual(jsonOf(first.stdout), { status: "accepted", previousCommit: OLD, targetCommit: NEW, changedLabs: ["lab05"] });
  assert.equal(git(dir, ["diff", "--name-only"]).stdout.trim(), MANIFEST, "git diff lists only the manifest");
  assert.equal(git(dir, ["diff", "--numstat"]).stdout.trim().split("\t").slice(0, 2).join(" "), "2 2", "and only two lines of it: the commit and the changed hash");
  const recorded = readJson(path.join(dir, ...MANIFEST.split("/")));
  assert.equal(recorded._provenance.commit, NEW);
  assert.equal(recorded._provenance.repository, "ms-mfg-community/day-in-the-life-copilot-lab", "the repository and the hashing label stay");
  assert.deepEqual(Object.keys(recorded), ["_provenance", ...LABS], "the key order stays");
  assert.deepEqual(Object.keys(recorded.lab05), ["source", "sourceHash", "studio", "studioExists"], "and so does the field order");
  commitAll(dir, "accepted");
  const second = drift(dir, upstream, ["--accept"]);
  assert.equal(second.code, 0, second.stderr);
  assert.deepEqual(jsonOf(second.stdout), { status: "accepted", previousCommit: NEW, targetCommit: NEW, changedLabs: [] });
  assert.equal(git(dir, ["diff", "--exit-code"], { allowFailure: true }).status, 0, "a second identical invocation leaves the file byte-identical");
  assert.equal(drift(dir, upstream).code, 0, "and the checkout is now in sync");
});

test("AC33: --accept keeps the indentation and the line ends of the file it rewrites", () => {
  const { dir } = studioCheckout();
  const file = path.join(dir, ...MANIFEST.split("/"));
  const crlf = JSON.stringify(readJson(file), null, 4).replace(/\n/g, "\r\n");
  fs.writeFileSync(file, crlf);
  commitAll(dir, "crlf and four spaces");
  const upstream = labUpstream();
  fs.appendFileSync(path.join(upstream, "labs", "lab12.md"), "More.\n");
  const result = drift(dir, upstream, ["--accept"]);
  assert.equal(result.code, 0, result.stderr);
  const after = readText(file);
  assert.ok(after.includes("\r\n") && !/[^\r]\n/.test(after), "still CRLF throughout");
  assert.ok(/^ {4}"lab01"/m.test(after), "still four spaces");
  assert.equal(readJson(file)._provenance.commit, NEW);
  const changed = [...after.matchAll(/"sourceHash": "([0-9a-f]{16})"/g)].map((match) => match[1]);
  const before = [...crlf.matchAll(/"sourceHash": "([0-9a-f]{16})"/g)].map((match) => match[1]);
  assert.equal(changed.filter((hash, index) => hash !== before[index]).length, 1, "one hash moved");
});

test("AC31: a missing --commit, a malformed one, a missing --upstream, an unknown option and a directory that does not exist all exit 2 with no status", () => {
  const { dir } = studioCheckout();
  const upstream = labUpstream();
  const cases = [
    ["missing --commit", ["--portfolio", dir, "--upstream", upstream]],
    ["39 characters", ["--portfolio", dir, "--upstream", upstream, "--commit", "a".repeat(39)]],
    ["uppercase", ["--portfolio", dir, "--upstream", upstream, "--commit", "A".repeat(40)]],
    ["short", ["--portfolio", dir, "--upstream", upstream, "--commit", "2108ac9"]],
    ["missing --upstream", ["--portfolio", dir, "--commit", NEW]],
    ["unknown option", ["--portfolio", dir, "--upstream", upstream, "--commit", NEW, "--force"]],
    ["no such upstream", ["--portfolio", dir, "--upstream", path.join(upstream, "nope"), "--commit", NEW]],
    ["nothing at all", []],
  ];
  for (const [label, args] of cases) {
    const result = runNode(HELPERS.drift, args);
    assert.equal(result.code, 2, `${label}: ${result.stdout}${result.stderr}`);
    noStatus(result);
    assert.ok(result.stderr.trim().split("\n").length >= 1 && result.stderr.includes("lab-studio-drift:"), `${label}: a diagnostic on standard error`);
  }
  assert.equal(git(dir, ["status", "--porcelain"]).stdout, "");
});

test("AC32: the digest is the first 16 hex characters of the SHA-256 of the LF-normalised bytes: CRLF and LF copies agree and the golden values are the studio checker's own", () => {
  const upstream = fixture("lab-sources", "upstream");
  const golden = readJson(fixture("lab-sources", "expected-hashes.json"));
  assert.deepEqual(Object.keys(golden), LABS);
  for (const key of LABS) assert.equal(labDigest(fs.readFileSync(path.join(upstream, "labs", `${key}.md`))), golden[key], key);
  const lf = fs.readFileSync(path.join(upstream, "labs", "lab05.md"));
  const crlf = Buffer.from(lf.toString("latin1").replace(/\n/g, "\r\n"), "latin1");
  assert.notDeepEqual(crlf, lf);
  assert.equal(labDigest(crlf), labDigest(lf));
  assert.equal(labDigest(lf), golden.lab05);
  // a byte that is not UTF-8 is hashed as itself: the latin1 string is never re-encoded as UTF-8
  const raw = Buffer.from([0x61, 0x0d, 0x0a, 0xff, 0xfe, 0x80, 0x0a]);
  assert.equal(labDigest(raw), crypto.createHash("sha256").update(Buffer.from([0x61, 0x0a, 0xff, 0xfe, 0x80, 0x0a])).digest("hex").slice(0, 16));
  assert.notEqual(labDigest(raw), crypto.createHash("sha256").update(Buffer.from(raw.toString("latin1").replace(/\r\n/g, "\n"), "utf8")).digest("hex").slice(0, 16));
});

test("AC32: through the command, a CRLF upstream tree is as in-sync as the LF tree", () => {
  const { dir } = studioCheckout();
  const upstream = labUpstream();
  for (const key of LABS) {
    const file = path.join(upstream, "labs", `${key}.md`);
    fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace(/\n/g, "\r\n"));
  }
  const result = drift(dir, upstream);
  assert.equal(result.code, 0, result.stderr);
  assert.equal(jsonOf(result.stdout).status, "in-sync");
});

for (const variant of ["bad-unparsable", "bad-missing-lab", "bad-extra-key", "bad-hash-format", "bad-entry-fields", "bad-absent-source"]) {
  test(`AC34: the manifest of ${variant} fails closed: exit 2, no status, and git diff --exit-code stays clean (also with --accept)`, () => {
    const { dir } = studioCheckout(variant);
    for (const extra of [[], ["--accept"]]) {
      const result = drift(dir, labUpstream(), extra);
      assert.equal(result.code, 2, `${extra.join(" ")}: ${result.stdout}${result.stderr}`);
      noStatus(result);
      assert.equal(git(dir, ["diff", "--exit-code"], { allowFailure: true }).status, 0);
    }
  });
}

test("AC34: a missing manifest, a source path that leaves the upstream checkout and a source that is a directory are fatal too", () => {
  const upstream = labUpstream();
  const none = repoFromEmpty();
  assert.equal(drift(none, upstream).code, 2);
  const { dir } = studioCheckout();
  const file = path.join(dir, ...MANIFEST.split("/"));
  const outside = readJson(file);
  outside.lab04.source = "../outside.md";
  fs.writeFileSync(file, `${JSON.stringify(outside, null, 2)}\n`);
  fs.writeFileSync(path.join(path.dirname(upstream), "outside.md"), "x\n");
  const escaped = drift(dir, upstream);
  assert.equal(escaped.code, 2, escaped.stderr);
  noStatus(escaped);
  const directory = readJson(file);
  directory.lab04.source = "labs";
  fs.writeFileSync(file, `${JSON.stringify(directory, null, 2)}\n`);
  assert.equal(drift(dir, upstream).code, 2);
});

function repoFromEmpty() {
  const dir = path.join(tempDir("sdlc-s4-empty-"), "checkout");
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

test("AC1/AC31: the manifest that applies is found through GITHUB_WORKSPACE when the current directory has none, and never inside --portfolio", () => {
  const { dir } = studioCheckout();
  const upstream = labUpstream();
  const elsewhere = tempDir("sdlc-s4-cwd-");
  const viaWorkspace = drift(dir, upstream, [], { cwd: elsewhere, env: { GITHUB_WORKSPACE: REPO_ROOT } });
  assert.equal(viaWorkspace.code, 0, viaWorkspace.stderr);
  const nowhere = drift(dir, upstream, [], { cwd: elsewhere });
  assert.equal(nowhere.code, 2, "no sdlc.yaml anywhere is fatal");
  noStatus(nowhere);
  // a manifest that sits in the downstream checkout (the agent could have written it) is not read, even when it is the current directory
  writeFiles(dir, { "sdlc.yaml": readText(abs("sdlc.yaml")).replace("manifest: apps/lab-studio/lab-sources.json", "manifest: apps/lab-studio/other.json") });
  const shadowed = drift(dir, upstream, [], { cwd: dir, env: { GITHUB_WORKSPACE: REPO_ROOT } });
  assert.equal(shadowed.code, 0, `the workspace manifest applies, not the downstream one: ${shadowed.stderr}`);
});

test("AC1: the helper completes against a fleet whose paths differ from the portfolio's (the synthetic fleet names its own manifest)", () => {
  const fleet = fixture("synthetic-fleet");
  const checkout = tempDir("sdlc-s4-synthetic-");
  const portfolio = path.join(checkout, "w");
  fs.cpSync(path.join(fleet, "portfolio"), portfolio, { recursive: true });
  const upstream = path.join(fleet, "upstream");
  const synced = runNode(HELPERS.drift, ["--portfolio", portfolio, "--upstream", upstream, "--commit", NEW], { cwd: fleet });
  assert.equal(synced.code, 0, `the digests of the synthetic manifest are those of its lessons: ${synced.stderr}`);
  assert.deepEqual(jsonOf(synced.stdout), { status: "in-sync", previousCommit: "a".repeat(40), targetCommit: NEW, changedLabs: [] });
  // one lesson of the fleet changes upstream: only that lab is named, under the name that the fleet's own manifest gives it
  const changed = path.join(checkout, "upstream");
  fs.cpSync(upstream, changed, { recursive: true });
  fs.appendFileSync(path.join(changed, "labs", "lab07.md"), "One more line.\n");
  const drifted = runNode(HELPERS.drift, ["--portfolio", portfolio, "--upstream", changed, "--commit", NEW], { cwd: fleet });
  assert.equal(drifted.code, 1, drifted.stderr);
  assert.deepEqual(jsonOf(drifted.stdout), { status: "drift", previousCommit: "a".repeat(40), targetCommit: NEW, changedLabs: ["lab07"] });
});

// ---- more than twenty lessons: lab01 to labNN (NN >= 20, no gap) -----------------------------------------------------------------------------------------------------------------------

const labKey = (number) => `lab${String(number).padStart(2, "0")}`;
const labKeys = (from, to) => Array.from({ length: to - from + 1 }, (_, index) => labKey(from + index));
const MORE = labKeys(21, 26);
const LAYOUTS = [
  ["two spaces, LF and a trailing newline", { indent: 2, eol: "\n", trailing: true }],
  ["four spaces, CRLF and no trailing newline", { indent: 4, eol: "\r\n", trailing: false }],
  ["a tab, LF and a trailing newline", { indent: "\t", eol: "\n", trailing: true }],
];
const PLAIN = LAYOUTS[0][1];
const lessonText = (number) => `# Lab ${number}\n\nFirst line.\nSecond line — with a dash and an accent: café.\nLast line of lab ${number}.\n`;
const lessonFile = (upstream, number) => path.join(upstream, "labs", `${labKey(number)}.md`);
const driftAt = (commit, portfolio, upstream, extra = []) => runNode(HELPERS.drift, ["--portfolio", portfolio, "--upstream", upstream, "--commit", commit, ...extra]);

/** The twenty lessons of the fixture upstream and, after them, the lesson files lab21 to lab<last>, one file each, as the real upstream keeps them. */
function labUpstreamTo(last) {
  const upstream = labUpstream();
  for (let number = 21; number <= last; number += 1) fs.writeFileSync(lessonFile(upstream, number), lessonText(number));
  return upstream;
}

/** The entry that the manifest holds for a lesson that upstream gained: what --accept has to write, with the hash of the file in `upstream`. */
const entryOf = (upstream, number) => ({
  source: `labs/${labKey(number)}.md`,
  sourceHash: labDigest(fs.readFileSync(lessonFile(upstream, number))),
  studio: `client/src/labs/${labKey(number)}.tsx`,
  studioExists: true,
});

/** The manifest of the fixture (twenty lessons) grown to lab<last>, with the hashes of the files in `upstream`. */
function manifestTo(upstream, last, commit = OLD) {
  const manifest = readJson(fixture("lab-sources", "portfolio", "apps", "lab-studio", "lab-sources.json"));
  manifest._provenance.commit = commit;
  for (let number = 21; number <= last; number += 1) manifest[labKey(number)] = entryOf(upstream, number);
  return manifest;
}

/** The text of a manifest as the studio's checker and the fixtures write it: JSON.stringify with the indentation, the line end and the trailing line end (or none) of the layout. */
const render = (manifest, { indent, eol, trailing }) => JSON.stringify(manifest, null, indent).replace(/\n/g, eol) + (trailing ? eol : "");

/** A checkout of the studio manifest of the fixture, copied from a repository that is built once: a copy of a copy is cheap (portfolioMin() of the fixtures helper does the same). */
let studioBase = null;
function studioCopy() {
  studioBase ??= studioCheckout();
  const dir = path.join(tempDir("sdlc-s4-studio-copy-"), "checkout");
  fs.cpSync(studioBase.dir, dir, { recursive: true });
  return { dir, base: studioBase.base };
}

/** Writes `manifest` into the checkout in the given layout; returns the path of the file. */
function place(dir, manifest, layout = PLAIN) {
  const file = path.join(dir, ...MANIFEST.split("/"));
  fs.writeFileSync(file, render(manifest, layout));
  return file;
}

/** The same, and commits it, for the tests that read what the command changed through git. */
function install(dir, manifest, layout = PLAIN) {
  const file = place(dir, manifest, layout);
  commitAll(dir, "the manifest in its layout");
  return file;
}

/** Every file of the checkout outside .git with the digest of its content: what a command that writes nothing has to leave as it was. */
function snapshot(dir) {
  const files = [];
  const walk = (directory) => {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== ".git") walk(full);
      } else {
        files.push(`${path.relative(dir, full)} ${crypto.createHash("sha256").update(fs.readFileSync(full)).digest("hex")}`);
      }
    }
  };
  walk(dir);
  return files.sort();
}

/** Runs the command without and with --accept: both are fatal for `reason`, say nothing but a diagnostic, and leave the checkout (every file of it) as it was. */
function assertFatalWithAndWithoutAccept(dir, upstream, reason) {
  const before = snapshot(dir);
  assert.ok(before.length >= 1, "the checkout holds the manifest");
  for (const extra of [[], ["--accept"]]) {
    const result = drift(dir, upstream, extra);
    assert.equal(result.code, 2, `${extra.join(" ")}: ${result.stdout}${result.stderr}`);
    noStatus(result);
    assert.match(result.stderr, /^lab-studio-drift: /, "a diagnostic on standard error");
    assert.match(result.stderr, reason, `${extra.join(" ")}: the diagnostic names the reason`);
    assert.deepEqual(snapshot(dir), before, `${extra.join(" ")}: nothing is written`);
  }
}

test("AC31: the lessons that upstream gained after the last lab of the manifest (lab21 to lab26) are drift (exit 1), named in numeric order, and without --accept nothing is written", () => {
  const { dir } = studioCopy();
  const result = drift(dir, labUpstreamTo(26));
  assert.equal(result.code, 1, result.stderr);
  assert.deepEqual(jsonOf(result.stdout), { status: "drift", previousCommit: OLD, targetCommit: NEW, changedLabs: MORE });
  assert.equal(result.stdout.trim().split("\n").length, 1, "exactly one JSON object");
  assert.equal(git(dir, ["status", "--porcelain"]).stdout, "");
});

for (const [label, layout] of LAYOUTS) {
  test(`AC33: --accept appends lab21 to lab26 in numeric order, with the fields, the indentation and the line ends of the file (${label}); a second run changes nothing`, () => {
    const { dir } = studioCopy();
    const upstream = labUpstreamTo(26);
    // the hash of a lesson that upstream gained is the LF-normalised one, like the hash of a lesson that the manifest lists
    fs.writeFileSync(lessonFile(upstream, 23), lessonText(23).replace(/\n/g, "\r\n"));
    const file = install(dir, manifestTo(upstream, 20), layout);
    const first = drift(dir, upstream, ["--accept"]);
    assert.equal(first.code, 0, first.stderr);
    assert.deepEqual(jsonOf(first.stdout), { status: "accepted", previousCommit: OLD, targetCommit: NEW, changedLabs: MORE });
    const expected = manifestTo(upstream, 26, NEW);
    assert.equal(readText(file), render(expected, layout), "the file is the manifest of 26 lessons in the layout it had: the last entry, one comma, the six new entries, the closing brace");
    assert.deepEqual(Object.keys(readJson(file)), ["_provenance", ...labKeys(1, 26)], "the key order");
    for (const key of MORE) assert.deepEqual(Object.keys(readJson(file)[key]), ["source", "sourceHash", "studio", "studioExists"], `the field order of ${key}`);
    assert.equal(readJson(file).lab23.sourceHash, labDigest(Buffer.from(lessonText(23))), "lab23 has the digest of its LF text although its file has CRLF");
    assert.equal(git(dir, ["diff", "--name-only"]).stdout.trim(), MANIFEST, "git diff lists only the manifest");
    commitAll(dir, "accepted");
    const second = drift(dir, upstream, ["--accept"]);
    assert.equal(second.code, 0, second.stderr);
    assert.deepEqual(jsonOf(second.stdout), { status: "accepted", previousCommit: NEW, targetCommit: NEW, changedLabs: [] });
    assert.equal(git(dir, ["diff", "--exit-code"], { allowFailure: true }).status, 0, "a second identical invocation leaves the file byte-identical");
    const check = drift(dir, upstream);
    assert.equal(check.code, 0, check.stderr);
    assert.deepEqual(jsonOf(check.stdout), { status: "in-sync", previousCommit: NEW, targetCommit: NEW, changedLabs: [] });
  });
}

test("AC33: a lesson that upstream gains later (lab27, after an accepted lab26) is appended in its turn: the file is the manifest of 27 lessons in the layout it had", () => {
  const { dir } = studioCopy();
  const upstream = labUpstreamTo(27);
  const file = install(dir, manifestTo(upstream, 26), PLAIN);
  const before = readText(file);
  const later = "c".repeat(40);
  const drifted = driftAt(later, dir, upstream);
  assert.equal(drifted.code, 1, drifted.stderr);
  assert.deepEqual(jsonOf(drifted.stdout), { status: "drift", previousCommit: OLD, targetCommit: later, changedLabs: ["lab27"] });
  assert.equal(readText(file), before, "without --accept nothing is written");
  const accepted = driftAt(later, dir, upstream, ["--accept"]);
  assert.equal(accepted.code, 0, accepted.stderr);
  assert.deepEqual(jsonOf(accepted.stdout), { status: "accepted", previousCommit: OLD, targetCommit: later, changedLabs: ["lab27"] });
  assert.equal(readText(file), render(manifestTo(upstream, 27, later), PLAIN));
});

test("AC31/AC33: a manifest that lists lab01 to lab26 is compared lesson by lesson: in-sync, one changed lesson (lab25) is drift, and --accept moves the commit and that hash only", () => {
  const { dir } = studioCopy();
  const upstream = labUpstreamTo(26);
  const file = install(dir, manifestTo(upstream, 26), PLAIN);
  const synced = drift(dir, upstream);
  assert.equal(synced.code, 0, synced.stderr);
  assert.deepEqual(jsonOf(synced.stdout), { status: "in-sync", previousCommit: OLD, targetCommit: NEW, changedLabs: [] });
  fs.appendFileSync(lessonFile(upstream, 25), "A new line.\n");
  const drifted = drift(dir, upstream);
  assert.equal(drifted.code, 1, drifted.stderr);
  assert.deepEqual(jsonOf(drifted.stdout), { status: "drift", previousCommit: OLD, targetCommit: NEW, changedLabs: ["lab25"] });
  assert.equal(git(dir, ["diff", "--exit-code"], { allowFailure: true }).status, 0, "the checkout is untouched");
  const accepted = drift(dir, upstream, ["--accept"]);
  assert.equal(accepted.code, 0, accepted.stderr);
  assert.deepEqual(jsonOf(accepted.stdout), { status: "accepted", previousCommit: OLD, targetCommit: NEW, changedLabs: ["lab25"] });
  assert.equal(git(dir, ["diff", "--numstat"]).stdout.trim().split("\t").slice(0, 2).join(" "), "2 2", "two lines: the commit and the changed hash");
  assert.equal(readText(file), render(manifestTo(upstream, 26, NEW), PLAIN));
});

test("AC33: changed lessons and new lessons are recorded together: the hashes move in place, the new entries follow the last one, and changedLabs lists all of them in numeric order", () => {
  const { dir } = studioCopy();
  const upstream = labUpstreamTo(22);
  const file = install(dir, manifestTo(upstream, 20), PLAIN);
  fs.appendFileSync(lessonFile(upstream, 12), "More.\n");
  fs.appendFileSync(lessonFile(upstream, 5), "A new line.\n");
  const expectedLabs = ["lab05", "lab12", "lab21", "lab22"];
  const drifted = drift(dir, upstream);
  assert.equal(drifted.code, 1, drifted.stderr);
  assert.deepEqual(jsonOf(drifted.stdout), { status: "drift", previousCommit: OLD, targetCommit: NEW, changedLabs: expectedLabs });
  const accepted = drift(dir, upstream, ["--accept"]);
  assert.equal(accepted.code, 0, accepted.stderr);
  assert.deepEqual(jsonOf(accepted.stdout), { status: "accepted", previousCommit: OLD, targetCommit: NEW, changedLabs: expectedLabs });
  const expected = manifestTo(upstream, 22, NEW);
  for (const number of [5, 12]) expected[labKey(number)].sourceHash = entryOf(upstream, number).sourceHash;
  assert.notEqual(expected.lab05.sourceHash, readJson(fixture("lab-sources", "portfolio", "apps", "lab-studio", "lab-sources.json")).lab05.sourceHash, "the hash of lab05 did move");
  assert.equal(readText(file), render(expected, PLAIN));
  commitAll(dir, "accepted");
  assert.deepEqual(jsonOf(drift(dir, upstream, ["--accept"]).stdout), { status: "accepted", previousCommit: NEW, targetCommit: NEW, changedLabs: [] });
  assert.equal(git(dir, ["diff", "--exit-code"], { allowFailure: true }).status, 0, "a second identical invocation leaves the file byte-identical");
});

test("AC31: what is no lesson file is no lesson: the other names that upstream keeps in labs/, subdirectories and directories named like a lesson leave the checkout in-sync", () => {
  const { dir } = studioCopy();
  const upstream = labUpstream();
  const labs = path.join(upstream, "labs");
  // the names that the real upstream keeps next to its lessons, and a few spellings that are not lesson files
  for (const name of ["setup.md", "lab-hardening.md", "lab-gh-extensions.md", "lab-copilot-cli-extensions.md", "lab5.md", "lab21.txt", "lab21.md.orig", "Lab21.md", "README.md"]) fs.writeFileSync(path.join(labs, name), "x\n");
  for (const name of ["appendices", "fixtures", "lab22.md"]) fs.mkdirSync(path.join(labs, name));
  fs.writeFileSync(path.join(labs, "appendices", "lab21.md"), "x\n");
  const result = drift(dir, upstream);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(jsonOf(result.stdout), { status: "in-sync", previousCommit: OLD, targetCommit: NEW, changedLabs: [] });
  const accepted = drift(dir, upstream, ["--accept"]);
  assert.equal(accepted.code, 0, accepted.stderr);
  assert.deepEqual(jsonOf(accepted.stdout), { status: "accepted", previousCommit: OLD, targetCommit: NEW, changedLabs: [] });
  assert.equal(git(dir, ["diff", "--numstat"]).stdout.trim().split("\t").slice(0, 2).join(" "), "1 1", "the commit only");
});

const UPSTREAM_GAPS = [
  ["lab22 without lab21", ["lab22.md"]],
  ["lab21 and lab23 without lab22", ["lab21.md", "lab23.md"]],
  ["lab21 next to a second spelling of its number (lab021)", ["lab21.md", "lab021.md"]],
  ["lab00", ["lab00.md"]],
  ["lab100 right after lab20", ["lab100.md"]],
  ["lab005, a spelling of a lesson that the manifest lists", ["lab005.md"]],
];

for (const [label, names] of UPSTREAM_GAPS) {
  test(`AC34: lesson files of upstream that do not continue the manifest without a gap are fatal, also with --accept: ${label}`, () => {
    const { dir } = studioCopy();
    const upstream = labUpstream();
    for (const name of names) fs.writeFileSync(path.join(upstream, "labs", name), "x\n");
    assertFatalWithAndWithoutAccept(dir, upstream, /the sequence must continue with exactly/);
  });
}

const KEY_BREAKS = [
  ["lab22 follows lab20: a gap", (provenance, lessons) => [["_provenance", provenance], ...lessons.slice(0, 20), lessons[21]]],
  ["lab21 comes before lab20: out of order", (provenance, lessons) => [["_provenance", provenance], ...lessons.slice(0, 19), lessons[20], lessons[19]]],
  ["a key that is no lesson follows lab20", (provenance, lessons) => [["_provenance", provenance], ...lessons.slice(0, 20), ["notes", lessons[19][1]]]],
  ["lab1 stands for lab01", (provenance, lessons) => [["_provenance", provenance], ["lab1", lessons[0][1]], ...lessons.slice(1, 20)]],
  ["the provenance comes last", (provenance, lessons) => [...lessons.slice(0, 20), ["_provenance", provenance]]],
  ["a key stands between the provenance and lab01", (provenance, lessons) => [["_provenance", provenance], ["_extra", {}], ...lessons.slice(0, 20)]],
];

for (const [label, build] of KEY_BREAKS) {
  test(`AC34: a manifest whose lab keys are not lab01 to labNN in order, NN at least 20, is fatal, also with --accept: ${label}`, () => {
    const upstream = labUpstreamTo(23);
    const { _provenance: provenance, ...lessons } = manifestTo(upstream, 23);
    const { dir } = studioCopy();
    place(dir, Object.fromEntries(build(provenance, Object.entries(lessons))));
    assertFatalWithAndWithoutAccept(dir, upstream, /must have exactly the top-level keys _provenance followed by lab01 to labNN/);
  });
}

// the checks of the shape apply to every entry, the last one of a manifest of 22 lessons included, and to the provenance
const SHAPE_BREAKS = [
  ["_provenance.commit is no string", (manifest) => { manifest._provenance.commit = 5; }, /_provenance must be an object with a commit string/],
  ["_provenance is no object", (manifest) => { manifest._provenance = "d362e1c"; }, /_provenance must be an object with a commit string/],
  ["the last entry is no object", (manifest) => { manifest.lab22 = "labs/lab22.md"; }, /lab22 is not an object/],
  ["the last entry holds a field more", (manifest) => { manifest.lab22.note = "x"; }, /lab22 must hold exactly source, sourceHash, studio, studioExists/],
  ["the last entry lacks studioExists", (manifest) => { delete manifest.lab22.studioExists; }, /lab22 must hold exactly/],
  ["the last sourceHash is not 16 lowercase hexadecimal characters", (manifest) => { manifest.lab22.sourceHash = "0123456789ABCDEF"; }, /lab22\.sourceHash must be 16 lowercase hexadecimal characters/],
  ["the last source is no string", (manifest) => { manifest.lab22.source = 5; }, /lab22\.source must be a string/],
  ["the last studio is no string", (manifest) => { manifest.lab22.studio = 5; }, /lab22\.studio must be a string/],
  ["the last studioExists is no boolean", (manifest) => { manifest.lab22.studioExists = "true"; }, /lab22\.studioExists must be a boolean/],
  ["the first studioExists is no boolean", (manifest) => { manifest.lab01.studioExists = 1; }, /lab01\.studioExists must be a boolean/],
];

for (const [label, mutate, reason] of SHAPE_BREAKS) {
  test(`AC34: a manifest of 22 lessons whose provenance or entries have the wrong shape is fatal, also with --accept: ${label}`, () => {
    const upstream = labUpstreamTo(22);
    const manifest = manifestTo(upstream, 22);
    mutate(manifest);
    const { dir } = studioCopy();
    place(dir, manifest);
    assertFatalWithAndWithoutAccept(dir, upstream, reason);
  });
}

for (const spelling of ["labs/lab20.md", "labs/./lab20.md", "labs//lab20.md", "labs\\lab20.md", "./labs/lab20.md", "labs/LAB20.md", "labs/lab05.md"]) {
  test(`AC34: two lessons that name one upstream file are fatal, whatever the spelling of the path, also with --accept: lab21 names ${spelling}`, () => {
    const upstream = labUpstream();
    const manifest = manifestTo(upstream, 20);
    manifest.lab21 = { ...manifest.lab20, source: spelling };
    const { dir } = studioCopy();
    place(dir, manifest);
    // a file system that tells the case apart has no labs/LAB20.md: the manifest is fatal for that file then
    assertFatalWithAndWithoutAccept(dir, upstream, spelling === "labs/LAB20.md" ? /name the same upstream file|absent under --upstream/ : /name the same upstream file/);
  });
}

test("AC34: a lesson of the manifest that names the file of a lesson that upstream gained is fatal too, also with --accept", () => {
  const upstream = labUpstreamTo(21);
  const manifest = manifestTo(upstream, 20);
  manifest.lab05.source = "labs/lab21.md";
  const { dir } = studioCopy();
  place(dir, manifest);
  assertFatalWithAndWithoutAccept(dir, upstream, /lab05 and lab21 name the same upstream file, labs\/lab21\.md/);
});

test("AC34: a lesson of the manifest beyond lab20 whose source file is absent under --upstream is fatal, also with --accept", () => {
  const upstream = labUpstreamTo(21);
  // lab21 is listed and has its file; lab22 is listed under a name that upstream does not have
  const listed = manifestTo(upstream, 21);
  listed.lab22 = { ...entryOf(upstream, 21), source: "labs/lab22-does-not-exist.md", studio: "client/src/labs/lab22.tsx" };
  const first = studioCopy();
  place(first.dir, listed);
  assertFatalWithAndWithoutAccept(first.dir, upstream, /absent under --upstream: lab22: labs\/lab22-does-not-exist\.md/);
  // lab21 is listed, upstream has no lab21.md at all
  const second = studioCopy();
  place(second.dir, manifestTo(upstream, 21));
  assertFatalWithAndWithoutAccept(second.dir, labUpstream(), /absent under --upstream: lab21: labs\/lab21\.md/);
});

test("AC34: a lesson file of upstream that resolves outside --upstream is fatal, also with --accept", (t) => {
  // the lessons of the manifest are under lessons/; labs/ is a link to a directory beside upstream, and that directory holds the lesson file that would be the next one
  const upstream = labUpstream();
  fs.renameSync(path.join(upstream, "labs"), path.join(upstream, "lessons"));
  const outside = path.join(path.dirname(upstream), "outside");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "lab21.md"), lessonText(21));
  try {
    fs.symlinkSync(outside, path.join(upstream, "labs"), "junction");
  } catch (error) {
    t.skip(`a link cannot be created here: ${error.code}`);
    return;
  }
  const manifest = manifestTo(upstream, 20);
  for (const key of LABS) manifest[key].source = `lessons/${key}.md`;
  const { dir } = studioCopy();
  place(dir, manifest);
  assertFatalWithAndWithoutAccept(dir, upstream, /labs\/lab21\.md resolves outside --upstream/);
});

test("AC31/AC33: the lab keys are not bound to two digits: a manifest of 99 lessons that upstream follows with lab100 grows to lab100", () => {
  const { dir } = studioCopy();
  const upstream = labUpstreamTo(100);
  const file = install(dir, manifestTo(upstream, 99), PLAIN);
  const drifted = drift(dir, upstream);
  assert.equal(drifted.code, 1, drifted.stderr);
  assert.deepEqual(jsonOf(drifted.stdout), { status: "drift", previousCommit: OLD, targetCommit: NEW, changedLabs: ["lab100"] });
  const accepted = drift(dir, upstream, ["--accept"]);
  assert.equal(accepted.code, 0, accepted.stderr);
  assert.deepEqual(jsonOf(accepted.stdout), { status: "accepted", previousCommit: OLD, targetCommit: NEW, changedLabs: ["lab100"] });
  assert.equal(readText(file), render(manifestTo(upstream, 100, NEW), PLAIN));
  assert.deepEqual(Object.keys(readJson(file)).slice(-2), ["lab99", "lab100"]);
  assert.equal(drift(dir, upstream).code, 0, "and the checkout is now in sync");
});

test("AC33: the studio path of an appended lesson is that of the last entry with its number moved on, and the path of the studio's own layout when that entry has no number to move", () => {
  const upstream = labUpstreamTo(21);
  for (const [last, appended] of [["views/v20.tsx", "views/v21.tsx"], ["packages/studio/src/lab20/index.tsx", "client/src/labs/lab21.tsx"], ["client/src/labs/last.tsx", "client/src/labs/lab21.tsx"]]) {
    const { dir } = studioCopy();
    const manifest = manifestTo(upstream, 20);
    manifest.lab20.studio = last;
    const file = place(dir, manifest);
    const result = drift(dir, upstream, ["--accept"]);
    assert.equal(result.code, 0, `${last}: ${result.stderr}`);
    assert.deepEqual(readJson(file).lab21, { source: "labs/lab21.md", sourceHash: entryOf(upstream, 21).sourceHash, studio: appended, studioExists: true }, last);
    assert.equal(readJson(file).lab20.studio, last, "the entries that were there keep their studio path");
  }
});

test("AC1/AC31: the lessons of a fleet are taken from the manifest's own sources, and an upstream that has no labs/ directory has no lesson to discover", () => {
  const upstream = labUpstream();
  const moved = path.join(path.dirname(upstream), "moved");
  fs.cpSync(path.join(upstream, "labs"), path.join(moved, "lessons"), { recursive: true });
  const manifest = manifestTo(upstream, 20);
  for (const key of LABS) manifest[key].source = `lessons/${key}.md`;
  const { dir } = studioCopy();
  place(dir, manifest);
  const result = drift(dir, moved);
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(jsonOf(result.stdout), { status: "in-sync", previousCommit: OLD, targetCommit: NEW, changedLabs: [] });
});

test("AC1/AC33: against the synthetic fleet, a lesson that upstream gains is appended under the paths of that fleet's manifest", () => {
  const fleet = fixture("synthetic-fleet");
  const checkout = tempDir("sdlc-s4-synthetic-");
  const portfolio = path.join(checkout, "w");
  fs.cpSync(path.join(fleet, "portfolio"), portfolio, { recursive: true });
  const upstream = path.join(checkout, "upstream");
  fs.cpSync(path.join(fleet, "upstream"), upstream, { recursive: true });
  fs.writeFileSync(path.join(upstream, "labs", "lab21.md"), lessonText(21));
  const result = runNode(HELPERS.drift, ["--portfolio", portfolio, "--upstream", upstream, "--commit", NEW, "--accept"], { cwd: fleet });
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(jsonOf(result.stdout), { status: "accepted", previousCommit: "a".repeat(40), targetCommit: NEW, changedLabs: ["lab21"] });
  const recorded = readJson(path.join(portfolio, "studio", "sources.json"));
  assert.deepEqual(Object.keys(recorded), ["_provenance", ...labKeys(1, 21)]);
  assert.deepEqual(recorded.lab21, { source: "labs/lab21.md", sourceHash: labDigest(Buffer.from(lessonText(21))), studio: "views/v21.tsx", studioExists: true }, "the studio path follows views/v20.tsx");
});

test("AC31/AC33: multiple new lessons straddling lab99 and lab100 are discovered and accepted in numeric, not lexical, order", () => {
  const { dir } = studioCopy();
  const upstream = labUpstreamTo(101);
  const file = place(dir, manifestTo(upstream, 98));
  fs.appendFileSync(lessonFile(upstream, 97), "A changed existing lesson.\n");
  const before = snapshot(dir);
  const changedLabs = ["lab97", "lab99", "lab100", "lab101"];
  const checked = drift(dir, upstream);
  assert.equal(checked.code, 1, checked.stderr);
  assert.deepEqual(jsonOf(checked.stdout), { status: "drift", previousCommit: OLD, targetCommit: NEW, changedLabs });
  assert.deepEqual(snapshot(dir), before, "checking the numerically ordered sequence writes nothing");
  const accepted = drift(dir, upstream, ["--accept"]);
  assert.equal(accepted.code, 0, accepted.stderr);
  assert.deepEqual(jsonOf(accepted.stdout), { status: "accepted", previousCommit: OLD, targetCommit: NEW, changedLabs });
  assert.equal(readText(file), render(manifestTo(upstream, 101, NEW), PLAIN), "the existing hash and all three new entries are persisted in numeric order");
});

test("AC33: a compact manifest uses the default indentation for appended entries and otherwise keeps its bytes", () => {
  const { dir } = studioCopy();
  const upstream = labUpstreamTo(21);
  const manifest = manifestTo(upstream, 20);
  manifest.lab20.studioExists = false;
  const file = path.join(dir, ...MANIFEST.split("/"));
  fs.writeFileSync(file, JSON.stringify(manifest));
  const accepted = drift(dir, upstream, ["--accept"]);
  assert.equal(accepted.code, 0, accepted.stderr);
  const expected = structuredClone(manifest);
  expected._provenance.commit = NEW;
  const entry = entryOf(upstream, 21);
  const appended = [
    '  "lab21": {',
    `    "source": ${JSON.stringify(entry.source)},`,
    `    "sourceHash": ${JSON.stringify(entry.sourceHash)},`,
    `    "studio": ${JSON.stringify(entry.studio)},`,
    '    "studioExists": true',
    "  }",
  ].join("\n");
  assert.equal(readText(file), `${JSON.stringify(expected).slice(0, -1)},\n${appended}}`, "the original compact text has only its commit changed and one default-indented entry appended");
  assert.equal(readJson(file).lab20.studioExists, false, "an existing false flag is preserved");
  assert.equal(readJson(file).lab21.studioExists, true, "the new entry receives true independently of the old flag");
  const once = fs.readFileSync(file);
  assert.equal(drift(dir, upstream, ["--accept"]).code, 0);
  assert.deepEqual(fs.readFileSync(file), once, "a second accept does not reformat the compact portion");
});

test("AC33: entry and field indentation are detected independently and whitespace around the root closing brace survives expansion", () => {
  const { dir } = studioCopy();
  const upstream = labUpstreamTo(21);
  const manifest = manifestTo(upstream, 20);
  manifest.lab20.studio = "views/$section/v20.tsx";
  manifest.lab20.studioExists = false;
  const format = (value) => JSON.stringify(value, null, 2)
    .replace(/^  (?=["}])/gm, "   ")
    .replace(/^    (?=")/gm, "       ")
    .replace(/\n}$/, "\n \t\n}\t \n\n");
  const file = path.join(dir, ...MANIFEST.split("/"));
  fs.writeFileSync(file, format(manifest));
  const accepted = drift(dir, upstream, ["--accept"]);
  assert.equal(accepted.code, 0, accepted.stderr);
  const expected = structuredClone(manifest);
  expected._provenance.commit = NEW;
  expected.lab21 = { ...entryOf(upstream, 21), studio: "views/$section/v21.tsx" };
  assert.equal(readText(file), format(expected), "three-space entry indentation, seven-space fields, literal dollar signs, existing false and trailing whitespace all survive");
  const check = drift(dir, upstream);
  assert.equal(check.code, 0, check.stderr);
  assert.deepEqual(jsonOf(check.stdout).changedLabs, []);
});

test("AC1/AC31: a regular file named labs is not a discovery directory when the manifest's sources live elsewhere", () => {
  const { dir } = studioCopy();
  const upstream = labUpstream();
  fs.renameSync(path.join(upstream, "labs"), path.join(upstream, "lessons"));
  fs.writeFileSync(path.join(upstream, "labs"), "Not a directory.\n");
  const manifest = readJson(fixture("lab-sources", "portfolio", "apps", "lab-studio", "lab-sources.json"));
  for (const key of LABS) manifest[key].source = `lessons/${key}.md`;
  const file = place(dir, manifest);
  const before = snapshot(dir);
  const checked = drift(dir, upstream);
  assert.equal(checked.code, 0, checked.stderr);
  assert.deepEqual(jsonOf(checked.stdout), { status: "in-sync", previousCommit: OLD, targetCommit: NEW, changedLabs: [] });
  assert.deepEqual(snapshot(dir), before);
  const accepted = drift(dir, upstream, ["--accept"]);
  assert.equal(accepted.code, 0, accepted.stderr);
  manifest._provenance.commit = NEW;
  assert.equal(readText(file), render(manifest, PLAIN), "only the commit changes; no lab is invented from the ordinary file");
});

/** Real fixture files with one filesystem operation replaced to exercise an OS failure deterministically, without changing host permissions. */
async function driftWithFs(dir, upstream, extra, overrides) {
  let stdout = "";
  let stderr = "";
  const code = await run(["--portfolio", dir, "--upstream", upstream, "--commit", NEW, ...extra], {
    cwd: REPO_ROOT,
    env: {},
    fs: { ...fs, ...overrides },
    stdout: (text) => { stdout += text; },
    stderr: (text) => { stderr += text; },
  });
  return { code, stdout, stderr };
}

test("AC34: an unreadable discovery directory is fatal before any manifest write, both with and without accept", async () => {
  const { dir } = studioCopy();
  const upstream = labUpstreamTo(21);
  const labs = path.join(upstream, "labs");
  const before = snapshot(dir);
  let attempts = 0;
  for (const extra of [[], ["--accept"]]) {
    const result = await driftWithFs(dir, upstream, extra, {
      readdirSync(directory, ...options) {
        if (path.resolve(directory) !== labs) return fs.readdirSync(directory, ...options);
        attempts += 1;
        throw Object.assign(new Error(`EACCES: permission denied, scandir '${directory}'`), { code: "EACCES" });
      },
    });
    assert.equal(result.code, 2, result.stderr);
    assert.equal(result.stdout, "", "a discovery failure emits no successful report");
    assert.match(result.stderr, /^lab-studio-drift: .*EACCES/);
    assert.deepEqual(snapshot(dir), before, "neither the commit nor any partial new entry is written");
  }
  assert.equal(attempts, 2, "each invocation really attempted enumeration");
});

test("AC34: a newly discovered lesson disappearing before hashing is fatal and does not partially accept the manifest", async () => {
  const { dir } = studioCopy();
  const upstream = labUpstreamTo(21);
  const disappearing = lessonFile(upstream, 21);
  const before = snapshot(dir);
  let attempts = 0;
  const result = await driftWithFs(dir, upstream, ["--accept"], {
    readFileSync(file, ...options) {
      if (path.resolve(file) === disappearing) {
        attempts += 1;
        fs.unlinkSync(disappearing); // a concurrent checkout can remove a file after enumeration and stat
      }
      return fs.readFileSync(file, ...options);
    },
  });
  assert.equal(attempts, 1, "the file was discovered before the real read encountered ENOENT");
  assert.equal(result.code, 2, result.stderr);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /^lab-studio-drift: .*ENOENT/);
  assert.deepEqual(snapshot(dir), before, "the complete original manifest and no temporary files remain");
});

test("AC34: failure to rename the expanded manifest is fatal, removes the staged file, and preserves every original byte", async () => {
  const { dir } = studioCopy();
  const upstream = labUpstreamTo(21);
  const file = path.join(dir, ...MANIFEST.split("/"));
  const before = snapshot(dir);
  let attempts = 0;
  const result = await driftWithFs(dir, upstream, ["--accept"], {
    renameSync(from, to) {
      attempts += 1;
      assert.equal(path.resolve(to), file, "the rename targets the manifest");
      assert.deepEqual(JSON.parse(fs.readFileSync(from, "utf8")), manifestTo(upstream, 21, NEW), "a complete expanded manifest was staged before the OS rejected the rename");
      throw Object.assign(new Error(`EACCES: permission denied, rename '${from}'`), { code: "EACCES" });
    },
  });
  assert.equal(attempts, 1, "the atomic replacement was actually attempted");
  assert.equal(result.code, 2, result.stderr);
  assert.equal(result.stdout, "", "an unsuccessful write never claims accepted");
  assert.match(result.stderr, /^lab-studio-drift: .*EACCES/);
  assert.deepEqual(snapshot(dir), before, "the old manifest survives intact and no staged file is left");
});
