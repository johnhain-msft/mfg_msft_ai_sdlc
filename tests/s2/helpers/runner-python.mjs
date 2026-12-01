// A stand-in for the python3 of a hosted ubuntu-24.04 runner, as far as a verification gate can tell the difference (tests/s2/cost-oracle-gate.test.mjs).
// What the gate meets there, from the runner image (actions/runner-images, Ubuntu2404-Readme.md and install-python.sh):
//  - /usr/bin/python3 is Python 3.12.3 with pip and python3-venv and no pytest: the image README does not list pytest anywhere;
//  - Debian marks that interpreter as externally managed (PEP 668), so `python3 -m pip install` outside a virtual environment is refused with
//    `error: externally-managed-environment` (the image only lifts that through /etc/pip.conf, which another runner need not have);
//  - `python3 -m venv DIR` makes DIR/bin/python, whose pip installs into DIR and whose `-m pytest` works once pytest is installed there.
// The stand-in models exactly that and nothing else: -m venv, -m pip install and -m pytest, each recorded in the log as `<system|venv>|<cwd>|<arguments>`.
// A test puts its directory first on PATH (`env()`), and can make environment creation fail after leaving its interpreter behind (SDLC_S2_PYTHON_VENV_FAIL),
// the install fail (SDLC_S2_PYTHON_PIP_FAIL) or the suite fail (SDLC_S2_PYTHON_PYTEST_FAIL).

import fs from "node:fs";
import path from "node:path";
import { tempDir } from "./fixtures.mjs";

const SCRIPT =
  [
    "#!/bin/sh",
    'self="$(cd "$(dirname "$0")" && pwd)/$(basename "$0")"',
    'if [ -n "${SDLC_S2_PYTHON_VENV:-}" ]; then kind=venv; else kind=system; fi',
    'printf \'%s|%s|%s\\n\' "$kind" "$PWD" "$*" >> "${SDLC_S2_PYTHON_LOG:?}"',
    'if [ "${1:-}" != "-m" ]; then echo "python3: the stand-in runs modules only (-m)" >&2; exit 2; fi',
    'module="${2:-}"',
    "shift 2",
    'case "$module" in',
    "  venv)",
    '    if [ "$kind" = venv ]; then echo "python3: a venv inside a venv is not modeled" >&2; exit 2; fi',
    '    target="${1:?}"',
    '    mkdir -p "$target/bin" || exit 1',
    '    : > "$target/installed.txt"',
    '    printf \'#!/bin/sh\\nSDLC_S2_PYTHON_VENV=%s exec %s "$@"\\n\' "\'$target\'" "\'$self\'" > "$target/bin/python"',
    '    chmod +x "$target/bin/python"',
    '    if [ -n "${SDLC_S2_PYTHON_VENV_FAIL:-}" ]; then',
    '      echo "Error: ensurepip failed while creating the virtual environment" >&2',
    "      exit 1",
    "    fi",
    "    ;;",
    "  pip)",
    '    if [ "${1:-}" != install ]; then echo "pip: only install is modeled" >&2; exit 2; fi',
    "    shift",
    '    if [ "$kind" = system ]; then',
    '      echo "error: externally-managed-environment" >&2',
    "      exit 1",
    "    fi",
    '    if [ -n "${SDLC_S2_PYTHON_PIP_FAIL:-}" ]; then',
    '      echo "ERROR: Could not find a version that satisfies the requirement pytest" >&2',
    "      exit 1",
    "    fi",
    '    for requirement in "$@"; do',
    '      case "$requirement" in -*) continue ;; esac',
    '      printf \'%s\\n\' "${requirement%%[<>=!~[ ]*}" >> "$SDLC_S2_PYTHON_VENV/installed.txt"',
    "    done",
    "    ;;",
    "  pytest)",
    '    if [ "$kind" = system ] || ! grep -qx pytest "$SDLC_S2_PYTHON_VENV/installed.txt"; then',
    '      echo "$self: No module named pytest" >&2',
    "      exit 1",
    "    fi",
    '    if [ ! -d tests ]; then echo "ERROR: file or directory not found: tests/" >&2; exit 4; fi',
    '    echo "collected 3 items"',
    '    if [ -n "${SDLC_S2_PYTHON_PYTEST_FAIL:-}" ]; then echo "1 failed, 2 passed"; exit 1; fi',
    '    echo "3 passed"',
    "    ;;",
    "  *)",
    '    echo "$self: No module named $module" >&2',
    "    exit 1",
    "    ;;",
    "esac",
  ].join("\n") + "\n";

const forward = (value) => value.replace(/\\/g, "/");

/**
 * @returns {{ directory: string, env: (basePath: string, extra?: object) => object, calls: () => { interpreter: "system" | "venv", cwd: string, args: string }[], cleanup: () => void }}
 */
export function createRunnerPython() {
  const directory = tempDir("sdlc-s2-python-");
  const logFile = path.join(directory, "python-log.txt");
  fs.writeFileSync(logFile, "");
  fs.writeFileSync(path.join(directory, "python3"), SCRIPT, { mode: 0o755 });
  return {
    directory,
    /** The environment that puts the stand-in first on the PATH that the gate would otherwise have (`basePath`), and tells it where to log. */
    env: (basePath, extra = {}) => {
      const search = `${directory}${path.delimiter}${basePath}`;
      return { PATH: search, Path: search, SDLC_S2_PYTHON_LOG: forward(logFile), ...extra };
    },
    calls: () =>
      fs
        .readFileSync(logFile, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => {
          const [interpreter, cwd, ...rest] = line.split("|");
          return { interpreter, cwd, args: rest.join("|") };
        }),
    cleanup: () => fs.rmSync(directory, { recursive: true, force: true }),
  };
}
