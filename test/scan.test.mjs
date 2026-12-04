import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { RULES, scan, scorecardMarkdown } from "../skills/ar-scan/scan.mjs";
import { parseDependabot } from "../skills/ar-scan/rules/deps.mjs";
import { froms, tagOf } from "../skills/ar-scan/rules/docker.mjs";
import { shellLines } from "../skills/ar-scan/rules/ci.mjs";
import { makeTargets } from "../skills/ar-scan/rules/make.mjs";
import { openRepo } from "../skills/ar-scan/lib/repo.mjs";

const FIXTURES = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");
const MESSY = scan(path.join(FIXTURES, "messy-service"));
const TIDY = scan(path.join(FIXTURES, "tidy-service"));
const status = (result, rule) => result.results.find((r) => r.rule === rule)?.status;

function tempRepo(files, { git = true, add = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ar-scan-"));
  for (const [rel, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true });
    fs.writeFileSync(path.join(dir, rel), text);
  }
  if (git) {
    const run = (...args) => execFileSync("git", ["-C", dir, ...args], { stdio: "ignore" });
    run("init", "-q");
    if (add.length) run("add", "-f", ...add);
  }
  return dir;
}

test("every rule has a unique id, a known category and severity, and a title", () => {
  const ids = RULES.map((r) => r.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const r of RULES) {
    assert.ok(r.id.startsWith(`${r.category}.`), r.id);
    assert.ok(["high", "medium", "low"].includes(r.severity), r.id);
    assert.ok(r.title.length > 0, r.id);
  }
});

test("the tidy fixture passes every rule that applies to it", () => {
  const failing = TIDY.results.filter((r) => r.status !== "pass" && r.status !== "n/a");
  assert.deepEqual(
    failing.map((r) => `${r.rule}: ${r.detail}`),
    [],
  );
});

test("the messy fixture fails or warns on every rule a messy repository breaks", () => {
  const expected = {
    fail: [
      "deps.dependabot-coverage",
      "deps.version-floors",
      "deps.lockfiles",
      "docker.base-versioned",
      "docker.base-numeric",
      "hooks.configured",
      "hooks.secret-scan",
      "lint.linter",
      "lint.formatter",
      "lint.enforced-in-ci",
      "lint.format-check-in-ci",
      "ci.permissions",
      "ci.script-injection",
      "ci.pull-request-target",
      "helm.service-account",
      "helm.resources",
      "helm.image",
      "helm.api-versions",
      "docs.commands-exist",
    ],
    warn: [
      "deps.dependabot-groups",
      "deps.dependabot-cooldown",
      "deps.dependabot-commit-message",
      "deps.no-git-sources",
      "docker.tool-pins",
      "docker.dockerignore",
      "docker.non-root",
      "lint.toolchain-pinned",
      "ci.action-refs",
      "ci.concurrency",
      "ci.timeouts",
      "ci.actionlint",
      "ci.pr-title",
      "helm.chart-metadata",
      "helm.values-documented",
      "helm.values-schema",
      "helm.security-context",
      "helm.probes",
      "helm.scheduling",
      "helm.dependencies-pinned",
      "helm.lint-in-ci",
      "local.compose-healthchecks",
      "local.env-example",
      "make.entry-point",
      "make.standard-verbs",
      "docs.readme-run",
      "docs.agents-md",
    ],
  };
  for (const [want, rules] of Object.entries(expected)) {
    for (const rule of rules) assert.equal(status(MESSY, rule), want, rule);
  }
});

test("names places by path and line and never copies a line", () => {
  const serialized = JSON.stringify(MESSY);
  for (const text of ["DATABASE_URL", "pull_request.title", "toYaml", "npm install"]) assert.ok(!serialized.includes(text), text);
  const injection = MESSY.results.find((r) => r.rule === "ci.script-injection");
  assert.deepEqual(injection.places, [{ path: ".github/workflows/ci.yml", line: 13 }]);
});

test("lists a committed .env by path without reading it, and passes example files", () => {
  const dir = tempRepo(
    { ".env": "API_TOKEN=do-not-read\n", "config/.env.aws.example": "REGION=\n", "a.js": "process.env.X\n" },
    { add: [".env", "config/.env.aws.example"] },
  );
  const result = scan(dir);
  assert.equal(status(result, "local.env-not-committed"), "fail");
  assert.deepEqual(result.results.find((r) => r.rule === "local.env-not-committed").places, [{ path: ".env" }]);
  assert.ok(!JSON.stringify(result).includes("do-not-read"));
  assert.deepEqual(result.skipped.secret_files, []);
});

test("an untracked .env that git does not ignore fails; an ignored one passes", () => {
  assert.equal(status(scan(tempRepo({ ".env": "X=1\n" })), "local.env-not-committed"), "fail");
  assert.equal(status(scan(tempRepo({ ".env": "X=1\n", ".gitignore": ".env\n" })), "local.env-not-committed"), "pass");
  assert.equal(status(scan(tempRepo({ "a.txt": "x\n" }, { git: false })), "local.env-not-committed"), "n/a");
});

