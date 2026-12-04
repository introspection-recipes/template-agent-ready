import assert from "node:assert/strict";
import test from "node:test";
import { validateFindings } from "../skills/ar-scan/validate.mjs";
import { finding } from "./helpers.mjs";

test("accepts a well-formed finding", () => {
  assert.deepEqual(validateFindings([finding()]), []);
});

test("refuses an unknown rule, and a scan finding with no rule", () => {
  assert.ok(validateFindings([finding({ rules: ["docker.nope"] })]).some((e) => e.includes("not a scanner rule")));
  assert.ok(validateFindings([finding({ rules: [] })]).some((e) => e.includes("names the rules")));
  assert.deepEqual(validateFindings([finding({ rules: [], evidence: "read" })]), []);
});

test("keeps high for confirmed results of high-severity rules", () => {
  assert.ok(validateFindings([finding({ band: "high" })]).some((e) => e.includes("high is for")));
  const injection = finding({ band: "high", category: "ci", rules: ["ci.script-injection"] });
  assert.deepEqual(validateFindings([injection]), []);
  const unverified = { ...injection, verdict: "unverified", check: "Read the workflow" };
  assert.ok(validateFindings([unverified]).some((e) => e.includes("high needs a confirmed finding")));
});

test("an info finding records what is in place and waits", () => {
  assert.ok(validateFindings([finding({ band: "info" })]).some((e) => e.includes("target is wait")));
  assert.deepEqual(validateFindings([finding({ band: "info", places: [], target: { kind: "wait", summary: "Keep it" } })]), []);
});

test("requires a check for an unverified finding", () => {
  assert.ok(validateFindings([finding({ verdict: "unverified" })]).some((e) => e.includes(".check")));
});

test("refuses paths outside the repository and anything shaped like a secret", () => {
  assert.ok(validateFindings([finding({ places: [{ path: "../etc/passwd", line: 1 }] })]).some((e) => e.includes("repository-relative")));
  assert.ok(validateFindings([finding({ why: "token " + "A".repeat(48) })]).some((e) => e.includes("long encoded value")));
});

test("refuses duplicate ids and unknown categories", () => {
  assert.ok(validateFindings([finding(), finding()]).some((e) => e.includes("duplicate")));
  assert.ok(validateFindings([finding({ category: "style" })]).some((e) => e.includes(".category")));
});
