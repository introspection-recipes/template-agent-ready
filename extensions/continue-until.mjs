// Continues the lead's turns until the run's summary is written; the logic is
// in lib/continue-until.mjs. A subagent's run ends when it replies, and it has
// no way to give the done signal, so this registers for the lead alone.
//
// The import is static: Recipes' loader points a static import of
// `@introspection-ai/recipes` at the host's copy.
import { getRecipeSessionContext } from "@introspection-ai/recipes/extensions";

import registerContinueUntil from "./lib/continue-until.mjs";
import { isLead } from "./lib/session.mjs";

export default function continueUntilForLead(pi) {
  let context;
  try {
    context = getRecipeSessionContext(pi);
  } catch {
    // Not loaded by a Recipe session: register nothing.
    return;
  }
  if (isLead(context)) registerContinueUntil(pi);
}
