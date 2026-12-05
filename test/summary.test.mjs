import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { summarize } from "../skills/ar-fix/summary.mjs";
import { area, finding } from "./helpers.mjs";

function outDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ar-summary-"));
  for (const [name, value] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), JSON.stringify(value));
  }
  return dir;
}

const run = { repository: "acme/api", commit: "a".repeat(40), mode: "interactive", run_status: "complete" };

// The reviewer's reply, as the lead writes it to verification/.
const problem = (severity, over = {}) => ({
  place: "src/x.ts:4",
  severity,
  scenario: "Run the workflow on a pull request",
  expected: "The new check runs",
  actual: "It is skipped",
  fix: "Add pull_request to its triggers",
  ...over,
});
const reply = (verdict, problems) => ({
  summary: "Adds a lint check to CI.",
  area: "A1",
  commit: "b".repeat(40),
  verdict,
  checks: [{ command: "npm test", passed: true, result: "12 tests passed, as the brief shows" }],
  problems,
  not_verified: [],
});
// The first review's reply for an area, with the verdict its verifier records.
const replied = (verdict, id = "A1") => ({ [`verification/${id}.json`]: { ...reply(verdict, verdict === "fail" ? [problem("blocking")] : []), area: id } });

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
    ...replied("pass"),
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
      reviews: 1,
      problems: { blocking: 0, minor: 0 },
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

test("a pull request left a draft after two failed reviews", () => {
  const dir = outDir({
    "run.json": run,
    "findings.json": [finding()],
    "areas.json": [area({ findings: ["F-001"] })],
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
    },
    ...replied("fail"),
    "verification/A1.2.json": reply("fail", [problem("blocking")]),
  });
  const [a1] = summarize(dir).areas;
  assert.deepEqual([a1.outcome, a1.verifier, a1.pull_request], ["pr_draft", "fail", "https://github.com/acme/api/pull/8"]);
  assert.deepEqual([a1.ci, a1.reason], ["pass", "review_failed"]);
});

test("No, I have my own review process: marked ready once CI is green, with no review", () => {
  const decide = (a1, files = {}) =>
    outDir({
      "run.json": run,
      "findings.json": [finding()],
      "areas.json": [area()],
      "decisions.json": { independent_review: false, A1: { decision: "approved", pull_request: "https://github.com/acme/api/pull/7", ...a1 } },
      ...files,
    });
  const summary = summarize(decide({ outcome: "pr_open", verifier: "skipped", ci: "pass" }));
  assert.equal(summary.independent_review, false);
  const [a1] = summary.areas;
  assert.deepEqual([a1.outcome, a1.verifier, a1.ci, a1.reason, a1.reviews, a1.problems], ["pr_open", "skipped", "pass", null, 0, null]);
  const none = summarize(
    decide({ outcome: "pr_open", verifier: "skipped", ci: "none", ci_evidence: "no check after 3 minutes; no workflow runs on pull_request" }),
  );
  assert.deepEqual([none.areas[0].verifier, none.areas[0].ci], ["skipped", "none"]);
  // Never before CI is green, never as a draft, and never with a review.
  for (const ci of ["fail", "pending", null]) {
    assert.throws(() => summarize(decide({ outcome: "pr_open", verifier: "skipped", ci })), /marked ready/, String(ci));
  }
  assert.throws(
    () => summarize(decide({ outcome: "pr_draft", verifier: "skipped", ci: "fail", reason: "checks_failed" })),
    /verifier skipped leaves a pr_open, not pr_draft/,
  );
  assert.throws(() => summarize(decide({ outcome: "pr_open", ci: "pass" })), /pr_open after No needs verifier skipped, not null/);
  assert.throws(
    () => summarize(decide({ outcome: "pr_open", verifier: "pass", ci: "pass" }, replied("pass"))),
    /verifier pass needs independent_review true or unanswered, not false/,
  );
});

