#!/usr/bin/env node
// Runs every rule over a checkout and writes scan.json and SCORECARD.md. A
// rule's result is evidence for the lead to confirm, not a finding. Results
// name places by path and line and never copy a line, so the output holds no
// source and no secret.
//
// Usage: scan.mjs <repo-dir> --out <out-dir> [--exclude <path-prefix> ...] [--only <category> ...]

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { openRepo } from "./lib/repo.mjs";
import { rules as ci } from "./rules/ci.mjs";
import { rules as deps } from "./rules/deps.mjs";
import { rules as docker } from "./rules/docker.mjs";
import { rules as helm } from "./rules/helm.mjs";
import { rules as hooks } from "./rules/hooks.mjs";
import { rules as lint } from "./rules/lint.mjs";
import { rules as local } from "./rules/local.mjs";
import { rules as make } from "./rules/make.mjs";

export const RULES = [...deps, ...docker, ...hooks, ...lint, ...ci, ...helm, ...local, ...make];
export const CATEGORIES = ["deps", "docker", "hooks", "lint", "ci", "helm", "local", "make", "docs"];
export const SEVERITIES = ["high", "medium", "low"];
export const STATUSES = ["pass", "fail", "warn", "n/a"];

export function scan(root, { exclude = [], only = [] } = {}) {
  const repo = openRepo(root, { exclude });
  const results = [];
  for (const rule of RULES) {
    if (only.length && !only.includes(rule.category)) continue;
    let outcome;
    try {
      outcome = rule.run(repo);
    } catch (error) {
      outcome = { status: "warn", detail: `The rule could not run: ${error.message}. Check it by reading.`, places: [] };
    }
    results.push({ rule: rule.id, category: rule.category, severity: rule.severity, title: rule.title, ...outcome });
  }
  const scorecard = {};
  for (const category of CATEGORIES) {
    const own = results.filter((r) => r.category === category);
    if (own.length === 0) continue;
    scorecard[category] = Object.fromEntries(STATUSES.map((s) => [s, own.filter((r) => r.status === s).length]));
  }
  return {
    schema: "agent-ready-scan/1",
    files_scanned: repo.files.length,
    excluded: repo.excluded,
    skipped: repo.skipped,
    scorecard,
    results,
  };
}

const MARK = { pass: "✅", fail: "❌", warn: "⚠️", "n/a": "–" };

export function scorecardMarkdown(result, title = "Agent-ready scorecard") {
  const lines = [`# ${title}`, "", "| Category | Pass | Fail | Warn | n/a |", "| --- | --- | --- | --- | --- |"];
  for (const [category, counts] of Object.entries(result.scorecard)) {
    lines.push(`| ${category} | ${counts.pass} | ${counts.fail} | ${counts.warn} | ${counts["n/a"]} |`);
  }
  for (const category of Object.keys(result.scorecard)) {
    lines.push("", `## ${category}`, "", "| | Rule | Severity | Result |", "| --- | --- | --- | --- |");
    for (const r of result.results.filter((x) => x.category === category)) {
      const where = r.places
        .slice(0, 3)
        .map((p) => `\`${p.line ? `${p.path}:${p.line}` : p.path}\``)
        .join(", ");
      const more = r.places.length > 3 || r.more_places ? ` (+${r.places.length - 3 + (r.more_places ?? 0)})` : "";
      lines.push(
        `| ${MARK[r.status]} | ${r.title} \`${r.rule}\` | ${r.severity} | ${r.detail.replaceAll("|", "\\|")}${where && r.status !== "pass" ? ` ${where}${more}` : ""} |`,
      );
    }
  }
  return `${lines.join("\n")}\n`;
}

function main(argv) {
  const root = argv[0];
  const outIndex = argv.indexOf("--out");
  if (!root || outIndex < 0 || !argv[outIndex + 1]) {
    process.stderr.write("usage: scan.mjs <repo-dir> --out <out-dir> [--exclude <path-prefix> ...] [--only <category> ...]\n");
    return 2;
  }
  const exclude = [];
  const only = [];
  argv.forEach((arg, i) => {
    if (arg === "--exclude" && argv[i + 1]) exclude.push(argv[i + 1]);
    if (arg === "--only" && argv[i + 1]) only.push(argv[i + 1]);
  });
  const out = argv[outIndex + 1];
  const result = scan(path.resolve(root), { exclude, only });
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "scan.json"), `${JSON.stringify(result, null, 2)}\n`);
  fs.writeFileSync(path.join(out, "SCORECARD.md"), scorecardMarkdown(result));
  const total = (s) => result.results.filter((r) => r.status === s).length;
  process.stdout.write(
    `${result.files_scanned} files, ${result.results.length} rules: ${total("pass")} pass, ${total("fail")} fail, ${total("warn")} warn, ${total("n/a")} n/a\n`,
  );
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
