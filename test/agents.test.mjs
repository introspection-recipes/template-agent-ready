import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const AGENTS = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "agents");

// The names under an agent file's top-level `tools:` list.
function tools(file) {
  const m = /^tools:\n((?:[ \t]+-[^\n]*\n)+)/m.exec(fs.readFileSync(path.join(AGENTS, file), "utf8"));
  return m ? [...m[1].matchAll(/-\s*([\w-]+)/g)].map((t) => t[1]) : [];
}

test("no subagent can write or edit a file: each one reports to the lead", () => {
  const subagents = fs.readdirSync(AGENTS).filter((f) => f.endsWith(".yaml") && f !== "agent.yaml");
  assert.ok(subagents.length >= 2);
  for (const file of subagents) {
    const names = tools(file);
    assert.ok(names.length > 0, file);
    for (const tool of ["write", "edit"]) assert.ok(!names.includes(tool), `${file} has ${tool}`);
  }
});

test("the verifier reads and runs the repository's checks", () => {
  assert.deepEqual(tools("ar-verifier.yaml").sort(), ["bash", "find", "grep", "ls", "read"]);
});

test("the verifier works in its own worktree, sizes its review to the change, and reports progress without findings", () => {
  const text = fs.readFileSync(path.join(AGENTS, "ar-verifier.yaml"), "utf8");
  // Its own worktree only, never the lead's.
  assert.match(text, /Run everything in your own worktree/);
  assert.match(text, /never in the lead's worktree/);
  // Every problem has a severity, and only a blocking one fails the review.
  assert.match(text, /"severity": "blocking" \| "minor"/);
  assert.match(text, /The verdict is `fail` only when a blocking problem stands/);
  // The second review is the last, and reviews only the diff since the first.
  assert.match(text, /A second review is the last, and is scoped/);
  assert.match(text, /git diff <reviewed>\.\.<commit>/);
  // Progress as statuses, blocked only to the lead, never a finding in a message.
  assert.match(text, /deliver: "status"/);
  assert.match(text, /deliver: "blocked"` to `root`/);
  assert.match(text, /Never send `steer` or `followUp`/);
  // Another model family, at medium thinking for every review.
  assert.match(text, /model: openai\/gpt-6\.2-astra/);
  assert.match(text, /thinking_level: medium/);
});