test("CI never green leaves a draft with no review, whatever was answered", () => {
  for (const review of [true, false, null]) {
    for (const [ci, reason] of [
      ["fail", "checks_failed"],
      ["pending", "checks_pending"],
    ]) {
      const dir = outDir({
        "run.json": run,
        "findings.json": [finding()],
        "areas.json": [area()],
        "decisions.json": {
          ...(review === null ? {} : { independent_review: review }),
          A1: { decision: "approved", outcome: "pr_draft", pull_request: "https://github.com/acme/api/pull/7", ci, reason },
        },
      });
      const [a1] = summarize(dir).areas;
      assert.deepEqual([a1.outcome, a1.verifier, a1.reviews, a1.ci, a1.reason], ["pr_draft", null, 0, ci, reason], `${review} ${ci}`);
    }
  }
});

test("an unanswered question counts as Yes: a pull request is marked ready only after a passing review", () => {
  const decide = (a1, files = {}) =>
    outDir({
      "run.json": run,
      "findings.json": [finding()],
      "areas.json": [area()],
      "decisions.json": { A1: { decision: "approved", pull_request: "https://github.com/acme/api/pull/7", ...a1 } },
      ...files,
    });
  const [a1] = summarize(decide({ outcome: "pr_open", verifier: "pass", ci: "pass" }, replied("pass"))).areas;
  assert.deepEqual([a1.outcome, a1.verifier, a1.reviews], ["pr_open", "pass", 1]);
  assert.throws(() => summarize(decide({ outcome: "pr_open", verifier: "skipped", ci: "pass" })), /verifier skipped needs independent_review false, not null/);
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
    ...replied("pass", "A1"),
    ...replied("pass", "A2"),
    ...replied("pass", "A3"),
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
      A1: {
        decision: "approved",
        outcome: "pr_open",
        pull_request: "https://github.com/acme/api/pull/7",
        verifier: "pass",
        ci: "none",
        ci_evidence: "no check after 3 minutes; no workflow runs on pull_request",
      },
    },
    ...replied("pass"),
  });
  assert.equal(summarize(none).areas[0].ci, "none");
});

test("refuses a pull request marked ready after a review without green CI, and an unknown CI state or draft reason", () => {
  const decide = (a1, files = {}) =>
    outDir({
      "run.json": run,
      "findings.json": [finding()],
      "areas.json": [area()],
      "decisions.json": { independent_review: true, A1: { decision: "approved", ...a1 } },
      ...files,
    });
  for (const ci of ["fail", "pending", null]) {
    assert.throws(() => summarize(decide({ outcome: "pr_open", verifier: "pass", ci })), /marked ready/, String(ci));
  }
  assert.throws(() => summarize(decide({ outcome: "pr_open", verifier: "pass", ci: "green" })), /ci: green/);
  assert.throws(() => summarize(decide({ outcome: "pr_draft", verifier: "pass", ci: "pending", reason: "slow" })), /reason: slow/);
  assert.throws(() => summarize(decide({ outcome: "pr_draft", verifier: "pass", ci: "pass", reason: "checks_failed" })), /checks_failed needs ci fail/);
  assert.throws(() => summarize(decide({ outcome: "pr_draft", verifier: "pass", ci: "fail", reason: "checks_pending" })), /checks_pending needs ci pending/);
  assert.throws(() => summarize(decide({ outcome: "pr_open", verifier: "pass", ci: "pass", preexisting_failures: "lint" })), /preexisting_failures/);
  const draft = summarize(decide({ outcome: "pr_draft", verifier: "fail", ci: "pass", reason: "review_failed" }, replied("fail"))).areas[0];
  assert.deepEqual([draft.verifier, draft.ci, draft.reason], ["fail", "pass", "review_failed"]);
});

