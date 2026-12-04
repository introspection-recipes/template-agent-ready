#!/usr/bin/env node
// Writes summary.json, the result another agent reads, from the validated
// output directory: the scorecard, counts by band, and each area's title,
// decision and outcome. Titles only: no places, no evidence.
//
// Usage: summary.mjs <out-dir>   (reads run.json; findings.json, required
//                                 for a complete run; scan.json, areas.json
//                                 and decisions.json when present)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { held } from "../ar-review/cards.mjs";

const DECISIONS = ["approved", "changes_requested", "not_reviewed", "pending"];
const OUTCOMES = ["pr_open", "pr_draft", "not_needed", "verifier_failed", "blocked", "human_task", "waiting", null];
// The review of a pull request: the verifier's verdict, the lead's own when it
// had no subagent tool, or none because the person chose to open it ready.
const VERIFIERS = ["pass", "fail", "self_review", "skipped", null];
// The pull request's checks on its final commit: awaited on a draft before it
// is marked ready, or not awaited because the person chose to open it ready.
const CI = ["pass", "fail", "pending", "none", "not_awaited", null];
// Why a pull request was left a draft. CI's reasons go with the CI state that
// gives them.
const DRAFT_REASONS = { checks_failed: "fail", checks_pending: "pending", review_failed: null, self_review: null };

// A pull request's CI state, a draft's reason and the checks accepted as
// failing on the base branch too, from its decision.
function checksOf(id, d, outcome, verifier) {
  const ci = d.ci ?? null;
  if (!CI.includes(ci)) throw new Error(`decisions.${id}.ci: ${ci}`);
  // Marked ready after a review only with CI green on its final commit.
  if (outcome === "pr_open" && verifier !== "skipped" && verifier !== null && !["pass", "none"].includes(ci)) {
    throw new Error(`decisions.${id}.ci: ${ci}, but the pull request was marked ready`);
  }
  // A blocked area says why in words, and that stays in decisions.json.
  const reason = outcome === "pr_draft" ? (d.reason ?? null) : null;
  if (reason !== null) {
    if (!Object.hasOwn(DRAFT_REASONS, reason)) throw new Error(`decisions.${id}.reason: ${reason}`);
    const needs = DRAFT_REASONS[reason];
    if (needs !== null && ci !== needs) throw new Error(`decisions.${id}.reason: ${reason} needs ci ${needs}, not ${ci}`);
  }
  const preexisting = d.preexisting_failures ?? [];
  if (!Array.isArray(preexisting) || !preexisting.every((name) => typeof name === "string")) {
    throw new Error(`decisions.${id}.preexisting_failures: ${JSON.stringify(preexisting)}`);
  }
  return { ci, reason, preexisting_failures: preexisting };
}

function read(outDir, name, fallback) {
  const file = path.join(outDir, name);
  if (!fs.existsSync(file)) {
    if (fallback !== undefined) return fallback;
    throw new Error(`missing ${file}`);
  }
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function summarize(outDir) {
  const run = read(outDir, "run.json");
  // A run that stopped before its scan has no findings to read.
  const findings = read(outDir, "findings.json", run.run_status === "complete" ? undefined : []);
  const scan = read(outDir, "scan.json", null);
  const areas = read(outDir, "areas.json", []);
  const decisions = read(outDir, "decisions.json", {});
  // The person's answer to "review each pull request with a different model
  // first?", asked once after the review approved a pull request area.
  const review = decisions.independent_review ?? null;
  if (![true, false, null].includes(review)) throw new Error(`decisions.independent_review: ${review}`);

  const counts = { high: 0, medium: 0, low: 0, info: 0, unverified: 0 };
  for (const f of findings) {
    counts[f.band] += 1;
    if (f.verdict === "unverified") counts.unverified += 1;
  }

  const bandOf = new Map(findings.map((f) => [f.id, f.band]));
  const order = { high: 0, medium: 1, low: 2 };

  const summary = {
    schema: "agent-ready-summary/1",
    repository: run.repository ?? null,
    commit: run.commit ?? null,
    mode: run.mode ?? null,
    run_status: run.run_status,
    scorecard: scan?.scorecard ?? null,
    round: run.round ?? 1,
    counts,
    independent_review: review,
    // What a later round can still offer, by priority.
    held: Object.fromEntries(Object.entries(held(outDir)).map(([priority, ids]) => [priority, ids.length])),
    areas: areas.map((a) => {
      const d = decisions[a.id] ?? {};
      const decision = d.decision ?? "pending";
      if (!DECISIONS.includes(decision)) throw new Error(`decisions.${a.id}.decision: ${decision}`);
      const outcome = d.outcome ?? null;
      if (!OUTCOMES.includes(outcome)) throw new Error(`decisions.${a.id}.outcome: ${outcome}`);
      const verifier = d.verifier ?? null;
      if (!VERIFIERS.includes(verifier)) throw new Error(`decisions.${a.id}.verifier: ${verifier}`);
      const checks = checksOf(a.id, d, outcome, verifier);
      const band = a.findings.map((id) => bandOf.get(id)).sort((x, y) => (order[x] ?? 9) - (order[y] ?? 9))[0];
      return {
        id: a.id,
        title: a.title,
        band,
        kind: a.kind,
        findings: a.findings.length,
        decision,
        outcome,
        pull_request: d.pull_request ?? null,
        verifier,
        ...checks,
      };
    }),
  };
  if (run.run_status !== "complete") summary.reason = run.reason ?? null;
  return summary;
}

function main(argv) {
  if (!argv[0]) {
    process.stderr.write("usage: summary.mjs <out-dir>\n");
    return 2;
  }
  const summary = summarize(argv[0]);
  fs.writeFileSync(path.join(argv[0], "summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(summary.counts)}; ${summary.areas.length} areas\n`);
  return 0;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exitCode = main(process.argv.slice(2));
