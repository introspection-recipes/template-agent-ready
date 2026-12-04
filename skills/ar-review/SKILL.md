---
name: ar-review
description: "Third step of an agent-ready check: group the findings into at most eight areas to improve a round, P0 and P1 first, each one change a person can approve, write a review card for each, and ask the person with review_artifacts which to turn into pull requests."
---

# Agent-ready: choose what to fix

The person decides which areas become pull requests. They approve an outcome, never a mechanism: each card says what will hold afterwards, what keeps working, and what they would still do themselves.

## 1. Group the findings into areas

**First, what is already in flight.** List the open pull requests and the files each one changes (`gh pr list --state open --json number,title,headRefName,files`). A finding whose places an open pull request already changes is not a new area: the card for its area says "Already proposed in #N", its `kind` is `human_task`, and `you_do` is reviewing that pull request. Never offer a change that would conflict with an open pull request.

An area is one change: one pull request, one task for a person, or one thing to wait for. Group only findings one change fixes, such as Dependabot coverage, groups and cooldowns in one `dependabot.yml` change, or the formatter and its CI check; two unrelated fixes in one workflow file are two areas. A round offers at most **eight** areas, ordered by their highest band. The cards name bands as priorities: `high` is P0, `medium` P1, `low` P2.

- **The first round offers P0 and P1 only.** Start from the top of the ranking and stop at eight; never fill a slot with a P2, so a round with five P0 and P1 areas has five cards. What is left is held for a later round, not dropped.
- **A later round** (`round` in `run.json` above 1) offers the next eight from the held findings, P1 before P2, and never a finding an earlier round offered (`rounds/<n>/areas.json`) or one marked `resolved`. Area ids continue from the last round's (`A9` after `A8`), so a branch or approval from an earlier round is never reused.
- A `high` finding always has an area, even when its fix is a person's task (rotating a committed secret).
- Leave out `info` findings: they are already in place.
- Prefer, inside a band, the area that shortens every later change's feedback loop: CI on pull requests, then hooks and format checks, then the Makefile and `AGENTS.md`, then the rest.
- Keep each pull request reviewable: a new linter or formatter lands with the existing code already passing it, or with a baseline, so the build stays green for everyone else. A reformat of the whole tree is its own area, never mixed with a configuration change.

Write `$OUT/areas.json`:

```json
[
  {
    "id": "A1",
    "title": "A pull request can't run commands in CI",
    "findings": ["F-001", "F-004"],
    "kind": "pull_request",
    "why": "Two workflows put a contributor's pull request title into a shell that holds a write token.",
    "change": "Both workflows pass the title through env: and quote it; every workflow declares contents: read and widens per job.",
    "keeps": "Every job runs as before, with the same triggers and outputs.",
    "you_do": [],
    "verify": "actionlint passes; the rules for script injection and permissions pass on the branch; a test run of each workflow on the branch succeeds."
  }
]
```

`title` is the outcome in the person's words, not the mechanism. `kind` is `pull_request`, `human_task` or `wait`. `you_do` is empty when nothing is left to a person beyond reviewing, and names any repository setting the change needs (branch protection, a required check, a Dependabot security update toggle), since a pull request cannot change those. `verify` says what will be checked after approval; nothing in it is run now.

## 2. Write the cards

```sh
node "<this skill's directory>/cards.mjs" "$OUT"
```

It checks `areas.json` against `findings.json` (at most eight areas, each finding in at most one, ordered by band, no `info` finding, no P2 in the first round, nothing an earlier round offered) and writes one card per area to `$OUT/cards/`, with `cards/index.json` listing each card's path and label. Fix every error it reports and run it again.

## 3. Ask the person

**Interactive.** Call `review_artifacts` with `title` "Agent-ready: what should I fix?" and `items` from `cards/index.json`, in that order. Before it, in your reply: the scorecard in a few words; how many findings, as P0, P1 and P2; how many are on these cards and how many are held for a later round, from `node "<this skill's directory>/cards.mjs" "$OUT" --held` ("2 P0 and 6 P1 on the cards; 3 P1 and 10 P2 held for a second round"); and that approving a card asks for a pull request, or for the steps for a person, and that nothing is merged.

Record each decision in `$OUT/decisions.json`, keyed by area id:

```json
{ "A1": { "decision": "approved", "comment": null }, "A2": { "decision": "changes_requested", "comment": "keep carets in the frontend app for now" } }
```

- **Approved**: the area goes to `ar-fix`. A comment with an approval is the person's instruction for how to build it; follow it.
- **Changes requested**: revise the area as the comment says, write the cards again, and review only the revised cards once more. A second request for changes on the same area leaves it out, recorded as `changes_requested`.
- **Not reviewed**, or the review cancelled: no change for that area.

**The independent review.** When the person has answered the cards and approved at least one area of kind `pull_request`, ask one more question, `ask_user_question` on its own in a turn, with `header` "Review" and the question "Would you like a different model to review the pull requests before they're marked ready?". Two options:

- `label` "Yes, review first", `description` "GPT-6.2 Astra reviews each draft and fixes are made before it's marked ready."
- `label` "No, I have my own review process", `description` "Open them ready; your existing reviewers, including any AI review agents, take it from there."

Record the answer at the top of `decisions.json` as `"independent_review": true` or `false`. An answer in the person's own words decides it the same way; when it is unclear, take `true`. With no approved `pull_request` area, do not ask, and leave it out.

**Report only.** When the person asked for the report and no changes, skip the review: record every area `pending`, end with `show_artifact` on `$OUT/REPORT.md`, and say the cards are there for whenever they want fixes.

**Delegated.** `review_artifacts` declines when no one can answer. Write `decisions.json` with every area `pending`, run `ar-fix`'s summary step, and end. Nothing is fixed without a person's answer to the review.

## Done when

`areas.json` and the cards pass `cards.mjs`, and `decisions.json` holds a decision for every area and, when a `pull_request` area is approved, the person's answer on the independent review. Next is `ar-fix` for the approved areas; with none approved, its summary step only.
