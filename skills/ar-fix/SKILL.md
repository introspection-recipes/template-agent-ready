---
name: ar-fix
description: "Last step of an agent-ready check: for each area the person approved, check the unchanged repository, make the change on its own branch and open its pull request. When the person chose an independent review, it opens as a draft, an ar-verifier subagent on a different model tries to break it, confirmed problems are fixed, and only then is it marked ready. Then write summary.json."
---

# Agent-ready: fix, open the pull request, review it

One branch and one pull request per approved area of kind `pull_request`. An approved `human_task` area gets its steps written into `$OUT/remediation/<area-id>.md` for the person, and an approved `wait` area what it waits for; neither changes the repository.

## Before the first change

- **Work in your own worktree.** `git worktree add` a directory under `$OUT/worktrees/`, never the person's own working tree, and make every branch there. Never switch branches, stash or commit in the checkout the person is using. The stash is shared with that checkout, so never stash in a worktree either: to run the unchanged repository beside your change, add a second worktree at the base commit with `--detach`. Git's configuration is shared too: name who commits with `git -c user.name=… -c user.email=… commit`, never `git config`.
- **Plan the pull requests together.** List the files each approved area will change. Two areas that change the same file (two areas both editing `.github/dependabot.yml` or the Makefile) become one pull request, or the second is based on the first's branch and says so; never two open pull requests that conflict.
- **Choose the checks before changing anything.** From `$OUT/commands.json`, take the commands that cover the paths each area changes. Run `cheap` ones locally, the cheapest first; run a `slow` one only when nothing cheaper covers the change; leave an `expensive` one (an image build, a stack) to the CI workflow that already runs it, and name that workflow in the pull request. Wait on a long command with its own timeout, never with `sleep`.
- **Check what is already open.** `gh pr list --state open` and the remote's `agent-ready/` branches: when an open pull request already makes an area's change, or touches the same files, open nothing for that area. Name the pull request to the person and record `blocked` with its link. Never close or edit a pull request, and never push to one you did not open in this run.

## For each approved area

1. **Check the unchanged repository first.** Read the area's findings again at the current commit and check whether they still hold. If they do not, change nothing: write the evidence to `$OUT/remediation/<area-id>.md` and record `not_needed`.
2. **Make the change** on `agent-ready/<area-id>` from the default branch, following `ar-standards` and the repository's own conventions (its indentation, comment style, existing file layout, and the tool it already uses over the one `ar-standards` names first). Change only what the card says, everywhere it applies: every manifest directory, every workflow, every chart the area covers. A new linter, formatter or check lands with the existing code passing it: fix what it reports in the same change when that is small, otherwise configure a baseline or a scoped ignore with a comment, and say which in the pull request. Never disable an existing check to make the new one pass.
3. **Run the checks you chose** from `commands.json` for the paths you changed, then the scanner over your worktree (`node <ar-scan's directory>/scan.mjs <worktree> --out $OUT/verification/<area-id>-scan`) to show the area's rules now pass and no other rule went from `pass` to anything else. Follow the repository's contribution rules for commit messages and pull request titles (Conventional Commits where it uses them); the branch is always `agent-ready/<area-id>`. A failure you did not cause is recorded, never hidden or skipped.
4. **Open the pull request.** Commit, push the branch, and open it with `gh pr create --head agent-ready/<area-id>`: as a draft (`--draft`) when `independent_review` in `decisions.json` is `true`, ready for review when it is `false`; when it is missing, as when the question was never answered, take `true`. Open each pull request once: before `gh pr create`, check none is open for the branch already. Its title and body say what changed and why, in the repository's terms; the checks that ran and the workflows that will run the rest; anything a person must still do (a repository setting, a required check to add, a secret to rotate); and how to undo it. They never contain the other findings, the scorecard or the report: a pull request describes its own change.
5. **No independent review** (`independent_review` is `false`). The person chose to have it opened ready, often because their own review tools pick a pull request up once it is ready. Start no verifier. Record `pr_open` with the link and `verifier` `skipped`.
6. **Independent review** (`independent_review` is `true`). Start an `ar-verifier` subagent on the draft with the card, its findings, the branch, the pull request's link and base branch, its head commit, and a worktree path for it under `$OUT/worktrees/`. Make every `gh` call yourself: the verifier reads the draft with git, never `gh`. It runs on a different model family from yours, so its review does not share the author's blind spots. It did not write the change, and tries to show it is wrong or incomplete. It changes nothing, and replies with its verdict as JSON (`area`, `commit`, `verdict` `pass` or `fail`, `checks`, and `problems`, each with path:line and a suggested fix). Write that reply to `$OUT/verification/<area-id>.json` yourself, unchanged.
7. **On `fail`**, check each problem it lists against the code yourself. Fix only the ones you confirm, with new commits on the same branch, never a forced push or a rewrite of what is pushed; push; and start a new `ar-verifier` on the new head commit, since a verifier that has replied gives the same verdict again. For each problem you find does not hold, note why in `$OUT/verification/<area-id>.md`. At most two rounds of fixes.
8. **On `pass`**, mark the pull request ready with `gh pr ready agent-ready/<area-id>`, and record `pr_open` with the link and `verifier` `pass`.
9. **Still `fail` after two rounds**: leave the pull request a draft, and record `pr_draft` with the link and `verifier` `fail`; the problems still standing are in its verification file. Tell the person what is left open.
10. **Without the subagent tool**, review the draft yourself as the verifier's instructions say, and fix what you confirm. Leave it a draft, because nobody independent reviewed it, and record `pr_draft` with the link and `verifier` `self_review`.

Never merge, enable auto-merge, mark ready a pull request this run did not open, or push to the default branch.

Write each outcome into `$OUT/decisions.json` beside the person's decision:

```json
{
  "independent_review": true,
  "A1": { "decision": "approved", "comment": null, "outcome": "pr_open", "pull_request": "https://github.com/owner/name/pull/12", "verifier": "pass" },
  "A2": { "decision": "approved", "comment": null, "outcome": "pr_draft", "pull_request": "https://github.com/owner/name/pull/13", "verifier": "fail" }
}
```

`outcome` is `pr_open` (ready for review), `pr_draft` (left a draft: the review still failed, or no independent reviewer ran), `not_needed`, `blocked`, `human_task` or `waiting`. `verifier` is `pass`, `fail`, `self_review` or `skipped` (the person chose to open pull requests ready).

## Summary

Set `run_status` in `run.json` to `complete`, or `incomplete` with a `reason`, then:

```sh
node "<this skill's directory>/summary.mjs" "$OUT"
```

It writes `$OUT/summary.json` from the validated files: the scorecard, the counts by band, the person's choice of an independent review, and each area's title, band, decision, outcome, pull request and review. Another agent reads this file. Never write it by hand.

**Interactive**: end with `show_artifact` on `$OUT/REPORT.md`, and a reply of a few lines: the scorecard in a sentence, each pull request with its area's title and whether it is ready or a draft, what is left for the person, and, from `summary.json`'s `held`, how many findings wait for a next round and that running the check again in this repository offers them.

## Done when

Every approved area has one pull request that conflicts with no other (ready after a passing review, ready without one when the person chose that, or a draft with the problems still open), a no-change result with evidence, a person's steps, or a recorded blocker; `summary.json` is written; and nothing about the audit left `$OUT`.
