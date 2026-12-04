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
      A1: { decision: "approved", outcome: "pr_open", pull_request: "https://github.com/acme/api/pull/7", verifier: "pass", ci: "pass" },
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
      ci: "pass",
      reason: null,
      preexisting_failures: [],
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
      A1: {
        decision: "approved",
        outcome: "pr_draft",
        pull_request: "https://github.com/acme/api/pull/8",
        verifier: "fail",
        ci: "pass",
        reason: "review_failed",
      },
      A2: {
        decision: "approved",
        outcome: "pr_draft",
        pull_request: "https://github.com/acme/api/pull/9",
        verifier: "self_review",
        ci: "none",
        reason: "self_review",
      },
    },
  });
  const [a1, a2] = summarize(dir).areas;
  assert.deepEqual([a1.outcome, a1.verifier, a1.pull_request], ["pr_draft", "fail", "https://github.com/acme/api/pull/8"]);
  assert.deepEqual([a1.ci, a1.reason], ["pass", "review_failed"]);
  assert.deepEqual([a2.outcome, a2.verifier, a2.reason], ["pr_draft", "self_review", "self_review"]);
  const ready = outDir({
    "run.json": run,
    "findings.json": [finding()],
    "areas.json": [area()],
    "decisions.json": {
      independent_review: false,
      A1: { decision: "approved", outcome: "pr_open", pull_request: "https://github.com/acme/api/pull/7", verifier: "skipped", ci: "not_awaited" },
    },
  });
  const summary = summarize(ready);
  assert.equal(summary.independent_review, false);
  assert.deepEqual([summary.areas[0].outcome, summary.areas[0].verifier, summary.areas[0].ci], ["pr_open", "skipped", "not_awaited"]);
});

test("records the CI state on a draft's final commit, why a draft stayed one, and the checks failing on the base branch too", () => {
  const dir = outDir({
    "run.json": run,
    "findings.json": [finding(), finding({ id: "F-002" }), finding({ id: "F-003" }), finding({ id: "F-004" })],
    "areas.json": [
      area({ findings: ["F-001"] }),
      area({ id: "A2", findings: ["F-002"] }),
      area({ id: "A3", findings: ["F-003"] }),
      area({ id: "A4", findings: ["F-004"] }),
    ],
    "decisions.json": {
      independent_review: true,
      A1: {
        decision: "approved",
        outcome: "pr_open",
        pull_request: "https://github.com/acme/api/pull/7",
        verifier: "pass",
        ci: "pass",
        preexisting_failures: ["docs-links"],
      },
      A2: {
        decision: "approved",
        outcome: "pr_draft",
        pull_request: "https://github.com/acme/api/pull/8",
        verifier: "pass",
        ci: "pending",
        reason: "checks_pending",
      },
      A3: {
        decision: "approved",
        outcome: "pr_draft",
        pull_request: "https://github.com/acme/api/pull/9",
        verifier: "pass",
        ci: "fail",
        reason: "checks_failed",
      },
      A4: { decision: "approved", outcome: "blocked", ci: null, reason: "no pull request found for the branch after gh pr create" },
    },
  });
  const [a1, a2, a3, a4] = summarize(dir).areas;
  assert.deepEqual([a1.outcome, a1.ci, a1.reason, a1.preexisting_failures], ["pr_open", "pass", null, ["docs-links"]]);
  assert.deepEqual([a2.outcome, a2.ci, a2.reason], ["pr_draft", "pending", "checks_pending"]);
  assert.deepEqual([a3.outcome, a3.ci, a3.reason], ["pr_draft", "fail", "checks_failed"]);
  // A blocked area's reason is in words, and stays in decisions.json.
  assert.deepEqual([a4.outcome, a4.ci, a4.reason, a4.preexisting_failures], ["blocked", null, null, []]);
  const none = outDir({
    "run.json": run,
    "findings.json": [finding()],
    "areas.json": [area()],
    "decisions.json": {
      independent_review: true,
      A1: { decision: "approved", outcome: "pr_open", pull_request: "https://github.com/acme/api/pull/7", verifier: "pass", ci: "none" },
    },
  });
  assert.equal(summarize(none).areas[0].ci, "none");
});

test("refuses a pull request marked ready after a review without green CI, and an unknown CI state or draft reason", () => {
  const decide = (a1) =>
    outDir({
      "run.json": run,
      "findings.json": [finding()],
      "areas.json": [area()],
      "decisions.json": { independent_review: true, A1: { decision: "approved", ...a1 } },
    });
  for (const ci of ["fail", "pending", null]) {
    assert.throws(() => summarize(decide({ outcome: "pr_open", verifier: "pass", ci })), /marked ready/, String(ci));
  }
  assert.throws(() => summarize(decide({ outcome: "pr_open", verifier: "pass", ci: "green" })), /ci: green/);
  assert.throws(() => summarize(decide({ outcome: "pr_draft", verifier: "pass", ci: "pending", reason: "slow" })), /reason: slow/);
  assert.throws(() => summarize(decide({ outcome: "pr_draft", verifier: "pass", ci: "pass", reason: "checks_failed" })), /checks_failed needs ci fail/);
  assert.throws(() => summarize(decide({ outcome: "pr_draft", verifier: "pass", ci: "fail", reason: "checks_pending" })), /checks_pending needs ci pending/);
  assert.throws(() => summarize(decide({ outcome: "pr_open", verifier: "pass", ci: "pass", preexisting_failures: "lint" })), /preexisting_failures/);
  const draft = summarize(decide({ outcome: "pr_draft", verifier: "fail", ci: "pass", reason: "review_failed" })).areas[0];
  assert.deepEqual([draft.verifier, draft.ci, draft.reason], ["fail", "pass", "review_failed"]);
});

test("summarizes a run that stopped before its scan, and a complete run needs its findings", () => {
  const stopped = summarize(outDir({ "run.json": { repository: null, commit: null, mode: "interactive", run_status: "incomplete", reason: "not_now" } }));
  assert.equal(stopped.reason, "not_now");
  assert.deepEqual(stopped.areas, []);
  assert.throws(() => summarize(outDir({ "run.json": run })), /findings\.json/);
});
