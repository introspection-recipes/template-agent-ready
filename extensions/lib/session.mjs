// Who a session is. Recipes loads every extension into every session, a
// subagent's included, and binds each instance a context naming its agent and
// its role.

// The lead is this Recipe's own agent in a root session. Everything else is a
// subagent: a reader, or the Recipes library's built-in reviewer.
export function isLead(context) {
  return context?.agent?.name === "agent" && context?.session?.role === "root";
}
