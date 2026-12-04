// Keeps a request going until it is done, by one signal this Recipe defines
// below. A turn that ends without that signal is continued, up to a ceiling;
// at the ceiling the agent is told to wrap up, and if it still is not done it
// stops. Only the lines above DEFAULT_MAX_CONTINUATIONS differ between the
// Recipes that use this file.

// Done: summary.mjs wrote summary.json. Every run ends with it, including one
// that stops early, so another agent always has a result to read.
function isDoneCall(toolName, args) {
  return toolName === "bash" && /summary\.mjs/.test(String(args?.command ?? ""));
}
const DONE = "summary.json written by ar-fix's summary step";
const FINISH =
  "When the check is finished, or stops early (not now, a repository not yet granted, a blocker), set run_status in run.json and run ar-fix's summary step.";
const WRAP_UP = "Set run_status in run.json to incomplete with the reason, run ar-fix's summary step now, and tell the person what is done and what is left.";

const DEFAULT_MAX_CONTINUATIONS = 12;

function maxContinuations() {
  const configured = Number.parseInt(process.env.MAX_CONTINUATIONS ?? process.env.RALPH_MAX_CONTINUATIONS ?? "", 10);
  return Number.isInteger(configured) && configured > 0 ? configured : DEFAULT_MAX_CONTINUATIONS;
}

export default function registerContinueUntil(pi) {
  const ceiling = maxContinuations();
  const pendingDone = new Set();
  let done = false;
  let continuations = 0;
  let wrapUpSent = false;
  let stopped = false;

  pi.on("message_start", (event) => {
    // A new request from the person starts over. Continuations are custom
    // messages, so they never reset this.
    if (event.message.role !== "user") return;
    done = false;
    continuations = 0;
    wrapUpSent = false;
    stopped = false;
  });

  pi.on("tool_execution_start", (event) => {
    if (isDoneCall(event.toolName, event.args)) pendingDone.add(event.toolCallId);
  });

  pi.on("tool_execution_end", (event) => {
    if (!pendingDone.delete(event.toolCallId)) return;
    if (!event.isError) done = true;
  });

  pi.on("agent_end", (event, ctx) => {
    const last = [...event.messages].reverse().find((message) => message.role === "assistant");
    if (done || stopped || ctx?.signal?.aborted || !last || last.stopReason === "aborted" || last.stopReason === "error") {
      return;
    }

    if (wrapUpSent) {
      stopped = true;
      pi.sendMessage(
        {
          customType: "continue-until-failed",
          content: `Stopped: the continuation limit was reached with no ${DONE}. Nothing was posted automatically.`,
          display: true,
          details: { status: "failed", continuations },
        },
        { triggerTurn: false },
      );
      return;
    }

    if (continuations >= ceiling) {
      wrapUpSent = true;
      pi.sendMessage(
        {
          customType: "continue-until",
          content: `[CONTINUATION LIMIT] Take no new implementation actions. ${WRAP_UP}`,
          display: false,
        },
        { triggerTurn: true, deliverAs: "followUp" },
      );
      return;
    }

    continuations += 1;
    pi.sendMessage(
      {
        customType: "continue-until",
        content: `[CONTINUATION ${continuations}/${ceiling}] No ${DONE} yet, so the request is still open. Keep working toward its outcome rather than summarizing. ${FINISH}`,
        display: false,
      },
      { triggerTurn: true, deliverAs: "followUp" },
    );
  });
}
