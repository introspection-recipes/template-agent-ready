---
name: ar-fix
description: "Last step of an agent-ready check: for each area the person approved, check the unchanged repository, make the change on its own branch, have an ar-verifier subagent try to break it, and open a pull request only when the verifier passes. Then write summary.json."
---

# Agent-ready: fix, verify, open the pull request

One branch and one pull request per approved area of kind `pull_request`. An approved `human_task` area gets its steps written into `$OUT/remediation/<area-id>.md` for the person, and an approved `wait` area what it waits for; neither changes the repository.

## Before the first change

- **Work in your own worktree.** `git worktree add` a directory under `$OUT/worktrees/`, never the person's own working tree, and make every branch there. Never switch branches, stash or commit in the checkout the person is using. The stash is shared with that checkout, so never stash in a worktree either: to run the unchanged repository beside your change, add a second worktree at the base commit with `--detach`. Git's configuration is shared too, so never write `git config`. Commit as the person: the checkout's own `user.name` and `user.email` (`git config --get`), never an identity you make up, since hosts such as Vercel refuse to build a commit whose author is not on the team. Only when none is set, ask for theirs and pass it with `git -c user.name=… -c user.email=… commit`.
- **Plan the pull requests together.** List the files each approved area will change. Two areas that change the same file (two areas both editing `.github/dependabot.yml` or the Makefile) become one pull request, or the second is based on the first's branch and says so; never two open pull requests that conflict.
- **Choose the checks before changing anything.** From `$OUT/commands.json`, take the commands that cover the paths each area changes. Run `cheap` ones locally, the cheapest first; run a `slow` one only when nothing cheaper covers the change; leave an `expensive` one (an image build, a stack) to the CI workflow that already runs it, and name that workflow in the pull request. Wait on a long command with its own timeout, never with `sleep`.
- **Check what is already open.** `gh pr list --state open` and the remote's `agent-ready/` branches: when an open pull request already makes an area's change, or touches the same files, open nothing for that area. Name the pull request to the person and record `blocked` with its link. Never close or edit a pull request, and never push to one you did not open in this run.

## For each approved area

1. **Check the unchanged repository first.** Read the area's findings again at the current commit and check whether they still hold. If they do not, change nothing: write the evidence to `$OUT/remediation/<area-id>.md` and record `not_needed`.
2. **Make the change** on `agent-ready/<area-id>` from the default branch, following `ar-standards` and the repository's own conventions (its indentation, comment style, existing file layout, and the tool it already uses over the one `ar-standards` names first). Change only what the card says, everywhere it applies: every manifest directory, every workflow, every chart the area covers. A new linter, formatter or check lands with the existing code passing it: fix what it reports in the same change when that is small, otherwise configure a baseline or a scoped ignore with a comment, and say which in the pull request. Never disable an existing check to make the new one pass.
3. **Run the checks you chose** from `commands.json` for the paths you changed, then the scanner over your worktree (`node <ar-scan's directory>/scan.mjs <worktree> --out $OUT/verification/<area-id>-scan`) to show the area's rules now pass and no other rule went from `pass` to anything else. Follow the repository's contribution rules for commit messages and pull request titles (Conventional Commits where it uses them); the branch is always `agent-ready/<area-id>`. A failure you did not cause is recorded, never hidden or skipped.
4. **Verify independently.** Start an `ar-verifier` subagent with the card, its findings, the branch, the commit, and a worktree path for it under `$OUT/worktrees/`. It did not write the change, and tries to show it is wrong or incomplete. It writes `$OUT/verification/<area-id>.json` with `verdict` `pass` or `fail`. Without the subagent tool, check it yourself as the verifier's instructions say, and record `self_review`.
5. **On `fail`**, fix what it found and verify again, at most twice; then record `verifier_failed` with its evidence and open nothing.
6. **On `pass`**, commit, push the branch, and open the pull request ready for review with `gh pr create`. Its title and body say what changed and why, in the repository's terms; the checks that ran and the workflows that will run the rest; anything a person must still do (a repository setting, a required check to add, a secret to rotate); and how to undo it. They never contain the other findings, the scorecard or the report: a pull request describes its own change.
7. Record `pr_open` with the link. Never merge, enable auto-merge, or push to the default branch. Open each pull request once: before `gh pr create`, check none is open for the branch already.

Write each outcome into `$OUT/decisions.json` beside the person's decision:

```json
{ "A1": { "decision": "approved", "comment": null, "outcome": "pr_open", "pull_request": "https://github.com/owner/name/pull/12", "verifier": "pass" } }
```

`outcome` is `pr_open`, `not_needed`, `verifier_failed`, `blocked`, `human_task` or `waiting`.

## Summary

Set `run_status` in `run.json` to `complete`, or `incomplete` with a `reason`, then:

```sh
node "<this skill's directory>/summary.mjs" "$OUT"
```

It writes `$OUT/summary.json` from the validated files: the scorecard, the counts by band, and each area's title, band, decision, outcome and pull request. Another agent reads this file. Never write it by hand.

**Interactive**: end with `show_artifact` on `$OUT/REPORT.md`, and a reply of a few lines: the scorecard in a sentence, each pull request with its area's title, what is left for the person, and, from `summary.json`'s `held`, how many findings wait for a next round and that running the check again in this repository offers them.

## Done when

Every approved area has one verified pull request that conflicts with no other, a no-change result with evidence, a person's steps, or a recorded blocker; `summary.json` is written; and nothing about the audit left `$OUT`.