test("reads Dependabot entries with directory, a directories list and globs", () => {
  const entries = parseDependabot(
    [
      "updates:",
      '  - package-ecosystem: "docker"',
      "    directories:",
      '      - "/apps/*"',
      '      - "/"',
      "    groups:",
      "      all:",
      '        patterns: ["*"]',
      "  - package-ecosystem: npm",
      "    directory: /web/ # the frontend",
    ]
      .join("\n")
      .split("\n"),
  );
  assert.deepEqual(
    entries.map((e) => [e.ecosystem, e.dirs, e.keys.has("groups")]),
    [
      ["docker", ["apps/*", ""], true],
      ["npm", ["web"], false],
    ],
  );
  const dir = tempRepo({
    ".github/dependabot.yml":
      'version: 2\nupdates:\n  - package-ecosystem: "docker"\n    directories: ["/apps/*"]\n  - package-ecosystem: "npm"\n    directory: "/"\n',
    "apps/api/Dockerfile": "FROM node:24-slim\n",
    "apps/web/Dockerfile": "FROM node:24-slim\n",
    "tools/Dockerfile": "FROM node:24-slim\n",
    "package.json": '{"workspaces": ["packages/*"], "dependencies": {"a": ">=1.0.0"}}\n',
    "packages/one/package.json": '{"dependencies": {"b": ">=1.0.0"}}\n',
  });
  const coverage = scan(dir).results.find((r) => r.rule === "deps.dependabot-coverage");
  assert.equal(coverage.status, "fail");
  assert.deepEqual(coverage.places, [{ path: "tools/Dockerfile" }]);
});

test("open floors pass; carets warn; a caret on 0.x fails", () => {
  const floors = (deps) => status(scan(tempRepo({ "package.json": JSON.stringify({ dependencies: deps }) }, { git: false })), "deps.version-floors");
  assert.equal(floors({ a: ">=1.2.0", b: "workspace:*", c: "*" }), "pass");
  assert.equal(floors({ a: "^1.2.0" }), "warn");
  assert.equal(floors({ a: "1.2.3" }), "warn");
  assert.equal(floors({ a: "^0.25.1" }), "fail");
  assert.equal(floors({ a: "~0.3.0" }), "fail");
});

test("reads FROM lines with build args, stages and digests", () => {
  const lines = ["ARG BASE=python:3.13-slim-trixie", "FROM ${BASE} AS build", "FROM build", "FROM scratch", "FROM gcr.io/x/y@sha256:abc"];
  assert.deepEqual(
    froms(lines).map((f) => [f.ref, f.internal]),
    [
      ["python:3.13-slim-trixie", false],
      ["build", true],
      ["scratch", true],
      ["gcr.io/x/y@sha256:abc", false],
    ],
  );
  assert.equal(tagOf("localhost:5000/app"), "");
  assert.equal(tagOf("localhost:5000/app:1.2"), "1.2");
  assert.equal(tagOf("app@sha256:abc"), null);
});

test("finds the shell lines of a workflow, inline and in blocks", () => {
  const lines = [
    "steps:",
    "  - run: echo one",
    "  - name: two",
    "    run: |",
    "      echo two",
    "      echo three",
    "    env:",
    "      X: y",
    "  - uses: actions/github-script@v7",
    "    with:",
    "      script: |",
    "        core.info('x')",
  ];
  assert.deepEqual(shellLines(lines), [1, 4, 5, 11]);
});

test("reads Makefile targets, descriptions and continued .PHONY lines", () => {
  const dir = tempRepo({ Makefile: ".PHONY: a \\\n  test\n\nhelp: ## Show help\n\ttrue\ntest: ## Run tests\n\ttrue\nVAR := x\n" }, { git: false });
  const make = makeTargets(openRepo(dir));
  assert.deepEqual([...make.phony].sort(), ["a", "test"]);
  assert.deepEqual(
    make.targets.map((t) => [t.name, t.doc]),
    [
      ["help", "Show help"],
      ["test", "Run tests"],
    ],
  );
  assert.equal(make.defaultGoal, "help");
});

test("docs that name a target or script that does not exist fail; globs and other directories are skipped", () => {
  const files = {
    Makefile: "test: ## Test\n\ttrue\n",
    "package.json": '{"scripts": {"dev": "x"}}\n',
    "README.md": "Run `make test`, `make dev-*`, `npm run dev`.\n\n```sh\ncd web && npm run build\nmake -C docs html\nmake deploy\n```\n",
  };
  const result = scan(tempRepo(files, { git: false })).results.find((r) => r.rule === "docs.commands-exist");
  assert.equal(result.status, "fail");
  assert.deepEqual(result.places, [{ path: "README.md", line: 6 }]);
});

test("leaves out excluded path prefixes", () => {
  const result = scan(path.join(FIXTURES, "messy-service"), { exclude: ["chart"] });
  assert.equal(status(result, "helm.api-versions"), "n/a");
  assert.throws(() => scan(FIXTURES, { exclude: ["../x"] }), /relative to the repository/);
});

test("writes a scorecard table for every category", () => {
  const md = scorecardMarkdown(MESSY);
  assert.match(md, /^\| ci \| 1 \| 3 \| 5 \| 0 \|$/m);
  assert.match(md, /`ci\.script-injection`/);
});
