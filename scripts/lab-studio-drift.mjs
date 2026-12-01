#!/usr/bin/env node
// Lab Studio drift (contract C7 (2)(a), SPEC-04 AC31-AC34).
//
//   node scripts/lab-studio-drift.mjs --portfolio <abs-path> --upstream <abs-path> --commit <40-hex-sha> [--accept]
//
// The studio manifest of the downstream checkout records one revision of the upstream repository and, for each of its lessons, the first sixteen
// hexadecimal characters of the SHA-256 of the lesson's source file with its line ends normalised to LF. The lessons are lab01 to labNN, NN being twenty or
// more and the sequence having no gap: the manifest grows with the upstream repository, and so does this command. It recomputes the hashes of the listed
// lessons from the upstream checkout and compares them with the recorded ones. It also looks for the lessons that upstream gained after the last listed
// one: the lesson files labs/labKK.md that the manifest does not list must continue its sequence, and each of them counts as a lesson whose hash differs.
//
//   exit 0  every hash matches and upstream holds no lesson that the manifest lacks (status "in-sync", even when the recorded commit is not --commit), or --accept recorded the new state ("accepted")
//   exit 1  at least one hash differs, or upstream holds a lesson that the manifest lacks, and --accept was not given ("drift")
//   exit 2  a fatal error: nothing is written and standard output carries no JSON
//
// Standard output is one JSON line, { status, previousCommit, targetCommit, changedLabs }, where changedLabs lists, in numeric order, the lessons whose
// recomputed hash differs from the recorded one and the lessons that the manifest does not list yet. Without --accept the command writes nothing. With --accept
// it changes the manifest by those values only: the recorded commit, each changed hash in place, and one entry per new lesson after the last entry, so that the
// key order, the field order, the indentation, the line ends and everything else stay as they were.
//
// A manifest that is not the sequence above, two lessons that name one source file, a listed source file that upstream lacks, and lesson files of upstream that
// do not continue the sequence (lab22.md without lab21.md) are fatal errors: the command never guesses which lessons were meant.
//
// The path of the manifest is data of the fleet manifest (sdlc.yaml, adaptation.helpers.labStudioDrift.manifest): this file names no repository and no path of
// it. It knows two conventions of the lessons only: where upstream keeps a lesson that the manifest does not list yet, and the studio path of such a lesson
// when the last entry of the manifest gives no number to derive it from.
//
// This script belongs to the orchestrator repository, not to the engine. It imports the engine only through its public API, ai-sdlc-factory/script-kit.

import crypto from "node:crypto";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { helperSection, isInside, ManifestError, parseFlags, readManifest, relativePath, resolveIo, runAsMain, UsageError, writeFilesAtomically } from "ai-sdlc-factory/script-kit";

const OPTIONS = { portfolio: { type: "string" }, upstream: { type: "string" }, commit: { type: "string" }, accept: { type: "boolean" } };
const SHA = /^[0-9a-f]{40}$/;
const HASH = /^[0-9a-f]{16}$/;
const MIN_LABS = 20; // the manifest listed twenty lessons from the start: a shorter one is a truncated file
const LESSON_DIRECTORY = "labs"; // where upstream keeps a lesson that the manifest does not list yet: labs/labKK.md
const LESSON_FILE = /^lab(\d{2,})\.md$/;
const NUMBERED_PATH = /(\d+)(\.[^./]+)$/; // the number before the extension at the end of a path: client/src/labs/lab20.tsx
const ENTRY_KEYS = ["source", "sourceHash", "studio", "studioExists"];

/** The key of lesson number `number` (1-based): lab01 to lab99, then lab100 and on. */
const labKey = (number) => `lab${String(number).padStart(2, "0")}`;
/** The keys of the first `count` lessons: lab01 to lab<count>. */
const labKeys = (count) => Array.from({ length: count }, (_, index) => labKey(index + 1));

/** A fatal error of this command: exit 2, nothing written. */
class DriftError extends Error {
  constructor(message) {
    super(message);
    this.name = "DriftError";
  }
}

const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * The hash of one lesson source: sha256, first 16 lowercase hexadecimal characters, over the bytes of the file with CRLF turned into LF. The bytes go
 * through a latin1 string and back (one character per byte), exactly as the studio's own checker does it, so that no byte is ever re-encoded.
 */
