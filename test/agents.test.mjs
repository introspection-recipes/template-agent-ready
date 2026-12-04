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