test("refuses a combination of review choice, outcome, verifier and CI the fix skill does not produce", () => {
  const decide = (a1, review = true) =>
    outDir({
      "run.json": run,
      "findings.json": [finding()],
      "areas.json": [area()],
      "decisions.json": { independent_review: review, A1: { decision: "approved", ...a1 } },
    });
  // Marked ready after a review only when it passed.
  assert.throws(() => summarize(decide({ outcome: "pr_open", verifier: "fail", ci: "pass" })), /pr_open needs verifier pass, not fail/);
  assert.throws(() => summarize(decide({ outcome: "pr_open", verifier: "interrupted", ci: "pass" })), /pr_open needs verifier pass/);
  // No review only when the person said No.
  for (const review of [true, null]) {
    assert.throws(
      () => summarize(decide({ outcome: "pr_open", verifier: "skipped", ci: "pass" }, review)),
      /verifier skipped needs independent_review false/,
      String(review),
    );
  }
  // The states the earlier flow had are gone: CI is always awaited, and the lead always has the review action.
  assert.throws(() => summarize(decide({ outcome: "pr_open", verifier: "skipped", ci: "not_awaited" }, false)), /ci: not_awaited/);
  assert.throws(() => summarize(decide({ outcome: "pr_draft", verifier: "self_review", ci: "pass", reason: "self_review" })), /verifier: self_review/);
  // A draft always says why, and its CI state.
  assert.throws(() => summarize(decide({ outcome: "pr_draft", verifier: "fail", ci: "pass" })), /a pr_draft needs a reason/);
  assert.throws(() => summarize(decide({ outcome: "pr_draft", verifier: "fail", reason: "review_failed" })), /a pr_draft needs its ci state/);
  assert.throws(
    () => summarize(decide({ outcome: "pr_draft", verifier: "pass", ci: "pass", reason: "review_failed" })),
    /review_failed needs verifier fail or interrupted, not pass/,
  );
  assert.throws(() => summarize(decide({ outcome: "pr_draft", verifier: "fail", ci: "pass", reason: "self_review" })), /reason: self_review/);
  // No checks needs its evidence.
  assert.throws(() => summarize(decide({ outcome: "pr_open", verifier: "pass", ci: "none" })), /ci none needs ci_evidence/);
  // CI was never green: a draft with a CI reason and no verifier.
  const early = summarize(decide({ outcome: "pr_draft", ci: "fail", reason: "checks_failed" })).areas[0];
  assert.deepEqual([early.verifier, early.reviews, early.ci, early.reason], [null, 0, "fail", "checks_failed"]);
  assert.throws(
    () => summarize(decide({ outcome: "pr_draft", ci: "pass", reason: "review_failed" })),
    /review_failed needs verifier fail or interrupted, not null/,
  );
});

test("an interrupted review is recorded without a reply, and is not compared with an earlier verdict", () => {
  const passed = { area: "A1", commit: "b".repeat(40), verdict: "pass", checks: [], problems: [] };
  const decide = (a1, files) =>
    outDir({
      "run.json": run,
      "findings.json": [finding()],
      "areas.json": [area()],
      "decisions.json": { independent_review: true, A1: { decision: "approved", ...a1 } },
      ...files,
    });
  const interrupted = { outcome: "pr_draft", pull_request: "https://github.com/acme/api/pull/7", verifier: "interrupted", ci: "pass", reason: "review_failed" };
  // The first review passed, a late CI fix needed a second, and the second was blocked.
  const a1 = summarize(
    decide(interrupted, { "verification/A1.json": passed, "verification/A1.md": "The second review was blocked: the model was unavailable." }),
  ).areas[0];
  assert.deepEqual([a1.verifier, a1.reviews, a1.problems, a1.reason, a1.ci], ["interrupted", 2, null, "review_failed", "pass"]);
  // Interrupted on the first review.
  const first = summarize(decide(interrupted, { "verification/A1.md": "Blocked: the commit could not be checked out." })).areas[0];
  assert.deepEqual([first.reviews, first.problems], [1, null]);
  // It needs the lead's note, it is never a second review that replied, and it never opens ready.
  assert.throws(() => summarize(decide(interrupted, { "verification/A1.json": passed })), /interrupted needs verification\/A1\.md/);
  assert.throws(
    () => summarize(decide(interrupted, { "verification/A1.json": passed, "verification/A1.2.json": passed, "verification/A1.md": "x" })),
    /interrupted, but the second review replied/,
  );
  assert.throws(() => summarize(decide({ ...interrupted, outcome: "pr_open" }, {})), /pr_open needs verifier pass/);
});

