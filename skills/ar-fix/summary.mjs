#!/usr/bin/env node
// Writes summary.json, the result another agent reads, from the validated
// output directory: the scorecard, counts by band, and each area's title,
// decision and outcome. Titles only: no places, no evidence.
//
// Usage: summary.mjs <out-dir>   (reads run.json; findings.json, required
//                                 for a complete run; scan.json, areas.json,
//                                 decisions.json and verification/ when
//                                 present)

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { held } from "../ar-review/cards.mjs";

const DECISIONS = ["approved", "changes_requested", "not_reviewed", "pending"];
const OUTCOMES = ["pr_open", "pr_draft", "not_needed", "verifier_failed", "blocked", "human_task", "waiting", null];
// The review of a pull request: the reviewer's verdict; interrupted when the
// last review ended without one; or skipped because the person answered No,
// they have their own review process. Absent when CI was never green, so no
// review was asked for.
const VERIFIERS = ["pass", "fail", "interrupted", "skipped", null];
// The pull request's checks on its final commit, always awaited before a
// review or gh pr ready.
const CI = ["pass", "fail", "pending", "none", null];
const GREEN = ["pass", "none"];
// Why a pull request was left a draft: the CI state each CI reason needs, and
// the verifiers each review reason needs.
const DRAFT_REASONS = {
  checks_failed: { ci: "fail" },
  checks_pending: { ci: "pending" },
  review_failed: { verifiers: ["fail", "interrupted"] },
};