export function labDigest(bytes) {
  const normalised = Buffer.from(Buffer.from(bytes).toString("latin1").replace(/\r\n/g, "\n"), "latin1");
  return crypto.createHash("sha256").update(normalised).digest("hex").slice(0, 16);
}

/** The manifest, checked for exactly the shape that this command relies on: `_provenance`, then lab01 to labNN with NN of at least twenty and no gap. @throws {DriftError} */
function validateManifest(text, manifestPath) {
  let manifest;
  try {
    manifest = JSON.parse(text);
  } catch (error) {
    throw new DriftError(`${manifestPath} cannot be parsed as JSON: ${error.message}`);
  }
  if (!isObject(manifest)) throw new DriftError(`${manifestPath} is not a JSON object`);
  const [first, ...lessons] = Object.keys(manifest);
  const sequence = labKeys(lessons.length);
  if (first !== "_provenance" || lessons.length < MIN_LABS || lessons.some((key, index) => key !== sequence[index])) {
    throw new DriftError(`${manifestPath} must have exactly the top-level keys _provenance followed by ${labKey(1)} to labNN, in that order, with no gap and NN of at least ${MIN_LABS}`);
  }
  if (!isObject(manifest._provenance) || typeof manifest._provenance.commit !== "string") {
    throw new DriftError(`${manifestPath}: _provenance must be an object with a commit string`);
  }
  for (const key of lessons) {
    const entry = manifest[key];
    if (!isObject(entry)) throw new DriftError(`${manifestPath}: ${key} is not an object`);
    const fields = Object.keys(entry);
    if (fields.length !== ENTRY_KEYS.length || ENTRY_KEYS.some((field) => !Object.hasOwn(entry, field))) {
      throw new DriftError(`${manifestPath}: ${key} must hold exactly ${ENTRY_KEYS.join(", ")}`);
    }
    if (typeof entry.sourceHash !== "string" || !HASH.test(entry.sourceHash)) {
      throw new DriftError(`${manifestPath}: ${key}.sourceHash must be 16 lowercase hexadecimal characters`);
    }
    if (typeof entry.source !== "string") throw new DriftError(`${manifestPath}: ${key}.source must be a string`);
    if (typeof entry.studio !== "string") throw new DriftError(`${manifestPath}: ${key}.studio must be a string`);
    if (typeof entry.studioExists !== "boolean") throw new DriftError(`${manifestPath}: ${key}.studioExists must be a boolean`);
  }
  return manifest;
}

/** Replaces the one value that the pattern's second group captures; the patched text is checked by the caller. */
function replaceValue(text, pattern, value) {
  let replaced = false;
  const out = text.replace(pattern, (match, before, _old, after) => {
    if (replaced) return match;
    replaced = true;
    return `${before}${value}${after}`;
  });
  if (!replaced) throw new DriftError("the manifest cannot be updated in place");
  return out;
}

/** The entry of a lesson that the manifest does not list yet: the file that was found, and the studio path of the last entry with its number moved on. */
function newEntry(manifest, key, sourceHash) {
  const lastStudio = manifest[Object.keys(manifest).at(-1)].studio;
  const number = key.slice(3);
  const studio = NUMBERED_PATH.test(lastStudio) ? lastStudio.replace(NUMBERED_PATH, (_match, _digits, extension) => `${number}${extension}`) : `client/src/labs/${key}.tsx`;
  return { source: `${LESSON_DIRECTORY}/${key}.md`, sourceHash, studio, studioExists: true };
}

/** The text with the entries after the last one, in the layout of the text: its indentation, its line ends and whatever stands before the closing brace. */
function appendEntries(text, entries) {
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const entryIndent = /^([ \t]+)"lab01"\s*:/m.exec(text)?.[1] ?? "  ";
  const fieldIndent = /^([ \t]+)"source"\s*:/m.exec(text)?.[1] ?? "    ";
  const blocks = entries.map(([key, entry]) =>
    [
      `${entryIndent}"${key}": {`,
      `${fieldIndent}"source": ${JSON.stringify(entry.source)},`,
      `${fieldIndent}"sourceHash": ${JSON.stringify(entry.sourceHash)},`,
      `${fieldIndent}"studio": ${JSON.stringify(entry.studio)},`,
      `${fieldIndent}"studioExists": ${JSON.stringify(entry.studioExists)}`,
      `${entryIndent}}`,
    ].join(eol),
  );
  // the manifest is valid JSON, so the last closing brace closes the root object and the last character before it that is not white space closes the last entry
  let end = text.lastIndexOf("}");
  while (end > 0 && /\s/.test(text[end - 1])) end -= 1;
  if (text[end - 1] !== "}") throw new DriftError("the manifest cannot be updated in place");
  return `${text.slice(0, end)},${eol}${blocks.join(`,${eol}`)}${text.slice(end)}`;
}

