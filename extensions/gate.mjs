// Refuses the tool calls lib/gate.mjs names, for every agent of this Recipe,
// and reads the person's approvals for the lead: from the review step's
// answers in the session's own record, and from `agent_ready.approved` in the task's
// metadata, which a fix task started by another agent carries.
//
// The import is static: Recipes' loader points a static import of
// `@introspection-ai/recipes` at the host's copy.
import { getRecipeSessionContext } from "@introspection-ai/recipes/extensions";

import { createGate, taskApproved } from "./lib/gate.mjs";
import { isLead } from "./lib/session.mjs";

export default function gate(pi) {
  let lead = false;
  try {
    lead = isLead(getRecipeSessionContext(pi));
  } catch {
    // No Recipe session context: gate the session as a subagent's, so a
    // session the gate cannot place publishes nothing.
  }
  const decide = createGate({ lead, taskApproved: lead ? taskApproved(process.env) : [] });

  pi.on("tool_call", (event, ctx) => {
    if (lead) {
      const texts = reviewAnswers(ctx);
      if (texts) decide.replaceReviews(texts);
    }
    const reason = decide.check(event.toolName, event.input, ctx?.cwd ?? process.cwd());
    if (reason) return { block: true, reason };
  });

  if (lead) {
    // Where the session's record cannot be read, a terminal's answer still
    // arrives here.
    pi.on("tool_result", (event) => {
      if (event.toolName === "review_artifacts" && !event.isError) decide.recordReview(event.details);
    });
  }
}

// Every review answer in the session so far, oldest first, or null when the
// session's record cannot be read.
function reviewAnswers(ctx) {
  const entries = ctx?.sessionManager?.getBranch?.();
  if (!Array.isArray(entries)) return null;
  const texts = [];
  for (const entry of entries) {
    const message = entry?.type === "message" ? entry.message : null;
    if (message?.role !== "toolResult" || message.toolName !== "review_artifacts" || message.isError) continue;
    const content = Array.isArray(message.content) ? message.content : [];
    texts.push(
      content
        .filter((part) => part?.type === "text")
        .map((part) => part.text)
        .join("\n"),
    );
  }
  return texts;
}