test("an interrupted first review ends the review: CI is only observed, and no second review follows", () => {
  const decide = (a1, files) =>
    outDir({
      "run.json": run,
      "findings.json": [finding()],
      "areas.json": [area()],
      "decisions.json": { independent_review: true, A1: { decision: "approved", ...a1 } },
      ...files,
    });
  const note = { "verification/A1.md": "Blocked: the commit could not be checked out." };
  const interrupted = { outcome: "pr_draft", pull_request: "https://github.com/acme/api/pull/7", verifier: "interrupted", ci: "fail", reason: "review_failed" };
  // CI then fails on the head: recorded as it is, and the draft stays for the review.
  const a1 = summarize(decide(interrupted, note)).areas[0];
  assert.deepEqual([a1.outcome, a1.verifier, a1.reason, a1.ci, a1.reviews, a1.problems], ["pr_draft", "interrupted", "review_failed", "fail", 1, null]);
  // Never recorded as a CI failure to fix.
  assert.throws(
    () => summarize(decide({ ...interrupted, reason: "checks_failed" }, note)),
    /an interrupted review leaves reason review_failed, not checks_failed/,
  );
  // No second review after it, whatever its verdict.
  for (const [verdict, decision] of [
    ["pass", { outcome: "pr_open", verifier: "pass", ci: "pass" }],
    ["fail", { outcome: "pr_draft", verifier: "fail", ci: "fail", reason: "review_failed" }],
    ["pass", interrupted],
  ]) {
    const second = { ...note, "verification/A1.2.json": reply(verdict, verdict === "fail" ? [problem("blocking")] : []) };
    assert.throws(() => summarize(decide(decision, second)), /a second review without a first/, decision.verifier);
  }
});

test("a passing or failing verdict needs its review's reply, and no review replied when none ran", () => {
  const decide = (a1, files = {}, review = true) =>
    outDir({
      "run.json": run,
      "findings.json": [finding()],
      "areas.json": [area()],
      "decisions.json": { independent_review: review, A1: { decision: "approved", ...a1 } },
      ...files,
    });
  assert.throws(
    () => summarize(decide({ outcome: "pr_open", verifier: "pass", ci: "pass" })),
    /verifier: pass needs the review's reply in verification\/A1\.json/,
  );
  assert.throws(
    () => summarize(decide({ outcome: "pr_draft", verifier: "fail", ci: "pass", reason: "review_failed" })),
    /verifier: fail needs the review's reply/,
  );
  assert.throws(
    () => summarize(decide({ outcome: "pr_draft", verifier: "pass", ci: "pending", reason: "checks_pending" })),
    /verifier: pass needs the review's reply/,
  );
  // Zero reviews only when none ran: the person said No, or CI was never green.
  assert.throws(
    () => summarize(decide({ outcome: "pr_open", verifier: "skipped", ci: "pass" }, replied("pass"), false)),
    /verifier: skipped, but a review replied/,
  );
  assert.throws(() => summarize(decide({ outcome: "pr_draft", ci: "fail", reason: "checks_failed" }, replied("pass"))), /verifier: null, but a review replied/);
});

