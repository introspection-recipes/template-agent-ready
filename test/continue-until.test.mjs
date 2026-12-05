import assert from "node:assert/strict";
import { test } from "node:test";

import registerContinueUntil from "../extensions/lib/continue-until.mjs";
import { isLead } from "../extensions/lib/session.mjs";

function fakePi() {
  const handlers = {};
  const sent = [];
  return {
    sent,
    on(name, handler) {
      handlers[name] = handler;
    },
    sendMessage(message, options) {
      sent.push({ message, options });
    },
    emit(name, event, ctx) {
      return handlers[name]?.(event, ctx);
    },
    registered: () => Object.keys(handlers),
  };
}

const turnEnded = { messages: [{ role: "assistant", stopReason: "stop" }] };

function start() {
  delete process.env.MAX_CONTINUATIONS;
  delete process.env.RALPH_MAX_CONTINUATIONS;
  const pi = fakePi();
  registerContinueUntil(pi);
  pi.emit("message_start", { message: { role: "user" } });
  return pi;
}

test("only the Recipe's own agent in a root session is the lead", () => {
  assert.equal(isLead({ agent: { name: "agent" }, session: { role: "root" } }), true);
  assert.equal(isLead({ agent: { name: "ar-reader" }, session: { role: "subagent" } }), false);
  // The Recipes library's built-in reviewer, started with the agent tool's review action.
  assert.equal(isLead({ agent: { name: "reviewer" }, session: { role: "subagent" } }), false);
  assert.equal(isLead({ agent: { name: "agent" }, session: { role: "subagent" } }), false);
  assert.equal(isLead(undefined), false);
});

test("a lead's turn that ends with no summary is continued", () => {
  const pi = start();
  pi.emit("agent_end", turnEnded);
  assert.equal(pi.sent.length, 1);
  assert.match(pi.sent[0].message.content, /^\[CONTINUATION 1\/12\]/);
  assert.equal(pi.sent[0].options.triggerTurn, true);
});

test("a turn that ran the summary step is left alone", () => {
  const pi = start();
  pi.emit("tool_execution_start", { toolName: "bash", toolCallId: "t1", args: { command: 'node skills/ar-fix/summary.mjs "$OUT"' } });
  pi.emit("tool_execution_end", { toolCallId: "t1", isError: false });
  pi.emit("agent_end", turnEnded);
  assert.equal(pi.sent.length, 0);
});

test("a failed summary step does not count as done", () => {
  const pi = start();
  pi.emit("tool_execution_start", { toolName: "bash", toolCallId: "t1", args: { command: "node summary.mjs out" } });
  pi.emit("tool_execution_end", { toolCallId: "t1", isError: true });
  pi.emit("agent_end", turnEnded);
  assert.equal(pi.sent.length, 1);
});

test("an aborted turn is not continued", () => {
  const pi = start();
  pi.emit("agent_end", { messages: [{ role: "assistant", stopReason: "aborted" }] });
  assert.equal(pi.sent.length, 0);
});

test("at the limit the lead is told to wrap up once, then it stops", () => {
  const pi = start();
  for (let i = 0; i < 12; i += 1) pi.emit("agent_end", turnEnded);
  assert.equal(pi.sent.length, 12);
  pi.emit("agent_end", turnEnded);
  assert.match(pi.sent[12].message.content, /^\[CONTINUATION LIMIT\]/);
  pi.emit("agent_end", turnEnded);
  assert.equal(pi.sent[13].message.customType, "continue-until-failed");
  assert.equal(pi.sent[13].options.triggerTurn, false);
  pi.emit("agent_end", turnEnded);
  assert.equal(pi.sent.length, 14);
});
