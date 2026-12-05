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
  assert.ok(subagents.length >= 1);
  for (const file of subagents) {
    const names = tools(file);
    assert.ok(names.length > 0, file);
    for (const tool of ["write", "edit"]) assert.ok(!names.includes(tool), `${file} has ${tool}`);
  }
});

test("the lead keeps a subagent, so it has the agent tool and its review action, and declares no reviewer of its own", () => {
  const lead = fs.readFileSync(path.join(AGENTS, "agent.yaml"), "utf8");
  assert.match(lead, /^subagents:\n {2}- ar-reader\n/m);
  assert.ok(!fs.existsSync(path.join(AGENTS, "ar-verifier.yaml")));
  assert.doesNotMatch(lead, /verifier/);
});

test("the lead leaves keeping the person informed to the Recipes library", () => {
  const lead = fs.readFileSync(path.join(AGENTS, "agent.yaml"), "utf8");
  assert.doesNotMatch(lead, /Keep the person informed/);
});