test("counts the blocking and minor problems the last review left, and how many reviews ran", () => {
  const decide = (a1, files) =>
    outDir({
      "run.json": run,
      "findings.json": [finding()],
      "areas.json": [area()],
      "decisions.json": { independent_review: true, A1: { decision: "approved", ...a1 } },
      ...files,
    });
  const unreviewed = outDir({
    "run.json": run,
    "findings.json": [finding()],
    "areas.json": [area()],
    "decisions.json": { independent_review: false, A1: { decision: "approved", outcome: "pr_open", verifier: "skipped", ci: "pass" } },
  });
  const none = summarize(unreviewed).areas[0];
  assert.deepEqual([none.reviews, none.problems], [0, null]);
  // Minor problems alone are a pass, and start no second review.
  const minor = summarize(
    decide(
      { outcome: "pr_open", pull_request: "https://github.com/acme/api/pull/7", verifier: "pass", ci: "pass" },
      { "verification/A1.json": reply("pass", [problem("minor")]) },
    ),
  ).areas[0];
  assert.deepEqual([minor.reviews, minor.problems], [1, { blocking: 0, minor: 1 }]);
  // The second review is the last, and its verdict is the area's.
  const second = summarize(
    decide(
      { outcome: "pr_draft", pull_request: "https://github.com/acme/api/pull/7", verifier: "fail", ci: "pass", reason: "review_failed" },
      { "verification/A1.json": reply("fail", [problem("blocking"), problem("minor")]), "verification/A1.2.json": reply("fail", [problem("blocking")]) },
    ),
  ).areas[0];
  assert.deepEqual([second.reviews, second.problems, second.reason], [2, { blocking: 1, minor: 0 }, "review_failed"]);
  const fixed = summarize(
    decide(
      { outcome: "pr_open", pull_request: "https://github.com/acme/api/pull/7", verifier: "pass", ci: "pass" },
      { "verification/A1.json": reply("fail", [problem("blocking")]), "verification/A1.2.json": reply("pass", [problem("minor")]) },
    ),
  );
  assert.deepEqual([fixed.areas[0].reviews, fixed.areas[0].problems], [2, { blocking: 0, minor: 1 }]);
  assert.ok(!JSON.stringify(fixed).includes("src/x.ts"));
});

test("refuses a problem without a severity, a verdict that does not follow from the problems, and a verifier that disagrees with the last review", () => {
  const decide = (verifier, files) =>
    outDir({
      "run.json": run,
      "findings.json": [finding()],
      "areas.json": [area()],
      "decisions.json": {
        independent_review: true,
        A1: {
          decision: "approved",
          ...(verifier === "pass" ? { outcome: "pr_open" } : { outcome: "pr_draft", reason: "review_failed" }),
          verifier,
          ci: "pass",
        },
      },
      ...files,
    });
  assert.throws(() => summarize(decide("fail", { "verification/A1.json": reply("fail", [problem(undefined)]) })), /problems\[0\]\.severity: undefined/);
  assert.throws(() => summarize(decide("fail", { "verification/A1.json": reply("fail", [problem("high")]) })), /severity: high/);
  assert.throws(() => summarize(decide("fail", { "verification/A1.json": reply("fail", ["src/x.ts:4: still classical"]) })), /needs place and fix/);
  // Fail only when a blocking problem stands.
  assert.throws(() => summarize(decide("fail", { "verification/A1.json": reply("fail", [problem("minor")]) })), /verdict: fail, with 0 blocking/);
  assert.throws(() => summarize(decide("pass", { "verification/A1.json": reply("pass", [problem("blocking")]) })), /verdict: pass, with 1 blocking/);
  assert.throws(() => summarize(decide("fail", { "verification/A1.json": reply("maybe", []) })), /verdict: maybe/);
  assert.throws(() => summarize(decide("pass", { "verification/A1.json": reply("fail", [problem("blocking")]) })), /verifier: pass, but the last review/);
  assert.throws(() => summarize(decide("fail", { "verification/A1.2.json": reply("fail", [problem("blocking")]) })), /a second review without a first/);
});

test("summarizes a run that stopped before its scan, and a complete run needs its findings", () => {
  const stopped = summarize(outDir({ "run.json": { repository: null, commit: null, mode: "interactive", run_status: "incomplete", reason: "not_now" } }));
  assert.equal(stopped.reason, "not_now");
  assert.deepEqual(stopped.areas, []);
  assert.throws(() => summarize(outDir({ "run.json": run })), /findings\.json/);
});
