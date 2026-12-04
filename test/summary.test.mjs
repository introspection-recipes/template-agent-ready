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
    "decisions.json": { A1: { decision: "approved", outcome: "pr_open", pull_request: "https://github.com/acme/api/pull/7", verifier: "pass" } },
  });
  const summary = summarize(dir);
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
  assert.equal(summary.reason, "registry unreachable");
  assert.equal(summary.scorecard, null);
});

test("refuses an unknown decision", () => {
  const dir = outDir({ "run.json": run, "findings.json": [finding()], "areas.json": [area()], "decisions.json": { A1: { decision: "merged" } } });
  assert.throws(() => summarize(dir), /decision: merged/);
});

test("summarizes a run that stopped before its scan, and a complete run needs its findings", () => {
  const stopped = summarize(outDir({ "run.json": { repository: null, commit: null, mode: "interactive", run_status: "incomplete", reason: "not_now" } }));
  assert.equal(stopped.reason, "not_now");
  assert.deepEqual(stopped.areas, []);
  assert.throws(() => summarize(outDir({ "run.json": run })), /findings\.json/);
});