/** The manifest text with the new commit and the new hashes in place of the old ones, the entries of the lessons that it lacked after the last one, and nothing else changed. */
function patchManifest(text, manifest, commit, hashes, addedLabs) {
  let out = replaceValue(text, /("_provenance"\s*:\s*\{[^{}]*?"commit"\s*:\s*")([^"\\]*)(")/, commit);
  for (const [key, hash] of Object.entries(hashes)) {
    if (!Object.hasOwn(manifest, key)) continue;
    out = replaceValue(out, new RegExp(`("${key}"\\s*:\\s*\\{[^{}]*?"sourceHash"\\s*:\\s*")([0-9a-f]{16})(")`), hash);
  }
  const expected = structuredClone(manifest);
  expected._provenance.commit = commit;
  for (const [key, hash] of Object.entries(hashes)) if (Object.hasOwn(manifest, key)) expected[key].sourceHash = hash;
  if (addedLabs.length > 0) {
    const entries = addedLabs.map((key) => [key, newEntry(manifest, key, hashes[key])]);
    out = appendEntries(out, entries);
    for (const [key, entry] of entries) expected[key] = entry;
  }
  let reread;
  try {
    reread = JSON.parse(out);
  } catch {
    reread = undefined;
  }
  // the keys and the fields of every entry are compared in their order too, not only the values
  if (!isDeepStrictEqual(reread, expected) || !isDeepStrictEqual(Object.keys(reread), Object.keys(expected)) || JSON.stringify(reread) !== JSON.stringify(expected)) {
    throw new DriftError("the manifest cannot be updated in place without changing more than the commit, the hashes and the entries of the new lessons");
  }
  return out;
}

/** The keys of the lesson files that upstream holds and that the manifest does not list: regular files labs/labKK.md, KK of two digits or more, in numeric order. */
function unlistedLabs(io, upstream, manifest) {
  const directory = path.join(upstream, LESSON_DIRECTORY);
  if (!io.fs.existsSync(directory) || !io.fs.statSync(directory).isDirectory()) return [];
  const keys = [];
  for (const name of io.fs.readdirSync(directory)) {
    const match = LESSON_FILE.exec(name);
    if (match === null) continue;
    const file = path.join(directory, name);
    if (!io.fs.existsSync(file) || !io.fs.statSync(file).isFile()) continue;
    const key = `lab${match[1]}`;
    if (!Object.hasOwn(manifest, key)) keys.push(key);
  }
  return keys.sort((left, right) => Number(left.slice(3)) - Number(right.slice(3)) || (left < right ? -1 : left > right ? 1 : 0));
}

/**
 * @param {string[]} argv
 * @param {object} [ioInput] `env`, `cwd`, `fs`, `stdout`, `stderr`; a test passes fakes
 * @returns {Promise<number>} the exit code: 0, 1 or 2
 */
export async function run(argv, ioInput = {}) {
  const io = resolveIo(ioInput);
  try {
    const flags = parseFlags(argv, OPTIONS);
    for (const name of ["portfolio", "upstream", "commit"]) if (flags[name] === undefined || flags[name] === "") throw new UsageError(`--${name} is required`);
    if (!SHA.test(flags.commit)) throw new UsageError("--commit must be 40 lowercase hexadecimal characters");
    const accept = flags.accept === true;
    const portfolio = path.resolve(io.cwd, flags.portfolio);
    const upstream = path.resolve(io.cwd, flags.upstream);
    for (const [label, directory] of [["--portfolio", portfolio], ["--upstream", upstream]]) {
      const stat = io.fs.existsSync(directory) ? io.fs.statSync(directory) : null;
      if (stat === null || !stat.isDirectory()) throw new UsageError(`${label} is not a directory: ${directory}`);
    }

    const { document } = await readManifest({ cwd: io.cwd, env: io.env, avoid: [portfolio] });
    const section = helperSection(document, "labStudioDrift");
    if (section === null) throw new ManifestError("sdlc.yaml declares no adaptation.helpers.labStudioDrift data (the path of the studio manifest)");
    const manifestRelative = relativePath(isObject(section) ? section.manifest : undefined, "adaptation.helpers.labStudioDrift.manifest");
    const manifestPath = path.join(portfolio, ...manifestRelative.split("/"));
    if (!isInside(portfolio, manifestPath)) throw new DriftError(`${manifestRelative} resolves outside --portfolio`);
    if (!io.fs.existsSync(manifestPath)) throw new DriftError(`${manifestPath} does not exist`);
    const text = io.fs.readFileSync(manifestPath, "utf8");
    const manifest = validateManifest(text, manifestRelative);
    const listedLabs = Object.keys(manifest).slice(1);

    // two lessons that name one source file cannot both be right: one of them stands for a lesson that upstream does not have. The paths are compared as normalised
    // and without regard to case, so that no spelling hides the duplicate (on a file system that ignores case, labs/LAB20.md is labs/lab20.md)
    const owners = new Map();
    const claim = (key, source) => {
      const identity = path.posix.normalize(source).toLowerCase();
      if (owners.has(identity)) throw new DriftError(`${manifestRelative}: ${owners.get(identity)} and ${key} name the same upstream file, ${source}: each lab needs a source file of its own`);
      owners.set(identity, key);
    };
    const missing = [];
    const recomputed = {};
    for (const key of listedLabs) {
      const source = relativePath(manifest[key].source, `${manifestRelative}: ${key}.source`);
      claim(key, source);
      const file = path.join(upstream, ...source.split("/"));
      if (!isInside(upstream, file) || !io.fs.existsSync(file) || !io.fs.statSync(file).isFile()) {
        missing.push(`${key}: ${source}`);
        continue;
      }
      recomputed[key] = labDigest(io.fs.readFileSync(file));
    }
    if (missing.length > 0) throw new DriftError(`upstream files named by the manifest are absent under --upstream: ${missing.join(", ")}`);

    // the lessons that upstream gained: their files must continue the sequence of the manifest, lab21 after lab20, with no gap and no other spelling of a number
    const addedLabs = unlistedLabs(io, upstream, manifest);
    const allLabs = labKeys(listedLabs.length + addedLabs.length);
    const expectedLabs = allLabs.slice(listedLabs.length);
    if (addedLabs.some((key, index) => key !== expectedLabs[index])) {
      throw new DriftError(`${LESSON_DIRECTORY}/ of --upstream holds the lesson files ${addedLabs.join(", ")} that the manifest does not list, but after ${listedLabs.at(-1)} the sequence must continue with exactly ${expectedLabs.join(", ")}`);
    }
    for (const key of addedLabs) {
      const source = `${LESSON_DIRECTORY}/${key}.md`;
      claim(key, source);
      const file = path.join(upstream, LESSON_DIRECTORY, `${key}.md`);
      if (!isInside(upstream, file)) throw new DriftError(`${source} resolves outside --upstream`);
      recomputed[key] = labDigest(io.fs.readFileSync(file));
    }

    const changedLabs = allLabs.filter((key) => !Object.hasOwn(manifest, key) || recomputed[key] !== manifest[key].sourceHash);
    const previousCommit = manifest._provenance.commit;
    let status;
    if (accept) {
      const hashes = Object.fromEntries(changedLabs.map((key) => [key, recomputed[key]]));
      const patched = patchManifest(text, manifest, flags.commit, hashes, addedLabs);
      writeFilesAtomically([{ path: manifestPath, data: patched }], { fs: io.fs });
      status = "accepted";
    } else {
      status = changedLabs.length === 0 ? "in-sync" : "drift";
    }
    io.stdout(`${JSON.stringify({ status, previousCommit, targetCommit: flags.commit, changedLabs })}\n`);
    return status === "drift" ? 1 : 0;
  } catch (error) {
    // every failure is a fatal error here: exit 1 is the drift of the contract and must never mean a crash
    const known = error instanceof UsageError || error instanceof ManifestError || error instanceof DriftError;
    io.stderr(`lab-studio-drift: ${known ? error.message : `unexpected error: ${error?.message ?? error}`}\n`);
    return 2;
  }
}

await runAsMain(import.meta.url, run);