// A pull request's CI state, a draft's reason and the checks accepted as
// failing on the base branch too, checked against the person's review choice,
// the outcome and the verifier: only the combinations ar-fix produces with the
// review skill's "From pull request to ready".
function checksOf(id, d, review, outcome, verifier) {
  const fail = (what) => {
    throw new Error(`decisions.${id}: ${what}`);
  };
  const ci = d.ci ?? null;
  if (!CI.includes(ci)) throw new Error(`decisions.${id}.ci: ${ci}`);
  // No checks is a claim that needs its evidence: a pull request shows none
  // until its workflows register.
  if (ci === "none" && !(typeof d.ci_evidence === "string" && d.ci_evidence.trim())) {
    fail("ci none needs ci_evidence: no check registered, and no workflow runs on pull requests");
  }
  // The question is asked once CI is green. No: marked ready without a
  // review. Yes, or no answer: reviewed first.
  if (verifier === "skipped") {
    if (review !== false) fail(`verifier skipped needs independent_review false, not ${review}`);
    if (outcome !== "pr_open") fail(`verifier skipped leaves a pr_open, not ${outcome}`);
  }
  if (["pass", "fail", "interrupted"].includes(verifier) && review === false) {
    fail(`verifier ${verifier} needs independent_review true or unanswered, not false`);
  }
  if (outcome === "pr_open") {
    // Marked ready only with CI green on the final commit, after a passing
    // review, or without one when the person said No.
    if (!GREEN.includes(ci)) throw new Error(`decisions.${id}.ci: ${ci}, but the pull request was marked ready`);
    if (review === false && verifier !== "skipped") fail(`pr_open after No needs verifier skipped, not ${verifier}`);
    if (review !== false && verifier !== "pass") fail(`pr_open needs verifier pass, not ${verifier}`);
  }
  // A draft always says why, and its CI state on the final commit. A blocked
  // area says why in words, and that stays in decisions.json.
  const reason = outcome === "pr_draft" ? (d.reason ?? null) : null;
  if (outcome === "pr_draft") {
    if (reason === null) fail("a pr_draft needs a reason");
    if (!Object.hasOwn(DRAFT_REASONS, reason)) throw new Error(`decisions.${id}.reason: ${reason}`);
    if (ci === null) fail("a pr_draft needs its ci state");
    const needs = DRAFT_REASONS[reason];
    if (needs.ci && ci !== needs.ci) throw new Error(`decisions.${id}.reason: ${reason} needs ci ${needs.ci}, not ${ci}`);
    if (needs.verifiers && !needs.verifiers.includes(verifier)) {
      throw new Error(`decisions.${id}.reason: ${reason} needs verifier ${needs.verifiers.join(" or ")}, not ${verifier}`);
    }
    // No review ran only when CI was never green, whatever was answered.
    if (verifier === null && !needs.ci) fail(`a pr_draft with no review needs a CI reason, not ${reason}`);
  }
  if (verifier === "interrupted" && outcome !== "pr_draft") fail(`an interrupted review leaves a pr_draft, not ${outcome}`);
  // An interrupted review ends the review and its repair: CI on the head is
  // only observed, and the draft stays for the review, whatever CI shows.
  if (verifier === "interrupted" && reason !== "review_failed") fail(`an interrupted review leaves reason review_failed, not ${reason}`);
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

// How bad a problem the reviewer returns is. Only a blocking one fails a
// review; minor ones are listed for the person.
const SEVERITIES = ["blocking", "minor"];

// The last review of an area, from the reviewer's replies the lead wrote:
// verification/<id>.json for the first, <id>.2.json for the second and last.
// A review that ended without a verdict (interrupted) has no reply, only the
// lead's note in verification/<id>.md, counts toward the two, and is the last:
// no review follows it. A pass or a fail always has its reply; no reply, and
// zero reviews, only when no review ran or the first was interrupted.
// Counts only: the places and problems stay in the verification files.
function reviewsOf(outDir, id, verifier) {
  const name = (n) => path.join("verification", n);
  const [first, second] = [`${id}.json`, `${id}.2.json`].map((n) => fs.existsSync(path.join(outDir, name(n))));
  if (second && !first) throw new Error(`${name(`${id}.2.json`)}: a second review without a first`);
  if (verifier === "interrupted") {
    if (second) throw new Error(`decisions.${id}.verifier: interrupted, but the second review replied in ${name(`${id}.2.json`)}`);
    if (!fs.existsSync(path.join(outDir, name(`${id}.md`)))) {
      throw new Error(`decisions.${id}.verifier: interrupted needs ${name(`${id}.md`)} saying why`);
    }
    // The interrupted review left no verdict to compare with an earlier one.
    return { reviews: first ? 2 : 1, problems: null };
  }
  if (["pass", "fail"].includes(verifier) && !first) {
    throw new Error(`decisions.${id}.verifier: ${verifier} needs the review's reply in ${name(`${id}.json`)}`);
  }
  if (["skipped", null].includes(verifier) && first) {
    throw new Error(`decisions.${id}.verifier: ${verifier}, but a review replied in ${name(`${id}.json`)}`);
  }
  if (!first) return { reviews: 0, problems: null };
  const file = name(second ? `${id}.2.json` : `${id}.json`);
  const reply = read(outDir, file);
  if (!["pass", "fail"].includes(reply.verdict)) throw new Error(`${file}.verdict: ${reply.verdict}`);
  if (!Array.isArray(reply.problems)) throw new Error(`${file}.problems: ${JSON.stringify(reply.problems)}`);
  const problems = { blocking: 0, minor: 0 };
  reply.problems.forEach((p, i) => {
    const fields = ["place", "fix"];
    if (p === null || typeof p !== "object" || !fields.every((f) => typeof p[f] === "string")) {
      throw new Error(`${file}.problems[${i}]: needs place and fix`);
    }
    if (!SEVERITIES.includes(p.severity)) throw new Error(`${file}.problems[${i}].severity: ${p.severity}`);
    problems[p.severity] += 1;
  });
  // Fail only when a blocking problem stands: minor ones alone are a pass.
  const verdict = problems.blocking > 0 ? "fail" : "pass";
  if (reply.verdict !== verdict) throw new Error(`${file}.verdict: ${reply.verdict}, with ${problems.blocking} blocking problems`);
  if (["pass", "fail"].includes(verifier) && verifier !== verdict) {
    throw new Error(`decisions.${id}.verifier: ${verifier}, but the last review in ${file} is ${verdict}`);
  }
  return { reviews: second ? 2 : 1, problems };
}

export function summarize(outDir) {
  const run = read(outDir, "run.json");
  // A run that stopped before its scan has no findings to read.
  const findings = read(outDir, "findings.json", run.run_status === "complete" ? undefined : []);
  const scan = read(outDir, "scan.json", null);
  const areas = read(outDir, "areas.json", []);
  const decisions = read(outDir, "decisions.json", {});
  // The person's answer to "review it with a different model before it's
  // marked ready?", asked once, at the first pull request whose CI is green;
  // absent when none was.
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
      const checks = checksOf(a.id, d, review, outcome, verifier);
      const reviewed = reviewsOf(outDir, a.id, verifier);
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
        ...reviewed,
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
