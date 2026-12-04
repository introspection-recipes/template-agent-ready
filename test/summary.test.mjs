import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { summarize } from "../skills/ar-fix/summary.mjs";
import { area, finding } from "./helpers.mjs";

function outDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ar-summary-"));
  for (const [name, value] of Object.entries(files)) fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
  return dir;
}

const run = { repository: "acme/api", commit: "a".repeat(40), mode: "interactive", run_status: "complete" };

test("carries the scorecard, counts by band, and each area's decision and outcome", () => {
  const findings = [
    finding({ band: "low" }),
    finding({ id: "F-002", verdict: "unverified", check: "Read the second Dockerfile" }),
    finding({ id: "F-003", band: "info", target: { kind: "wait", summary: "Keep it" } }),
  ];
  const scorecard = { docker: { pass: 3, fail: 1, warn: 1, "n/a": 0 } };
  const dir = outDir({
    "run.json": run,
    "scan.json": { scorecard, results: [] },
    "findings.json": findings,
    "areas.json": [area({ findings: ["F-002", "F-001"] })],
    "decisions.json": {
      independent_review: true,
      A1: { decision: "approved", outcome: "pr_open", pull_request: "https://github.com/acme/api/pull/7", verifier: "pass" },
    },
  });
  const summary = summarize(dir);
  assert.equal(summary.independent_review, true);
  assert.deepEqual(summary.scorecard, scorecard);
  assert.deepEqual(summary.counts, { high: 0, medium: 1, low: 1, info: 1, unverified: 1 });
  assert.equal(summary.round, 1);
  assert.deepEqual(summary.held, { P0: 0, P1: 0, P2: 0 });
  assert.deepEqual(summary.areas, [
    {
      id: "A1",
      title: area().title,
      band: "medium",
      kind: "pull_request",
      findings: 2,
      decision: "approved",
      outcome: "pr_open",
      pull_request: "https://github.com/acme/api/pull/7",
      verifier: "pass",
    },
  ]);
  assert.ok(!JSON.stringify(summary).includes("Dockerfile"));
});

test("an undecided area is pending, and an incomplete run carries its reason", () => {
  const dir = outDir({
    "run.json": { ...run, run_status: "incomplete", reason: "registry unreachable" },
    "findings.json": [finding()],
    "areas.json": [area()],
  });
  const summary = summarize(dir);
  assert.equal(summary.areas[0].decision, "pending");
  assert.equal(summary.independent_review, null);
  assert.equal(summary.reason, "registry unreachable");
  assert.equal(summary.scorecard, null);
});

test("refuses an unknown decision, outcome, verifier or review choice", () => {
  const dir = outDir({ "run.json": run, "findings.json": [finding()], "areas.json": [area()], "decisions.json": { A1: { decision: "merged" } } });
  assert.throws(() => summarize(dir), /decision: merged/);
  const outcome = outDir({
    "run.json": run,
    "findings.json": [finding()],
    "areas.json": [area()],
    "decisions.json": { A1: { decision: "approved", outcome: "pr_merged" } },
  });
  assert.throws(() => summarize(outcome), /outcome: pr_merged/);
  const verifier = outDir({
    "run.json": run,
    "findings.json": [finding()],
    "areas.json": [area()],
    "decisions.json": { A1: { decision: "approved", verifier: "ok" } },
  });
  assert.throws(() => summarize(verifier), /verifier: ok/);
  const review = outDir({ "run.json": run, "findings.json": [finding()], "areas.json": [area()], "decisions.json": { independent_review: "yes" } });
  assert.throws(() => summarize(review), /independent_review: yes/);
});

test("a pull request left a draft after two failed reviews, and one opened ready without a review", () => {
  const dir = outDir({
    "run.json": run,
    "findings.json": [finding(), finding({ id: "F-002" })],
    "areas.json": [area({ findings: ["F-001"] }), area({ id: "A2", findings: ["F-002"] })],
    "decisions.json": {
      independent_review: true,
      A1: { decision: "approved", outcome: "pr_draft", pull_request: "https://github.com/acme/api/pull/8", verifier: "fail" },
      A2: { decision: "approved", outcome: "pr_draft", pull_request: "https://github.com/acme/api/pull/9", verifier: "self_review" },
    },
  });
  const [a1, a2] = summarize(dir).areas;
  assert.deepEqual([a1.outcome, a1.verifier, a1.pull_request], ["pr_draft", "fail", "https://github.com/acme/api/pull/8"]);
  assert.deepEqual([a2.outcome, a2.verifier], ["pr_draft", "self_review"]);
  const ready = outDir({
    "run.json": run,
    "findings.json": [finding()],
    "areas.json": [area()],
    "decisions.json": {
      independent_review: false,
      A1: { decision: "approved", outcome: "pr_open", pull_request: "https://github.com/acme/api/pull/7", verifier: "skipped" },
    },
  });
  const summary = summarize(ready);
  assert.equal(summary.independent_review, false);
  assert.deepEqual([summary.areas[0].outcome, summary.areas[0].verifier], ["pr_open", "skipped"]);
});

test("summarizes a run that stopped before its scan, and a complete run needs its findings", () => {
  const stopped = summarize(outDir({ "run.json": { repository: null, commit: null, mode: "interactive", run_status: "incomplete", reason: "not_now" } }));
  assert.equal(stopped.reason, "not_now");
  assert.deepEqual(stopped.areas, []);
  assert.throws(() => summarize(outDir({ "run.json": run })), /findings\.json/);
});
