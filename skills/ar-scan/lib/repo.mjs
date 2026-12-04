// A read-only view of a checkout for the rules: which files it has, and their
// text. Files that usually hold secrets are listed, so a rule can say one is
// tracked, but never read.

import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "vendor",
  "third_party",
  "dist",
  "build",
  "target",
  ".venv",
  "venv",
  "__pycache__",
  ".next",
  ".turbo",
  "coverage",
  ".terraform",
  ".worktree",
  ".agent-ready",
  ".worktrees",
  ".mypy_cache",
  ".ruff_cache",
  ".pytest_cache",
]);

export const SECRET_FILE = [
  /^\.env(\..*)?$/,
  /\.tfvars$/,
  /\.tfstate(\.backup)?$/,
  /^id_(rsa|dsa|ecdsa|ed25519)$/,
  /\.(key|pem|p12|pfx|jks|keystore|kdb|gpg|asc)$/,
  /^credentials(\.json)?$/,
  /^secrets?\.(json|ya?ml|env|txt|toml)$/i,
];

// Example env files hold names and placeholders, never values.
export const ENV_EXAMPLE =
  /^\.?env(\.[\w-]+)*\.(example|sample|template|dist|defaults)$|^\.env\.(example|sample|template|dist|defaults)(\.[\w-]+)*$|^(example|sample)\.env$/i;

// Test inputs: a manifest or config here describes a test case, not the repository.
export const FIXTURE = /(^|\/)(fixtures?|__fixtures__|testdata|test-data)\//;

const MAX_BYTES = 1024 * 1024;

export function isSecretFile(rel) {
  const name = path.posix.basename(rel);
  return !ENV_EXAMPLE.test(name) && SECRET_FILE.some((re) => re.test(name));
}

function normalizeExclude(prefix) {
  const clean = prefix.replace(/\\/g, "/").replace(/^\.\//, "").replace(/\/+$/, "");
  if (!clean || clean.startsWith("/") || clean.split("/").includes("..")) {
    throw new Error(`--exclude ${JSON.stringify(prefix)}: give a path relative to the repository, without ..`);
  }
  return clean;
}

function git(root, args) {
  const result = spawnSync("git", ["-C", root, ...args], { encoding: "buffer", maxBuffer: 256 * 1024 * 1024 });
  if (result.error || result.status !== 0) return null;
  return result.stdout.toString("utf8").split("\0").filter(Boolean);
}

function walkTree(root, dir = root, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(root, full).split(path.sep).join("/");
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) walkTree(root, full, out);
    } else if (entry.isFile()) {
      out.push(rel);
    }
  }
  return out;
}

export function openRepo(root, { exclude = [] } = {}) {
  const excludes = exclude.map(normalizeExclude);
  const excluded = (rel) => excludes.some((p) => rel === p || rel.startsWith(`${p}/`));
  // In a git work tree: what git tracks plus untracked files it does not
  // ignore, so build output and caches stay out. `tracked` alone says what a
  // commit would carry.
  const listed = git(root, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"]);
  const trackedList = git(root, ["ls-files", "-z", "--cached"]);
  const inGit = listed !== null;
  const all = (listed ?? walkTree(root)).filter((rel) => {
    if (excluded(rel)) return false;
    if (rel.split("/").some((part) => SKIP_DIRS.has(part))) return false;
    return fs.lstatSync(path.join(root, rel), { throwIfNoEntry: false })?.isFile() ?? false;
  });
  const files = [...new Set(all)].sort();
  const set = new Set(files);
  const tracked = new Set(trackedList ?? []);
  const cache = new Map();

  const repo = {
    root,
    inGit,
    excluded: excludes,
    files,
    tracked,
    skipped: { secret_files: [], too_large: 0, binary: 0 },

    has(rel) {
      return set.has(rel);
    },

    // The first of these paths that exists, or null.
    first(...rels) {
      return rels.find((rel) => set.has(rel)) ?? null;
    },

    find(re) {
      return files.filter((rel) => re.test(rel));
    },

    // The file's text, or null for a secret, binary or large file.
    read(rel) {
      if (cache.has(rel)) return cache.get(rel);
      let text = null;
      if (!set.has(rel)) {
        text = null;
      } else if (isSecretFile(rel)) {
        if (!repo.skipped.secret_files.includes(rel)) repo.skipped.secret_files.push(rel);
      } else {
        const full = path.join(root, rel);
        if (fs.statSync(full).size > MAX_BYTES) {
          repo.skipped.too_large += 1;
        } else {
          const buffer = fs.readFileSync(full);
          if (buffer.subarray(0, 8192).includes(0)) repo.skipped.binary += 1;
          else text = buffer.toString("utf8");
        }
      }
      cache.set(rel, text);
      return text;
    },

    lines(rel) {
      const text = repo.read(rel);
      return text === null ? [] : text.split(/\r?\n/);
    },

    json(rel) {
      const text = repo.read(rel);
      if (text === null) return null;
      try {
        return JSON.parse(text);
      } catch {
        return null;
      }
    },

    // The first line of a file matching `re`, as a place, or null.
    placeOf(rel, re) {
      const index = repo.lines(rel).findIndex((line) => re.test(line));
      return index < 0 ? null : { path: rel, line: index + 1 };
    },
  };
  return repo;
}

export function dirOf(rel) {
  const dir = path.posix.dirname(rel);
  return dir === "." ? "" : dir;
}

export function basename(rel) {
  return path.posix.basename(rel);
}
